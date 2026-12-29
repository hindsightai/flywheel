import type { AssignmentEffect, DeliveryAction, DeliverySpecV1, RunMarks } from "@hindsightai/shared";
import type { SpecRecord, ReviewRecord } from "../repos/assignment-review";

type Snapshot = Pick<ReviewRecord, "checkpoint" | "attempt" | "direction" | "snapshot" | "responsibilityDigest" | "returns" | "specRevisionId" | "inventory">;

function beginReview(info: Snapshot, previous: ReviewRecord | null, ownerRun: string): ReviewRecord {
  const prior = previous?.direction === info.direction ? previous : null;
  const before = new Map(prior?.inventory.map(i => [i.workProductId, i.revisionId]));
  const changedKeys = info.inventory.filter(i => before.get(i.workProductId) !== i.revisionId).map(i => i.key);
  return {
    ...info, ownerRun, status: "reviewing", generation: (previous?.generation ?? 0) + 1,
    ...(prior?.correctedObligations && { correctedObligations: prior.correctedObligations }),
    corrections: prior?.corrections ?? 0, reads: {},
    ...(prior?.status === "changes" && prior.assessment && { correction: { assessment: prior.assessment, changedKeys } }),
    ...(prior?.corrections && { remainingProductIds: prior.snapshot === info.snapshot ? [] : prior.remainingProductIds ?? [] }),
  };
}

// A correction consumes all named products together. Only the original
// inventory can fund another return. Rewording a finding or adding new items
// cannot keep the assignment alive indefinitely.
function requestCorrections(review: ReviewRecord, reviewerRun: string, assessment: string, keys?: string[]): ReviewRecord {
  const products = new Map(review.inventory.map(i => [i.key, i.workProductId]));
  const affected = new Set(keys?.map(key => products.get(key)));
  const remaining = review.corrections ? review.remainingProductIds ?? [] : [...products.values()];
  const corrected = review.correctedObligations ?? [];
  const newFinding = review.finding && !corrected.includes(review.finding);
  const canReturn = !review.corrections || newFinding || remaining.some(id => affected.has(id));
  return {
    ...review, reviewerRun, assessment, corrections: review.corrections + 1,
    status: canReturn ? "changes" : "unresolved",
    ...(review.finding && { correctedObligations: [...new Set([...corrected, review.finding])] }),
    remainingProductIds: affected.size || review.finding ? remaining.filter(id => !affected.has(id)) : [],
  };
}

type Facts = {
  previous: ReviewRecord | null;
  current: Snapshot;
  spec: DeliverySpecV1 | null;
  pending: number;
  missingDisposition?: boolean;
  frozen?: DeliverySpecV1 | null;
  scoped?: string[] | undefined;
  evidence?: { consideredReturns?: string | undefined; operation: { decision: {body:string} | null; trigger: {id:string} | null } | null } | null;
  requiresScope?: boolean;
  allowScopeChange?: boolean;
  priorSpec?: SpecRecord | undefined;
};
type Actor = { runId: string; duty: RunMarks["assignment"] };
type Command = DeliveryAction | { action: "finish" };
const deny = (reason: string) => ({ kind: "deny", reason } as const);
const replay = (record: ReviewRecord) => ({
  kind: "replay", receipt: { generation: record.generation, status: record.status },
} as const);

type Discussion = { status: string | null; blockedReasonCode: string | null; held: boolean };
export function discussionActions(task: Discussion) {
  if (!task.status || task.status === "done" || task.status === "cancelled")
    return { reason: "Work has finished. Refresh to reply with feedback." };
  if (task.held) return { discussionAction: "resume" as const };
  if ((task.status === "todo" || task.status === "in_progress") &&
      (!task.blockedReasonCode || ["deferred","coalesced"].includes(task.blockedReasonCode)))
    return { discussionAction: "pause" as const };
  return { reason: "The assignment is already waiting. Refresh to see its status." };
}

function evidenceFor(snapshot: Snapshot) {
  return snapshot.inventory.flatMap(i => i.evidenceRefresh ? [i.evidenceRefresh] : []);
}

