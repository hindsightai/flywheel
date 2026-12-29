import { deliverableTitleSql } from "../repos/work-product-reads";
import {
  workProducts, accessRequests, agentWakeupRequests, browserIdentities, budgetIncidents, companySecretProposals, documents, rules,
  taskActivity, taskComments, taskInteractions, tasks, requestThreadMessages, requestThreads, requestThreadSources, newId, type Database, type Executor, type Tx,
} from "@hindsightai/db";
import { can, ApprovePayload, type InboxDecision, type MailboxRow } from "@hindsightai/shared";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { lockAccessRequest } from "../repos/access-requests";
import { findAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import { lockInteraction, toTaskInteraction } from "../repos/interactions";
import { isRequestFeedbackOpen } from "../repos/request-feedback";
import { needsGenericTaskReview } from "../repos/inbox";
import { mailVisibleTo } from "../repos/mail-recipient";
import { getOpenRequestAttempt, findRequestThreadBySource, type RequestThreadActor } from "../repos/request-threads";
import { findRun } from "../repos/runs";
import { currentDeliverableRevisionOfTask } from "../repos/work-product-reads";
import { findTask, toTask, toTaskSummary } from "../repos/tasks";
import { inboxReason } from "./inbox";
import type { InteractionService } from "./interactions";
import type { createMailboxService } from "./mailbox";
import { planNotice, connectionExplanation, publishSystemRequest, republishSystemNotice, requestNotice } from "./request-thread-notices";
import { resolveRequestOwner } from "./request-thread-authorship";
import { isRuleNoticeLive } from "./rule-holds";
import type { WakeService } from "./wakes";

function accessRow(row: MailboxRow): MailboxRow {
  if (!row.access || row.source.kind !== "decision" || row.source.decision.kind === "access_request") return row;
  const request = row.access;
  return {
    ...row, key: `access_request:${request.id}`,
    source: { kind: "decision", decision: {
      kind: "access_request", sentence: "access_request", since: request.createdAt, params: {},
      request, actions: [request.origins.length ? "sign_in" : "connect", "decline"],
    } },
  };
}

async function liveSystemSource(tx: Tx, actor: RequestThreadActor, row: MailboxRow) {
  const { companyId, userId } = actor;
  const { source } = row;
  if (source.kind === "task") {
    const [task] = await tx.select().from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, source.item.task.id), mailVisibleTo(userId),
        source.item.reason === "awaiting_review" ? needsGenericTaskReview : undefined)).for("update");
    return !!task && inboxReason(toTask(task), userId) === source.item.reason;
  }
  if (source.kind === "login") return (await tx.select({ id: browserIdentities.id }).from(browserIdentities)
    .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.id, source.identityId), eq(browserIdentities.status, "needs_sign_in"), eq(browserIdentities.profileQuarantined, false))).for("update")).length > 0;
  if (source.kind === "rule") {
    const [rule] = await tx.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.id, source.rule.id))).for("update");
    return !!rule && await isRuleNoticeLive(tx, rule);
  }
  if (source.kind === "publication" || source.kind === "harness") return false; // Derived directly from current state.
  const decision = source.decision;
  switch (decision.kind) {
    case "access_request":
      return (await tx.select({ id: accessRequests.id }).from(accessRequests)
        .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, decision.request.id), eq(accessRequests.status, "pending"),
          sql`coalesce(${accessRequests.handoff}->>'ready', 'false') = 'false'`)).for("update")).length > 0;
    case "budget_incident":
      return (await tx.select({ id: budgetIncidents.id }).from(budgetIncidents)
        .where(and(eq(budgetIncidents.companyId, companyId), eq(budgetIncidents.id, decision.incident.id), eq(budgetIncidents.status, "open"))).for("update")).length > 0;
    case "secret_proposal":
      return (await tx.select({ id: companySecretProposals.id }).from(companySecretProposals)
        .where(and(eq(companySecretProposals.companyId, companyId), eq(companySecretProposals.id, decision.proposal.id), eq(companySecretProposals.status, "pending"))).for("update")).length > 0;
    case "promotion": {
      const table = decision.promotion.kind === "comment" ? taskComments : documents;
      return (await tx.select({ id: table.id }).from(table)
        .where(and(eq(table.companyId, companyId), eq(table.id, decision.promotion.id),
          sql`${table.sourceTrust}->>'state' = 'quarantined' and ${table.sourceTrust}->'keptHidden' is null`)).for("update")).length > 0;
    }
    case "question": return false;
  }
}

