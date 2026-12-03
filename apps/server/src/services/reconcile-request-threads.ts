import {
  accessRequests, agentWakeupRequests, browserIdentities, budgetIncidents, companySecretProposals, documents, rules,
  taskComments, taskInteractions, tasks, requestThreads, requestThreadSources, newId, type Database, type Tx,
} from "@hindsight-os/db";
import { can, type ApprovePayload, type InboxDecision, type MailboxRow } from "@hindsight-os/shared";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { lockAccessRequest } from "../repos/access-requests";
import { findAgent } from "../repos/agents";
import { lockCompany } from "../repos/companies";
import { lockInteraction, toTaskInteraction } from "../repos/interactions";
import { isRequestFeedbackOpen } from "../repos/request-feedback";
import { mailVisibleTo } from "../repos/mail-recipient";
import { findRequestThreadBySource, type RequestThreadActor } from "../repos/request-threads";
import { findRun } from "../repos/runs";
import { currentDeliverableRevisionOfTask } from "../repos/work-product-reads";
import { findTask, toTask, toTaskSummary } from "../repos/tasks";
import { inboxReason } from "./inbox";
import type { InteractionService } from "./interactions";
import type { createMailboxService } from "./mailbox";
import { publishSystemRequest, requestNotice } from "./request-thread-notices";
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
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, source.item.task.id), mailVisibleTo(userId))).for("update");
    return !!task && inboxReason(toTask(task), userId) === source.item.reason;
  }
  if (source.kind === "login") return (await tx.select({ id: browserIdentities.id }).from(browserIdentities)
    .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.id, source.identityId), eq(browserIdentities.status, "needs_sign_in"))).for("update")).length > 0;
  if (source.kind === "rule") {
    const [rule] = await tx.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.id, source.rule.id))).for("update");
    return !!rule && await isRuleNoticeLive(tx, rule);
  }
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
        await deps.interactions.publishExistingReviewWithin(tx, companyId, owner.id, interaction, {
          deliveryKey, subject: notice.subject, body: notice.body,
        }, { legacyInteractionId: interaction.id }, true);
        return findRequestThreadBySource(tx, companyId, notice.source);
      }
      return;
    }
    return publishSystemRequest(tx, companyId, row, deliveryKey);
  }

  async function queuedAuthoring(tx: Database | Tx, companyId: string) {
    return tx.select({ sourceKey: sql<string>`jsonb_array_elements(${agentWakeupRequests.payload}->'legacyRequests')->>'sourceKey'` })
      .from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), ne(agentWakeupRequests.status, "refused"),
        sql`${agentWakeupRequests.payload} ? 'legacyRequests'`));
  }

  async function queueAuthoring(tx: Tx, thread: typeof requestThreads.$inferSelect, source: { kind: string; id: string }) {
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
    if (!requester) return;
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
    } : null;
    if (!facts) return;
    await deps.wakes.enqueue(tx, {
      companyId, agentId: agent.id,
      taskId: task?.assigneeKind === "agent" && task.assigneeId === agent.id && task.status !== "done" ? task.id : null,
      reason: "question_answered", requestedBy: null, detail: `legacy-request:${sourceKey}`,
      payload: { legacyRequests: [{ sourceKey, threadId: id, sourceTaskId, ...facts }] },
    });
  }

  async function reconcile(actor: RequestThreadActor, limit = 40) {
    const { companyId, userId, role } = actor;
    const [{ rows }, optional] = await Promise.all([deps.mailbox(companyId, userId, role), optionalRows(actor)]);
    const keys = [...rows, ...optional].map((legacy) => {
      const row = accessRow(legacy);
      const alias = row !== legacy ? legacy.key : null;
      const decision = row.source.kind === "decision" ? row.source.decision : null;
      const authoring = decision?.kind === "question" ? !!decision.interaction.requestedByAgentId
        : decision?.kind === "access_request" && decision.request.requestedBy?.kind === "agent";
      const source = requestNotice(row).source;
      const authoringKey = authoring ? `${source.kind}:${source.id}` : null;
      return { row, source, alias, authoringKey };
    });
    if (!keys.length) return rows;
    const norm = ({ kind, id }: { kind: string; id: string }) => `${kind === "question" ? "interaction" : kind}:${id}`;
    const prior = await db.select({ kind: requestThreadSources.sourceKind, id: requestThreadSources.sourceId })
      .from(requestThreadSources)
      .where(and(eq(requestThreadSources.companyId, companyId), inArray(requestThreadSources.sourceId, keys.flatMap(({ source, alias, authoringKey }) => [source.id, ...(alias ? [alias] : []), ...(authoringKey ? [authoringKey] : [])]))));
    const mapped = new Set(prior.map(norm));
    const queued = new Set(keys.some(({ authoringKey }) => authoringKey)
      ? (await queuedAuthoring(db, companyId)).map(({ sourceKey }) => sourceKey) : []);
    const pending = keys.filter(({ source, alias, authoringKey }) =>
      !mapped.has(norm(source)) || (alias && !mapped.has(`legacy_alias:${alias}`)) ||
      (authoringKey && mapped.has(`legacy_authoring:${authoringKey}`) && !queued.has(authoringKey)))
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
          if (thread && authoringKey) {
            const marker = { kind: "legacy_authoring", id: authoringKey };
            if (!alreadyMapped) await tx.insert(requestThreadSources)
              .values({ companyId, threadId: thread.id, sourceKind: marker.kind, sourceId: marker.id }).onConflictDoNothing();
            if (!alreadyMapped || await findRequestThreadBySource(tx, companyId, marker)) await queueAuthoring(tx, thread, source);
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
