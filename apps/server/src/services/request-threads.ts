import { missingBankGrant, type GrantTeamBanks } from "./bank-access-grant";
import { applicationKeyOf } from "./connection-reach";
import { assertFeedbackRevision, discoverDocumentReview, submitDocumentReview, type SubmittedDocumentReview } from "./document-review";
import { toTaskInteraction } from "../repos/interactions";
import { currentAccessDelivery, recoverStandaloneAccessChecks, blockAccessVerification } from "./access-check-retries";
import type { ReuseAccessReceipt } from "./access-request-shared-receipts";
import { createAccessRequestReconciler } from "./access-request-reconciliation";
import { reserveReviewRecovery } from "./review-handoff-recovery-budget";
import { recoverReviewHandoffs } from "./recover-review-handoffs";
import { isDeepStrictEqual } from "node:util";
import { runs, agentWakeupRequests, requestThreadAttempts, requestThreadCommands, requestThreads, type Database, type Tx } from "@hindsight-os/db";
import {
  can, InteractionAccept, InteractionReject, InteractionRespond, InteractionVerdicts,
  type ApprovePayload, type Actor, type RequestThreadAct, type RequestThreadMutationResult, type RequestThreadReply,
} from "@hindsight-os/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { appendRequestMessage, documentDecisionVersion, findRequestThread, getOpenRequestAttempt, requestContextForSource, requestSourceIsActive, type RequestThreadActor } from "../repos/request-threads";
import { recordReviewHandoff } from "../repos/request-reviews";
import { isRequestFeedbackOpen } from "../repos/request-feedback";
import { lockAccessRequest, updateAccessRequest } from "../repos/access-requests";
import { resolveRequestOwner } from "./request-thread-authorship";
import { findTask } from "../repos/tasks";
import { DELIVERY_MAX_ATTEMPTS, DELIVERY_RETRY_AFTER_MS, type InteractionService } from "./interactions";
import { waitsForStage } from "./stage-graph";
import type { NoteRouter } from "./feedback-router";
import type { WakeService } from "./wakes";

type Thread = typeof requestThreads.$inferSelect;
type Command = typeof requestThreadCommands.$inferSelect;
type Input = ({ kind: "reply" } & RequestThreadReply) | ({ kind: "act" } & RequestThreadAct);

