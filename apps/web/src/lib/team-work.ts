"use client";

import { useMemo } from "react";
import type { Approval, Artifact, BusinessFunction, Case, DeliverableType, Solution, SolutionConnection, Team, WaitingGroup, WaitingQueue } from "@hindsight-os/shared";
import { connectionWorkTitle, findSolution, isSkippedResolution } from "@hindsight-os/shared";
import { cardOf, foldVersions, identityFields, type BoardCard } from "@/components/teams/board-lanes";
import { useApprovals } from "@/lib/api/approvals";
import { useCases } from "@/lib/api/cases";
import { useSolution } from "@/lib/api/solutions";
import { useBusinessFunctions, useTeams, useWaiting } from "@/lib/api/teams";
import { reviewsItsOutput, showsGallery } from "@/lib/traits";

/** Every type the company's functions declare, by id. What tells a deliverable from a work product. */
export type TypeIndex = Map<string, DeliverableType>;

export function indexTypes(functions: readonly BusinessFunction[]): TypeIndex {
  const index: TypeIndex = new Map();
  for (const fn of functions) for (const type of fn.deliverableTypes) index.set(type.id, type);
  return index;
}

/**
 * Is this work item a deliverable?
 *
 * The solution decided before the function started, and the answer is the type's own flag. A work item with
 * no type, or with a type the function only tracks, is a work product. No screen judges this for itself.
 */
export const isDeliverable = (item: Case, types: TypeIndex): boolean => item.deliverableTypeId !== null && types.get(item.deliverableTypeId)?.isDeliverable === true;

/**
 * Is there something to look at on this work item?
 *
 * Two answers, and both must be yes. The function says whether a person looks at its output; the type says
 * whether the item leaves the company. One invoice has a type and no picture, so the trait decides.
 */
export const isReviewable = (item: Case, types: TypeIndex, fn: BusinessFunction | null): boolean => isDeliverable(item, types) && reviewsItsOutput(fn);

/** A deliverable that is finished. The gallery holds these and nothing else. */
export const isPublished = (item: Case, types: TypeIndex): boolean => isDeliverable(item, types) && item.status === "resolved";

/**
 * A deliverable the team approved and nobody published.
 *
 * It is open, and its work task is done. A work item in the person's queue is not one of these: it waits on the person.
 */
export const isApprovedNotPublished = (item: Case, types: TypeIndex, waitingCaseIds: ReadonlySet<string>): boolean =>
  isDeliverable(item, types) && item.status === "open" && !waitingCaseIds.has(item.id) && item.tasks.some((link) => link.role === "work" && link.taskStatus === "done");

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Published inside the window before `now`, read from the work item's own finish time. */
export const isPublishedSince = (item: Case, types: TypeIndex, now: number, windowMs = SEVEN_DAYS_MS): boolean =>
  isPublished(item, types) && item.resolvedAt !== null && now - Date.parse(item.resolvedAt) <= windowMs;

/** Published in the last seven days, read from the work item's own finish time. */
export function publishedSince(items: readonly Case[], types: TypeIndex, now: number): Case[] {
  return items.filter((item) => isPublishedSince(item, types, now));
}

/**
 * The work products a function made, counted by type.
 *
 * The function page shows these as a count behind one link to the board, never beside a deliverable. A work
 * item with no type at all is counted under its own line rather than dropped.
 */
export function workProductCounts(items: readonly Case[], types: TypeIndex, otherLabel: string): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (isDeliverable(item, types)) continue;
    const label = (item.deliverableTypeId ? types.get(item.deliverableTypeId)?.label : null) ?? otherLabel;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

/**
 * What one team is doing, counted from work items.
 *
 * Every number here counts rows. Spec section 6.2 rule 3 forbids adding numbers from different platforms, so
 * no figure on a team screen comes from a platform at all: three work items published is three work items,
 * whichever channel each one went out on.
 */
export interface TeamWork {
  team: Team;
  functions: BusinessFunction[];
  /** Every work item in this team's functions, in every status. */
  items: Case[];
  /** Work items this team owes a person, and the questions its agents ask, by function. */
  waiting: WaitingGroup[];
  /** Work items and questions together. The dashboard tile and its section count this. */
  waitingCount: number;
  /** The work items that wait on the person. The board puts these in its waiting lane. */
  waitingCaseIds: Set<string>;
  /** The work items whose approval the person sent back. The board puts these in its Being changed lane. */
  changingCaseIds: Set<string>;
  /** Open deliverables whose work task is done and that do not wait on the person. Nobody sent them on. */
  approvedNotPublished: Case[];
  /** The open cards on the team's boards, after versions fold. The board's "All work" heading counts the same. */
  boardCount: number;
  /** Finished deliverables, all time and in the last seven days. */
  published: Case[];
  publishedThisWeek: Case[];
  runningCount: number;
  pausedFunctions: BusinessFunction[];
  /** False when no function in the team reviews its output and declares a type that leaves the company. The rail then drops Published work. */
  showsGallery: boolean;
}

