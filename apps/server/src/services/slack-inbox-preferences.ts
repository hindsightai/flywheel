import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  chatEndpoints, chatExternalPrincipals, chatIdentityLinks, newId, slackInboxLinkChallenges,
  slackInboxPreferences, type Database, type Executor,
} from "@hindsight-os/db";
import type { SlackInboxAlertStatus } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import type { ChatChannelsService } from "./chat-channels";
import { SlackApiError } from "./slack";

type Channels = Pick<ChatChannelsService, "openSlackDm" | "postSlackInboxMessage">;
type Destination = { endpointId: string; memberId: string };
const preference = slackInboxPreferences;
const challenge = slackInboxLinkChallenges;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function slackInboxPreferencesService(db: Database, channels: Channels) {
  function personal(companyId: string, userId: string) {
    const owned = and(eq(preference.companyId, companyId), eq(preference.userId, userId));
    const ownChallenge = and(eq(challenge.companyId, companyId), eq(challenge.userId, userId));
    const enabledEndpoint = and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.provider, "slack"),
      eq(chatEndpoints.status, "active"), eq(chatEndpoints.allowDirectMessages, true));
    const locked = <T>(fn: (tx: Executor) => Promise<T>) => db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${companyId + ":" + userId + ":slack-preference"}, 0))`);
      return fn(tx);
    });
    const identities = (tx: Executor) => tx.select({
      endpointId: chatEndpoints.id, memberId: chatExternalPrincipals.externalId,
    }).from(chatIdentityLinks)
      .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatIdentityLinks.endpointId))
      .innerJoin(chatExternalPrincipals, eq(chatExternalPrincipals.id, chatIdentityLinks.principalId))
      .where(and(enabledEndpoint, eq(chatIdentityLinks.companyId, companyId), eq(chatIdentityLinks.userId, userId),
        eq(chatIdentityLinks.status, "linked"), eq(chatExternalPrincipals.companyId, companyId),
        eq(chatExternalPrincipals.provider, "slack"), eq(chatExternalPrincipals.providerAccountId, chatEndpoints.providerAccountId),
        eq(chatExternalPrincipals.kind, "user"), eq(chatExternalPrincipals.isBot, false)));

    async function status(): Promise<SlackInboxAlertStatus> {
      const [[row], endpoints, links, [pending]] = await Promise.all([
        db.select().from(preference).where(owned),
        db.select().from(chatEndpoints).where(enabledEndpoint).orderBy(chatEndpoints.createdAt),
        identities(db),
        db.select().from(challenge).where(ownChallenge),
      ]);
      const linked = links.some((link) => link.endpointId === row?.endpointId && link.memberId === row?.memberId);
      return {
        enabled: !!row?.enabled, endpointId: row?.endpointId ?? null, memberId: row?.memberId ?? null,
        reconnectRequired: !!row?.enabled && (!linked || !!row.lastError || !endpoints.some((e) => e.id === row.endpointId && e.providerAccountId === row.workspaceId)),
        pendingLink: pending?.tokenHash && (Date.now() - pending.createdAt.getTime()) < 600_000 && endpoints.some((e) => e.id === pending.endpointId && e.providerAccountId === pending.workspaceId)
          ? { endpointId: pending.endpointId, memberId: pending.memberId } : null,
        workspaces: endpoints.flatMap((e) => e.providerAccountId ? [{ endpointId: e.id, workspaceId: e.providerAccountId,
          label: e.providerAccountLabel || e.providerAccountId, memberIds: links.filter((l) => l.endpointId === e.id).map((l) => l.memberId) }] : []),
      };
    }
    async function endpoint(tx: Executor, id: string) {
      const [e] = await tx.select().from(chatEndpoints).where(and(enabledEndpoint, eq(chatEndpoints.id, id))).for("share");
      if (!e?.providerAccountId) throw new ConflictError("This Slack workspace is unavailable. Reconnect it in Channels and enable direct messages.");
      return { id: e.id, workspaceId: e.providerAccountId, botId: e.botExternalId };
    }
    async function send(fn: () => Promise<unknown>) {
      try { await fn(); }
      catch (error) {
        if (error instanceof SlackApiError) throw new ConflictError(`Slack could not deliver the direct message (${error.slackCode}). Check the workspace connection.`);
        throw error;
      }
    }
    async function enable(tx: Executor, dest: Destination, testOnly = false) {
      const e = await endpoint(tx, dest.endpointId);
      if (!(await identities(tx)).some((l) => l.endpointId === e.id && l.memberId === dest.memberId)) throw new ForbiddenError("Verify this Slack account first.");
      const [current] = await tx.select().from(preference).where(owned);
      const same = current?.enabled && current.endpointId === e.id && current.workspaceId === e.workspaceId && current.memberId === dest.memberId;
      if (same && !testOnly && !current.lastError) return;
      let dmId = "";
      await send(async () => {
        dmId = await channels.openSlackDm(companyId, e.id, dest.memberId, tx);
        if (!dmId.startsWith("D")) throw new ConflictError("Slack did not return a personal direct message.");
        await channels.postSlackInboxMessage(companyId, e.id, { channel: dmId, text: "Your Hindsight OS inbox alerts are connected to this Slack DM." }, tx);
      });
      const values = { endpointId: e.id, workspaceId: e.workspaceId, memberId: dest.memberId, dmId, enabled: true,
        generation: same ? current.generation : newId(), enabledAt: same ? current.enabledAt : new Date(), lastError: null };
      await tx.insert(preference).values({ companyId, userId, ...values })
        .onConflictDoUpdate({ target: [preference.companyId, preference.userId], set: values });
    }
    return {
      status,
      enable: (dest: Destination) => locked((tx) => enable(tx, dest)),
      test: () => locked(async (tx) => {
        const [current] = await tx.select().from(preference).where(owned);
        if (!current?.enabled) throw new ConflictError("Enable Slack alerts first.");
        const e = await endpoint(tx, current.endpointId);
        if (e.workspaceId !== current.workspaceId) throw new ConflictError("Verify your account in the reconnected Slack workspace.");
        await enable(tx, current, true);
      }),
      disable: () => locked(async (tx) => {
        await tx.update(preference).set({ enabled: false, lastError: null }).where(owned);
        await tx.update(challenge).set({ tokenHash: "" }).where(ownChallenge);
      }),
      beginLink: (dest: Destination) => locked(async (tx) => {
        const e = await endpoint(tx, dest.endpointId);
        if (dest.memberId === e.botId) throw new ValidationError("Enter your personal Slack member ID.");
        const [prior] = await tx.select().from(challenge).where(ownChallenge);
        if (prior && Date.now() - prior.createdAt.getTime() < 60_000) throw new ConflictError("Please wait one minute before requesting another code.");
        const code = randomBytes(8).toString("hex");
        await send(async () => {
          const dmId = await channels.openSlackDm(companyId, e.id, dest.memberId, tx);
          if (!dmId.startsWith("D")) throw new ConflictError("Slack did not return a personal direct message.");
          const values = { ...dest, workspaceId: e.workspaceId, dmId, tokenHash: hash(code), createdAt: new Date() };
          await tx.insert(challenge).values({ companyId, userId, ...values }).onConflictDoUpdate({ target: [challenge.companyId, challenge.userId], set: values });
          await channels.postSlackInboxMessage(companyId, e.id, { channel: dmId, text: `Your Hindsight OS account-link code is ${code}. Enter it in your account settings within ten minutes. If you did not request this code, ignore it.` }, tx);
        });
      }),
      verify: (code: string) => locked(async (tx) => {
        const [proof] = await tx.select().from(challenge).where(and(ownChallenge, eq(challenge.tokenHash, hash(code))));
        if (!proof || Date.now() - proof.createdAt.getTime() >= 600_000) throw new ValidationError("This code is invalid or has expired.");
        const e = await endpoint(tx, proof.endpointId);
        if (e.workspaceId !== proof.workspaceId) throw new ConflictError("The connected workspace changed. Request a new code.");
        const principalKey = { companyId, provider: "slack", providerAccountId: e.workspaceId, externalId: proof.memberId };
        await tx.insert(chatExternalPrincipals).values({ ...principalKey, id: newId() }).onConflictDoNothing();
        const [p] = await tx.select().from(chatExternalPrincipals).where(and(eq(chatExternalPrincipals.companyId, companyId), eq(chatExternalPrincipals.provider, "slack"),
          eq(chatExternalPrincipals.providerAccountId, e.workspaceId), eq(chatExternalPrincipals.externalId, proof.memberId))).for("update");
        if (!p || p.kind !== "user" || p.isBot) throw new ForbiddenError("Select a personal Slack account.");
        const [link] = await tx.select().from(chatIdentityLinks).where(and(eq(chatIdentityLinks.endpointId, e.id), eq(chatIdentityLinks.principalId, p.id))).for("update");
        if (link && (link.status === "revoked" || (link.userId && link.userId !== userId))) throw new ForbiddenError("This account cannot be linked. Contact your workspace administrator.");
        const fields = { userId, status: "linked", confirmedAt: new Date() };
        if (link) await tx.update(chatIdentityLinks).set(fields).where(eq(chatIdentityLinks.id, link.id));
        else await tx.insert(chatIdentityLinks).values({ ...fields, id: newId(), companyId, endpointId: e.id, principalId: p.id });
        await enable(tx, proof);
        await tx.delete(challenge).where(ownChallenge);
      }),
    };
  }
  return { personal };
}
