import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CommentReaction,
  QueuedComment,
  Task,
  TaskComment,
  TaskDetail,
  TaskList,
  TaskRelation,
  TaskThread,
  type Actor,
  type QueuedCommentCreate,
  type TaskCommentCreate,
  type TaskCommentPatch,
  type TaskCreateInput,
  type TaskPatch,
  type TaskRelationCreate,
  type TaskStatus,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";
import { pollWhileClosed } from "@/lib/live/stream-state";

/** Spec §6 task filters as the page holds them. */
export interface TaskFilters {
  status?: TaskStatus[] | undefined;
  assignee?: Actor | undefined;
  projectId?: string | undefined;
  parentTaskId?: string | undefined;
  q?: string | undefined;
  /**
   * P6b W10: leave the tasks a routine made out of the list.
   *
   * In an organization that leans on routines, most of the list is their output. Without this control the list
   * cannot be read.
   */
  hideRoutineRuns?: boolean | undefined;
}

/** The query-string form of an actor the server's `ActorParam` reads: `agent:<id>` or `user:<id>`. */
export const actorParam = (actor: Actor): string => `${actor.kind}:${actor.id}`;

/** `status` is a repeated key, the assignee is `kind:id`, a blank `q` is dropped, the cursor goes last. URLSearchParams encodes `:` as `%3A`; the server decodes it. */
export function buildTaskListSearch(filters: TaskFilters, cursor?: string): string {
  const params = new URLSearchParams();
  for (const status of filters.status ?? []) params.append("status", status);
  if (filters.assignee) params.set("assignee", actorParam(filters.assignee));
  if (filters.projectId) params.set("projectId", filters.projectId);
  if (filters.parentTaskId) params.set("parentTaskId", filters.parentTaskId);
  const q = filters.q?.trim();
  if (q) params.set("q", q);
  // Only when on: `hideRoutineRuns=false` in every URL would be noise in every log line and network panel.
  if (filters.hideRoutineRuns) params.set("hideRoutineRuns", "true");
  if (cursor) params.set("cursor", cursor);
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function fetchTasks(companyId: string, filters: TaskFilters, cursor?: string, signal?: AbortSignal): Promise<TaskList> {
  return apiFetch(`/companies/${companyId}/tasks${buildTaskListSearch(filters, cursor)}`, { schema: TaskList, ...(signal ? { signal } : {}) });
}

export function fetchTask(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskDetail> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { schema: TaskDetail, ...(signal ? { signal } : {}) });
}

export function fetchTaskByIdentifier(companyId: string, identifier: string, signal?: AbortSignal): Promise<TaskDetail> {
  return apiFetch(`/companies/${companyId}/tasks/by-identifier/${encodeURIComponent(identifier)}`, { schema: TaskDetail, ...(signal ? { signal } : {}) });
}

export function createTask(companyId: string, input: TaskCreateInput): Promise<Task> {
  return apiFetch(`/companies/${companyId}/tasks`, { method: "POST", body: input, schema: Task });
}

export function patchTask(companyId: string, taskId: string, patch: TaskPatch): Promise<Task> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { method: "PATCH", body: patch, schema: Task });
}

export function deleteTask(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { method: "DELETE" });
}

export function fetchThread(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskThread> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/thread`, { schema: TaskThread, ...(signal ? { signal } : {}) });
}

export function createComment(companyId: string, taskId: string, input: TaskCommentCreate): Promise<TaskComment> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/comments`, { method: "POST", body: input, schema: TaskComment });
}

/** P2: while the task has a live run, a comment is queued for the run's successor (`steer`) or delivered now (`interrupt`). */
export function queueComment(companyId: string, taskId: string, input: QueuedCommentCreate): Promise<QueuedComment> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/queued-comments`, { method: "POST", body: input, schema: QueuedComment });
}

export function patchComment(companyId: string, commentId: string, patch: TaskCommentPatch): Promise<TaskComment> {
  return apiFetch(`/companies/${companyId}/comments/${commentId}`, { method: "PATCH", body: patch, schema: TaskComment });
}

export function deleteComment(companyId: string, commentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/comments/${commentId}`, { method: "DELETE" });
}

/** P9 W4: thumbs up or down on an agent's comment; the server remembers it in the agent's scope. */
export function reactToComment(companyId: string, commentId: string, reaction: CommentReaction): Promise<void> {
  return apiFetch(`/companies/${companyId}/comments/${commentId}/reaction`, { method: "POST", body: reaction });
}

export function createRelation(companyId: string, taskId: string, input: TaskRelationCreate): Promise<TaskRelation> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/relations`, { method: "POST", body: input, schema: TaskRelation });
}

export function deleteRelation(companyId: string, relationId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/relations/${relationId}`, { method: "DELETE" });
}

