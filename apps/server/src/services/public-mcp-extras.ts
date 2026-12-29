import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, lte, sql, count } from "drizzle-orm";
import { newId, publicMcpDeliveries, publicMcpDeviceRequests, publicMcpFileTickets, publicMcpReceipts, publicMcpSubscriptions, publicMcpGrants, publicMcpClients, taskActivity, taskAttachments, tasks, users, type Database } from "@hindsightai/db";
import { PUBLIC_MCP_SCOPE_SENTENCES, PublicMcpScope, type PublicMcpDeviceAuthorizationRequest, type PublicMcpDeviceConsent, type PublicMcpSubscription, type TenancySlot, type User } from "@hindsightai/shared";
import { z } from "zod";
import { hashPublicMcpSecret, mintConsentNonce } from "../auth/public-mcp-tokens";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { guardedHttpDestination } from "../mcp/destination";
import * as repo from "../repos/public-mcp";
import { toTaskActivity } from "../repos/task-activity";
import type { AttachmentService } from "./attachments";
import type { PublicMcpCaller, PublicMcpConsentView } from "./public-mcp";
import type { PublicMcpToolDescriptor } from "./public-mcp-catalog";
import type { SecretsService } from "./secrets";

/**
 * The four things `public-mcp.ts` named as "not in this slice", now in it:
 *
 *   - **The device-code grant** (RFC 8628), for an assistant with no browser of its own: it shows a short code,
 *     a person types it here and consents on the same screen the browser flow uses, and the assistant's polling
 *     turns into tokens. Every answer the RFC names is answered: `authorization_pending`, `slow_down`,
 *     `expired_token`, `access_denied`.
 *   - **Mutation receipts**, the idempotency ledger. A write that carries a `requestId` is recorded; the same
 *     id with the same arguments answers the recorded result, the same id with different arguments is refused.
 *   - **Event subscriptions**: a task's activity, or every task's, delivered to a URL the client named, as
 *     signed JSON. Three attempts and the subscription is stopped, and the operator's list says why.
 *   - **File tickets**: a short-lived, single-use URL to put a file on a task or take an attachment off it, so
 *     bytes never travel through a JSON-RPC body.
 *
 * Every one of these keeps the rule of the door: the person who consented is the subject, the scope is a cap,
 * and nothing here reaches a service the operator surface would have refused that person.
 */
export interface PublicMcpExtrasDeps {
  db: Database;
  log: Logger;
  publicUrl: string;
  secrets: Pick<SecretsService, "put" | "readValue" | "remove">;
  attachments: Pick<AttachmentService, "upload" | "attach" | "content">;
  /** The organizations a person may grant. */
  tenancy: TenancySlot;
  /** How a delivery leaves. Injected so a test can be the other end. */
  fetch?: ((url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number }>) | undefined;
}

export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const DEVICE_TTL_MS = 10 * 60 * 1000;
const DEVICE_INTERVAL_S = 5;
const MAX_PENDING_DEVICE_REQUESTS = 1000;
const TICKET_TTL_MS = 15 * 60 * 1000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_SUBSCRIPTIONS_PER_GRANT = 20;
const DEFAULT_SUBSCRIPTION_TTL_MIN = 24 * 60;
const MAX_SUBSCRIPTION_TTL_MIN = 7 * 24 * 60;
const DELIVERY_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [60_000, 300_000];
const DELIVERY_TIMEOUT_MS = 10_000;

/** `BCDF-GHJK`: eight letters from an alphabet with no look-alikes, which is what a person types from a screen. */
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
function mintUserCode(): string {
  const chars = Array.from(randomBytes(8), (byte) => USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}
/** Typed by a person: case, spaces and the dash are theirs to get wrong. */
const normalizeUserCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
const userCodeHash = (code: string) => hashPublicMcpSecret(`user:${normalizeUserCode(code)}`);

const stableHash = (value: unknown): string => createHash("sha256").update(JSON.stringify(sortKeys(value))).digest("hex");
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]));
  return value;
}

/**
 * A delivery goes to an https address on the public internet. A client may not name this computer or a private
 * network. The server would then send a POST from loopback with no proxy in between, which the API once took as the
 * Boss. `deliverTo` checks the address again when it opens the socket, so a name that resolves to a private address
 * fails too.
 */
function checkCallbackUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError("That is not a URL");
  }
  if (url.username || url.password) throw new ValidationError("A callback URL may not carry credentials");
  try {
    return guardedHttpDestination(url, undefined).url;
  } catch {
    throw new ValidationError("A callback URL must be https and on the public internet");
  }
}

/** Sends one delivery. The socket opens only to a public address, and a redirect counts as a failed delivery. */
async function deliverTo(url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<{ status: number }> {
  const target = guardedHttpDestination(url, undefined);
  const response = await fetch(target.url, { ...init, dispatcher: target.dispatcher, redirect: "manual" } as RequestInit);
  await response.body?.cancel();
  return { status: response.status };
}

const subscriptionSecretKey = (id: string) => `PUBLIC_MCP_SUB_${id.replace(/-/g, "").toUpperCase()}`;

export const EXTRA_TOOLS: readonly PublicMcpToolDescriptor[] = Object.freeze([
  {
    name: "subscribe_events",
    title: "Subscribe to activity",
    description: "Be told at a URL of yours when a task's thread changes (or every task's, when no task is named). Each event is POSTed as JSON, signed with the secret this answers once. Three failed deliveries stop the subscription.",
    input: { url: z.url().max(2048), taskId: z.string().min(1).optional(), ttlMinutes: z.number().int().min(5).max(MAX_SUBSCRIPTION_TTL_MIN).optional() },
    scopes: ["tasks:read"],
    readOnly: false,
    local: true,
    call: () => {
      throw new Error("local tool");
    },
  },
  {
    name: "unsubscribe_events",
    title: "Stop a subscription",
    description: "Stop being told about activity. The subscription id is the one subscribe_events answered.",
    input: { subscriptionId: z.string().min(1) },
    scopes: ["tasks:read"],
    readOnly: false,
    local: true,
    call: () => {
      throw new Error("local tool");
    },
  },
  {
    name: "list_subscriptions",
    title: "List subscriptions",
    description: "The subscriptions this connection holds, and whether each is still being served.",
    input: {},
    scopes: ["tasks:read"],
    readOnly: true,
    local: true,
    call: () => {
      throw new Error("local tool");
    },
  },
  {
    name: "create_upload_ticket",
    title: "Get an upload URL",
    description: "A short-lived URL to PUT a file's bytes to, which attaches the file to the task. Send the exact bytes with the content type you name here; the URL works once and expires in fifteen minutes.",
    input: { taskId: z.string().min(1), contentType: z.string().min(1).max(200), filename: z.string().max(200).optional(), maxBytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES).optional(), requestId: z.uuid().optional() },
    scopes: ["tasks:write"],
    readOnly: false,
    local: true,
    call: () => {
      throw new Error("local tool");
    },
  },
  {
    name: "create_download_ticket",
    title: "Get a download URL",
    description: "A short-lived URL to GET one attachment's bytes from. The URL works once and expires in fifteen minutes.",
    input: { attachmentId: z.string().min(1) },
    scopes: ["tasks:read"],
    readOnly: true,
    local: true,
    call: () => {
      throw new Error("local tool");
    },
  },
] as PublicMcpToolDescriptor[]);

