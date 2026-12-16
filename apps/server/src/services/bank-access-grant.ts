import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { accessRequests, companySecretBindings, companySecrets, newId, requestThreadAttempts, requestThreadMessages, type requestThreads, toolApplications, toolConnections, type Tx } from "@hindsight-os/db";
import { connectorIdentity } from "@hindsight-os/shared";
import type { AccessRequestRow } from "../repos/access-requests";
import { appendRequestAttempt, appendRequestMessage, getOpenRequestAttempt } from "../repos/request-threads";
import { bankSetupHints } from "./bank-setup-hints";
import type { createTeamBanks } from "./team-banks";
import { findCompanyById } from "../repos/companies";
import { blockAccessVerification } from "./access-check-retries";
import { connectorReach } from "./connection-reach";

/** A saved credential grants no access by itself. Offer one scoped decision for a missing binding. */
export type GrantTeamBanks = Pick<ReturnType<typeof createTeamBanks>, "existing">;
export async function missingBankGrant(tx: Tx, thread: typeof requestThreads.$inferSelect, row: AccessRequestRow,
  attemptId: string, dryRun: boolean, teamBanks: GrantTeamBanks): Promise<"offered" | "already_offered" | null> {
  const target = row.target;
  if (row.status !== "pending" || row.identity !== "hindsight" || target?.operation !== "read" || target.requiredAccount ||
    target.scope === "account" || !row.teamId || row.teamId !== thread.teamId || !thread.ownerAgentId || row.handoff?.ready) return null;
  const hint = await bankSetupHints(tx, row.companyId, thread.id, target.resourceId);
  if (!hint?.secretKey || (target.serviceOrigin && target.serviceOrigin !== hint.endpoint)) return null;
  const [secret] = await tx.select({ id: companySecrets.id, version: companySecrets.latestVersion }).from(companySecrets).where(and(eq(companySecrets.companyId, row.companyId),
    eq(companySecrets.scope, "company"), eq(companySecrets.key, hint.secretKey)));
  if (!secret) return null;
  const company = await findCompanyById(tx, row.companyId);
  const installed = company && await teamBanks.existing(company, row.teamId);
  if (installed?.bankId === target.resourceId && installed.serviceOrigin === hint.endpoint) return null;
  // An existing binding stays subject to its normal tool policy. Recreating it would bypass a disabled tool or a revoked grant.
  const bindings = await tx.select({ targetId: companySecretBindings.targetId, kind: companySecretBindings.targetType,
    read: companySecretBindings.resourceRead, config: toolConnections.config, key: toolApplications.key }).from(companySecretBindings)
    .leftJoin(toolConnections, and(eq(companySecretBindings.targetType, "tool_connection"), eq(toolConnections.id, companySecretBindings.targetId)))
    .leftJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(companySecretBindings.companyId, row.companyId), eq(companySecretBindings.key, hint.secretKey), eq(companySecretBindings.scope, "company")));
  const reach = await connectorReach(tx, row.companyId, thread.ownerAgentId);
  if (bindings.some(b => {
    if (b.kind === "agent") return b.targetId === thread.ownerAgentId && b.read?.serviceRef === "hindsight" && b.read.resourceId === target.resourceId && URL.parse(b.read.url)?.origin === hint.endpoint;
    const bank = b.config?.bank as { id?: string } | undefined;
    return !!b.key && b.config?.url === hint.endpoint && bank?.id === target.resourceId && reach.reaches(b.targetId, connectorIdentity(b.key));
  })) return null;
  const grantKey = createHash("sha256").update(JSON.stringify(["bank-read-grant", row.companyId, row.teamId, thread.recipientUserId,
    thread.readCapability, target.resourceId, hint.endpoint, secret.id])).digest("hex");
  // Two requests from the same team can have different source tasks and verifiers.
  if (!dryRun) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${grantKey}, 0))`);
  const fingerprint = `${grantKey}:${secret.version}:${hint.sourceMessageId}`;
  // An open grant uses the current vault key. A past grant decision cannot block an independent new request.
  const [prior] = await tx.select({ id: requestThreadAttempts.id }).from(requestThreadMessages)
    .innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.messageId, requestThreadMessages.id),
      eq(requestThreadAttempts.sourceKind, "access_request"), eq(requestThreadAttempts.status, "open")))
    .innerJoin(accessRequests, and(eq(accessRequests.companyId, row.companyId), sql`${accessRequests.id}::text = ${requestThreadAttempts.sourceId}`,
      eq(accessRequests.status, "pending")))
    .where(and(eq(requestThreadMessages.companyId, row.companyId), sql`${requestThreadMessages.requestFingerprint} like ${grantKey + ":%"}`)).limit(1);
  if (prior) {
    if (!dryRun && row.verificationBlock?.ownerGrantAttemptId !== prior.id) await blockAccessVerification(tx, thread, row, attemptId, "check_incomplete", prior.id);
    return "already_offered";
  }
  if (dryRun) return "offered";
  if (await getOpenRequestAttempt(tx, thread.id)) return null;
  const message = await appendRequestMessage(tx, row.companyId, thread.id, {
    sender: { kind: "system", id: null, role: "System", team: null }, deliveryKey: newId(), requestFingerprint: fingerprint,
    body: `Allow this team to read bank ${target.resourceId} at ${hint.endpoint} using the saved key ${hint.secretKey}?`,
  });
  await appendRequestAttempt(tx, { threadId: thread.id, messageId: message.id, source: { kind: "access_request", id: row.id },
    actions: [{ key: "grant_bank_read", label: "Allow team to read bank", capability: "connections:configure", mode: "source" },
      { key: "decline", label: "Decline", capability: "tools:configure", mode: "source" }] });
  return "offered";
}