function references(snapshot: Snapshot) {
  return JSON.stringify(snapshot.inventory.filter(i => i.reference)
    .map(i => [i.key, i.workProductId, i.revisionId, i.sha256]));
}

export function deliveryState({ previous, current, pending, missingDisposition, frozen, spec }: Facts) {
  const changed = previous && (previous.direction !== current.direction ||
    ((previous.status === "accepted" || previous.status === "reviewing") && previous.responsibilityDigest !== current.responsibilityDigest) ||
    (previous.status === "accepted" && previous.snapshot !== current.snapshot) ||
    (previous.status === "reviewing" && (references(previous) !== references(current) ||
      (previous.specRevisionId !== current.specRevisionId && (!frozen || !spec || commitments(frozen) !== commitments(spec))))));
  const review = changed ? null : previous;
  const phase = review?.status;
  return {
    review: pending ? null : review, phase: missingDisposition ? "missingDisposition" as const : pending ? "responding" as const : phase, generation: previous?.generation ?? 0, pending,
    duty: phase === "reviewing" || phase === "accepted" ? "deliveryReview" as const : "owner" as const,
    blocked: missingDisposition ? "A reply has no recorded decision. Check the task history before continuing." :
      pending ? "Respond to the pending user direction before delivery." :
      changed ? "Delivery changed. Request a fresh review." :
      phase !== "accepted" ? "Delivery review is required before closing." : null,
  };
}

// Sources are evidence. The reviewer can refresh them, never rewrite the promise.
function commitments(spec: DeliverySpecV1) {
  return JSON.stringify([spec.outcome, spec.recipient, spec.intendedUse,
    spec.outputs.map(o => [o.key, o.title, o.purpose, o.completionCriteria]),
    spec.agentIds ?? [], spec.routineIds ?? [], spec.responsibility]);
}

function record<K extends "request" | "correction" | "gap" | "accept">(kind: K, review: ReviewRecord) {
  return { kind, review, receipt: replay(review).receipt };
}

type DiscussionCommand = { action: "pause" | "resume" };
export function decideDiscussion(task: Discussion, command: DiscussionCommand) {
  const allowed = discussionActions(task);
  if (allowed.discussionAction === command.action) return { kind: "apply" } as const;
  if (allowed.discussionAction === "resume") return { kind: "replay" } as const;
  return deny(allowed.reason ?? "This discussion has already ended. Refresh to reply.");
}

type Turn = {id:string; thread:string; at:number; kind:string|null; notice:number|null; final:boolean; approval?:boolean; userId:string|null};
type Event = {data: Record<string,unknown>; at:number};

// One ordered stream across public and private channels. A system notice
// exhausts automatic recovery, but does not answer the original question.
export function projectTurns(sources: Turn[], history: Event[], attempt?: Event & {closedAt:number | undefined}) {
  const settled = new Map(history.filter(e => e.data.assignmentEffect).map(e => [e.data.turnId, e.data]));
  const legacy = new Set(history.map(e=>e.data.pendingTurnId));
  // A receipt reply can be the reason for reopening. Carry unanswered
  // questions from the closed interval, never the previous working attempt.
  const pending = sources.filter(t=>!settled.has(t.id) &&
    (!attempt || attempt.data.commentId===t.id || t.at>=attempt.at || legacy.has(t.id) ||
      (attempt.closedAt !== undefined && t.at >= attempt.closedAt && t.kind === "question" && !t.final)));
  const head = pending[0];
  const prefix: Turn[] = [];
  for (const turn of pending) {
    if (turn.thread!==head!.thread || turn.kind==="reviewed_question" || turn.approval || turn.final) break;
    prefix.push(turn);
  }
  const notice = Math.max(0,...prefix.map(t=>Number(t.notice)));
  const recovery = prefix.find(t=>!t.notice && t.at>notice);
  const ids = prefix.map(t=>t.id);
  const missingDisposition = !!head?.final && !head.approval && head.kind !== "reviewed_question";
  return {head, missingDisposition, pending:pending.length,
    disposition: (id:string) => settled.get(id), recovery, exhausted:!!head?.notice && !missingDisposition,
    actionable:(channel:string)=>head?.thread===channel ? ids : []};
}

