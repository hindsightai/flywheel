"use client";

import type { BoardSeed } from "./board-prefetch";
import { useMemo } from "react";
import type { BusinessFunction, DeliverableType, Solution, SolutionConnection, Task, TaskListItem, Team, WaitingGroup, WaitingQueue } from "@hindsightai/shared";
import { isSkippedResolution, kindToolName } from "@hindsightai/shared";
import { useNow } from "next-intl";
import { futureDeliveryCheck, startOfToday, type AskVerb } from "@/components/teams/board-lanes";
import {useMailbox} from "@/lib/api/mailbox";
import { useImprovements } from "@/lib/api/improvements";
import { useSolution, useSolutionsByKey } from "@/lib/api/solutions";
import { useBoardTasks, useBusinessFunctions, useFunctionTasks, useTeams, useWaiting } from "@/lib/api/teams";
import { showsGallery } from "@/lib/traits";

/** Every type the company's functions declare, by id. What tells a deliverable from a work product. */
export type TypeIndex = Map<string, DeliverableType>;

export function indexTypes(functions: readonly BusinessFunction[]): TypeIndex {
  const index: TypeIndex = new Map();
  for (const fn of functions) for (const type of fn.deliverableTypes) index.set(type.id, type);
  return index;
}

export function hasInternalResults(functions: readonly BusinessFunction[]) {
  return functions.some(fn => fn.deliverableTypes.some(type => type.completedBy === "internal_assignment"));
}


/**
 * What one team is doing, counted from tasks.
 *
 * Every number here counts rows. Spec section 6.2 rule 3 forbids adding numbers from different platforms, so
 * no figure on a team screen comes from a platform at all. What went out is counted from work products, which
 * the screens read with `useWorkProducts`.
 */
export interface TeamWork {
  team: Team;
  functions: BusinessFunction[];
  /** Tasks of the team, including one-off work, in every status. */
  items: TaskListItem[];
  /** What this team owes a person, and the questions its agents ask, by function. */
  waiting: WaitingGroup[];
  /** Everything in the queue together. The dashboard tile and its section count this. */
  waitingCount: number;
  /** The tasks that wait on the person. The board puts these in its waiting lane. */
  waitingTaskIds: Set<string>;
  /** What each waiting task asks the person to do, when the queue says. */
  waitingVerbs: Map<string, AskVerb>;
  /** The tasks whose `approve` request the person sent back. The board puts these in its Being changed lane. */
  changingTaskIds: Set<string>;
  /** The open tasks on the team's Task Board. The board's heading counts the same. */
  boardCount: number;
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
  /** Everything in the queue together. Every screen shows this number. */
  count: number;
  /** The tasks that wait: each task a pending request is on. The board marks these. */
  taskIds: Set<string>;
  /** What the person owes on a task: an answer to a question, or a thing to do. */
  verbs: Map<string, AskVerb>;
}

/** The verb of a request, from its kind. A question is decided. A confirmation is done. */
const VERB_OF: Partial<Record<string, AskVerb>> = { questions: "decide", confirmation: "do" };

/**
 * What waits on the person, inside one scope.
 *
 * The server builds the queue. This function only filters it and counts it. The rail, the team tile, the
 * board and the waiting page all read this, so they show the same number. A group with no team reaches a
 * team through its function, when the caller names the team's functions. A group with no team and no function,
 * such as a sign-in, belongs to every team, so each team's list shows it.
 */
export function waitingOnPerson(queue: WaitingQueue | undefined, scope: WaitingScope): WaitingOnPerson {
  const groups = (queue?.groups ?? []).filter((group) => {
    if (scope.kind === "organization") return true;
    if (scope.kind === "function") return group.businessFunctionId === scope.functionId;
    if (group.teamId === null && group.businessFunctionId === null) return true;
    return group.teamId === scope.teamId || (group.businessFunctionId !== null && (scope.functionIds?.has(group.businessFunctionId) ?? false));
  });
  const taskIds = new Set<string>();
  const verbs = new Map<string, AskVerb>();
  for (const group of groups) {
    for (const question of group.questions) {
      taskIds.add(question.taskId);
      const verb = VERB_OF[question.kind];
      if (verb && !verbs.has(question.taskId)) verbs.set(question.taskId, verb);
    }
  }
  return { groups, count: groups.reduce((total, group) => total + group.questions.length + group.rules.length + group.signIns.length, 0), taskIds, verbs };
}

