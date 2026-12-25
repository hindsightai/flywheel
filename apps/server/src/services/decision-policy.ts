import { documents, teams, type Executor, type Tx } from "@hindsightai/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, type ApprovePayload, type RequestMessageDraft } from "@hindsightai/shared";
import { and, eq } from "drizzle-orm";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import { lockTask } from "../repos/tasks";
import { requireAttachable, taskReviewDocuments } from "./attached-documents";
import { pinApprovalSubject } from "./document-review";
import { requireIndependentReviewTask } from "./product-review-scope";

export interface DecisionRequest {
  draft?: RequestMessageDraft | undefined;
  checkpoint?: string | undefined;
  command?: { kind: "review"; summary: string };
  validateScope?: (tx: Executor) => Promise<void>;
}

export async function resolveDecisionOwner(tx: Tx, companyId: string, taskId: string,
  submittingAgentId: string, input: ApprovePayload, hooks: DecisionRequest) {
  let agentId = submittingAgentId;
  if (input.amendment && (!hooks.draft?.threadId || input.effect)) throw new ConflictError("Propose an amendment in the accepted decision's conversation.");
  // Permission and task-document review share a decision owner. Product
  // gates and send-out effects keep their own scoped authorization.
  const taskReview = input.effect?.kind === "complete_task" && hooks.command?.kind === "review" &&
    !input.reviewScope && !!hooks.draft && !hooks.draft.threadId;
  let task = null;
  if (!input.effect || taskReview) {
    // Legacy submissions without a message share the assignment lock with authored sends.
    await lockCompany(tx, companyId);
    task = await lockTask(tx, companyId, taskId);
    if (task?.assigneeKind === "agent" && task.assigneeId && task.assigneeId !== agentId && !task.conversationAgentId) {
      const assignee = await findAgent(tx, companyId, task.assigneeId);
      const author = await findAgent(tx, companyId, agentId);
      const [lead] = author?.teamId && author.teamId === assignee?.teamId ? await tx.select({ id: teams.leadAgentId }).from(teams)
        .where(and(eq(teams.companyId, companyId), eq(teams.id, author.teamId))) : [];
      if (assignee?.status === "active" && author?.status === "active" && assignee.teamId === author.teamId &&
          (lead?.id === author.id || assignee.reportsToAgentId === author.id || (task.createdByKind === "agent" && task.createdById === author.id))) {
        input = { ...input, initiatingAgentId: author.id };
        agentId = assignee.id;
      } else if (hooks.draft && !hooks.checkpoint) {
        throw new ForbiddenError("Only the assignee or its supervisor can submit this task's decision.");
      }
    }
  }

  await hooks.validateScope?.(tx);
  if (!input.effect && input.subject?.kind === "document") {
    await requireIndependentReviewTask(tx, companyId, task);
  }
  if (!input.effect && input.subject?.kind === "document" && input.subject.documentId) {
    const [canonical] = await tx.select({ id: documents.id }).from(documents).where(and(
      eq(documents.companyId, companyId), eq(documents.id, input.subject.documentId),
      eq(documents.ownerKind, "work_product"), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)));
    if (canonical) throw new ConflictError("Use request_review with a product_checkpoint scope and the current revision for this deliverable.");
  }
  return { agentId, input, taskReview };
}

// A named exact document cannot silently become an unversioned request.
// Free-form direction and independently governed product checkpoints stay separate.
export async function pinDecisionMaterial(tx: Tx, companyId: string, taskId: string,
  agentId: string, input: ApprovePayload, hooks: DecisionRequest): Promise<ApprovePayload> {
  if (hooks.command?.kind === "review" && (input.effect?.kind === "complete_task" || input.effect?.kind === "send_out")) {
    const attached = await taskReviewDocuments(tx, companyId, taskId);
    const selectedId = hooks.draft?.revisionId;
    if (!selectedId && attached.length > 1) throw new ValidationError("Choose the attached document to review. Give its current revision ID in draft.revisionId.");
    const selected = selectedId ? attached.find(doc => doc.revisionId === selectedId) : attached[0];
    if (selectedId && !selected) throw new ConflictError("This revision is not current on a document attached to the task.");
    if (selected) {
      await requireAttachable(tx, companyId, [selected.documentId], { kind: "agent", id: agentId });
      input = { ...input, reviewedDocument: selected };
    }
  }
  if (!input.effect && hooks.draft && input.subject?.kind === "document") {
    const source = await pinApprovalSubject(tx, companyId, taskId, input);
    if (!source && input.subject.documentId && input.decisionScope === "exact_material")
      throw new ConflictError("Read the attached document again and submit its current text for approval.");
    if (source) {
      if (!source.attached) throw new ConflictError("Use request_review with a product_checkpoint scope for this deliverable.");
      await requireAttachable(tx, companyId, [source.pin.documentId], { kind: "agent", id: agentId });
      return { ...input, reviewedDocument: source.pin };
    }
  }
  return input;
}
