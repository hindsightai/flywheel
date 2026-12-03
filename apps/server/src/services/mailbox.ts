import type { ConversationList } from "@hindsight-os/shared";
import type { createRequestThreadReads, RequestThreadActor } from "../repos/request-threads";
import type { createMailThreads } from "./mail-threads";
import { can, type Capability, type MemberRole } from "@hindsight-os/shared";
import type { Database } from "@hindsight-os/db";
import { listTeams } from "../repos/teams";
import { listAgents } from "../repos/agents";
import { listFunctions } from "../repos/business-functions";
import type { InboxService } from "./inbox";
import type { WaitingService } from "./waiting";
import type { Inbox, InboxDecision, Mailbox, MailboxRow, WaitingQueue } from "@hindsight-os/shared";

function decisionKey(decision: InboxDecision): string {
  switch (decision.kind) {
    case "question":
      return decision.interaction.id;
    case "promotion":
      return decision.promotion.kind + ":" + decision.promotion.id;
    case "budget_incident":
      return decision.incident.id;
    case "access_request":
      return decision.request.id;
    case "secret_proposal":
      return decision.proposal.id;
  }
}

export function projectMailbox(inbox: Inbox, waiting: WaitingQueue): Mailbox {
  const rows: MailboxRow[] = [];
  const setup = new Map<string, MailboxRow>();
  for (const decision of inbox.decisions) {
    if (
      decision.kind === "access_request" ||
      (decision.kind === "question" && (decision.interaction.payload.blocksTask === false || decision.interaction.payload.optional === true))
    )
      continue;
    const warning = decision.kind === "budget_incident" && decision.incident.thresholdKind === "warn";
    const row: MailboxRow = {
      key: decision.kind + ":" + decisionKey(decision),
      view: warning ? "updates" : "required",
      since: decision.since,
      source: { kind: "decision", decision },
      access: null,
    };
    if (decision.kind === "question" && decision.interaction.payload.setup === true) setup.set(decision.task.id, row);
    rows.push(row);
  }
  for (const decision of inbox.decisions) {
    if (decision.kind !== "access_request") continue;
    const row = setup.get(decision.request.taskId ?? "");
    if (row && !row.access) row.access = decision.request;
    else
      rows.push({
        key: "access_request:" + decision.request.id,
        view: "required",
        since: decision.since,
        source: { kind: "decision", decision },
        access: decision.request,
      });
  }
  for (const item of inbox.items) {
    if (item.reason === "waiting" || item.task.setupOptional) continue;
    rows.push({
      key: "task:" + item.task.id,
      view: "required",
      since: item.waitingSince ?? item.task.updatedAt,
      source: { kind: "task", item },
      access: null,
    });
  }
  for (const group of waiting.groups)
    for (const rule of group.rules)
      rows.push({ key: "rule:" + rule.id, view: "required", since: rule.since, source: { kind: "rule", rule }, access: null });
  rows.sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
  return { rows, needsActionCount: rows.filter((row) => row.view === "required").length };
}

