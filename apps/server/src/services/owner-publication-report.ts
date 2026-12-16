import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { taskActivity, taskComments, tasks, type Tx } from "@hindsight-os/db";
import { isDeepStrictEqual } from "node:util";
import { manualPublicationEvidence, verifiesAfterHandoff, type EvidenceDefinition, type TenancySlot } from "@hindsight-os/shared";
import { mailRecipient } from "../repos/mail-recipient";
import { leadOfFunction } from "../repos/function-of-task";
import { findUserById } from "../repos/users";
import { findCompanyById } from "../repos/companies";
import { ForbiddenError } from "../errors";

/** Older standard receipts predate the recorder setting. Recognize only their declared contract. */
export function leadMayRecordPublication(definition: EvidenceDefinition) {
  if (!verifiesAfterHandoff(definition) || definition.reporter !== "person" || !definition.requireApproval ||
      definition.receipt?.kind !== "publication" || definition.delivery && definition.delivery.operation !== "manual_handoff") return false;
  if (definition.receipt.recordedBy) return definition.receipt.recordedBy === "owner_or_lead";
  const { delivery, receipt, ...contract } = definition;
  const { receipt: standardReceipt, ...standardContract } = manualPublicationEvidence;
  return isDeepStrictEqual(contract, standardContract);
}

/** A native work link can be plain text or Markdown and can accompany external references. */
function referencesWork(text: string, target: URL) {
  for (const [candidate] of text.matchAll(/https?:\/\/[^\s<>"'`\])]+/gi)) {
    const link = candidate.replace(/[.,;!]+$/, "");
    if (!URL.canParse(link)) continue;
    const url = new URL(link);
    if (url.origin === target.origin && url.pathname.replace(/\/$/, "") === target.pathname) return true;
  }
  return false;
}

export async function ownerPublicationReport(tx: Tx, tenancy: TenancySlot, webUrl: string, args: {
  companyId: string; functionId: string; workProductId: string; agentId: string;
  taskId: string; ownerTurnId: string; workLinkTurnId?: string | undefined; handedOverAt: string;
}) {
  const { companyId, agentId, taskId, ownerTurnId } = args;
  const refused = () => new ForbiddenError("Use the owner's current publication report linking this handed-over work in your own conversation.");
  if (await leadOfFunction(tx, companyId, args.functionId) !== agentId) throw refused();
  // Serialize with new owner messages, including corrections or withdrawals.
  const [thread] = await tx.select({ recipient: mailRecipient, title: tasks.title, nativeWorkId: tasks.workProductId }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId), eq(tasks.conversationAgentId, agentId))).for("update");
  if (!thread?.recipient) throw refused();
  const [turn] = await tx.select().from(taskComments).where(and(eq(taskComments.taskId, taskId),
    eq(taskComments.companyId, companyId), eq(taskComments.authorKind, "user")))
    .orderBy(desc(taskComments.createdAt), desc(taskComments.id)).limit(1).for("update");
  if (!turn || turn.id !== ownerTurnId || turn.authorId !== thread.recipient || turn.sourceTrust || turn.editedAt ||
      turn.createdAt.getTime() < Date.parse(args.handedOverAt)) throw refused();
  const company = await findCompanyById(tx, companyId);
  const user = await findUserById(tx, thread.recipient);
  if (!company || !user || user.archivedAt || await tenancy.role(user, company) !== "owner") throw refused();
  const target = new URL(`/c/${company.slug}/work/${args.workProductId}`, webUrl);
  let linkedTurn = turn;
  if (args.workLinkTurnId && args.workLinkTurnId !== turn.id) {
    const [prior] = await tx.select().from(taskComments).where(and(eq(taskComments.id, args.workLinkTurnId),
      eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId), eq(taskComments.authorKind, "user"),
      eq(taskComments.authorId, user.id))).for("update");
    if (!prior || prior.editedAt || prior.sourceTrust || prior.createdAt.getTime() < Date.parse(args.handedOverAt)) throw refused();
    linkedTurn = prior;
  }
  if (thread.nativeWorkId !== args.workProductId && !referencesWork(linkedTurn.body, target)) {
    // The original owner-authored subject is frozen in the creation event. Task titles can be edited later.
    const [opening] = await tx.select({ data: taskActivity.data }).from(taskActivity).where(and(eq(taskActivity.taskId, taskId),
      eq(taskActivity.companyId, companyId), eq(taskActivity.kind, "created"), eq(taskActivity.actorKind, "user"), eq(taskActivity.actorId, user.id)));
    if (opening?.data?.mailSubjectHash !== createHash("sha256").update(thread.title).digest("hex") || !referencesWork(thread.title, target)) throw refused();
  }
  return { ownerId: user.id, reportedAt: turn.createdAt, turnId: turn.id, workLinkTurnId: linkedTurn.id };
}
