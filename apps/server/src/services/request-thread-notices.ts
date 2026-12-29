import { agents, artifacts, businessFunctions, newId, requestThreads, rules, tasks, teams, type Tx } from "@hindsightai/db";
import { reviewDestination, detailBeforeRule, ApprovePayload, ApprovalSubject, FeedbackContext, type Capability, type DeliveryScope, type MailboxRow, type RequestThreadAction } from "@hindsightai/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ConflictError } from "../errors";
import { mailRecipient } from "../repos/mail-recipient";
import { appendRequestAttempt, appendRequestMessage, closeRequestAttemptForSource, createRequestThreadWithin, type NewRequestThread } from "../repos/request-threads";
import { assertRequestFilesWithin, fileIdsOfRequest } from "./request-files";
import { activeRequestOwner, accessRequestActions, interactionRequestActions, resolveRequestOwner } from "./request-thread-authorship";

type Notice = {
  source: NewRequestThread["source"];
  subject: string;
  body: string;
  taskId?: string | null;
  agentId?: string | null;
  recipientUserId?: string | null;
  actions: RequestThreadAction[];
};

const native = (key: string, label: string, capability: Capability): RequestThreadAction => ({ key, label, capability, mode: "source" });

/** Optional tool suggestions already contain the agent's own explanation. */
export function connectionExplanation(payload: Record<string, unknown>): string | null {
  if (payload.setup !== true || payload.optional !== true || typeof payload.why !== "string" || !payload.why.trim()) return null;
  const cost = typeof payload.cost === "string" ? payload.cost.trim() : "";
  return [...new Set([payload.why.trim(), cost].filter(Boolean))].join("\n\n");
}

/** Use the exact terms of a complete plan. Older requests without them still need an author. */
export function planNotice(payload: ApprovePayload, summary?: string | null): string | null {
  const { subject, effect } = payload;
  if (effect?.kind !== "accept_plan" || subject?.kind !== "plan" || !subject.body.trim() ||
      subject.documentId !== effect.documentId || subject.businessFunctionId !== effect.businessFunctionId) return null;
  const hires = (subject.hires ?? []).map(h => h.name || h.role);
  return [summary, planDecisionText(hires, effect.deliveryScopes ?? [])].filter(Boolean).join("\n\n");
}

/** The author sees the same handoff and hiring question that follows the proposal in Inbox. */
export function planDecisionText(hires: string[], scopes: readonly DeliveryScope[]): string {
  const delivery = scopes.map(scope => {
    if (scope.operation === "manual_handoff") {
      const destination = reviewDestination(scope);
      return [destination ? `You’ll deliver the work to ${destination}.` : "You’ll share the work yourself until a destination is set.", scope.blocker].filter(Boolean).join(" ");
    }
    const action = scope.operation === "upload_draft" ? "uploading a draft" : "publishing the approved revision";
    return [`I’ll ask separately before ${action} to ${scope.destination} (${scope.account}).`, scope.blocker].filter(Boolean).join(" ");
  });
  const decision = hires.length
    ? `Can I add ${new Intl.ListFormat("en").format(hires)} to the team and get started?`
    : "Can I get started on this plan?";
  return [...new Set(delivery), decision].filter(Boolean).join(" ");
}