/**
 * A task the board shows: every task of the function but two. The standing task is a container nobody works. An
 * optional setup task has no assignee, so on the board it would sit with nobody to move it. It is under "Ways to do
 * better" instead.
 */
export const onBoard = (item: Task, fn: BusinessFunction): boolean => item.id !== fn.standingTaskId && !item.setupOptional;

/**
 * Part 1: mark each task the list of ways to do better names as optional.
 *
 * Migration 0042 added `setup_optional`, so a task made before it reads false. The list reads the request itself,
 * so it still names that task. A task the list does not name is returned as it is.
 */
export function markOptional<T extends Task>(items: readonly T[], optionalIds: ReadonlySet<string>): T[] {
  if (optionalIds.size === 0) return [...items];
  return items.map((item) => (item.setupOptional || !optionalIds.has(item.id) ? item : { ...item, setupOptional: true }));
}

/** A one-off task belongs to its explicitly chosen team, or to its assignee's team when none was chosen. */
function ownsOneOff(team: Team, item: Task): boolean {
  if (item.businessFunctionId !== null) return false;
  if (item.teamId) return item.teamId === team.id;
  return item.assignee?.kind === "agent" && team.agentIds.includes(item.assignee.id);
}

/** Filter an already scoped team’s tasks to the work displayed on its board. */
export function boardTasks<T extends Task>(items: readonly T[], functions: readonly BusinessFunction[]): T[] {
  const byId = new Map(functions.map((fn) => [fn.id, fn]));
  return items.filter((item) => {
    if (item.businessFunctionId === null) return !item.setupOptional;
    const fn = byId.get(item.businessFunctionId);
    return fn !== undefined && onBoard(item, fn);
  });
}

/** A task that is not done, not cancelled and not scheduled. A scheduled task waits for its day, so the stall check leaves it out. */
export const isOpenTask = (item: Pick<TaskListItem, "status" | "finalStageWait">, now = Date.now()): boolean =>
  item.status !== "done" && item.status !== "cancelled" && item.status !== "scheduled" && !futureDeliveryCheck(item, now);

/**
 * PRD 4.4: when the next planned work starts, for tasks with work on the schedule and none in progress. Null when
 * nothing is scheduled or work is in progress.
 */
export function nextScheduledTask<T extends Pick<Task, "status" | "startsAt" | "blockedReason">>(items: readonly T[]): T | undefined {
  if (items.some(item => item.status === "in_progress")) return undefined;
  return items.filter(item => item.status === "scheduled" && item.startsAt && item.blockedReason?.code !== "wip_cap")
    .sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!))[0];
}

/** The tasks whose `approve` request the person sent back for a change, read from the queue. */
export function sentBackTaskIds(queue: WaitingQueue | undefined): Set<string> {
  return new Set(queue?.changeRequestedTaskIds ?? []);
}

