import type { DeliveryAction, DeliverySpecV1, RunMarks } from "@hindsightai/shared";
import type { SpecRecord } from "../repos/assignment-review";
import type { ReviewRecord } from "../repos/assignment-review";

type Snapshot = Pick<ReviewRecord, "checkpoint" | "attempt" | "direction" | "snapshot" | "specRevisionId" | "inventory">;

function beginReview(info: Snapshot, previous: ReviewRecord | null, ownerRun: string): ReviewRecord {
  const prior = previous?.direction === info.direction ? previous : null;
  const before = new Map(prior?.inventory.map(i => [i.workProductId, i.revisionId]));
  const changedKeys = info.inventory.filter(i => before.get(i.workProductId) !== i.revisionId).map(i => i.key);
  return {
    ...info, ownerRun, status: "reviewing", generation: (previous?.generation ?? 0) + 1,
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
  const canReturn = !review.corrections || remaining.some(id => affected.has(id));
  return {
    ...review, reviewerRun, assessment, corrections: review.corrections + 1,
    status: canReturn ? "changes" : "unresolved",
    remainingProductIds: affected.size ? remaining.filter(id => !affected.has(id)) : [],
  };
}

type Facts = {
  previous: ReviewRecord | null;
  current: Snapshot;
  spec: DeliverySpecV1 | null;
  pending: number;
  frozen?: DeliverySpecV1 | null;
  scoped?: string[] | undefined;
  priorSpec?: SpecRecord | undefined;
};
type Actor = { runId: string; duty: RunMarks["assignment"] };
type Command = DeliveryAction | { action: "finish" };
const deny = (reason: string) => ({ kind: "deny", reason } as const);
const replay = (record: ReviewRecord) => ({
  kind: "replay", receipt: { generation: record.generation, status: record.status },
} as const);

type Discussion = { status: string | null; blockedReasonCode: string | null; held: boolean };
function discussionActions(task: Discussion) {
  if (!task.status || task.status === "done" || task.status === "cancelled")
    return { reason: "Work has finished. Refresh to reply with feedback." };
  if (task.held) return { discussionAction: "resume" as const };
  if ((task.status === "todo" || task.status === "in_progress") &&
      (!task.blockedReasonCode || ["deferred","coalesced"].includes(task.blockedReasonCode)))
    return { discussionAction: "pause" as const };
  return { reason: "The assignment is already waiting. Refresh to see its status." };
}

export function evaluate(facts: Discussion): ReturnType<typeof discussionActions>;
export function evaluate(facts: Facts): ReturnType<typeof deliveryState>;
export function evaluate(facts: Facts | Discussion) {
  return "status" in facts ? discussionActions(facts) : deliveryState(facts);
}

function references(snapshot: Snapshot) {
  return JSON.stringify(snapshot.inventory.filter(i => i.reference)
    .map(i => [i.key, i.workProductId, i.revisionId, i.sha256]));
}

function deliveryState({ previous, current, pending, frozen, spec }: Facts) {
  const changed = previous && (previous.direction !== current.direction ||
    (previous.status === "accepted" && previous.snapshot !== current.snapshot) ||
    (previous.status === "reviewing" && (references(previous) !== references(current) ||
      (previous.specRevisionId !== current.specRevisionId && (!frozen || !spec || commitments(frozen) !== commitments(spec))))));
  const review = changed ? null : previous;
  const phase = review?.status;
  return {
    review: pending ? null : review, phase: pending ? "responding" as const : phase, generation: previous?.generation ?? 0, pending,
    duty: phase === "reviewing" || phase === "accepted" ? "deliveryReview" as const : "owner" as const,
    blocked: pending ? "Respond to the pending user direction before delivery." :
      changed ? "Delivery changed. Request a fresh review." :
      phase !== "accepted" ? "Delivery review is required before closing." : null,
  };
}

// Sources are evidence. The reviewer can refresh them, never rewrite the promise.
function commitments(spec: DeliverySpecV1) {
  return JSON.stringify([spec.outcome, spec.recipient, spec.intendedUse,
    spec.outputs.map(o => [o.key, o.title, o.purpose, o.completionCriteria]),
    spec.agentIds ?? [], spec.routineIds ?? []]);
}

function record(review: ReviewRecord) {
  const effect = review.status === "changes" ? "correction" : review.status === "unresolved" ? "gap" :
    review.status === "reviewing" ? "review" : "none";
  return { kind: "record", review, effect, receipt: replay(review).receipt } as const;
}

type ResponseFacts = {action:"response"; amended:boolean; next:string | undefined; waiting:boolean; status:string; direct:boolean; taskId:string; thread:string};
type DiscussionCommand = { action: "pause" | "resume" };
export function transition(facts: Discussion, command: DiscussionCommand): {kind:"apply"} | {kind:"replay"} | ReturnType<typeof deny>;
export function transition(facts: ResponseFacts): {handoff:boolean;wake:"assignment" | "thread" | null};
export function transition(facts: Facts, actor: Actor | null, command: Command): ReturnType<typeof deliveryTransition>;
export function transition(...args: [Discussion, DiscussionCommand] | [ResponseFacts] | [Facts, Actor | null, Command]) {
  if (args.length === 3) return deliveryTransition(...args);
  if (args.length === 2) {
    const [task, command] = args;
    const allowed = discussionActions(task);
    if (allowed.discussionAction === command.action) return {kind:"apply"} as const;
    if (allowed.discussionAction === "resume") return {kind:"replay"} as const;
    return deny(allowed.reason ?? "This discussion has already ended. Refresh to reply.");
  }
  const [turn] = args;
  const available = turn.status === "todo" || turn.status === "in_progress";
  const switchChannel = turn.next && turn.next !== turn.thread;
  const resume = turn.amended || turn.waiting || switchChannel;
  const wake = switchChannel && turn.next !== turn.taskId ? "thread" :
    available && resume && (turn.amended || !turn.next || turn.next === turn.taskId) ? "assignment" : null;
  return { handoff: turn.amended && turn.direct, wake } as const;
}

function deliveryTransition(facts: Facts, actor: Actor | null, command: Command) {
  const state = evaluate(facts);
  const { current, previous, spec } = facts;
  const { review } = state;
  const phase = review?.status;
  if (command.action === "finish") return state.blocked ? deny(state.blocked) : { kind: "finish" } as const;
  if (!actor?.duty) return deny("This run has no assignment duty.");
  const { runId, duty } = actor;
  const active = duty.phase === state.duty && duty.generation === state.generation && duty.direction === current.direction;
  const reviewer = active && phase === "reviewing" && review && review.ownerRun !== runId;
  if (command.action === "read_delivery") {
    const item = current.inventory.find(i => i.key === command.key);
    if (command.key && !item?.revisionId) return deny("No saved item with that key.");
    const reads = review?.reviewerRun === runId ? review.reads : {};
    const track = reviewer && review && (item ? reads[item.key] !== item.revisionId : !current.inventory.length && review.reviewerRun !== runId);
    const updated = track && review ? { ...review, reviewerRun: runId,
      reads: item?.revisionId ? { ...reads, [item.key]: item.revisionId } : reads } : null;
    return { kind: "read", updated, review: updated ?? review, item } as const;
  }
  if (state.pending) return deny(state.blocked!);
  if (command.action === "request_delivery_review" && review && review.snapshot === current.snapshot &&
      (phase === "reviewing" || phase === "accepted")) return replay(review);
  if (command.action === "record_delivery_review" && review?.reviewerRun === runId && phase !== "reviewing") {
    if (review.missingRequirement === command.missingRequirement && review.assessment === command.assessment && (phase === "accepted") === (command.decision === "accept") &&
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
    return record(next);
  }
  if (command.action === "record_delivery_review") {
    if (!reviewer || !review) return deny("A fresh review session is required.");
    const { assessment, affectedKeys, requirements, missingRequirement } = command;
    const decision = { ...review, assessment, ...(missingRequirement && {missingRequirement}), ...(affectedKeys && {affectedKeys}), ...(requirements && {requirements}) };
    if (command.decision === "changes") {
      if (current.inventory.length && !affectedKeys?.length && !missingRequirement)
        return deny("Name the affected result keys or identify the missing requirement.");
      for (const key of affectedKeys ?? []) {
        const item = current.inventory.find(i => i.key === key);
        if (!item) return deny("Unknown review key: " + key);
        if (!item.revisionId || review.reviewerRun !== runId || review.reads[key] !== item.revisionId)
          return deny("Read the current result before requesting changes to " + key);
      }
      return record(requestCorrections({ ...decision, ...current }, runId, assessment, affectedKeys));
    }
    if (missingRequirement || affectedKeys?.length) return deny("Resolve outstanding findings before accepting.");
    if (!requirements?.length || requirements.includes("team") !== !!spec?.agentIds?.length ||
        requirements.includes("routine") !== !!spec?.routineIds?.length || requirements.includes("outputs") !== !!current.inventory.length)
      return deny("Compare the original request with the results, actual team and active routines. Request changes for any unmet requirement.");
    if (review.reviewerRun !== runId || current.inventory.some(i => review.reads[i.key] !== i.revisionId))
      return deny("Read each current result using read_delivery with its key before accepting.");
    return record({ ...decision, ...current, status: "accepted" });
  }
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