export function createMailboxService(
  db: Database,
  inboxService: InboxService,
  waitingService: WaitingService,
  browsers: { needingSignIn: (id: string) => Promise<Array<{ id: string; connectionId: string; name: string; since: string }>> },
) {
  return async (companyId: string, userId: string, role: MemberRole): Promise<Mailbox> => {
    const [inbox, waiting, teams, agents, functions, logins] = await Promise.all([
      inboxService.listForCompany(companyId, { id: userId }),
      waitingService.list(companyId),
      listTeams(db, companyId),
      listAgents(db, companyId),
      listFunctions(db, companyId),
      browsers.needingSignIn(companyId),
    ]);
    const groups = new Map(waiting.groups.flatMap((group) => group.questions.map((q) => [q.id, group] as const)));
    const agentOf = new Map(agents.map((a) => [a.id, a]));
    const teamOf = new Map(teams.map((t) => [t.id, t]));
    const functionTeam = new Map(functions.map((fn) => [fn.id, fn.teamId]));
    const rows = projectMailbox(inbox, waiting).rows.filter((row) => {
      const src = row.source;
      let teamId: string | null = null,
        agentId: string | null = null;
      let capability: Capability = "decisions:answer";
      if (src.kind === "rule") {
        capability = "approvals:decide";
        agentId = src.rule.agentId;
        row.businessFunctionId = src.rule.businessFunctionId;
        teamId = functionTeam.get(src.rule.businessFunctionId ?? "") ?? null;
      }
      if (src.kind === "task") {
        capability = "tasks:write";
        row.businessFunctionId = src.item.task.businessFunctionId;
        teamId = functionTeam.get(src.item.task.businessFunctionId ?? "") ?? null;
      }
      if (src.kind === "decision") {
        const d = src.decision;
        switch (d.kind) {
          case "question":
            row.businessFunctionId = groups.get(d.interaction.id)?.businessFunctionId ?? null;
            agentId = d.interaction.requestedByAgentId;
            teamId = groups.get(d.interaction.id)?.teamId ?? null;
            break;
          case "budget_incident":
            capability = "budgets:configure";
            if (d.incident.scopeKind === "agent") agentId = d.incident.scopeId;
            break;
          case "secret_proposal":
            capability = "secrets:write";
            agentId = d.proposal.proposedByAgentId;
            break;
          case "promotion":
            capability = "approvals:decide";
            agentId = d.promotion.sourceAgentId;
            break;
          case "access_request":
            row.businessFunctionId = waiting.groups.find((g) => g.signIns.some((ask) => ask.id === d.request.id))?.businessFunctionId ?? null;
            teamId = functionTeam.get(row.businessFunctionId ?? "") ?? null;
            capability = "tools:configure";
            agentId = d.request.requestedBy?.kind === "agent" ? d.request.requestedBy.id : null;
            break;
        }
      }
      if (row.access) capability = "tools:configure";
      const agent = agentOf.get(agentId ?? "");
      const team = teamOf.get(teamId ?? agent?.teamId ?? "");
      row.teamSlug = team?.slug ?? null;
      row.sender = [team?.leadAgentId === agent?.id && agent ? "Team lead" : agent?.title, team?.name].filter(Boolean).join(" · ");
      return can(role, capability);
    });
    const covered = new Set(rows.map((row) => row.access?.connectionId));
    if (can(role, "tools:configure"))
      for (const login of logins)
        if (!covered.has(login.connectionId))
          rows.push({
            key: "login:" + login.id,
            view: "required",
            since: login.since,
            access: null,
            source: { kind: "login", identityId: login.id, name: login.name, connectionId: login.connectionId },
          });
    rows.sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
    const teamNeedsActionCounts: Record<string, number> = {};
    for (const row of rows)
      if (row.teamSlug && row.view === "required") teamNeedsActionCounts[row.teamSlug] = (teamNeedsActionCounts[row.teamSlug] ?? 0) + 1;
    return { teamNeedsActionCounts, rows, needsActionCount: rows.filter((r) => r.view === "required").length };
  };
}

/** Keep private root ownership in the private mail service. */
export function createMailboxConversations(mail: ReturnType<typeof createMailThreads>, requests: ReturnType<typeof createRequestThreadReads>) {
  return {
    async list(actor: RequestThreadActor): Promise<ConversationList> {
      const [privateThreads, requestThreads] = await Promise.all([
        mail.list(actor.companyId, actor.userId), requests.list(actor),
      ]);
      return { items: [
        ...privateThreads.map((item) => ({ ...item, kind: "private" as const })),
        ...requestThreads,
      ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)) };
    },
    async detail(actor: RequestThreadActor, id: string) {
      const request = await requests.detail(actor, id);
      if (request) return request;
      const thread = (await mail.list(actor.companyId, actor.userId)).find((item) => item.id === id);
      if (!thread) return null;
      const messages = await mail.messages(actor.companyId, actor.userId, id);
      return { ...thread, kind: "private" as const, messages };
    },
  };
}