/** Where to count: the whole organization, one team, or one function. */
export type WaitingScope = { kind: "organization" } | { kind: "team"; teamId: string; functionIds?: ReadonlySet<string> } | { kind: "function"; functionId: string };

export interface WaitingOnPerson {
  /** The groups of the queue inside the scope. */
  groups: WaitingGroup[];
  /** Work items and questions together. Every screen shows this number. */
  count: number;
  /** The work items that wait: each queued item, and each work item a queued question's task works on. The board marks these. */
  caseIds: Set<string>;
}

/**
 * What waits on the person, inside one scope.
 *
 * The server builds the queue. This function only filters it and counts it. The rail, the team tile, the
 * board and the waiting page all read this, so they show the same number. A group with no team reaches a
 * team through its function, when the caller names the team's functions.
 */
export function waitingOnPerson(queue: WaitingQueue | undefined, scope: WaitingScope): WaitingOnPerson {
  const groups = (queue?.groups ?? []).filter((group) => {
    if (scope.kind === "organization") return true;
    if (scope.kind === "function") return group.businessFunctionId === scope.functionId;
    return group.teamId === scope.teamId || (group.businessFunctionId !== null && (scope.functionIds?.has(group.businessFunctionId) ?? false));
  });
  const caseIds = new Set<string>();
  for (const group of groups) {
    for (const item of group.items) caseIds.add(item.case.id);
    for (const question of group.questions) if (question.caseId) caseIds.add(question.caseId);
  }
  return { groups, count: groups.reduce((total, group) => total + group.items.length + group.questions.length + group.rules.length, 0), caseIds };
}

/**
 * The cards of one function's board, before the lanes.
 *
 * One card per work item, with versions of one identity folded. The identity field comes from the stored type,
 * or from the catalog entry when the type was stored before the flag existed. The board and the rail both read
 * this, so they count the same cards.
 */
export function boardCards(items: readonly Case[], fn: BusinessFunction, waiting: ReadonlySet<string>, changing: ReadonlySet<string>): BoardCard[] {
  const identities = identityFields(fn.deliverableTypes, (fn.solutionKey ? findSolution(fn.solutionKey) : null) ?? undefined);
  return foldVersions(
    items.filter((item) => item.businessFunctionId === fn.id).map((item) => cardOf(item, waiting, changing)),
    identities,
  );
}

/** The open cards on a board: every card but a settled one. */
export const openCardCount = (cards: readonly BoardCard[]): number => cards.filter((card) => card.state !== "settled").length;

/** The work items whose approval the person sent back, read from the open approvals. */
export function sentBackCaseIds(approvals: readonly Approval[] | undefined): Set<string> {
  return new Set((approvals ?? []).flatMap((row) => (row.status === "revision_requested" && row.effect?.kind === "publish_deliverable" ? [row.effect.caseId] : [])));
}

/** Split the company's work by team. Pure, so the dashboard and the rail read the same numbers. */
export function splitByTeam(input: {
  teams: readonly Team[];
  functions: readonly BusinessFunction[];
  cases: readonly Case[];
  queue: WaitingQueue | undefined;
  now: number;
  /** The open approvals. A sent-back one moves its work item to Being changed. */
  approvals?: readonly Approval[] | undefined;
}): TeamWork[] {
  const { teams, functions, cases, queue, now } = input;
  const types = indexTypes(functions);
  const changing = sentBackCaseIds(input.approvals);
  return teams.map((team) => {
    const own = functions.filter((fn) => fn.teamId === team.id);
    const ownIds = new Set(own.map((fn) => fn.id));
    const items = cases.filter((item) => item.businessFunctionId !== null && ownIds.has(item.businessFunctionId));
    const waiting = waitingOnPerson(queue, { kind: "team", teamId: team.id, functionIds: ownIds });
    const published = items.filter((item) => isPublished(item, types));
    return {
      team,
      functions: own,
      items,
      waiting: waiting.groups,
      waitingCount: waiting.count,
      waitingCaseIds: waiting.caseIds,
      changingCaseIds: changing,
      approvedNotPublished: items.filter((item) => isApprovedNotPublished(item, types, waiting.caseIds)),
      boardCount: own.reduce((total, fn) => total + openCardCount(boardCards(items, fn, waiting.caseIds, changing)), 0),
      published,
      publishedThisWeek: publishedSince(items, types, now),
      runningCount: own.filter((fn) => fn.status === "running").length,
      pausedFunctions: own.filter((fn) => fn.status === "paused"),
      showsGallery: own.some(showsGallery),
    };
  });
}

