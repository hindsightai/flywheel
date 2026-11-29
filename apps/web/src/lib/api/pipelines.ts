"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Pipeline,
  PipelineHealth,
  PipelineList,
  StageHistory,
  type PipelineStageCreate,
  type PipelineStagePatch,
  type PipelineTransition,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * A function's stages and the moves between them.
 *
 * Every write invalidates the whole organization: a stage change moves what the board draws, what the
 * function page counts and which agent owns a task.
 */
function usePipelineWrite<TArgs, TResult>(companyId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePipelines(companyId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.pipelines(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/pipelines`, { schema: PipelineList, signal }), enabled });
}

export function usePipeline(companyId: string, pipelineId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.pipeline(companyId, pipelineId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/pipelines/${pipelineId}`, { schema: Pipeline, signal }),
    // A business function may have no stages yet. No id, no request.
    enabled: enabled && pipelineId !== "",
  });
}

export function usePipelineHealth(companyId: string, pipelineId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.pipelineHealth(companyId, pipelineId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/health`, { schema: PipelineHealth, signal }),
    enabled,
  });
}

/**
 * One stage in full, with the text of its skill and its history, newest first. A page holds 50 items. A screen asks
 * for the history of a stage when it shows that stage.
 */
export function useStageHistory(companyId: string, pipelineId: string, stageId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.stageHistory(companyId, pipelineId, stageId),
    queryFn: ({ pageParam, signal }) =>
      apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages/${stageId}/history${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`, { schema: StageHistory, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
}

export function useDeletePipeline(companyId: string) {
  return usePipelineWrite(companyId, (pipelineId: string) => apiFetch(`/companies/${companyId}/pipelines/${pipelineId}`, { method: "DELETE" }));
}

export function useAddStage(companyId: string) {
  return usePipelineWrite(companyId, ({ pipelineId, input }: { pipelineId: string; input: PipelineStageCreate }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages`, { method: "POST", body: input, schema: Pipeline }),
  );
}

export function usePatchStage(companyId: string) {
  return usePipelineWrite(companyId, ({ pipelineId, stageId, patch }: { pipelineId: string; stageId: string; patch: PipelineStagePatch }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages/${stageId}`, { method: "PATCH", body: patch, schema: Pipeline }),
  );
}

export function useRemoveStage(companyId: string) {
  return usePipelineWrite(companyId, ({ pipelineId, stageId }: { pipelineId: string; stageId: string }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages/${stageId}`, { method: "DELETE", schema: Pipeline }),
  );
}

/** The whole graph at once: a pipeline half-rewired routes work into a dead end. */
export function usePutTransitions(companyId: string) {
  return usePipelineWrite(companyId, ({ pipelineId, transitions }: { pipelineId: string; transitions: PipelineTransition[] }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/transitions`, { method: "PUT", body: { transitions }, schema: Pipeline }),
  );
}