/** Split the company's work by team. Pure, so the dashboard and the rail read the same numbers. */
export function splitByTeam(input: {
  teams: readonly Team[];
  functions: readonly BusinessFunction[];
  tasks: readonly TaskListItem[];
  queue: WaitingQueue | undefined;
  now?: number;
}): TeamWork[] {
  const { teams, functions, tasks, queue } = input;
  const changing = sentBackTaskIds(queue);
  return teams.map((team) => {
    const own = functions.filter((fn) => fn.teamId === team.id);
    const ownIds = new Set(own.map((fn) => fn.id));
    const items = tasks.filter((item) => (item.businessFunctionId !== null && ownIds.has(item.businessFunctionId)) || ownsOneOff(team, item));
    const waiting = waitingOnPerson(queue, { kind: "team", teamId: team.id, functionIds: ownIds });
    return {
      team,
      functions: own,
      items,
      waiting: waiting.groups,
      waitingCount: waiting.count,
      waitingTaskIds: waiting.taskIds,
      waitingVerbs: waiting.verbs,
      changingTaskIds: changing,
      boardCount: boardTasks(items, own).filter(item => isOpenTask(item, input.now)).length,
      runningCount: own.filter((fn) => fn.status === "running").length,
      pausedFunctions: own.filter((fn) => fn.status === "paused"),
      showsGallery: own.some(showsGallery),
    };
  });
}

/** The board reads only cards for this team and the current local day. */
export function useTeamBoard(companyId: string, teamSlug: string, seed?: BoardSeed) {
  const teams = useTeams(companyId);
  const team = teams.data?.items.find(row => row.slug === teamSlug);
  const functions = useBusinessFunctions(companyId);
  const own = useMemo(() => functions.data?.items.filter(fn => fn.teamId === team?.id) ?? [], [functions.data, team]);
  const now = useNow({ updateInterval: 30_000 }).getTime();
  const cards = useBoardTasks(companyId, team?.id, new Date(startOfToday(now)).toISOString(), seed);
  const queue = useWaiting(companyId);
  const waiting = useMemo(() => waitingOnPerson(queue.data, {
    kind: "team", teamId: team?.id ?? "", functionIds: new Set(own.map(fn => fn.id)),
  }), [queue.data, team, own]);
  const improvements = useImprovements(companyId);
  const items = useMemo(() => {
    const excluded = new Set(own.map(fn => fn.standingTaskId));
    for (const item of improvements.data?.items ?? []) excluded.add(item.taskId);
    return (cards.data ?? []).filter(card => !excluded.has(card.id));
  }, [cards.data, own, improvements.data]);
  return {
    team, functions: own, items, waiting, now,
    isPending: teams.isPending || functions.isPending || (!!team && cards.isPending),
    error: teams.error ?? functions.error ?? cards.error,
    refetch: () => {
      void teams.refetch();
      void functions.refetch();
      if (team) void cards.refetch();
      void queue.refetch();
      void improvements.refetch();
    },
  };
}

/**
 * The company's teams and their work, in one hook.
 *
 * The rail and the team dashboard read the same four queries. React Query gives them one request each,
 * because both call sites build the same keys.
 */
export function useTeamWork(companyId: string, teamSlug?: string) {
  const counts=useMailbox(companyId).data?.teamNeedsActionCounts;
  const teams = useTeams(companyId);
  const functions = useBusinessFunctions(companyId);
  // Every status: the board counts the open ones and the gallery counts the finished ones.
  const scopedTeam = teams.data?.items.find((team) => team.slug === teamSlug);
  const readTasks = teamSlug === undefined || scopedTeam !== undefined;
  const tasks = useFunctionTasks(companyId, { teamId: scopedTeam?.id, enabled: readTasks });
  // The pending requests, and the tasks the person sent back for a change.
  const queue = useWaiting(companyId);
  // Part 1: the open setup tasks that hold nothing. They mark the tasks made before `setupOptional` existed.
  const improvements = useImprovements(companyId);
  const marked = useMemo(
    () => markOptional(tasks.data ?? [], new Set((improvements.data?.items ?? []).map((item) => item.taskId))),
    [tasks.data, improvements.data],
  );
  const now = useNow({ updateInterval: 30_000 }).getTime();
  const work = useMemo(() => {
    const visibleTeams = teamSlug === undefined ? (teams.data?.items ?? []) : scopedTeam ? [scopedTeam] : [];
    const grouped = splitByTeam({ teams: visibleTeams, functions: functions.data?.items ?? [], tasks: marked, queue: queue.data, now });
    return grouped.map((entry) => counts ? { ...entry, waitingCount: counts[entry.team.slug] ?? 0 } : entry);
  }, [teamSlug, scopedTeam, teams.data, functions.data, marked, queue.data, counts, now]);
  const types = useMemo(() => indexTypes(functions.data?.items ?? []), [functions.data]);
  return {
    teams: teams.data?.items ?? [],
    functions: functions.data?.items ?? [],
    tasks: marked,
    queue: queue.data,
    types,
    now,
    work,
    isPending: teams.isPending || functions.isPending || (readTasks && tasks.isPending),
    error: teams.error ?? functions.error ?? tasks.error,
    refetch: () => {
      void teams.refetch();
      void functions.refetch();
      if (readTasks) void tasks.refetch();
      void queue.refetch();
      void improvements.refetch();
    },
  };
}