async function assignments(db: Executor, companyId: string, taskIds: string[]) {
  if (!taskIds.length) return new Map<string, string>();
  const recent = await db.selectDistinctOn([taskActivity.taskId], { taskId: taskActivity.taskId, eventId: taskActivity.id })
    .from(taskActivity).where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.kind, "assigned"), inArray(taskActivity.taskId, taskIds)))
    .orderBy(taskActivity.taskId, desc(taskActivity.createdAt), desc(taskActivity.id));
  return new Map(recent.map(({ taskId, eventId }) => [taskId, eventId]));
}

function assignedTask(row: MailboxRow) {
  return row.source.kind === "task" && row.source.item.reason === "assigned_to_you" ? row.source.item.task.id : null;
}

export function createRequestThreadReconciler(deps: {
  db: Database;
  mailbox: ReturnType<typeof createMailboxService>;
  interactions: Pick<InteractionService, "publishExistingReviewWithin">;
  wakes: Pick<WakeService, "enqueue" | "refusalFor">;
  log: Logger;
}) {
  const { db } = deps;
  const cursors = new Map<string, string>();
  async function optionalRows({ companyId, userId, role }: RequestThreadActor): Promise<MailboxRow[]> {
    if (!can(role, "decisions:answer")) return [];
    const rows = await db.select({ task: tasks, interaction: taskInteractions }).from(taskInteractions)
      .innerJoin(tasks, and(eq(tasks.companyId, companyId), eq(tasks.id, taskInteractions.taskId)))
      .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending"), mailVisibleTo(userId),
        sql`(${taskInteractions.payload}->>'optional' = 'true' or ${taskInteractions.payload}->>'blocksTask' = 'false')`));
    return rows.map(({ task, interaction }): MailboxRow => ({
      key: `question:${interaction.id}`, since: interaction.createdAt.toISOString(), view: "updates", access: null,
      source: { kind: "decision", decision: {
        kind: "question", sentence: "question", actions: ["answer"], params: {}, since: interaction.createdAt.toISOString(),
        interaction: toTaskInteraction(interaction), task: toTaskSummary(task),
      } },
    }));
  }

  async function publishQuestion(tx: Tx, actor: RequestThreadActor, row: MailboxRow, decision: Extract<InboxDecision, { kind: "question" }>, deliveryKey: string) {
    const { companyId, userId } = actor;
    const live = await lockInteraction(tx, companyId, decision.interaction.id);
    if (live?.status !== "pending") return;
    if (row.view === "updates" && !await isRequestFeedbackOpen(tx, companyId, userId, live.id)) return;
    const [task] = await tx.select().from(tasks).where(and(
      eq(tasks.companyId, companyId), eq(tasks.id, live.taskId), mailVisibleTo(userId), ne(tasks.status, "cancelled"),
    )).for("update");
    if (!task) return;
    decision = { ...decision, interaction: toTaskInteraction(live), task: toTaskSummary(task) };
    row = { ...row, source: { kind: "decision", decision } };
    const { interaction } = decision;
    const { effect, revisionId } = interaction.payload as ApprovePayload;
    const owner = await resolveRequestOwner(tx, companyId, task.id, live.requestedByAgentId);
    if (interaction.kind === "approve" && (effect?.kind === "send_out" || (effect?.kind === "complete_task" && (revisionId || task.workProductId)))) {
      // A historical approval remains in its native view if the exact version can no longer be shown.
      const revision = revisionId && await currentDeliverableRevisionOfTask(tx, companyId, effect.taskId, { lock: true });
      if (owner && revision && revision.revisionId === revisionId) {
        const notice = requestNotice(row);
        const [product] = await tx.select({ title: deliverableTitleSql() }).from(workProducts)
          .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, revision.workProductId)));
        const subject = product?.title ? `Review ${product.title}` : "Review this version";
        await deps.interactions.publishExistingReviewWithin(tx, companyId, owner.id, interaction, {
          deliveryKey, subject, body: "Review the attached version and approve it when it is ready.",
        }, { legacyInteractionId: interaction.id }, true);
        return findRequestThreadBySource(tx, companyId, notice.source);
      }
      return;
    }
    return publishSystemRequest(tx, companyId, row, deliveryKey);
  }

  async function queuedAuthoring(tx: Database | Tx, companyId: string) {
    return tx.select({ sourceKey: sql<string>`jsonb_path_query(${agentWakeupRequests.payload}, '$.legacyRequests[*] ? (exists (@.authorAttemptId))')->>'sourceKey'` })
      .from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), ne(agentWakeupRequests.status, "refused"),
        sql`${agentWakeupRequests.payload} ? 'legacyRequests'`));
  }

  async function queueAuthoring(tx: Tx, thread: typeof requestThreads.$inferSelect, row: MailboxRow) {
    const notice = requestNotice(row);
    const source = notice.source;
    const { companyId, sourceTaskId, id } = thread;
    const sourceKey = `${source.kind}:${source.id}`;
    if ((await queuedAuthoring(tx, companyId)).some((row) => row.sourceKey === sourceKey)) return;
    const task = sourceTaskId ? await findTask(tx, companyId, sourceTaskId) : null;
    if (task?.status === "cancelled") return;
    const question = source.kind === "interaction" ? await lockInteraction(tx, companyId, source.id) : null;
    const access = source.kind === "access_request" ? await lockAccessRequest(tx, companyId, source.id) : null;
    if (question && (question.status !== "pending" || question.taskId !== sourceTaskId)) return;
    if (access && (access.status !== "pending" || access.handoff?.ready)) return;
    const requester = question?.requestedByAgentId ?? (access?.requestedByKind === "agent" ? access.requestedById : null);
    if (!requester && !thread.ownerAgentId) return;
    const owner = await resolveRequestOwner(tx, companyId, sourceTaskId, thread.ownerAgentId ?? requester, thread);
    const agent = owner && await findAgent(tx, companyId, owner.id);
    if (!agent || deps.wakes.refusalFor(agent, "question_answered")) return;
    if (agent.id !== thread.ownerAgentId) await tx.update(requestThreads).set({ ownerAgentId: agent.id }).where(eq(requestThreads.id, id));
    const facts = question ? {
      interactionId: question.id, subject: question.title, fromBlock: question.payload.fromBlock === true, payload: question.payload,
    } : access ? {
      requestId: access.id, subject: thread.subject, payload: {
        account: access.shownAs ?? access.account, target: access.target, purpose: access.purpose, origins: access.origins, seenInBrowser: access.seenInBrowser,
      },
    } : { subject: notice.subject, payload: { source: source.kind, context: notice.body, availableActions: notice.actions.map(action => action.label) } };
    const attempt = await getOpenRequestAttempt(tx, id);
    if (attempt?.sourceKind !== source.kind || attempt.sourceId !== source.id) return;
    await deps.wakes.enqueue(tx, {
      companyId, agentId: agent.id,
      taskId: task?.assigneeKind === "agent" && task.assigneeId === agent.id && task.status !== "done" ? task.id : null,
      reason: "question_answered", requestedBy: null, detail: `author-request:${attempt.id}`,
      payload: { legacyRequests: [{ sourceKey, threadId: id, sourceTaskId, authorAttemptId: attempt.id, ...facts }] },
    });
  }

  async function reconcile(actor: RequestThreadActor, limit = 40, notificationSince?: Date) {
    const { companyId, userId, role } = actor;
    const [{ rows }, optional] = await Promise.all([deps.mailbox(companyId, userId, role), optionalRows(actor)]);
    const assigned = await assignments(db, companyId, rows.flatMap((row) => assignedTask(row) ?? []));
    const keys = [...rows, ...optional].filter(row => !notificationSince || Date.parse(row.since) >= notificationSince.getTime()).map((legacy) => {
      const row = accessRow(legacy);
      const alias = row !== legacy ? legacy.key : null;
      const decision = row.source.kind === "decision" ? row.source.decision : null;
      // The notice already carries the proposal for history and notifications. Only skip
      // authorship when the Inbox can render the structured decision itself.
      const proposal = decision?.kind === "question" && decision.interaction.kind === "approve"
        ? ApprovePayload.safeParse(decision.interaction.payload).data : null;
      const structuredGoal = (proposal?.effect?.kind === "change_north_star" && proposal.subject?.kind === "north_star") ||
        (proposal?.effect?.kind === "set_goal" && !!proposal.detail?.trim());
      const authoring = row.source.kind === "task" || row.source.kind === "rule" ||
        decision?.kind === "access_request" || decision?.kind === "promotion" || decision?.kind === "secret_proposal" ||
        (decision?.kind === "question" && !structuredGoal && !(proposal && planNotice(proposal)) && !connectionExplanation(decision.interaction.payload) && (!!decision.interaction.requestedByAgentId || decision.interaction.payload.setup === true));
      const source = requestNotice(row).source;
      const authoringKey = authoring && !notificationSince ? `${source.kind}:${source.id}` : null;
      const taskId = assignedTask(row);
      const episode = taskId ? `${source.id}:${assigned.get(taskId) ?? "initial"}` : null;
      return { row, source, alias, authoringKey, episode };
    });
    if (!keys.length) return rows;
    const norm = ({ kind, id }: { kind: string; id: string }) => `${kind === "question" ? "interaction" : kind}:${id}`;
    const prior = await db.select({ kind: requestThreadSources.sourceKind, id: requestThreadSources.sourceId,
      awaitingAuthor: sql<boolean>`exists (select 1 from ${requestThreads} t where t.id = ${requestThreadSources.threadId} and t.owner_agent_id is not null)
        and not exists (select 1 from ${requestThreadMessages} m where m.thread_id = ${requestThreadSources.threadId} and m.sender->>'kind' <> 'system')`,
    })
      .from(requestThreadSources)
      .where(and(eq(requestThreadSources.companyId, companyId), inArray(requestThreadSources.sourceId, keys.flatMap(({ source, alias, authoringKey, episode }) => [source.id, ...(alias ? [alias] : []), ...(authoringKey ? [authoringKey] : []), ...(episode ? [episode] : [])]))));
    const mapped = new Set(prior.map(norm));
    const systemOnly = new Set(prior.filter(row => row.awaitingAuthor).map(norm));
    const queued = new Set(keys.some(({ authoringKey }) => authoringKey)
      ? (await queuedAuthoring(db, companyId)).map(({ sourceKey }) => sourceKey) : []);
    const pending = keys.filter(({ source, alias, authoringKey, episode }) =>
      !mapped.has(norm(source)) || (alias && !mapped.has(`legacy_alias:${alias}`)) ||
      (source.kind === "login" && mapped.has(`login_resolved:${source.id}`)) ||
      (episode && !mapped.has(`assignment_episode:${episode}`)) ||
      (authoringKey && systemOnly.has(norm(source)) && !queued.has(authoringKey)))
      .sort((a, b) => a.row.key.localeCompare(b.row.key));
    const cursor = cursors.get(companyId);
    const next = cursor ? pending.findIndex(({ row }) => row.key > cursor) : 0;
    const ordered = next > 0 ? [...pending.slice(next), ...pending.slice(0, next)] : pending;
    const batch = ordered.slice(0, limit);
    if (pending.length > limit) cursors.set(companyId, batch.at(-1)!.row.key);
    else cursors.delete(companyId);
    for (const { row, source, alias, authoringKey } of batch) {
      try {
        await retryOnLockConflict(() => db.transaction(async (tx) => {
          if (!await lockCompany(tx, companyId)) return;
          // A lazily materialized notice keeps its original opt-in boundary, including on a web read.
          await tx.execute(sql`select set_config('flywheel.legacy_inbox_since', ${row.since}, true)`);
          let thread = await findRequestThreadBySource(tx, companyId, source);
          const alreadyMapped = !!thread;
          if (!thread) {
            const deliveryKey = newId();
            if (row.source.kind === "decision" && row.source.decision.kind === "question") {
              thread = await publishQuestion(tx, actor, row, row.source.decision, deliveryKey);
            } else if (await liveSystemSource(tx, actor, row)) {
              const [ask] = source.kind === "access_request" ? await tx.select({ runId: accessRequests.sourceRunId }).from(accessRequests)
                .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, source.id))) : [];
              const sourceTaskId = ask?.runId ? (await findRun(tx, companyId, ask.runId))?.taskId : null;
              if (sourceTaskId && (await findTask(tx, companyId, sourceTaskId))?.status === "cancelled") return;
              thread = await publishSystemRequest(tx, companyId, row, deliveryKey, sourceTaskId);
            }
          }
          if (thread && source.kind === "login" && alreadyMapped && await liveSystemSource(tx, actor, row)) {
            const [resolved] = await tx.delete(requestThreadSources).where(and(
              eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, "login_resolved"), eq(requestThreadSources.sourceId, source.id),
            )).returning();
            if (resolved) await republishSystemNotice(tx, thread, row);
          }
          const assignedId = assignedTask(row);
          if (thread && assignedId && await liveSystemSource(tx, actor, row)) {
            const latest = (await assignments(tx, companyId, [assignedId])).get(assignedId) ?? "initial";
            const episodeId = `${source.id}:${latest}`;
            const [earlier] = await tx.select({ id: requestThreadSources.sourceId }).from(requestThreadSources).where(and(
              eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.threadId, thread.id), eq(requestThreadSources.sourceKind, "assignment_episode"),
            )).limit(1);
            const [episode] = await tx.insert(requestThreadSources)
              .values({ companyId, threadId: thread.id, sourceKind: "assignment_episode", sourceId: episodeId }).onConflictDoNothing().returning();
            if (earlier && episode) await republishSystemNotice(tx, thread, row);
          }
          if (thread && authoringKey) {
            const marker = { kind: "legacy_authoring", id: authoringKey };
            if (!alreadyMapped || systemOnly.has(norm(source))) await tx.insert(requestThreadSources)
              .values({ companyId, threadId: thread.id, sourceKind: marker.kind, sourceId: marker.id }).onConflictDoNothing();
            if (!alreadyMapped || await findRequestThreadBySource(tx, companyId, marker)) await queueAuthoring(tx, thread, row);
          }
          if (thread && alias && row.access?.taskId && thread.sourceTaskId === row.access.taskId) {
            const question = await lockInteraction(tx, companyId, alias.slice("question:".length));
            if (question?.status === "pending" && question.taskId === thread.sourceTaskId && question.payload.setup === true) {
              await tx.insert(requestThreadSources).values({ companyId, threadId: thread.id, sourceKind: "legacy_alias", sourceId: alias }).onConflictDoNothing();
            }
          }
        }));
      } catch (error) {
        if (!(error instanceof ConflictError || error instanceof NotFoundError || error instanceof ValidationError)) throw error;
        deps.log.debug("Legacy request still uses its source controls", { companyId, sourceKind: source.kind, sourceId: source.id, error: error.message });
      }
    }
    return rows;
  }

  return { reconcile };
}