/** Converts the authority's typed facts to copy and capabilities for a system-originated notice. */
export function requestNotice(row: MailboxRow): Notice {
  const source = row.source;
  if (source.kind === "publication" || source.kind === "harness") throw new Error("Derived mailbox rows have no authored notice");
  if (source.kind === "task") {
    const { task, reason } = source.item;
    return {
      source: { kind: "task", id: reason === "assigned_to_you" && task.assignee?.kind === "user" ? `${task.id}:${task.assignee.id}` : task.id }, taskId: task.id,
      recipientUserId: reason === "assigned_to_you" && task.assignee?.kind === "user" ? task.assignee.id : null,
      subject: task.title, body: reason === "assigned_to_you" ? `${task.identifier} is assigned to you.`
        : reason === "awaiting_review" ? `${task.identifier} is waiting for your review.` : `${task.identifier} needs your attention.`,
      actions: [native("open_task", "Open task", "tasks:write")],
    };
  }
  if (source.kind === "login") return {
    source: { kind: "login", id: source.identityId }, subject: `Sign in to ${source.name}`,
    body: `The saved login for ${source.name} needs to be refreshed.`, actions: [native("sign_in", "Sign in", "tools:configure")],
  };
  if (source.kind === "rule") {
    const { rule } = source;
    return {
      source: { kind: "rule", id: rule.id }, agentId: rule.agentId,
      subject: rule.reason ? "Review a proposed rule" : "Review a change to a rule",
      body: [rule.text, rule.reason].filter(Boolean).join("\n\n"),
      actions: [native("review_rule", "Review rule", "approvals:decide")],
    };
  }
  const d = source.decision;
  switch (d.kind) {
    case "question": {
      const { interaction, task } = d;
      const course = FeedbackContext.safeParse(interaction.payload.feedback).data?.currentCourse;
      const details = interaction.payload.detail ?? interaction.payload.prompt;
      const proposal = ApprovalSubject.safeParse(interaction.payload.subject).data;
      const northStar = proposal?.kind === "north_star" ? proposal.proposed : null;
      const approval = interaction.kind === "approve" ? ApprovePayload.safeParse(interaction.payload).data : null;
      const questions = interaction.payload.questions;
      const prompts = Array.isArray(questions) ? questions.map((q) => String(q.prompt ?? "")).filter(Boolean) : [];
      return {
        source: { kind: "interaction", id: interaction.id }, taskId: task.id, agentId: interaction.requestedByAgentId,
        subject: interaction.title, body: (approval?.effect?.kind === "set_goal" ? detailBeforeRule(approval.detail) : approval && planNotice(approval)) ?? connectionExplanation(interaction.payload) ?? ([...new Set([course, northStar?.statement, northStar?.body, northStar?.measures.map(measure => measure.name).join(", "), !northStar && typeof details === "string" ? details : "", ...prompts].filter(Boolean))].join("\n\n") || interaction.title),
        actions: interactionRequestActions(interaction),
      };
    }
    case "access_request":
      return {
        source: { kind: "access_request", id: d.request.id }, taskId: d.request.taskId,
        agentId: d.request.requestedBy?.kind === "agent" ? d.request.requestedBy.id : null,
        subject: `Connect ${d.request.account}`, body: [d.request.purpose, d.request.seenInBrowser].filter(Boolean).join("\n\n"),
        actions: accessRequestActions(d.request),
      };
    case "budget_incident":
      return {
        source: { kind: "budget_incident", id: d.incident.id }, agentId: d.incident.scopeKind === "agent" ? d.incident.scopeId : null,
        subject: `Review the budget for ${d.incident.scopeName}`,
        body: `${d.incident.scopeName} reached its ${d.incident.windowKind} budget threshold.`,
        actions: [native("resolve_budget", "Review budget", "budgets:configure")],
      };
    case "promotion":
      return {
        source: { kind: "promotion", id: `${d.promotion.kind}:${d.promotion.id}` }, taskId: d.task?.id ?? null,
        agentId: d.promotion.sourceAgentId, subject: `Review ${d.promotion.title}`,
        body: `Review “${d.promotion.title}” to decide whether the team should publish it.`,
        actions: [native("review_promotion", "Review publication", "approvals:decide")],
      };
    case "secret_proposal":
      return {
        source: { kind: "secret_proposal", id: d.proposal.id }, agentId: d.proposal.proposedByAgentId, taskId: d.proposal.taskId,
        subject: `Provide the ${d.proposal.name} credential`, body: d.proposal.justification,
        actions: [native("provide_secret", "Provide credential", "secrets:write"), native("decline", "Decline", "secrets:write")],
      };
  }
}

/** An authoritative new episode can reuse the thread without reviving its previous attempt. */
export async function republishSystemNotice(tx: Tx, thread: typeof requestThreads.$inferSelect, row: MailboxRow) {
  return replaceSystemAttempt(tx, thread, requestNotice(row));
}

