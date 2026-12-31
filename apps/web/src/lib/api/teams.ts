"use client";

import { initialBoardCards, type BoardSeed } from "@/lib/board-prefetch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BusinessFunction, BusinessFunctionList, NorthStar, TaskBoardList, type TaskBoardItem, TaskList, type NorthStarSet, Team, TeamList, WaitingQueue, type BusinessFunctionPatch, type BusinessFunctionStatus, type FunctionTraits, type TaskListItem, type TeamPatch } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function useRetryTeamPlanLimit(companyId: string) {
  const client = useQueryClient();
  const onError = useErrorToast();
  return useMutation({
    mutationFn: (teamId: string) => apiFetch(`/companies/${companyId}/teams/${teamId}/retry-plan-limit`, { method: "POST" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError,
  });
}

/** The company's teams, with who leads each and who is in it. */
export function useTeams(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.teams(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/teams`, { schema: TeamList, signal }), enabled: (options.enabled ?? true) && companyId !== "" });
}

/**
 * UX fixes, Task 5: the person renames a team in its Settings. The team keeps the function's name until then.
 *
 * The slug stays. The boss changes it in its own field.
 */
export function useRenameTeam(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ teamId, name }: { teamId: string; name: string }) => apiFetch(`/companies/${companyId}/teams/${teamId}`, { method: "PATCH", body: { name } satisfies TeamPatch, schema: Team }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.teams(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * The boss changes the team's slug, and with it the team's address. The old address keeps opening the team.
 *
 * The new team goes into the list before anything refetches, so the page at the new address finds the team at
 * once. Every other read of the organization is refreshed too, because the waiting queue and the overview carry
 * the team's slug in their links. The caller shows the error beside the field, so there is no toast.
 */
export function useChangeTeamSlug(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, slug }: { teamId: string; slug: string }) => apiFetch(`/companies/${companyId}/teams/${teamId}`, { method: "PATCH", body: { slug } satisfies TeamPatch, schema: Team }),
    onSuccess: (changed) => {
      queryClient.setQueryData<TeamList>(queryKeys.teams(companyId), (list) => (list ? { ...list, items: list.items.map((team) => (team.id === changed.id ? changed : team)) } : list));
      void queryClient.invalidateQueries();
    },
  });
}

/**
 * Change a team: its lead or its members. Members are the whole list, replaced. An agent left out keeps its job and
 * leaves the team. The agents list is refreshed too, because the rail and the rows read who is in which team.
 */
export function usePatchTeam(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ teamId, patch }: { teamId: string; patch: TeamPatch }) => apiFetch(`/companies/${companyId}/teams/${teamId}`, { method: "PATCH", body: patch, schema: Team }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.teams(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

/** Pause a running business function, or start a paused one again. */
export function useSetFunctionStatus(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ functionId, status }: { functionId: string; status: BusinessFunctionStatus }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}`, { method: "PATCH", body: { status }, schema: BusinessFunction }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.businessFunctions(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Replace the traits of a business function. The API takes the whole set, so the caller sends all seven. */
export function useSetFunctionTraits(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ functionId, traits }: { functionId: string; traits: FunctionTraits }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}`, { method: "PATCH", body: { traits }, schema: BusinessFunction }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.businessFunctions(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * Change the pacing of a business function, and who reads its results. The body holds only the keys the person
 * changed. The server writes each key over the stored values. Null for the reader gives the job back to the lead.
 */
export function useChangeFunctionPacing(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ functionId, change }: { functionId: string; change: Pick<BusinessFunctionPatch, "pacing" | "resultReaderAgentId"> }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}`, { method: "PATCH", body: change, schema: BusinessFunction }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.businessFunctions(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * Every business function in the company, with its traits, its types and its promise.
 *
 * One read for the whole company rather than one per team. The rail draws every team at once, so a read per
 * team would be a request per row before the first screen appears.
 */
export function useBusinessFunctions(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.businessFunctions(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions`, { schema: BusinessFunctionList, signal }),
    // The rail reads the teams before the organization resolves. An empty id is never a real one.
    enabled: (options.enabled ?? true) && companyId !== "",
  });
}

export function useBoardTasks(companyId: string, teamId: string | undefined, since: string, seed?: BoardSeed) {
  return useQuery({
    queryKey: [...queryKeys.functionTasks(companyId), teamId, "board", since],
    enabled: Boolean(teamId),
    initialData: () => initialBoardCards(seed, companyId, teamId, since),
    initialDataUpdatedAt: () => seed?.at,
    queryFn: async ({ signal }) => {
      const items: TaskBoardItem[] = [];
      const search = new URLSearchParams({ teamId: teamId!, since, limit: "200" });
      for (;;) {
        const page: TaskBoardList = await apiFetch(`/companies/${companyId}/tasks/board?${search}`, { schema: TaskBoardList, signal });
        items.push(...page.items);
        if (!page.nextCursor) return items;
        search.set("cursor", page.nextCursor);
      }
    },
  });
}

/** The most pages one read follows. 20 pages of 200 is 4,000 tasks. */
const MAX_PAGES = 20;

/**
 * Team work in every status, newest first. A team board requests only its team so other teams’ tasks
 * cannot fill its pages. Organization-wide counts use the same query without a team filter.
 */
export async function fetchFunctionTasks(companyId: string, signal?: AbortSignal, teamId?: string): Promise<TaskListItem[]> {
  const items: TaskListItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const search = new URLSearchParams({ teamWork: "true", limit: "200" });
    if (teamId) search.set("teamId", teamId);
    if (cursor) search.set("cursor", cursor);
    const body: TaskList = await apiFetch(`/companies/${companyId}/tasks?${search.toString()}`, { schema: TaskList, ...(signal ? { signal } : {}) });
    items.push(...body.items);
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  return items;
}

/**
 * The work of every function: the tasks the board, the gallery, setup and the function pages read.
 *
 * One read for the whole company, for the same reason as the functions: the rail counts every team at once.
 */
export function useFunctionTasks(companyId: string, options: { enabled?: boolean; teamId?: string | undefined } = {}) {
  return useQuery({
    queryKey: options.teamId ? [...queryKeys.functionTasks(companyId), options.teamId] : queryKeys.functionTasks(companyId),
    queryFn: ({ signal }) => fetchFunctionTasks(companyId, signal, options.teamId),
    enabled: (options.enabled ?? true) && companyId !== "",
  });
}

/**
 * Waiting on you: every pending request, grouped by the function its task works for.
 *
 * The server builds the list. The screen reads `groups`, filters by function, and never computes its own union of
 * the sources. `changeRequestedTaskIds` names the tasks the person sent back for a change.
 */
export function useWaiting(companyId: string) {
  return useQuery({
    queryKey: queryKeys.waiting(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/waiting`, { schema: WaitingQueue, signal }),
    // The rail mounts before the route's company resolves. No id, no request.
    enabled: companyId !== "",
  });
}

/** PRD 5.1: the person sets the north star of a function. The server ends the active one and writes the new one. */
export function useSetNorthStar(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ functionId, northStar }: { functionId: string; northStar: NorthStarSet }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}/north-star`, { method: "PUT", body: northStar, schema: NorthStar }),
    onSuccess: (_, { functionId }) => void queryClient.invalidateQueries({ queryKey: queryKeys.progress(companyId, functionId) }),
    onError: (err) => toastError(err),
  });
}