export function createRequestThreadService(
  db: Database, wakes: Pick<WakeService, "enqueue">,
  interactions: Pick<InteractionService, "prepareApprovalForThread" | "lockSourceForThread" | "answerByThreadReplyWithin" | "actOnInteractionWithin" | "requestThreadChangesWithin">,
  notes: Pick<NoteRouter, "route">, reuseReceipt: ReuseAccessReceipt, teamBanks: GrantTeamBanks,
) {
  async function deliver(
    tx: Tx, thread: Thread, messageId: string, attemptId: string | null, body: string, by: Actor, generation: number, fallback = false, revisionId?: string, intent?: RequestThreadReply["intent"], documentReview?: SubmittedDocumentReview,
  ): Promise<string | null> {
    const owner = await resolveRequestOwner(tx, thread.companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
    if (!owner) return null;
    if (thread.ownerAgentId !== owner.id) {
      await tx.update(requestThreads).set({ ownerAgentId: owner.id }).where(eq(requestThreads.id, thread.id));
    }
    const task = thread.sourceTaskId ? await findTask(tx, thread.companyId, thread.sourceTaskId) : null;
    const owned = !fallback && task?.assigneeKind === "agent" && task.assigneeId === owner.id && task.status !== "cancelled" &&
      task.status !== "scheduled" && !waitsForStage(task);
    const [pending] = attemptId ? await tx.select({ actions: requestThreadAttempts.actions, review: requestThreadAttempts.review,
      document: requestThreadAttempts.reviewedDocument, sourceKind: requestThreadAttempts.sourceKind, sourceId: requestThreadAttempts.sourceId }).from(requestThreadAttempts)
      .where(and(eq(requestThreadAttempts.threadId, thread.id), eq(requestThreadAttempts.id, attemptId))) : [];
    const access = pending?.sourceKind === "access_request" && pending.sourceId
      ? await lockAccessRequest(tx, thread.companyId, pending.sourceId) : null;
    if (access && attemptId && await reuseReceipt(tx, access, false)) return null;
    if (access && attemptId && await missingBankGrant(tx, thread, access, attemptId, false, teamBanks)) return null;
    const check = access?.lastCheck;
    let verification = access?.handoff;
    if (access?.status === "pending" && verification && !verification.ready && attemptId &&
      pending?.actions.some(a => a.key === "retry_access_check")) {
      verification = { ...verification, ready: true, attemptId, id: messageId };
      await updateAccessRequest(tx, access.id, { handoff: verification });
    }
    // A reply can return the existing account for another check. It never grants a different account.
    if (access?.status === "pending" && access.target && check?.connectionId && attemptId && by.kind === "user" && !verification?.ready) {
      const current = await requestContextForSource(tx, thread.companyId, { kind: "access_request", id: access.id });
      if (current?.attemptId === attemptId && current.attemptOutcome === "reply_received") {
        verification = { id: messageId, attemptId, connectionId: check.connectionId, userId: by.id, ready: true,
          ...(check.identityId ? { identityId: check.identityId } : {}),
          ...(check.registeredService && { registeredService: check.registeredService }),
          ...(check.accountId && check.service && (check.provider === "composio" ||
            await applicationKeyOf(tx, thread.companyId, check.connectionId) === "composio") ? { connector: { identity: check.service, provider: "composio", accountId: check.accountId, alias: "" } } : {}) };
        await updateAccessRequest(tx, access.id, { handoff: verification });
      }
    }
    const wake = await wakes.enqueue(tx, {
      companyId: thread.companyId, agentId: owner.id, taskId: owned && !(access && task.status === "done") ? task.id : null,
      reason: "question_answered", detail: `request-thread-reply:${messageId}:${generation}`, requestedBy: by,
      payload: {
        ...(access?.status === "pending" && access.target && verification?.ready && verification.attemptId === attemptId
          ? { accessVerifications: [{ requestId: access.id, threadId: thread.id, handoffId: verification.id, target: access.target,
            connectionId: verification.connectionId, identityId: verification.identityId, connector: verification.connector }] } : {}),
        requestThreadReplies: [{ threadId: thread.id, subject: thread.subject, messageId, attemptId, sourceTaskId: thread.sourceTaskId, body, revisionId, ...(intent && { intent }), ...(documentReview && { documentReview }),
          ...(access?.status === "pending" && { accessRequestId: access.id }),
          ...(intent && pending && { interactionId: pending.sourceId, workProductId: pending.review?.workProductId, documentId: pending.document?.documentId }) }],
        ...(owned && task.status === "done" ? { answeredAfterDone: true } : {}),
      },
    });
    switch (wake.kind) {
      case "enqueued":
      case "deferred":
        return wake.wake.id;
      case "coalesced":
        return wake.into.id;
      case "refused":
        return wake.wake?.id ?? null;
      default:
        return null;
    }
  }

  function stale(attempt: Awaited<ReturnType<typeof getOpenRequestAttempt>>, actor: RequestThreadActor): ConflictError {
    return new ConflictError("The request changed. Review the latest decision before sending.", {
      currentAttemptId: attempt?.id ?? null,
      actions: attempt?.actions.filter(({ capability }) => can(actor.role, capability)) ?? [],
    });
  }

  async function mutate(id: string, input: Input, actor: RequestThreadActor, scope?: { tx: Tx; afterCommit: Array<() => void | Promise<void>> }): Promise<RequestThreadMutationResult> {
    const { companyId, userId, role } = actor;
    const by: Actor = { kind: "user", id: userId };
    if (input.kind === "reply" && !can(role, "tasks:write")) throw new ForbiddenError("You cannot send replies");
    const afterCommit: Array<() => void | Promise<void>> = [];
    let preparation: Awaited<ReturnType<InteractionService["prepareApprovalForThread"]>>;
    if (input.kind === "act" && ["accept", "approve"].includes(input.action) && can(role, "decisions:answer")) {
      await findRequestThread(db, actor, id);
      const [prior] = await db.select({ id: requestThreadCommands.deliveryKey }).from(requestThreadCommands)
        .where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, input.deliveryKey)));
      const attempt = prior ? null : await getOpenRequestAttempt(db, id);
      if (attempt?.id === input.attemptId && attempt.sourceKind === "interaction" && attempt.sourceId &&
        attempt.actions.some((action) => action.key === input.action && can(role, action.capability))) {
        preparation = await interactions.prepareApprovalForThread(companyId, attempt.sourceId);
      }
    }
    const run = async (tx: Tx) => {
      afterCommit.length = 0;
      await findRequestThread(tx, actor, id);
      // The legacy decision paths already lock the interaction before changing it. Use the same order.
      const observed = await getOpenRequestAttempt(tx, id);
      const interaction = observed?.sourceKind === "interaction" && observed.sourceId
        ? await interactions.lockSourceForThread(tx, companyId, observed.sourceId, input.kind === "act" && ["reject", "refuse"].includes(input.action)) : null;
      const access = observed?.sourceKind === "access_request" && observed.sourceId
        ? await lockAccessRequest(tx, companyId, observed.sourceId) : null;
      const thread = await findRequestThread(tx, actor, id, { lock: true });
      const [prior] = await tx.select().from(requestThreadCommands)
        .where(and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, input.deliveryKey)));
      if (prior) {
        if (prior.threadId !== id || prior.actorUserId !== userId || !isDeepStrictEqual(prior.input, input)) {
          throw new ConflictError("Delivery key already used");
        }
        const { messageId, attemptId, status } = prior.result;
        return { messageId, attemptId, status };
      }

      const open = await getOpenRequestAttempt(tx, id);
      const feedbackClosed = interaction && open?.id === observed?.id && open?.actions.some((action) => action.optional) &&
        !(await isRequestFeedbackOpen(tx, companyId, userId, interaction.id));
      const inactive = open && !(await requestSourceIsActive(tx, actor, id, open.id));
      const attempt = feedbackClosed || inactive ? undefined : open;
      const expected = input.kind === "reply" ? input.expectedAttemptId : input.attemptId;
      if ((attempt?.id ?? null) !== expected || (attempt && attempt.id !== observed?.id) ||
        (attempt?.sourceKind === "interaction" && interaction?.status !== "pending") ||
        (attempt?.sourceKind === "access_request" && access?.status !== "pending")) throw stale(attempt, actor);

      let outcome: RequestThreadMutationResult;
      let wakeId: string | null = null;
      let nextWakeAt: Date | null = null;
      if (input.kind === "reply") {
        const intent = input.intent ?? (input.keepApprovalOpen ? "question" : "reply");
        const pending = thread.handoff;
        if ((attempt || pending) && !can(role, "decisions:answer")) throw new ForbiddenError("You cannot answer this request");
        const owner = await resolveRequestOwner(tx, companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
        if (!owner) throw new ConflictError("This conversation has no active agent who can receive a reply");
        const approval = attempt && interaction?.kind === "approve" && !attempt.actions.every(action => action.mode === "source") &&
          interaction.payload.setup !== true && (interaction.payload as ApprovePayload).effect?.kind !== "run_tool_call";
        if (intent !== "reply" && !approval && !pending) throw stale(attempt, actor);
        let reviewedRevision = attempt?.review?.revisionId ?? attempt?.reviewedDocument?.revisionId ??
          (interaction?.payload as ApprovePayload | undefined)?.artifactRevisionId ?? (interaction?.payload as ApprovePayload | undefined)?.reviewedDocument?.revisionId ??
          (interaction?.payload as ApprovePayload | undefined)?.revisionId ?? null;
        // Older embedded requests can resolve an attached document without a stored pin on the attempt.
        if (intent === "feedback" && input.shownRevisionId && !reviewedRevision && interaction && approval) {
          reviewedRevision = (await discoverDocumentReview(tx, actor, interaction.id)).target?.revisionId ?? null;
        }
        if (intent === "feedback" && (!attempt || !approval || (input.shownRevisionId ?? null) !== reviewedRevision ||
          (input.shownDocument !== undefined && input.shownDocument !== (attempt.reviewedDocument?.revisionId ?? documentDecisionVersion(interaction.payload))))) throw stale(attempt, actor);
        if (intent === "feedback" && interaction && attempt) await assertFeedbackRevision(tx, interaction, attempt, reviewedRevision);
        let documentReview: SubmittedDocumentReview | undefined;
        if (input.documentReview) {
          if (intent !== "feedback" || !attempt || !interaction || !reviewedRevision) throw stale(attempt, actor);
          await submitDocumentReview(tx, actor, interaction.id, {
            ...input.documentReview, outcome: "feedback", submissionId: input.deliveryKey, attemptId: attempt.id,
            revisionId: reviewedRevision, note: input.body,
          }, async review => {
            documentReview = review;
            return toTaskInteraction(interaction);
          });
        }
        if (intent === "request_changes" && approval && interaction && attempt) {
          await interactions.requestThreadChangesWithin({ tx, afterCommit }, actor, interaction.id, attempt.id, input.body, input.deliveryKey);
          const updated = await findRequestThread(tx, actor, id);
          if (!updated.handoff) throw stale(attempt, actor);
          outcome = { messageId: updated.handoff.ownerMessageId, attemptId: attempt.id, status: "superseded" };
        } else {
          const attemptId = attempt?.id ?? pending?.attemptId ?? null;
          const revisionId = reviewedRevision ?? pending?.documentReview?.reviewerRevisionId ?? pending?.payload?.artifactRevisionId ??
            pending?.payload?.reviewedDocument?.revisionId ?? pending?.payload?.revisionId ?? null;
          const message = await appendRequestMessage(tx, companyId, id, {
            ...((intent === "feedback" || (intent === "reply" && pending?.intent === "feedback")) && attemptId && { receipt: { kind: "feedback" as const, attemptId,
              revisionId, selections: [], ...(documentReview && { reviewSubmissionId: documentReview.submissionId }) } }),
            body: input.body, deliveryKey: input.deliveryKey, sender: { kind: "user", id: userId, role, team: null },
          });
          afterCommit.push(() => { void notes.route({ companyId, sourceId: `inbox:${message.id}`, inboxIntent: intent }); });
          const awaitingGrant = attempt?.actions.some(action => action.key === "grant_bank_read");
          if (attempt && !awaitingGrant) {
            const [closed] = await tx.update(requestThreadAttempts).set({ status: "answered", outcome: attempt.sourceKind === "access_request" ? "reply_received" : "answered", closedAt: new Date() })
              .where(and(eq(requestThreadAttempts.id, attempt.id), eq(requestThreadAttempts.status, "open")))
              .returning({ id: requestThreadAttempts.id });
            if (!closed) throw stale(await getOpenRequestAttempt(tx, id), actor);
            if (interaction) await interactions.answerByThreadReplyWithin(tx, interaction, by, message.id);
          }
          // A later comment adds context without waiving a requested revision.
          const handoffIntent = pending?.intent === "request_changes" ? pending.intent :
            intent === "reply" ? pending?.intent ?? intent : intent;
          if (approval && attempt && interaction) {
            await recordReviewHandoff(tx, { threadId: id, companyId, sourceId: interaction.id, ownerAgentId: owner.id,
              handoff: { attemptId: attempt.id, ownerMessageId: message.id, intent, ...(documentReview && { documentReview }), payload: interaction.payload as ApprovePayload } });
          } else if (pending) {
            await tx.update(requestThreads).set({ ownerAgentId: owner.id, handoff: { ...pending, ownerMessageId: message.id, intent: handoffIntent } })
              .where(eq(requestThreads.id, id));
          }
          wakeId = await deliver(tx, thread, message.id, awaitingGrant ? null : attemptId, input.body, by, 1, false,
            typeof revisionId === "string" ? revisionId : undefined, approval || pending ? handoffIntent : undefined, documentReview ?? pending?.documentReview);
          nextWakeAt = new Date(Date.now() + DELIVERY_RETRY_AFTER_MS);
          outcome = { messageId: message.id, attemptId, status: awaitingGrant ? "open" : attempt ? "answered" : null };
        }
      } else {
        if (!attempt) throw stale(attempt, actor);
        const action = attempt.actions.find(({ key }) => key === input.action);
        if (!action || !can(role, action.capability) || !can(role, "decisions:answer")) throw new ForbiddenError("You cannot perform this action");
        if (action.mode === "source") throw new ConflictError("Use the source controls for this request");
        if (!interaction) throw new NotFoundError("The source decision is unavailable");
        const args = input.input ?? {};
        const scope = { tx, afterCommit, preparation };
        switch (input.action) {
          case "accept":
          case "approve": {
            if (args.shownDocument !== undefined && args.shownDocument !== (attempt.reviewedDocument?.revisionId ?? documentDecisionVersion(interaction.payload))) throw stale(attempt, actor);
            const accept = InteractionAccept.parse({ ...args, shownAttemptId: attempt.id });
            if (attempt.reviewedDocument) {
              if ((interaction.payload as ApprovePayload).reviewedDocument?.revisionId !== attempt.reviewedDocument.revisionId ||
                (accept.shownRevision && accept.shownRevision !== attempt.reviewedDocument.revisionId)) throw stale(attempt, actor);
              accept.shownRevision = attempt.reviewedDocument.revisionId;
            }
            if (attempt.review) {
              if (accept.shownRevision && accept.shownRevision !== attempt.review.revisionId) throw stale(attempt, actor);
              accept.shownRevision = attempt.review.revisionId;
            }
            if ((interaction.payload as { effect?: { kind?: string } }).effect?.kind === "turn_on_shell_network" && !can(role, "agents:configure")) {
              throw new ForbiddenError("You cannot change agent settings");
            }
            if (accept.allowTool || accept.allowConnection || accept.rememberForThisTool) {
              throw new ForbiddenError("Use the authorized tool decision to change tool permissions");
            }
            await interactions.actOnInteractionWithin(scope, interaction, { kind: "accept", input: accept }, by);
            break;
          }
          case "reject":
          case "refuse":
            await interactions.actOnInteractionWithin(scope, interaction, { kind: "reject", input: InteractionReject.parse({ ...args, shownAttemptId: attempt.id }) }, by);
            break;
          case "respond":
            await interactions.actOnInteractionWithin(scope, interaction, { kind: "respond", input: InteractionRespond.parse(args) }, by);
            break;
          case "verdicts":
            await interactions.actOnInteractionWithin(scope, interaction, { kind: "verdicts", input: InteractionVerdicts.parse(args) }, by);
            break;
          default:
            throw new ConflictError("Use the source decision for this request");
        }
        const [settled] = await tx.select({ status: requestThreadAttempts.status }).from(requestThreadAttempts)
          .where(eq(requestThreadAttempts.id, attempt.id));
        if (!settled || settled.status === "open") throw new ConflictError("The decision did not close this request");
        outcome = { messageId: null, attemptId: attempt.id, status: settled.status };
      }

      const [saved] = await tx.insert(requestThreadCommands).values({
        companyId, threadId: id, deliveryKey: input.deliveryKey, actorUserId: userId, input, result: outcome,
        wakeAttempts: input.kind === "reply" ? 1 : 0, nextWakeAt, wakeId,
      }).onConflictDoNothing().returning({ key: requestThreadCommands.deliveryKey });
      if (!saved) throw new ConflictError("Delivery key already used");
      return outcome;
    };
    if (scope) {
      const result = await run(scope.tx);
      scope.afterCommit.push(...afterCommit);
      return result;
    }
    const result = await retryOnLockConflict(() => db.transaction(run));
    for (const finish of afterCommit) await finish();
    return result;
  }

  return {
    reconcileAccessRequests: createAccessRequestReconciler(db, deliver, reuseReceipt, wakes, teamBanks),
    replyToRequestWithin: (tx: Tx, afterCommit: Array<() => void | Promise<void>>, id: string, input: RequestThreadReply, actor: RequestThreadActor) =>
      mutate(id, { kind: "reply", ...input }, actor, { tx, afterCommit }),
    replyToRequest: (id: string, input: RequestThreadReply, actor: RequestThreadActor) => mutate(id, { kind: "reply", ...input }, actor),
    actOnRequest: (id: string, input: RequestThreadAct, actor: RequestThreadActor) => mutate(id, { kind: "act", ...input }, actor),
    async retryDeliveries(now: Date) {
      await recoverReviewHandoffs(db, wakes, now);
      await recoverStandaloneAccessChecks(db, wakes, now);
      // Different runtime instances may see the same work. Lock and recheck each command before enqueue.
      const due = await db.select({ companyId: requestThreadCommands.companyId, key: requestThreadCommands.deliveryKey })
        .from(requestThreadCommands).where(lte(requestThreadCommands.nextWakeAt, now))
        .orderBy(asc(requestThreadCommands.nextWakeAt)).limit(100);
      for (const { companyId, key } of due) {
        await db.transaction(async (tx) => {
          const where = and(eq(requestThreadCommands.companyId, companyId), eq(requestThreadCommands.deliveryKey, key));
          const [command]: Command[] = await tx.select().from(requestThreadCommands)
            .where(and(where, lte(requestThreadCommands.nextWakeAt, now))).for("update", { skipLocked: true });
          if (!command?.result.messageId) return;
          const [thread] = await tx.select().from(requestThreads)
            .where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, command.threadId)));
          if (!thread) return;
          const [attempt] = command.result.attemptId ? await tx.select().from(requestThreadAttempts)
            .where(and(eq(requestThreadAttempts.threadId, thread.id), eq(requestThreadAttempts.id, command.result.attemptId))) : [];
          const access = attempt?.sourceKind === "access_request" && attempt.sourceId
            ? await currentAccessDelivery(tx, thread, attempt.id, attempt.sourceId) : null;
          if (attempt?.sourceKind === "access_request" && !access) {
            await tx.update(requestThreadCommands).set({ nextWakeAt: null }).where(where);
            return;
          }
          let wakeId = command.wakeId;
          let checkRan = false;
          const nextWakeAt = new Date(now.getTime() + DELIVERY_RETRY_AFTER_MS);
          while (wakeId) {
            const [wake] = await tx.select({ status: agentWakeupRequests.status, into: agentWakeupRequests.coalescedIntoId, runId: agentWakeupRequests.runId })
              .from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.id, wakeId)));
            if (wake?.status === "coalesced" && wake.into) {
              wakeId = wake.into;
              continue;
            }
            if (wake && wake.status !== "refused") {
              if (access && wake.runId && (wake.status === "claimed" || wake.status === "done")) {
                const [run] = await tx.select({ status: runs.status }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.id, wake.runId)));
                // The current answered attempt still owns this check. A finished run must leave a decision or a new thread turn.
                checkRan = run?.status === "completed";
                if (run?.status === "failed" || run?.status === "cancelled" || run?.status === "completed") break;
                await tx.update(requestThreadCommands).set({ wakeId, nextWakeAt }).where(where);
                return;
              }
              if (access && wake.status === "done") break;
              const admitted = !access && (wake.status === "claimed" || wake.status === "done");
              await tx.update(requestThreadCommands).set({ wakeId, nextWakeAt: admitted ? null : nextWakeAt }).where(where);
              return;
            }
            break;
          }
          if (command.wakeAttempts >= DELIVERY_MAX_ATTEMPTS) {
            if (access && attempt) await blockAccessVerification(tx, thread, access, attempt.id, checkRan ? "check_incomplete" : "verifier_unavailable");
            await tx.update(requestThreadCommands).set({ nextWakeAt: null }).where(where);
            return;
          }
          const input = command.input as RequestThreadReply;
          const wakeAttempts = command.wakeAttempts + 1;
          // A task-scoped wake can become inadmissible after reassignment, closure, or another blocker.
          // Retry outside that task while preserving the source and reply in the prompt.
          if ((thread.handoff || attempt?.review || attempt?.reviewedDocument || input.keepApprovalOpen) &&
            thread.handoff?.ownerMessageId !== command.result.messageId) {
            await tx.update(requestThreadCommands).set({ nextWakeAt: null }).where(where);
            return;
          }
          if (thread.handoff && !access) {
            const reserved = await reserveReviewRecovery(tx, thread, wakes, now, true);
            if (!reserved) {
              // The recovery sweeper owns this assignment after the original delivery is exhausted.
              await tx.update(requestThreadCommands).set({ nextWakeAt: null }).where(where);
              return;
            }
          }
          const replacement = await deliver(tx, thread, command.result.messageId, command.result.attemptId, input.body,
            { kind: "user", id: command.actorUserId }, wakeAttempts, true, attempt?.review?.revisionId ?? attempt?.reviewedDocument?.revisionId ?? thread.handoff?.payload?.revisionId, thread.handoff?.intent ?? input.intent ?? (input.keepApprovalOpen ? "question" : undefined), thread.handoff?.documentReview);
          await tx.update(requestThreadCommands).set({ wakeId: replacement, wakeAttempts, nextWakeAt }).where(where);
        });
      }
    },
  };
}