export function decideResponse(turns: ReturnType<typeof projectTurns>, channel: string, turn: string,
  effect: AssignmentEffect | undefined, key?: string) {
  const scope = effect?.effect === "amend" ? [...new Set(effect.productIds)].sort() : [];
  const prior = turns.disposition(turn);
  if (prior) {
    if (typeof prior.replyId !== "string" || prior.thread !== channel || prior.assignmentEffect !== effect?.effect ||
        JSON.stringify(prior.productIds ?? []) !== JSON.stringify(scope) || (key && key !== prior.replyId))
      return deny("This turn already has a different response.");
    return { kind: "replay", id: prior.replyId } as const;
  }
  if (turns.actionable(channel)[0] !== turn) return deny("Answer pending assignment turns in order.");
  if (!effect) return deny("Include assignmentEffect in the final reply.");
  return { kind: "record", turnId: turn, thread: channel, assignmentEffect: effect.effect, productIds: scope } as const;
}

export type TurnEvent =
  | { kind:"answer"; channel:string; amended:boolean }
  | { kind:"comment"; channel:string }
  | { kind:"amend" | "unblock" | "resume" };

type Duty = { direction: string; waitingForTurn: boolean };

// Only a duty from this attempt can satisfy the work. In particular an Inbox
// answer cannot discharge a worker that stopped to wait for that answer.
export function continuation(task: string, turns: ReturnType<typeof projectTurns> & {direction: string},
  event: TurnEvent, prerequisite: boolean, duty: Duty | undefined) {
  const resumed = event.kind === "unblock" || event.kind === "resume";
  const required = event.kind === "answer";
  const handoff = required && event.channel === task && event.amended;
  const stale = duty?.direction !== turns.direction;
  const wait = !!turns.head && resumed && !!duty;
  const target = turns.head?.thread ?? task;
  const next = () => {
    if (target === task && prerequisite) return;
    if (!turns.head) {
      if (!resumed && !stale && !duty?.waitingForTurn) return;
      return { taskId: task, reason: "scheduled" as const, required, forceFreshSession: stale,
        payload: { note: "Read the current assignment and continue." } };
    }
    const commentIds = turns.actionable(target);
    if (!commentIds.length || (required && event.channel === target)) return;
    if (event.kind === "comment" && event.channel !== target) return;
    if (target !== task && (event.kind === "amend" || event.kind === "unblock")) return;
    return { taskId: target, reason: "commented" as const, required, forceFreshSession: target === task && stale,
      payload: { commentIds } };
  };
  return { wait, handoff, wake: next() };
}

function checkResponsibility({evidence,spec,requiresScope}: Facts) {
  const duty = spec?.responsibility;
  if (!duty && requiresScope) return "Declare the delivery scope as bounded, setup or ongoing.";
  if (duty?.kind !== "ongoing") return;
  if (!evidence?.operation?.decision?.body.trim())
    return "Pin a current plan or shared function document revision written by the active team lead in decisionRevisionId.";
  if (!evidence.operation.trigger)
    return "Use the trigger ID of an enabled check with an active owner in this function.";
  if (duty.consideredReturns !== evidence.consideredReturns)
    return "Read delivery, weigh the latest specialist returns, and update consideredReturns.";
}