/** The task list as pages over the server's opaque cursor; `flattenTasks` joins them for rendering. */
export function useTasks(companyId: string, filters: TaskFilters = {}, options: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: queryKeys.tasks(companyId, filters),
    queryFn: ({ pageParam, signal }) => fetchTasks(companyId, filters, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options.enabled ?? true,
  });
}

export function flattenTasks(data: { pages: TaskList[] } | undefined): Task[] {
  return data?.pages.flatMap((page) => page.items) ?? [];
}

export function useTask(companyId: string, taskId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.task(companyId, taskId), queryFn: ({ signal }) => fetchTask(companyId, taskId, signal), enabled: options.enabled ?? true });
}

/** The task page adds a second, polling observer (`refetchInterval` 5 s, `enabled` only while a run is live); TanStack takes the smallest interval across observers. */
export function useTaskByIdentifier(companyId: string, identifier: string, options: { refetchInterval?: number | false; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.taskByIdentifier(companyId, identifier),
    queryFn: ({ signal }) => fetchTaskByIdentifier(companyId, identifier, signal),
    // The live events refresh the task, so the poll slows while the stream is open.
    refetchInterval: () => pollWhileClosed(options.refetchInterval ?? false),
    enabled: options.enabled ?? true,
  });
}

/** One detail query per id (relations carry ids only); results are in the same order as `taskIds`. */
export function useTasksByIds(companyId: string, taskIds: string[]) {
  return useQueries({
    queries: taskIds.map((taskId) => ({ queryKey: queryKeys.task(companyId, taskId), queryFn: ({ signal }: { signal: AbortSignal }) => fetchTask(companyId, taskId, signal) })),
  });
}

/**
 * A task's conversation. `refetchInterval` is what keeps it live while somebody is working on the other side.
 *
 * It had none, so the Chief's page only ever changed when the Boss sent something or reloaded: he answered her
 * question, she went off and worked for minutes, and the page sat on the last thing she had said before his
 * answer. A reload brought in two messages and the live work board at once. There was nothing wrong with the
 * company; the page was simply not asking.
 */
export function useThread(companyId: string, taskId: string, options: { refetchInterval?: number | false; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.thread(companyId, taskId),
    queryFn: ({ signal }) => fetchThread(companyId, taskId, signal),
    refetchInterval: () => pollWhileClosed(options.refetchInterval ?? false),
    enabled: options.enabled ?? true,
  });
}

function invalidateCompany(queryClient: ReturnType<typeof useQueryClient>, companyId: string) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
}

export function useCreateTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskCreateInput) => createTask(companyId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

/** Merges the returned Task into both cached details so the page updates before the refetch lands. */
export function usePatchTask(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: TaskPatch) => patchTask(companyId, taskId, patch),
    onSuccess: (updated) => {
      const merge = (prev: TaskDetail | undefined) => (prev ? { ...prev, ...updated } : prev);
      queryClient.setQueryData<TaskDetail>(queryKeys.task(companyId, taskId), merge);
      queryClient.setQueryData<TaskDetail>(queryKeys.taskByIdentifier(companyId, updated.identifier), merge);
      void invalidateCompany(queryClient, companyId);
    },
    onError: (err) => toastError(err),
  });
}

/** Evicts both cached details (and the thread under the id key) before the invalidation so nothing refetches the deleted task. */
/** P9b: a card dragged to another column. One mutation for the whole board, keyed by the task it moves. */
export function useMoveTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ taskId, status }: { taskId: string; status: TaskStatus }) => patchTask(companyId, taskId, { status }),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useDeleteTask(companyId: string, taskId: string, identifier: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => deleteTask(companyId, taskId),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.task(companyId, taskId) });
      queryClient.removeQueries({ queryKey: queryKeys.taskByIdentifier(companyId, identifier), exact: true });
      void invalidateCompany(queryClient, companyId);
    },
    onError: (err) => toastError(err),
  });
}

export function useCreateComment(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskCommentCreate) => createComment(companyId, taskId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useQueueComment(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: QueuedCommentCreate) => queueComment(companyId, taskId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function usePatchComment(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ commentId, patch }: { commentId: string; patch: TaskCommentPatch }) => patchComment(companyId, commentId, patch),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useReactToComment(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ commentId, reaction }: { commentId: string; reaction: CommentReaction }) => reactToComment(companyId, commentId, reaction),
    onError: (err) => toastError(err),
  });
}

export function useDeleteComment(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (commentId: string) => deleteComment(companyId, commentId),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useCreateRelation(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskRelationCreate) => createRelation(companyId, taskId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useDeleteRelation(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (relationId: string) => deleteRelation(companyId, relationId),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}