/** One connection slot of a function, and when the person skipped it. Null while nobody skipped it. */
export interface ConnectionState {
  slot: SolutionConnection;
  skippedAt: string | null;
  /** True when the task the slot made is done and the person did not skip it. */
  connected: boolean;
  /** The task the slot made at install. Null when the screen cannot find it. */
  task: Task | null;
}

/**
 * Each read slot of a function, read from the task that slot made at install.
 *
 * The task carries the slot's key in `setupSlotKey`. A task with no key is one the migration could not match: the
 * screen shows that slot as not connected, as it shows a missing task. A declined connection closes its task with
 * a resolution that starts "Skipped.".
 *
 * A suggested slot makes no task at install. It is listed only after the lead raises it and a task exists.
 */
export function connectionStates(solution: Solution | undefined, functionId: string, items: readonly Task[]): ConnectionState[] {
  return (solution?.startingWork.connections ?? []).flatMap((slot) => {
    const item = items.find((candidate) => candidate.businessFunctionId === functionId && candidate.setupSlotKey === slot.key) ?? null;
    if (slot.level === "suggested" && item === null) return [];
    const done = item !== null && item.status === "done";
    const skipped = done && isSkippedResolution(item.resolution);
    return [{ slot, skippedAt: skipped ? (item.completedAt ?? item.updatedAt) : null, connected: done && !skipped, task: item }];
  });
}

/** The tool a slot is filled by: the one the person picked, else the suggested one. Null when neither is known. */
export function toolOfSlot(state: ConnectionState): string | null {
  const identity = state.task?.setupToolIdentity ?? state.slot.suggested;
  return identity ? kindToolName(identity) : null;
}

/**
 * The platform a function publishes through: the tool of its first read slot.
 *
 * A first slot that is not required gets no chip. A slot the person skipped gets no chip: nothing went out on it.
 */
export function platformOf(solution: Solution | undefined, functionId: string, items: readonly Task[]): string | null {
  const state = connectionStates(solution, functionId, items)[0];
  return state && state.slot.level === "required" && state.skippedAt === null ? toolOfSlot(state) : null;
}

/** The platform chip of one function, from its solution and the tasks it made. Null for no function. */
export function usePlatform(companyId: string, fn: BusinessFunction | null): string | null {
  const solution = useSolution(fn?.solutionKey ?? null);
  // The same query every team screen reads, so this adds no request.
  const tasks = useFunctionTasks(companyId);
  return fn ? platformOf(solution.data, fn.id, tasks.data ?? []) : null;
}

/** Does any of these functions report through a platform? The same rule as the chip on a card. */
export function useReadsAPlatform(companyId: string, functions: readonly BusinessFunction[]): boolean {
  const keys = [...new Set(functions.map((fn) => fn.solutionKey).filter((key): key is string => Boolean(key)))];
  const solutions = useSolutionsByKey(keys);
  const tasks = useFunctionTasks(companyId);
  return functions.some((fn) => {
    const solution = solutions[keys.indexOf(fn.solutionKey ?? "")]?.data;
    return platformOf(solution, fn.id, tasks.data ?? []) !== null;
  });
}
