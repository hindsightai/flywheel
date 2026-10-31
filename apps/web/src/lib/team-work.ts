"use client";

import { useMemo } from "react";
import type { Artifact, BusinessFunction, Case, DeliverableType, Solution, Team, WaitingGroup, WaitingQueue } from "@hindsight-os/shared";
import { useCases } from "@/lib/api/cases";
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
  /** Open deliverables whose work task is done and that do not wait on the person. Nobody sent them on. */
  approvedNotPublished: Case[];
  /** Open work items in this team's functions. */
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
  return { groups, count: groups.reduce((total, group) => total + group.items.length + group.questions.length, 0), caseIds };
}

/** Split the company's work by team. Pure, so the dashboard and the rail read the same numbers. */
export function splitByTeam(input: { teams: readonly Team[]; functions: readonly BusinessFunction[]; cases: readonly Case[]; queue: WaitingQueue | undefined; now: number }): TeamWork[] {
  const { teams, functions, cases, queue, now } = input;
  const types = indexTypes(functions);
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
      approvedNotPublished: items.filter((item) => isApprovedNotPublished(item, types, waiting.caseIds)),
      boardCount: items.filter((item) => item.status === "open").length,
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
  const work = useMemo(
    () => splitByTeam({ teams: teams.data?.items ?? [], functions: functions.data?.items ?? [], cases: cases.data?.items ?? [], queue: queue.data, now: Date.now() }),
    [teams.data, functions.data, cases.data, queue.data],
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
    },
  };
}

/**
 * The platform a function publishes through.
 *
 * No column holds it. The solution a function came from declares its connector slots, and the first required
 * one is the account the work goes out on, so the chip names that. A function whose solution declares no
 * required connection gets no chip rather than a guessed one.
 */
export function platformOf(solution: Solution | undefined): string | null {
  const connection = solution?.startingWork.connections.find((slot) => slot.required) ?? solution?.startingWork.connections[0];
  return connection?.label ?? null;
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