/**
 * The company's teams and their work, in one hook.
 *
 * The rail and the team dashboard read the same four queries. React Query gives them one request each,
 * because both call sites build the same keys.
 */
export function useTeamWork(companyId: string) {
  const teams = useTeams(companyId);
  const functions = useBusinessFunctions(companyId);
  // Every status: the board counts the open ones and the gallery counts the finished ones.
  const cases = useCases(companyId, { status: "all" });
  const queue = useWaiting(companyId);
  // Pending and sent-back approvals. A sent-back one names the work item its agent now changes.
  const approvals = useApprovals(companyId, "pending");
  const work = useMemo(
    () => splitByTeam({ teams: teams.data?.items ?? [], functions: functions.data?.items ?? [], cases: cases.data?.items ?? [], queue: queue.data, approvals: approvals.data, now: Date.now() }),
    [teams.data, functions.data, cases.data, queue.data, approvals.data],
  );
  const types = useMemo(() => indexTypes(functions.data?.items ?? []), [functions.data]);
  return {
    teams: teams.data?.items ?? [],
    functions: functions.data?.items ?? [],
    cases: cases.data?.items ?? [],
    queue: queue.data,
    types,
    work,
    isPending: teams.isPending || functions.isPending || cases.isPending,
    error: teams.error ?? functions.error ?? cases.error,
    refetch: () => {
      void teams.refetch();
      void functions.refetch();
      void cases.refetch();
      void queue.refetch();
      void approvals.refetch();
    },
  };
}

/** One connection slot of a function, and when the person skipped it. Null while nobody skipped it. */
export interface ConnectionState {
  slot: SolutionConnection;
  skippedAt: string | null;
  /** True when the work item the slot filed is resolved and the person did not skip it. */
  connected: boolean;
}

/**
 * Task 6.4: each connection slot of a function, read from the work item that slot filed.
 *
 * The work item carries no slot key. Its title is the one `connectionWorkTitle` wrote, so the screen finds it
 * by that title. A declined connection closes its work item with a resolution that starts "Skipped.".
 */
export function connectionStates(solution: Solution | undefined, functionId: string, items: readonly Case[]): ConnectionState[] {
  return (solution?.startingWork.connections ?? []).map((slot) => {
    const title = connectionWorkTitle(slot);
    const item = items.find((candidate) => candidate.businessFunctionId === functionId && candidate.title === title);
    const skipped = item !== undefined && item.status === "resolved" && isSkippedResolution(item.resolution);
    return { slot, skippedAt: skipped ? item.resolvedAt : null, connected: item !== undefined && item.status === "resolved" && !skipped };
  });
}

/**
 * The platform a function publishes through.
 *
 * No column holds it. The solution a function came from declares its connector slots, and the first one is
 * the account the work goes out on, so the chip names that. An optional first slot names a job and no
 * product, so it gets no chip. A later required slot holds files or reads numbers, so it gets no chip either.
 * A connection the person skipped is not real, so it gets no chip: nothing went out on it.
 */
export function platformOf(solution: Solution | undefined, functionId: string, items: readonly Case[]): string | null {
  const state = connectionStates(solution, functionId, items)[0];
  return state && state.slot.required && state.skippedAt === null ? state.slot.label : null;
}

/** The platform chip of one function, from its solution and the work items it filed. Null for no function. */
export function usePlatform(companyId: string, fn: BusinessFunction | null): string | null {
  const solution = useSolution(fn?.solutionKey ?? null);
  // The same query every team screen reads, so this adds no request.
  const cases = useCases(companyId, { status: "all" });
  return fn ? platformOf(solution.data, fn.id, cases.data?.items ?? []) : null;
}

/**
 * The team's own hand-overs: the documents its agents made, newest first.
 * The gallery is organization-wide and has no page yet, so each page filters it here.
 */
export function teamHandOvers(work: TeamWork, items: readonly Artifact[]): Artifact[] {
  return items
    .filter((item) => item.kind === "document" && item.producedByAgentId !== null && work.team.agentIds.includes(item.producedByAgentId))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