export async function replaceSystemAttempt(tx: Tx, thread: typeof requestThreads.$inferSelect,
  { source, subject, body, actions }: Notice) {
  const { id: threadId, companyId, teamId } = thread;
  const [team] = teamId ? await tx.select({ name: teams.name }).from(teams)
    .where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))) : [];
  await closeRequestAttemptForSource(tx, companyId, source, "superseded", "replaced");
  const message = await appendRequestMessage(tx, companyId, threadId, {
    deliveryKey: newId(), sender: { kind: "system", id: null, role: "System", team: team?.name ?? null }, body,
  });
  const title = subject.slice(0, 200);
  if (thread.subject !== title) await tx.update(requestThreads).set({ subject: title }).where(eq(requestThreads.id, threadId));
  await appendRequestAttempt(tx, { threadId, messageId: message.id, source, actions });
}

/** Call on the source transaction after checking its live state. Keep any legacy entry until this commits. */
export async function publishSystemRequest(tx: Tx, companyId: string, row: MailboxRow, deliveryKey: string, sourceTaskId?: string | null) {
  const notice = requestNotice(row);
  const taskId = notice.taskId ?? sourceTaskId ?? (row.source.kind === "rule" ? (await tx.select({ taskId: rules.proposedOnTaskId }).from(rules)
    .where(and(eq(rules.companyId, companyId), eq(rules.id, notice.source.id))))[0]?.taskId : null) ?? null;
  const [task] = taskId ? await tx.select({
    recipient: mailRecipient,
    privateAgentId: tasks.conversationAgentId,
    teamId: sql<string | null>`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`,
  }).from(tasks)
    .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .leftJoin(agents, and(eq(tasks.assigneeKind, "agent"), eq(agents.id, tasks.assigneeId)))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))) : [];
  const recipientUserId = task?.recipient ?? notice.recipientUserId ?? null;
  const [team] = row.businessFunctionId ? await tx.select({ id: teams.id, lead: teams.leadAgentId, name: teams.name }).from(teams)
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, teams.id))
    .where(and(eq(businessFunctions.id, row.businessFunctionId), eq(teams.companyId, companyId))) : [];
  const teamId = task?.teamId ?? team?.id ?? null;
  const requestedBy = task?.privateAgentId ?? notice.agentId ?? null;
  const preferred = await activeRequestOwner(tx, companyId, requestedBy);
  if (teamId && preferred && preferred.teamId !== teamId) {
    // The native request still knows the actual asker. Keep it reachable when a thread cannot safely own that task.
    throw new ConflictError("The requester and source task have different teams");
  }
  let owner = preferred ?? await resolveRequestOwner(tx, companyId, taskId, requestedBy, { teamId, recipientUserId });
  if (!recipientUserId && (!teamId || teamId === team?.id)) owner ??= await activeRequestOwner(tx, companyId, team?.lead ?? null);
  if (!team && !taskId && !owner) {
    const [chief] = await tx.select({ id: agents.id }).from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.role, "ceo"), eq(agents.status, "active")))
      .orderBy(agents.createdAt, agents.id).limit(1);
    owner = await activeRequestOwner(tx, companyId, chief?.id ?? null);
  }
  const { source, actions, subject, body } = notice;
  const interaction = row.source.kind === "decision" && row.source.decision.kind === "question" ? row.source.decision.interaction : null;
  const ids = interaction ? fileIdsOfRequest(interaction.payload) : [];
  if (ids.length && interaction?.requestedByAgentId && taskId) {
    await assertRequestFilesWithin(tx, companyId, taskId, interaction.requestedByAgentId, interaction.payload);
  }
  const files = ids.length && interaction?.requestedByAgentId ? await tx.select({ id: artifacts.assetId }).from(artifacts)
    .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.id, ids))) : [];
  return createRequestThreadWithin(tx, {
    companyId, ownerAgentId: owner?.id ?? null, teamId: teamId ?? owner?.teamId ?? null,
    recipientUserId, sourceTaskId: taskId,
    readCapability: actions[0]?.capability ?? "company:read", subject: subject.slice(0, 200), source,
    message: { sender: { kind: "system", id: null, role: "System", team: team?.name ?? owner?.team ?? null }, body, deliveryKey, attachments: files.flatMap(({ id }) => id ?? []) },
    attempt: { actions: row.view === "updates" ? actions.map((action) => ({ ...action, optional: true })) : actions },
  });
}