export function createPublicMcpExtras(deps: PublicMcpExtrasDeps) {
  const { db, log } = deps;
  const base = deps.publicUrl.replace(/\/+$/, "");
  const send = deps.fetch ?? deliverTo;

  const subscriptionView = async (row: typeof publicMcpSubscriptions.$inferSelect): Promise<PublicMcpSubscription> => {
    const [grant] = await db.select({ userName: users.displayName, clientName: publicMcpClients.clientName }).from(publicMcpGrants).innerJoin(users, eq(users.id, publicMcpGrants.userId)).innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpGrants.clientId)).where(eq(publicMcpGrants.id, row.grantId)).limit(1);
    const [tally] = await db.select({ delivered: sql<number>`count(*) filter (where ${publicMcpDeliveries.deliveredAt} is not null)::int`, failed: sql<number>`count(*) filter (where ${publicMcpDeliveries.failedAt} is not null)::int` }).from(publicMcpDeliveries).where(eq(publicMcpDeliveries.subscriptionId, row.id));
    return {
      id: row.id,
      companyId: row.companyId,
      grantId: row.grantId,
      clientName: grant?.clientName ?? "",
      userName: grant?.userName ?? "",
      taskId: row.taskId,
      urlOrigin: new URL(row.url).origin,
      cursorAt: row.cursorAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      stoppedAt: row.stoppedAt?.toISOString() ?? null,
      stopReason: row.stopReason,
      delivered: tally?.delivered ?? 0,
      failed: tally?.failed ?? 0,
      createdAt: row.createdAt.toISOString(),
    };
  };

  async function stopSubscription(id: string, reason: string, now: Date) {
    await db.update(publicMcpSubscriptions).set({ stoppedAt: now, stopReason: reason }).where(and(eq(publicMcpSubscriptions.id, id), isNull(publicMcpSubscriptions.stoppedAt)));
    await db.update(publicMcpDeliveries).set({ failedAt: now }).where(and(eq(publicMcpDeliveries.subscriptionId, id), isNull(publicMcpDeliveries.deliveredAt), isNull(publicMcpDeliveries.failedAt)));
    await deps.secrets.remove((await db.select({ companyId: publicMcpSubscriptions.companyId }).from(publicMcpSubscriptions).where(eq(publicMcpSubscriptions.id, id)).limit(1))[0]?.companyId ?? "", subscriptionSecretKey(id)).catch(() => undefined);
  }

  const service = {
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The device-code grant
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /** RFC 8628 §3.1–3.2: mint both codes for a registered client. The client must be registered the same way a browser client is. */
    async deviceAuthorize(input: PublicMcpDeviceAuthorizationRequest, scopesKnown: (scope: string | undefined) => PublicMcpScope[]) {
      const client = await repo.findClientByClientId(db, input.client_id);
      if (!client) throw new ValidationError("Register the client first", { oauthError: "invalid_client" });
      const scopes = scopesKnown(input.scope);
      if (scopes.filter((s) => s !== "offline_access").length === 0) throw new ValidationError("Ask for at least one data scope", { oauthError: "invalid_scope" });
      const now = new Date();
      await db.delete(publicMcpDeviceRequests).where(lte(publicMcpDeviceRequests.expiresAt, now));
      const [pending] = await db.select({ n: count() }).from(publicMcpDeviceRequests).where(eq(publicMcpDeviceRequests.status, "pending"));
      if ((pending?.n ?? 0) >= MAX_PENDING_DEVICE_REQUESTS) throw new ValidationError("Too many sign-ins are waiting; try again shortly", { oauthError: "temporarily_unavailable" });
      const deviceCode = `hosdev_${randomBytes(24).toString("base64url")}`;
      const userCode = mintUserCode();
      await db.insert(publicMcpDeviceRequests).values({ id: newId(), clientId: client.id, deviceCodeHash: hashPublicMcpSecret(deviceCode), userCodeHash: userCodeHash(userCode), requestedScopes: scopes, resource: input.resource ?? "", expiresAt: new Date(now.getTime() + DEVICE_TTL_MS), nextPollAt: now });
      return {
        device_code: deviceCode,
        user_code: userCode,
        verification_uri: `${base}/mcp/public/device`,
        verification_uri_complete: `${base}/mcp/public/device?user_code=${encodeURIComponent(userCode)}`,
        expires_in: Math.floor(DEVICE_TTL_MS / 1000),
        interval: DEVICE_INTERVAL_S,
      };
    },

    /** What the device page shows for a typed code: the same consent view the browser flow renders. */
    async describeDevice(userCode: string, signedIn: User): Promise<{ kind: "consent"; view: PublicMcpConsentView } | { kind: "error"; message: string }> {
      const [row] = await db.select({ request: publicMcpDeviceRequests, client: publicMcpClients }).from(publicMcpDeviceRequests).innerJoin(publicMcpClients, eq(publicMcpClients.id, publicMcpDeviceRequests.clientId)).where(eq(publicMcpDeviceRequests.userCodeHash, userCodeHash(userCode))).limit(1);
      if (!row || row.request.status !== "pending" || row.request.expiresAt.getTime() <= Date.now()) return { kind: "error", message: "That code is expired, already decided, or not one of ours. Start again from your assistant." };
      const companies = await repo.listMembershipsOf(db, deps.tenancy, signedIn);
      if (companies.length === 0) return { kind: "error", message: "You are not a member of any organization, so there is nothing here you can grant access to." };
      const nonce = mintConsentNonce();
      await db.update(publicMcpDeviceRequests).set({ consentNonceHash: nonce.hash }).where(eq(publicMcpDeviceRequests.id, row.request.id));
      const scopes = row.request.requestedScopes.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success);
      return {
        kind: "consent",
        view: { requestId: normalizeUserCode(userCode), nonce: nonce.value, clientName: row.client.clientName, redirectOrigin: "the device that showed you this code", companies, grants: scopes.map((scope) => ({ scope, sentence: PUBLIC_MCP_SCOPE_SENTENCES[scope] })), user: signedIn },
      };
    },

    /** The decision on the device page. The same four checks as the browser consent: live, nonce, person, membership. */
    async decideDevice(input: PublicMcpDeviceConsent, signedIn: User): Promise<{ granted: boolean }> {
      const [row] = await db.select().from(publicMcpDeviceRequests).where(eq(publicMcpDeviceRequests.userCodeHash, userCodeHash(input.userCode))).limit(1);
      if (!row) throw new NotFoundError("That code is not one of ours");
      if (row.status !== "pending" || row.expiresAt.getTime() <= Date.now()) throw new ValidationError("That sign-in has already been answered or has expired. Start again from your assistant.");
      if (!row.consentNonceHash || hashPublicMcpSecret(input.nonce) !== row.consentNonceHash) throw new ForbiddenError("That consent did not come from the page it should have");
      const now = new Date();
      if (input.decision === "deny") {
        await db.update(publicMcpDeviceRequests).set({ status: "denied" }).where(eq(publicMcpDeviceRequests.id, row.id));
        return { granted: false };
      }
      const membership = await repo.findMembership(db, deps.tenancy, input.companyId, signedIn);
      if (!membership) throw new ForbiddenError("You are not a member of that organization", { companyId: input.companyId });
      const ticked = new Set(input["scopes[]"]);
      const granted = row.requestedScopes.filter((s): s is PublicMcpScope => PublicMcpScope.safeParse(s).success).filter((s) => ticked.has(s));
      if (granted.filter((s) => s !== "offline_access").length === 0) {
        await db.update(publicMcpDeviceRequests).set({ status: "denied" }).where(eq(publicMcpDeviceRequests.id, row.id));
        return { granted: false };
      }
      const grant = await repo.insertGrant(db, { id: newId(), companyId: membership.companyId, userId: signedIn.id, clientId: row.clientId, resource: row.resource, scopes: granted, consentShown: granted.map((scope) => PUBLIC_MCP_SCOPE_SENTENCES[scope]) });
      await db.update(publicMcpDeviceRequests).set({ status: "approved", grantId: grant.id }).where(eq(publicMcpDeviceRequests.id, row.id));
      log.info("public mcp device sign-in approved", { companyId: membership.companyId, userId: signedIn.id, grantId: grant.id, at: now.toISOString() });
      return { granted: true };
    },

    /**
     * RFC 8628 §3.4–3.5: the assistant polling. Each answer is the RFC's own word; a client polling faster than
     * the interval is told to slow down and the interval grows, which is how the RFC keeps a loop from becoming a flood.
     */
    async deviceToken(deviceCode: string, clientId: string | undefined): Promise<{ ok: true; grant: repo.PublicMcpGrantRow } | { ok: false; error: "authorization_pending" | "slow_down" | "expired_token" | "access_denied" | "invalid_grant"; interval?: number }> {
      const now = new Date();
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(publicMcpDeviceRequests).where(eq(publicMcpDeviceRequests.deviceCodeHash, hashPublicMcpSecret(deviceCode))).for("update");
        if (!row) return { ok: false, error: "invalid_grant" };
        if (clientId !== undefined) {
          const client = await repo.findClientByClientId(tx, clientId);
          if (!client || client.id !== row.clientId) return { ok: false, error: "invalid_grant" };
        }
        if (row.status === "consumed") return { ok: false, error: "invalid_grant" };
        if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, error: "expired_token" };
        if (row.status === "denied") return { ok: false, error: "access_denied" };
        if (row.nextPollAt.getTime() > now.getTime()) {
          const interval = row.intervalSeconds + 5;
          await tx.update(publicMcpDeviceRequests).set({ intervalSeconds: interval, nextPollAt: new Date(now.getTime() + interval * 1000) }).where(eq(publicMcpDeviceRequests.id, row.id));
          return { ok: false, error: "slow_down", interval };
        }
        await tx.update(publicMcpDeviceRequests).set({ nextPollAt: new Date(now.getTime() + row.intervalSeconds * 1000) }).where(eq(publicMcpDeviceRequests.id, row.id));
        if (row.status === "pending" || !row.grantId) return { ok: false, error: "authorization_pending" };
        const grant = await repo.findGrantById(tx, row.grantId);
        if (!grant || grant.row.revokedAt) return { ok: false, error: "access_denied" };
        await tx.update(publicMcpDeviceRequests).set({ status: "consumed" }).where(eq(publicMcpDeviceRequests.id, row.id));
        return { ok: true, grant: grant.row };
      });
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // Mutation receipts
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /**
     * Run a write once per `requestId`. The reservation is the unique row; a second caller with the same id
     * while the first is in flight is told to wait, and after it finishes gets the recorded answer.
     */
    async withReceipt<T extends { ok: boolean; value: unknown; message: string }>(caller: PublicMcpCaller, operation: string, requestId: string | undefined, args: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
      if (!requestId) return run();
      const { requestId: _omit, ...rest } = args;
      void _omit;
      const argumentsHash = stableHash(rest);
      const [existing] = await db.select().from(publicMcpReceipts).where(and(eq(publicMcpReceipts.grantId, caller.grantId), eq(publicMcpReceipts.operation, operation), eq(publicMcpReceipts.requestId, requestId))).limit(1);
      if (existing) {
        if (existing.argumentsHash !== argumentsHash) return { ok: false, value: null, message: `requestId ${requestId} was already used for ${operation} with different arguments. Use a new requestId for a new action.` } as T;
        if (existing.status === "reserved") return { ok: false, value: null, message: `${operation} with requestId ${requestId} is still in progress. Ask again in a moment with the same requestId.` } as T;
        return { ok: true, value: existing.result, message: "" } as T;
      }
      const id = newId();
      await db.insert(publicMcpReceipts).values({ id, companyId: caller.companyId, grantId: caller.grantId, operation, requestId, argumentsHash });
      let answer: T;
      try {
        answer = await run();
      } catch (err) {
        await db.delete(publicMcpReceipts).where(eq(publicMcpReceipts.id, id));
        throw err;
      }
      if (answer.ok) await db.update(publicMcpReceipts).set({ status: "completed", result: answer.value ?? null, finishedAt: new Date() }).where(eq(publicMcpReceipts.id, id));
      // A refusal is not a result to replay: the next try with the same id runs again, as it should.
      else await db.delete(publicMcpReceipts).where(eq(publicMcpReceipts.id, id));
      return answer;
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The local tools: subscriptions and tickets
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    handles: (name: string) => EXTRA_TOOLS.some((tool) => tool.name === name),

    async call(caller: PublicMcpCaller, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; value: unknown; message: string }> {
      // A refusal is a sentence the assistant reads, never a JSON-RPC error: the request was well formed, the product said no.
      try {
        return await service.callLocal(caller, name, args);
      } catch (err) {
        if (err instanceof ValidationError || err instanceof NotFoundError || err instanceof ForbiddenError) return { ok: false, value: null, message: err.message };
        throw err;
      }
    },

    async callLocal(caller: PublicMcpCaller, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; value: unknown; message: string }> {
      const now = new Date();
      const refuse = (message: string) => ({ ok: false, value: null, message });
      if (name === "subscribe_events") {
        const url = checkCallbackUrl(String(args.url));
        const taskId = typeof args.taskId === "string" ? args.taskId : null;
        if (taskId) {
          const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, caller.companyId), eq(tasks.id, taskId))).limit(1);
          if (!task) return refuse(`There is no task ${taskId} in this organization.`);
        }
        const [held] = await db.select({ n: count() }).from(publicMcpSubscriptions).where(and(eq(publicMcpSubscriptions.grantId, caller.grantId), isNull(publicMcpSubscriptions.stoppedAt), gt(publicMcpSubscriptions.expiresAt, now)));
        if ((held?.n ?? 0) >= MAX_SUBSCRIPTIONS_PER_GRANT) return refuse(`This connection already holds ${MAX_SUBSCRIPTIONS_PER_GRANT} subscriptions. Stop one first.`);
        const ttl = typeof args.ttlMinutes === "number" ? args.ttlMinutes : DEFAULT_SUBSCRIPTION_TTL_MIN;
        const id = newId();
        const secret = `hossub_${randomBytes(24).toString("base64url")}`;
        await deps.secrets.put(caller.companyId, subscriptionSecretKey(id), secret);
        await db.insert(publicMcpSubscriptions).values({ id, companyId: caller.companyId, grantId: caller.grantId, taskId, url: url.toString(), cursorAt: now, expiresAt: new Date(now.getTime() + ttl * 60_000) });
        return { ok: true, value: { subscriptionId: id, secret, signatureHeader: "x-flywheel-signature", expiresAt: new Date(now.getTime() + ttl * 60_000).toISOString(), note: "Each POST carries the HMAC-SHA256 of its body with this secret, hex, as `sha256=<hex>`. The secret is shown this once." }, message: "" };
      }
      if (name === "unsubscribe_events") {
        const [row] = await db.select().from(publicMcpSubscriptions).where(and(eq(publicMcpSubscriptions.id, String(args.subscriptionId)), eq(publicMcpSubscriptions.grantId, caller.grantId))).limit(1);
        if (!row) return refuse("This connection holds no such subscription.");
        await stopSubscription(row.id, "stopped by the client", now);
        return { ok: true, value: { subscriptionId: row.id, stopped: true }, message: "" };
      }
      if (name === "list_subscriptions") {
        const rows = await db.select().from(publicMcpSubscriptions).where(eq(publicMcpSubscriptions.grantId, caller.grantId)).orderBy(desc(publicMcpSubscriptions.createdAt)).limit(100);
        return { ok: true, value: { items: await Promise.all(rows.map(subscriptionView)) }, message: "" };
      }
      if (name === "create_upload_ticket") {
        const taskId = String(args.taskId);
        const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, caller.companyId), eq(tasks.id, taskId))).limit(1);
        if (!task) return refuse(`There is no task ${taskId} in this organization.`);
        const token = `hostkt_${randomBytes(24).toString("base64url")}`;
        const maxBytes = typeof args.maxBytes === "number" ? Math.min(args.maxBytes, MAX_UPLOAD_BYTES) : MAX_UPLOAD_BYTES;
        const expiresAt = new Date(now.getTime() + TICKET_TTL_MS);
        await db.insert(publicMcpFileTickets).values({ id: newId(), companyId: caller.companyId, grantId: caller.grantId, kind: "upload", tokenHash: hashPublicMcpSecret(token), taskId, contentType: String(args.contentType), maxBytes, expiresAt });
        return { ok: true, value: { url: `${base}/mcp/public/files/upload?ticket=${token}`, method: "PUT", headers: { "content-type": String(args.contentType), ...(typeof args.filename === "string" ? { "x-filename": args.filename } : {}) }, maxBytes, expiresAt: expiresAt.toISOString() }, message: "" };
      }
      if (name === "create_download_ticket") {
        const attachmentId = String(args.attachmentId);
        const [attachment] = await db.select({ id: taskAttachments.id, assetId: taskAttachments.assetId }).from(taskAttachments).where(and(eq(taskAttachments.companyId, caller.companyId), eq(taskAttachments.id, attachmentId))).limit(1);
        if (!attachment) return refuse(`There is no attachment ${attachmentId} in this organization.`);
        const token = `hostkt_${randomBytes(24).toString("base64url")}`;
        const expiresAt = new Date(now.getTime() + TICKET_TTL_MS);
        await db.insert(publicMcpFileTickets).values({ id: newId(), companyId: caller.companyId, grantId: caller.grantId, kind: "download", tokenHash: hashPublicMcpSecret(token), assetId: attachment.assetId, expiresAt });
        return { ok: true, value: { url: `${base}/mcp/public/files/download?ticket=${token}`, method: "GET", expiresAt: expiresAt.toISOString() }, message: "" };
      }
      return refuse(`This connection has no tool called ${name}`);
    },

    /** The PUT at an upload URL. One use, within its minutes, no larger than it said, as the content type it named. */
    async upload(token: string, contentType: string, bytes: Uint8Array, filename: string | null): Promise<{ attachmentId: string; assetId: string }> {
      const now = new Date();
      const [ticket] = await db.select().from(publicMcpFileTickets).where(eq(publicMcpFileTickets.tokenHash, hashPublicMcpSecret(token))).limit(1);
      if (!ticket || ticket.kind !== "upload" || ticket.usedAt || ticket.expiresAt.getTime() <= now.getTime() || !ticket.taskId) throw new NotFoundError("That upload ticket is not usable");
      if (ticket.contentType && contentType.split(";")[0]?.trim() !== ticket.contentType) throw new ValidationError(`Send the file as ${ticket.contentType}, which is what the ticket was made for`);
      if (ticket.maxBytes && bytes.byteLength > ticket.maxBytes) throw new ValidationError(`The file is larger than the ${ticket.maxBytes} bytes the ticket allows`);
      const grant = await repo.findGrantById(db, ticket.grantId);
      if (!grant || grant.row.revokedAt) throw new NotFoundError("That upload ticket is not usable");
      const [claimed] = await db.update(publicMcpFileTickets).set({ usedAt: now }).where(and(eq(publicMcpFileTickets.id, ticket.id), isNull(publicMcpFileTickets.usedAt))).returning({ id: publicMcpFileTickets.id });
      if (!claimed) throw new NotFoundError("That upload ticket is not usable");
      const asset = await deps.attachments.upload(ticket.companyId, { filename, contentType: ticket.contentType ?? contentType, bytes, by: { kind: "user", id: grant.row.userId } });
      const attachment = await deps.attachments.attach(ticket.companyId, ticket.taskId, asset.id, null);
      return { attachmentId: attachment.id, assetId: asset.id };
    },

    /** The GET at a download URL. */
    async download(token: string): Promise<{ bytes: Buffer; contentType: string; filename: string | null }> {
      const now = new Date();
      const [ticket] = await db.select().from(publicMcpFileTickets).where(eq(publicMcpFileTickets.tokenHash, hashPublicMcpSecret(token))).limit(1);
      if (!ticket || ticket.kind !== "download" || ticket.usedAt || ticket.expiresAt.getTime() <= now.getTime() || !ticket.assetId) throw new NotFoundError("That download ticket is not usable");
      const [claimed] = await db.update(publicMcpFileTickets).set({ usedAt: now }).where(and(eq(publicMcpFileTickets.id, ticket.id), isNull(publicMcpFileTickets.usedAt))).returning({ id: publicMcpFileTickets.id });
      if (!claimed) throw new NotFoundError("That download ticket is not usable");
      return deps.attachments.content(ticket.assetId);
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // Delivery
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /** Turn new activity into deliveries, then attempt every delivery that is due. Rides the runtime tick. */
    async sweep(now: Date = new Date()): Promise<{ queued: number; delivered: number; failed: number }> {
      const out = { queued: 0, delivered: 0, failed: 0 };
      const live = await db.select().from(publicMcpSubscriptions).where(and(isNull(publicMcpSubscriptions.stoppedAt), gt(publicMcpSubscriptions.expiresAt, now)));
      for (const subscription of live) {
        const grant = await repo.findGrantById(db, subscription.grantId);
        if (!grant || grant.row.revokedAt) {
          await stopSubscription(subscription.id, "the connection was revoked", now);
          continue;
        }
        const where = subscription.taskId ? and(eq(taskActivity.companyId, subscription.companyId), eq(taskActivity.taskId, subscription.taskId), gt(taskActivity.createdAt, subscription.cursorAt)) : and(eq(taskActivity.companyId, subscription.companyId), gt(taskActivity.createdAt, subscription.cursorAt));
        const fresh = await db.select().from(taskActivity).where(where).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id)).limit(100);
        if (fresh.length === 0) continue;
        await db.insert(publicMcpDeliveries).values(fresh.map((row) => ({ id: newId(), subscriptionId: subscription.id, event: { kind: "task.activity", subscriptionId: subscription.id, activity: toTaskActivity(row) } as Record<string, unknown>, nextAttemptAt: now })));
        await db.update(publicMcpSubscriptions).set({ cursorAt: fresh[fresh.length - 1]!.createdAt }).where(eq(publicMcpSubscriptions.id, subscription.id));
        out.queued += fresh.length;
      }
      const expired = await db.select({ id: publicMcpSubscriptions.id }).from(publicMcpSubscriptions).where(and(isNull(publicMcpSubscriptions.stoppedAt), lte(publicMcpSubscriptions.expiresAt, now)));
      for (const { id } of expired) await stopSubscription(id, "it expired", now);

      const due = await db.select({ delivery: publicMcpDeliveries, subscription: publicMcpSubscriptions }).from(publicMcpDeliveries).innerJoin(publicMcpSubscriptions, eq(publicMcpSubscriptions.id, publicMcpDeliveries.subscriptionId)).where(and(isNull(publicMcpDeliveries.deliveredAt), isNull(publicMcpDeliveries.failedAt), lte(publicMcpDeliveries.nextAttemptAt, now), isNull(publicMcpSubscriptions.stoppedAt))).orderBy(asc(publicMcpDeliveries.createdAt)).limit(200);
      for (const { delivery, subscription } of due) {
        const secret = await deps.secrets.readValue(subscription.companyId, subscriptionSecretKey(subscription.id));
        if (!secret) {
          await stopSubscription(subscription.id, "its signing secret is gone", now);
          continue;
        }
        const body = JSON.stringify({ ...delivery.event, deliveryId: delivery.id, attempt: delivery.attempts + 1, sentAt: now.toISOString() });
        const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
        let status = 0;
        try {
          status = (await send(subscription.url, { method: "POST", headers: { "content-type": "application/json", "x-flywheel-signature": signature, "x-flywheel-subscription": subscription.id, "x-flywheel-delivery": delivery.id }, body, signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS) })).status;
        } catch {
          status = 0;
        }
        const attempts = delivery.attempts + 1;
        if (status >= 200 && status < 300) {
          await db.update(publicMcpDeliveries).set({ attempts, lastStatus: status, deliveredAt: now }).where(eq(publicMcpDeliveries.id, delivery.id));
          out.delivered += 1;
          continue;
        }
        if (attempts >= DELIVERY_ATTEMPTS) {
          await db.update(publicMcpDeliveries).set({ attempts, lastStatus: status, failedAt: now }).where(eq(publicMcpDeliveries.id, delivery.id));
          await stopSubscription(subscription.id, `${DELIVERY_ATTEMPTS} deliveries to ${new URL(subscription.url).origin} failed`, now);
          out.failed += 1;
          continue;
        }
        await db.update(publicMcpDeliveries).set({ attempts, lastStatus: status, nextAttemptAt: new Date(now.getTime() + (RETRY_DELAYS_MS[attempts - 1] ?? 300_000)) }).where(eq(publicMcpDeliveries.id, delivery.id));
      }
      return out;
    },

    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    // The operator's side
    // ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    async listSubscriptions(companyId: string): Promise<PublicMcpSubscription[]> {
      const rows = await db.select().from(publicMcpSubscriptions).where(eq(publicMcpSubscriptions.companyId, companyId)).orderBy(desc(publicMcpSubscriptions.createdAt)).limit(200);
      return Promise.all(rows.map(subscriptionView));
    },

    async stop(companyId: string, id: string): Promise<PublicMcpSubscription> {
      const [row] = await db.select().from(publicMcpSubscriptions).where(and(eq(publicMcpSubscriptions.companyId, companyId), eq(publicMcpSubscriptions.id, id))).limit(1);
      if (!row) throw new NotFoundError("Subscription not found", { id });
      await stopSubscription(row.id, "stopped by the operator", new Date());
      return subscriptionView((await db.select().from(publicMcpSubscriptions).where(eq(publicMcpSubscriptions.id, id)).limit(1))[0]!);
    },
  };
  return service;
}
export type PublicMcpExtras = ReturnType<typeof createPublicMcpExtras>;
