"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AutomationExecutionList,
  Case,
  CaseAttention,
  CaseBlockerList,
  CaseEventList,
  CaseList,
  CaseRollup,
  CaseTree,
  Pipeline,
  PipelineHealth,
  PipelineList,
  type CaseBlockerCreate,
  type CaseCreate,
  type CasePatch,
  type PipelineCreate,
  type PipelinePatch,
  type PipelineStageCreate,
  type PipelineStagePatch,
  type PipelineTransition,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** One prefix: a move changes the case, the stage counts, the health page and the queue together. */
function useCaseWrite<TArgs, TResult>(companyId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.casesRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePipelines(companyId: string) {
  return useQuery({ queryKey: queryKeys.pipelines(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/pipelines`, { schema: PipelineList, signal }) });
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
  return useCaseWrite(companyId, (input: PipelineCreate) => apiFetch(`/companies/${companyId}/pipelines`, { method: "POST", body: input, schema: Pipeline }));
}

export function usePatchPipeline(companyId: string) {
  return useCaseWrite(companyId, ({ pipelineId, patch }: { pipelineId: string; patch: PipelinePatch }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}`, { method: "PATCH", body: patch, schema: Pipeline }),
  );
}

export function useDeletePipeline(companyId: string) {
  return useCaseWrite(companyId, (pipelineId: string) => apiFetch(`/companies/${companyId}/pipelines/${pipelineId}`, { method: "DELETE" }));
}

export function useAddStage(companyId: string) {
  return useCaseWrite(companyId, ({ pipelineId, input }: { pipelineId: string; input: PipelineStageCreate }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages`, { method: "POST", body: input, schema: Pipeline }),
  );
}

export function usePatchStage(companyId: string) {
  return useCaseWrite(companyId, ({ pipelineId, stageId, patch }: { pipelineId: string; stageId: string; patch: PipelineStagePatch }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages/${stageId}`, { method: "PATCH", body: patch, schema: Pipeline }),
  );
}

export function useRemoveStage(companyId: string) {
  return useCaseWrite(companyId, ({ pipelineId, stageId }: { pipelineId: string; stageId: string }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/stages/${stageId}`, { method: "DELETE", schema: Pipeline }),
  );
}

/** The whole graph at once: a pipeline half-rewired routes work into a dead end. */
export function usePutTransitions(companyId: string) {
  return useCaseWrite(companyId, ({ pipelineId, transitions }: { pipelineId: string; transitions: PipelineTransition[] }) =>
    apiFetch(`/companies/${companyId}/pipelines/${pipelineId}/transitions`, { method: "PUT", body: { transitions }, schema: Pipeline }),
  );
}

export function useCases(companyId: string, query: { pipelineId?: string; stageId?: string; status?: string; claimed?: boolean } = {}) {
  const search = new URLSearchParams();
  if (query.pipelineId) search.set("pipelineId", query.pipelineId);
  if (query.stageId) search.set("stageId", query.stageId);
  search.set("status", query.status ?? "open");
  if (query.claimed !== undefined) search.set("claimed", String(query.claimed));
  const view = search.toString();
  return useQuery({ queryKey: queryKeys.cases(companyId, view), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases?${view}`, { schema: CaseList, signal }) });
}

export function useCase(companyId: string, caseId: string) {
  return useQuery({ queryKey: queryKeys.case(companyId, caseId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}`, { schema: Case, signal }) });
}

export function useCaseEvents(companyId: string, caseId: string) {
  return useQuery({ queryKey: queryKeys.caseEvents(companyId, caseId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}/events`, { schema: CaseEventList, signal }) });
}

export function useCaseAutomation(companyId: string, caseId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.caseAutomation(companyId, caseId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}/automation`, { schema: AutomationExecutionList, signal }),
    enabled,
  });
}

export function useCaseTree(companyId: string, caseId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.caseTree(companyId, caseId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}/tree`, { schema: CaseTree, signal }), enabled });
}

export function useCaseRollup(companyId: string, caseId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.caseRollup(companyId, caseId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}/rollup`, { schema: CaseRollup, signal }), enabled });
}

export function useCaseBlockers(companyId: string, caseId: string, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.case(companyId, caseId), "blockers"],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/cases/${caseId}/blockers`, { schema: CaseBlockerList, signal }),
    enabled,
  });
}

export function useReviewQueue(companyId: string) {
  return useQuery({ queryKey: queryKeys.reviewQueue(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/review-queue`, { schema: CaseList, signal }) });
}

export function useCaseAttention(companyId: string) {
  return useQuery({ queryKey: queryKeys.caseAttention(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/case-attention`, { schema: CaseAttention, signal }) });
}

export function useFileCase(companyId: string) {
  return useCaseWrite(companyId, (input: CaseCreate) => apiFetch(`/companies/${companyId}/cases`, { method: "POST", body: input, schema: Case }));
}

export function usePatchCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, patch }: { caseId: string; patch: CasePatch }) => apiFetch(`/companies/${companyId}/cases/${caseId}`, { method: "PATCH", body: patch, schema: Case }));
}

export function useClaimCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, agentId }: { caseId: string; agentId: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/claim`, { method: "POST", body: { agentId }, schema: Case }),
  );
}

export function useReleaseCase(companyId: string) {
  return useCaseWrite(companyId, (caseId: string) => apiFetch(`/companies/${companyId}/cases/${caseId}/release`, { method: "POST", schema: Case }));
}

export function useTransitionCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, toStageId, note }: { caseId: string; toStageId: string; note?: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/transition`, { method: "POST", body: { toStageId, note: note ?? "" }, schema: Case }),
  );
}

export function useResolveCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, resolution }: { caseId: string; resolution: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/resolve`, { method: "POST", body: { resolution }, schema: Case }),
  );
}

export function useReopenCase(companyId: string) {
  return useCaseWrite(companyId, (caseId: string) => apiFetch(`/companies/${companyId}/cases/${caseId}/reopen`, { method: "POST", schema: Case }));
}

export function useBlockCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, input }: { caseId: string; input: CaseBlockerCreate }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/blockers`, { method: "POST", body: input, schema: Case }),
  );
}

export function useUnblockCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, blockerId }: { caseId: string; blockerId: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/blockers/${blockerId}`, { method: "DELETE", schema: Case }),
  );
}

export function useNoteOnCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, body }: { caseId: string; body: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/notes`, { method: "POST", body: { body }, schema: CaseEventList }),
  );
}

export function useRetryAutomation(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, executionId }: { caseId: string; executionId: string }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/automation/${executionId}/retry`, { method: "POST", schema: AutomationExecutionList }),
  );
}

export function useRerunStage(companyId: string) {
  return useCaseWrite(companyId, (caseId: string) => apiFetch(`/companies/${companyId}/cases/${caseId}/automation/rerun`, { method: "POST", schema: AutomationExecutionList }));
}

/**
 * Answer a work item that asks a person something.
 *
 * P2.3 shipped `POST .../cases/{id}/answer` and nothing called it, so a setup work item had no way to be
 * answered from the product. A `decide` sends the person's own words, or one of the options it offers. A `do`
 * sends the confirmation.
 */
export function useAnswerCase(companyId: string) {
  return useCaseWrite(companyId, ({ caseId, body }: { caseId: string; body: { optionKey?: string; confirmed?: boolean; declined?: boolean; note?: string } }) =>
    apiFetch(`/companies/${companyId}/cases/${caseId}/answer`, { method: "POST", body, schema: Case }),
  );
}
