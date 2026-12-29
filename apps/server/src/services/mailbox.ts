import { credentialRequests } from "./harness-access";
import { deliverableTitleSql } from "../repos/work-product-reads";
import type { ConversationList } from "@hindsightai/shared";
import type { createRequestThreadReads, RequestThreadActor } from "../repos/request-threads";
import type { createMailThreads } from "./mail-threads";
import { can, isOptionalInteraction, type Capability, type MemberRole } from "@hindsightai/shared";
import { workOutcomeSql } from "../repos/work-outcomes";
import { accessRequests, businessFunctions, runs, tasks, teams, workProducts, type Database } from "@hindsightai/db";
import { and, eq, sql } from "drizzle-orm";
import { mailVisibleTo } from "../repos/mail-recipient";
import { listTeams } from "../repos/teams";
import { listAgents } from "../repos/agents";
import { listFunctions } from "../repos/business-functions";
import type { InboxService } from "./inbox";
import type { WaitingService } from "./waiting";
import type { Inbox, InboxDecision, Mailbox, MailboxRow, WaitingQueue } from "@hindsightai/shared";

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

export function projectMailbox(inbox: Inbox, waiting: WaitingQueue, verifying: Set<string> = new Set(), linkedAccessTasks: Set<string> = new Set()): Mailbox {
  const accessTasks = new Set(inbox.decisions.flatMap((decision) => decision.kind === "access_request" && decision.request.taskId ? [decision.request.taskId] : []));
  const hasAccess = (taskId: string) => accessTasks.has(taskId) || linkedAccessTasks.has(taskId);
  const rows: MailboxRow[] = [];
  const setup = new Map<string, MailboxRow>();
  for (const decision of inbox.decisions) {
    if (
      decision.kind === "access_request" ||
      (decision.kind === "question" && isOptionalInteraction(decision.interaction.payload))
    )
      continue;
    if (decision.kind === "question" && decision.interaction.payload.setup === true && verifying.has(decision.task.id)) continue;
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
    const code = item.task.blockedReason?.code;
    if (hasAccess(item.task.id) && (code === "agent_blocked" || code === "auth_required" || code === "question_pending")) continue;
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
  browsers: { needingSignIn: (id: string, userId: string) => Promise<Array<{ id: string; connectionId: string; name: string; since: string; teamId?: string | null; taskId?: string | null }>> },
) {
  return async (companyId: string, userId: string, role: MemberRole): Promise<Mailbox> => {
    const [inbox, waiting, teams, agents, functions, logins, linkedAccess] = await Promise.all([
      inboxService.listForCompany(companyId, { id: userId }),
      waitingService.list(companyId),
      listTeams(db, companyId),
      listAgents(db, companyId),
      listFunctions(db, companyId),
      browsers.needingSignIn(companyId, userId),
      db.select({ taskId: sql<string | null>`coalesce(${accessRequests.taskId}, ${runs.taskId})`, id: accessRequests.id, teamId: accessRequests.teamId, ready: sql<boolean>`coalesce(${accessRequests.handoff}->>'ready', 'false') = 'true'`, connectionId: sql<string | null>`coalesce(${accessRequests.handoff}->>'connectionId', ${accessRequests.connectionId}::text)` })
        .from(accessRequests).leftJoin(runs, and(eq(runs.companyId, companyId), eq(runs.id, accessRequests.sourceRunId)))
        .leftJoin(tasks, and(eq(tasks.companyId, companyId), sql`${tasks.id} = coalesce(${accessRequests.taskId}, ${runs.taskId})`))
        .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending"), mailVisibleTo(userId))),
    ]);
    const groups = new Map(waiting.groups.flatMap((group) => group.questions.map((q) => [q.id, group] as const)));
    const agentOf = new Map(agents.map((a) => [a.id, a]));
    const teamOf = new Map(teams.map((t) => [t.id, t]));
    const functionTeam = new Map(functions.map((fn) => [fn.id, fn.teamId]));
    const visibleAccess = new Set(inbox.decisions.flatMap((d) => d.kind === "access_request" ? [d.request.id] : []));
    const verifying = linkedAccess.filter(({ ready }) => ready);
    const rows = projectMailbox(inbox, waiting,
      new Set(verifying.flatMap(({ taskId }) => taskId ? [taskId] : [])),
      new Set(linkedAccess.flatMap(({ id, taskId, ready }) => taskId && (ready || visibleAccess.has(id)) ? [taskId] : [])),
    ).rows.filter((row) => {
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
    const visibleAsks = new Set(rows.flatMap(row => row.access ? [row.access.id] : []));
    const covered = new Set(linkedAccess.filter(row => row.ready || visibleAsks.has(row.id)).map(row => `${row.connectionId}:${row.teamId}`));
    if (can(role, "tools:configure"))
      for (const login of logins)
        if (!covered.has(`${login.connectionId}:${login.teamId ?? null}`))
          rows.push({
            key: "login:" + login.id,
            view: "required",
            since: login.since,
            access: null,
            teamSlug: teamOf.get(login.teamId ?? "")?.slug ?? null,
            source: { kind: "login", identityId: login.id, name: login.name, connectionId: login.connectionId, ...(login.taskId ? { taskId: login.taskId } : {}) },
          });
    rows.sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
    const teamNeedsActionCounts: Record<string, number> = {};
    for (const row of rows)
      if (row.teamSlug && row.view === "required") teamNeedsActionCounts[row.teamSlug] = (teamNeedsActionCounts[row.teamSlug] ?? 0) + 1;
    return { teamNeedsActionCounts, rows, needsActionCount: rows.filter((r) => r.view === "required").length };
  };
}

function sourceAliases(
  sources: Awaited<ReturnType<ReturnType<typeof createRequestThreadReads>["sources"]>>,
  legacy: MailboxRow[],
  threads: Awaited<ReturnType<ReturnType<typeof createRequestThreadReads>["list"]>>,
) {
  const aliases: Record<string, string> = {};
  const preferredAliases: Record<string, string> = {};
  for (const { threadId, sourceKind, sourceId } of sources) {
    if (sourceKind === "interaction") {
      aliases[`question:${sourceId}`] = threadId;
      aliases[sourceId] = threadId;
    } else if (sourceKind === "legacy_alias") {
      preferredAliases[sourceId] = threadId;
      if (sourceId.startsWith("question:")) preferredAliases[sourceId.slice("question:".length)] = threadId;
    } else if (sourceKind === "task") {
      const key = `task:${sourceId.split(":")[0]}`;
      if (sourceId.includes(":")) preferredAliases[key] ??= threadId;
      else aliases[key] = threadId;
    } else if (!["agent_message", "legacy_authoring", "login_resolved", "assignment_episode", "verified_access_alias"].includes(sourceKind)) {
      aliases[`${sourceKind}:${sourceId}`] = threadId;
      aliases[sourceId.split(":").at(-1)!] = threadId;
    }
  }
  for (const row of legacy) {
    const access = row.access && aliases[`access_request:${row.access.id}`];
    if (access) aliases[row.key] = access;
  }
  const actionable = new Set(threads.filter((thread) => thread.needsAction).map((thread) => thread.id));
  for (const [key, id] of Object.entries(preferredAliases)) {
    if (!aliases[key] || !actionable.has(aliases[key])) aliases[key] = id;
  }
  return aliases;
}

/** Source rows remain available to render specialized controls. Counts follow the active request. */
export function createMailboxCounts(
  db: Database,
  mailbox: ReturnType<typeof createMailboxService>,
  requests: ReturnType<typeof createRequestThreadReads>,
): ReturnType<typeof createMailboxService> {
  return async (companyId, userId, role) => {
    const actor = { companyId, userId, role };
    // A manual delivery remains an owner action after the approval thread closes.
    // Project it here, outside request reconciliation, so no agent is woken or approval reopened.
    const [legacy, threads, sources, credentials, publications] = await Promise.all([
      mailbox(companyId, userId, role), requests.list(actor), requests.sources(actor),
      role === "owner" ? credentialRequests(db, companyId) : [],
      role === "owner" ? db.select({
        id: workProducts.id, title: deliverableTitleSql(), revisionId: workProducts.approvedRevisionId, businessFunctionId: workProducts.businessFunctionId,
        teamSlug: teams.slug, sender: teams.name, since: workProducts.sentOutAt, updated: workProducts.updatedAt,
      }).from(workProducts)
        .innerJoin(businessFunctions, and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, workProducts.businessFunctionId)))
        .innerJoin(teams, and(eq(teams.companyId, companyId), eq(teams.id, businessFunctions.teamId)))
        .where(and(eq(workProducts.companyId, companyId), sql`${workProducts.approvedRevisionId} is not null`,
          sql`${workProducts.stopReason} is null`, sql`(${workOutcomeSql()}->>'canConfirmPublication')::boolean`))
        : [],
    ]);
    const rows: MailboxRow[] = [...credentials, ...legacy.rows, ...publications.map(item => ({
      key: "publication:" + item.id, teamSlug: item.teamSlug, sender: item.sender, businessFunctionId: item.businessFunctionId,
      since: (item.since ?? item.updated).toISOString(), view: "required" as const, access: null,
      source: { kind: "publication" as const, workProductId: item.id, title: item.title, revisionId: item.revisionId! },
    }))];
    const aliases = sourceAliases(sources, legacy.rows, threads);
    const byId = new Map(threads.map((thread) => [thread.id, thread]));
    const represented = new Set<string>();
    const actions = new Map<string, string | null>();
    for (const row of rows) {
      const owner = byId.get(aliases[row.key] ?? "");
      if (owner) represented.add(owner.id);
      if (owner?.needsAction) actions.set(owner.privateHomeId ?? owner.id, owner.teamSlug ?? row.teamSlug ?? null);
      else if (!owner && row.view === "required") actions.set(row.key, row.teamSlug ?? null);
    }
    const taskNotices = new Set(sources.filter((s) => s.sourceKind === "task").map((s) => s.threadId));
    for (const thread of threads) {
      if (thread.needsAction && !represented.has(thread.id) && !taskNotices.has(thread.id)) actions.set(thread.privateHomeId ?? thread.id, thread.teamSlug);
    }
    const teamNeedsActionCounts: Record<string, number> = {};
    for (const team of actions.values()) if (team) teamNeedsActionCounts[team] = (teamNeedsActionCounts[team] ?? 0) + 1;
    for (const row of credentials) if (row.source.kind === "harness") {
      for (const slug of row.source.teams) teamNeedsActionCounts[slug] = (teamNeedsActionCounts[slug] ?? 0) + 1;
    }
    return { ...legacy, rows, needsActionCount: actions.size, teamNeedsActionCounts };
  };
}

/** Keep private root ownership in the private mail service. */
export function createMailboxConversations(
  mail: ReturnType<typeof createMailThreads>,
  requests: ReturnType<typeof createRequestThreadReads>,
  reconcile?: (actor: RequestThreadActor) => Promise<MailboxRow[]>,
) {
  return {
    async list(actor: RequestThreadActor): Promise<ConversationList> {
      const legacy = await reconcile?.(actor) ?? [];
      const [privateThreads, requestThreads, sources] = await Promise.all([
        mail.list(actor.companyId, actor.userId), requests.list(actor), requests.sources(actor),
      ]);
      const aliases = sourceAliases(sources, legacy, requestThreads);
      const byId = new Map(requestThreads.map(thread => [thread.id, thread]));
      const duplicateOf = new Map<string, string>();
      for (const source of sources) {
        if (source.sourceKind !== "verified_access_alias" || !byId.has(source.threadId)) continue;
        const [id, settledAt] = source.sourceId.split(":");
        const duplicate = id && byId.get(id);
        if (duplicate && duplicate.id !== source.threadId && !duplicate.needsAction && Date.parse(duplicate.updatedAt) <= Number(settledAt)) {
          duplicateOf.set(duplicate.id, source.threadId);
        }
      }
      function canonical(id: string) {
        const seen = new Set<string>();
        while (duplicateOf.has(id) && !seen.has(id)) {
          seen.add(id);
          id = duplicateOf.get(id)!;
        }
        return id;
      }
      const listed = requestThreads.filter(thread => !duplicateOf.has(thread.id));
      const privateIds = new Set(privateThreads.map(item => item.id));
      const linked = new Map(listed.flatMap(item => item.privateHomeId && privateIds.has(item.privateHomeId) ? [[item.id, item.privateHomeId] as const] : []));
      for (const id of duplicateOf.keys()) aliases[id] = canonical(id);
      for (const [key, target] of Object.entries(aliases)) aliases[key] = linked.get(canonical(target)) ?? canonical(target);
      for (const [child, home] of linked) aliases[child] = home;
      return { ...(Object.keys(aliases).length ? { aliases } : {}), items: [
        ...privateThreads.map(item => {
          const decisions = listed.filter(request => linked.get(request.id) === item.id);
          const latest = decisions.find(request => request.updatedAt > item.updatedAt);
          return { ...item, kind: "private" as const, ...(decisions.length ? { decisions } : {}),
            updatedAt: latest?.updatedAt ?? item.updatedAt, preview: latest?.preview ?? item.preview,
            unread: item.unread || decisions.some(request => request.unread) };
        }),
        ...listed.filter(item => !linked.has(item.id)),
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
