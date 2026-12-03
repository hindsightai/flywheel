import { agents, businessFunctions, teams, type Tx } from "@hindsight-os/db";
import type { Capability, MailboxRow, RequestThreadAction } from "@hindsight-os/shared";
import { and, eq } from "drizzle-orm";
import { createRequestThreadWithin, type NewRequestThread } from "../repos/request-threads";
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

/** Converts the authority's typed facts to copy and capabilities for a system-originated notice. */
export function requestNotice(row: MailboxRow): Notice {
  const source = row.source;
  if (source.kind === "task") {
    const { task, reason } = source.item;
    return {
      source: { kind: "task", id: task.id }, taskId: task.id,
      recipientUserId: reason === "assigned_to_you" && task.assignee?.kind === "user" ? task.assignee.id : null,
      subject: task.title, body: reason === "assigned_to_you" ? `${task.identifier} is assigned to you.` : `${task.identifier} is waiting for your review.`,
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
      const details = interaction.payload.detail ?? interaction.payload.prompt;
      const questions = interaction.payload.questions;
      const prompts = Array.isArray(questions) ? questions.map((q) => String(q.prompt ?? "")).filter(Boolean) : [];
      return {
        source: { kind: "interaction", id: interaction.id }, taskId: task.id, agentId: interaction.requestedByAgentId,
        subject: interaction.title, body: [typeof details === "string" ? details : "", ...prompts].filter(Boolean).join("\n\n") || interaction.title,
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

/** Call on the source transaction after checking its live state. Keep any legacy entry until this commits. */
export async function publishSystemRequest(tx: Tx, companyId: string, row: MailboxRow, deliveryKey: string) {
  const notice = requestNotice(row);
  const [team] = row.businessFunctionId ? await tx.select({ id: teams.id, lead: teams.leadAgentId, name: teams.name }).from(teams)
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, teams.id))
    .where(and(eq(businessFunctions.id, row.businessFunctionId), eq(teams.companyId, companyId))) : [];
  let owner = await resolveRequestOwner(tx, companyId, notice.taskId ?? null, notice.agentId ?? null);
  owner ??= await activeRequestOwner(tx, companyId, team?.lead ?? null);
  if (!team && !notice.taskId && !owner) {
    const [chief] = await tx.select({ id: agents.id }).from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.role, "ceo"), eq(agents.status, "active")))
      .orderBy(agents.createdAt, agents.id).limit(1);
    owner = await activeRequestOwner(tx, companyId, chief?.id ?? null);
  }
  const { source, actions, subject, body } = notice;
  return createRequestThreadWithin(tx, {
    companyId, ownerAgentId: owner?.id ?? null, teamId: team?.id ?? owner?.teamId ?? null,
    recipientUserId: notice.recipientUserId ?? null, sourceTaskId: notice.taskId ?? null,
    readCapability: actions[0]?.capability ?? "company:read", subject: subject.slice(0, 200), source,
    message: { sender: { kind: "system", id: null, role: "System", team: team?.name ?? owner?.team ?? null }, body, deliveryKey },
    attempt: { actions: row.view === "updates" ? actions.map((action) => ({ ...action, optional: true })) : actions },
  });
}