export function deliveryTransition(facts: Facts, actor: Actor | null, command: Command) {
  const state = deliveryState(facts);
  const { current, previous, spec } = facts;
  const { review } = state;
  const phase = review?.status;
  if (command.action === "finish" && review?.status === "accepted" &&
      JSON.stringify(evidenceFor(review)) !== JSON.stringify(evidenceFor(current)))
    return deny("Evidence changed. Request a fresh review.");
  if (command.action === "finish") {
    const blocker = state.blocked ?? checkResponsibility(facts);
    return blocker ? deny(blocker) : { kind: "finish" } as const;
  }
  if (!actor?.duty) return deny("This run has no assignment duty.");
  const { runId, duty } = actor;
  const active = duty.phase === state.duty && duty.generation === state.generation && duty.direction === current.direction;
  const responsibility = spec?.responsibility;
  const reviewer = active && phase === "reviewing" && review && review.ownerRun !== runId;
  if (command.action === "read_delivery") {
    const item = current.inventory.find(i => i.key === command.key);
    if (command.key && !item?.revisionId) return deny("No saved item with that key.");
    const reads = review?.reviewerRun === runId ? review.reads : {};
    const priorItem = item && review?.inventory.find(i => i.key === item.key);
    const evidenceChanged = JSON.stringify(priorItem?.evidenceRefresh) !== JSON.stringify(item?.evidenceRefresh);
    const track = reviewer && review && (item ? reads[item.key] !== item.revisionId || evidenceChanged
      : (current.responsibilityDigest && review.responsibilityRead !== current.responsibilityDigest) ||
        (!current.inventory.length && review.reviewerRun !== runId));
    const updated = track && review ? { ...review, reviewerRun: runId,
      ...(!item && current.responsibilityDigest && {responsibilityRead: current.responsibilityDigest}),
      inventory: item ? review.inventory.map(i => i.key === item.key ? item : i) : review.inventory,
      reads: item?.revisionId ? { ...reads, [item.key]: item.revisionId } : reads } : null;
    const { phase, blocked, pending } = state;
    return { kind: "read", updated, review: updated ?? review, item, phase, blocked, pending } as const;
  }
  if (state.pending) return deny(state.blocked!);
  if (command.action === "request_delivery_review" || (command.action === "record_delivery_review" && command.decision === "accept")) {
    const gap = checkResponsibility(facts);
    if (gap) return deny(gap);
  }
  if (command.action === "request_delivery_review" && review && review.snapshot === current.snapshot &&
      (phase === "reviewing" || phase === "accepted")) return replay(review);
  if (command.action === "record_delivery_review" && review?.reviewerRun === runId && phase !== "reviewing") {
    if ((command.decision !== "accept" || JSON.stringify(command.evidenceRefresh ?? []) === JSON.stringify(evidenceFor(review))) &&
        review.reviewedKind === command.reviewedKind && review.finding === command.finding &&
        review.missingRequirement === command.missingRequirement && review.assessment === command.assessment && (phase === "accepted") === (command.decision === "accept") &&
        JSON.stringify(review.affectedKeys ?? []) === JSON.stringify(command.affectedKeys ?? []) &&
        JSON.stringify(review.requirements ?? []) === JSON.stringify(command.requirements ?? [])) return replay(review);
    return deny("This review already has a different decision.");
  }
  if (!active) return deny("Assignment changed. A fresh session must continue.");
  if (phase === "unresolved") return deny("Unresolved delivery. Record the gap and wait for guidance.");
  if (phase === "accepted") return deny("The accepted delivery is locked. Reopen it before editing.");
  if (command.action === "request_delivery_review") {
    if (reviewer || review?.reviewerRun === runId) return deny("Only the owner can request a fresh review.");
    const next = beginReview(current, previous, runId);
    if (facts.scoped && previous?.corrections && previous.direction !== current.direction) {
      next.corrections = previous.corrections;
      next.remainingProductIds = [...new Set([...(previous.remainingProductIds ?? []), ...facts.scoped])];
      if (previous.assessment) next.correction = { assessment: previous.assessment,
        changedKeys: current.inventory.filter(i => facts.scoped!.includes(i.workProductId)).map(i => i.key) };
    }
    return record("request", next);
  }
  if (command.action === "record_delivery_review") {
    if (!reviewer || !review) return deny("A fresh review session is required.");
    const { assessment, affectedKeys, requirements, missingRequirement } = command;
    if (responsibility && !command.reviewedKind) return deny("Identify the scope of the original request in reviewedKind.");
    if (responsibility && command.reviewedKind !== responsibility.kind &&
        (command.decision !== "changes" || command.finding !== "scope"))
      return deny("Return a scope finding explaining the unmet responsibility.");
    if (command.finding && (!missingRequirement || command.decision !== "changes"))
      return deny("Explain the missing obligation before returning it.");
    const decision = { ...review, assessment, reviewedKind: command.reviewedKind, finding: command.finding, ...(missingRequirement && {missingRequirement}), ...(affectedKeys && {affectedKeys}), ...(requirements && {requirements}) };
    if (command.decision === "changes") {
      if (current.inventory.length && !affectedKeys?.length && !missingRequirement)
        return deny("Name the affected result keys or identify the missing requirement.");
      for (const key of affectedKeys ?? []) {
        const item = current.inventory.find(i => i.key === key);
        if (!item) return deny("Unknown review key: " + key);
        if (!item.revisionId || review.reviewerRun !== runId || review.reads[key] !== item.revisionId)
          return deny("Read the current result before requesting changes to " + key);
      }
      const correction = requestCorrections({ ...decision, ...current }, runId, assessment, affectedKeys);
      return record(correction.status === "changes" ? "correction" : "gap", correction);
    }
    if (missingRequirement || affectedKeys?.length) return deny("Resolve outstanding findings before accepting.");
    if (responsibility?.kind === "ongoing" && current.responsibilityDigest && review.responsibilityRead !== current.responsibilityDigest)
      return deny("Read the current decision and returns with read_delivery before accepting.");
    if (!requirements?.length || requirements.includes("ongoing") !== (responsibility?.kind === "ongoing") ||
        requirements.includes("team") !== !!spec?.agentIds?.length ||
        requirements.includes("routine") !== !!spec?.routineIds?.length || requirements.includes("outputs") !== !!current.inventory.length)
      return deny("Compare the original request with the results, actual team and active routines. Request changes for any unmet requirement.");
    if (review.reviewerRun !== runId || current.inventory.some(i => review.reads[i.key] !== i.revisionId))
      return deny("Read each current result using read_delivery with its key before accepting.");
    const expected = evidenceFor(current);
    if (JSON.stringify(command.evidenceRefresh ?? []) !== JSON.stringify(expected) ||
        JSON.stringify(evidenceFor(review)) !== JSON.stringify(expected))
      return deny("Read the changed sources and acknowledge each evidenceRefresh tuple in inventory order.");
    return record("accept", { ...decision, ...current, status: "accepted" });
  }
  const proposed = command.action === "set_delivery_spec" ? command.spec : command.initialSpec;
  if (proposed?.responsibility && facts.requiresScope === false)
    return deny("Use the original specification without responsibility for this earlier assignment.");
  if (proposed && facts.requiresScope && !proposed.responsibility)
    return deny("Supply spec.responsibility with kind bounded, setup or ongoing.");
  if (proposed && responsibility?.kind === "ongoing" && proposed.responsibility?.kind !== "ongoing" &&
      !facts.allowScopeChange && !(review?.status === "changes" && review.finding === "scope" && review.reviewedKind === proposed.responsibility?.kind))
    return deny("An ongoing responsibility cannot be dropped without a change in direction or scope finding.");
  if (command.action === "set_delivery_spec") {
    const { action, ...value } = command;
    const prior = facts.priorSpec;
    if (prior?.operationId === value.operationId) {
      const same = prior.reason === value.reason && prior.baseRevisionId === value.baseRevisionId &&
        JSON.stringify(prior.spec) === JSON.stringify(value.spec);
      return same ? { kind: "replay", receipt: { revisionId: current.specRevisionId } } as const : deny("Operation ID reused.");
    }
    if ((current.specRevisionId || null) !== value.baseRevisionId) return deny("Reread the current delivery specification.");
    if (reviewer && (!spec || commitments(spec) !== commitments(value.spec)))
      return deny("Request changes from the owner to revise requirements, staffing or schedules.");
    return { kind: "spec", value } as const;
  }
  const declared = (spec ?? command.initialSpec)?.outputs.find(o => o.key === command.key);
  if (!declared || declared.title !== command.title) return deny("Declare the output key and title in set_delivery_spec first.");
  const initial: SpecRecord | null = !spec && command.initialSpec ?
    { spec: command.initialSpec, baseRevisionId: null, operationId: command.operationId, reason: "Initial delivery" } : null;
  return { kind: "save", declared, initial, input: command } as const;
}

export const historicalAcceptance = (record: ReviewRecord) => record.status === "accepted";
