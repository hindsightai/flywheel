"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Pipeline,
  PipelineHealth,
  PipelineList,
  type PipelineCreate,
  type PipelinePatch,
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

export function useCreatePipeline(companyId: string) {
  return usePipelineWrite(companyId, (input: PipelineCreate) => apiFetch(`/companies/${companyId}/pipelines`, { method: "POST", body: input, schema: Pipeline }));
}

export function usePatchPipeline(companyId: string) {
  return usePipelineWrite(companyId, ({ pipelineId, patch }: { pipelineId: string; patch: PipelinePatch }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}`, { method: "PATCH", body: patch, schema: Pipeline }),
  );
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
