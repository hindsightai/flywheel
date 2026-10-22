"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BundleDecideResult,
  Decision,
  DecisionArchiveProposal,
  DecisionArchiveResult,
  DecisionList,
  DecisionModelAvailability,
  DecisionModelHistory,
  DecisionModelSetting,
  DecisionModelTest,
  DecisionQueue,
  DecisionQueueList,
  DecisionRetention,
  DecisionStats,
  DecisionTrainingExample,
  DecisionTrainingExampleList,
  DecisionTrainingPreview,
  type BundleDecideRequest,
  type DecideRequest,
  type DecisionCreate,
  type DecisionQueueCreate,
  type DecisionQueuePatch,
  type DecisionRetentionPatch,
  type DecisionTrainingExampleCreate,
  type DecisionTrainingExamplePatch,
  type TriageDecision,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Every write invalidates the whole decisions prefix.
 *
 * Answering one changes the list, the stats, the queue counts, the queue's items and what the export holds.
 * Naming each of those at every call site is how one of them goes stale, so the prefix is named once here.
 */
function useDecisionWrite<TArgs, TResult>(companyId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.decisionsRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useDecisions(companyId: string, options: { status?: string; archived?: boolean } = {}) {
  const status = options.status ?? "open";
  const archived = options.archived ?? false;
  const view = `${status}:${archived}`;
  return useQuery({
    queryKey: queryKeys.decisions(companyId, view),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions?status=${status}&archived=${archived}`, { schema: DecisionList, signal }),
  });
}

export function useDecision(companyId: string, decisionId: string) {
  return useQuery({ queryKey: queryKeys.decision(companyId, decisionId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions/${decisionId}`, { schema: Decision, signal }) });
}

export function useDecisionStats(companyId: string) {
  return useQuery({ queryKey: queryKeys.decisionStats(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions/stats`, { schema: DecisionStats, signal }) });
}

/** The same question, answered before. Null is the common case and renders nothing. */
export function usePriorAnswer(companyId: string, decisionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.decisionPrior(companyId, decisionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions/${decisionId}/prior-answer`, { schema: DecisionTrainingExample.nullable(), signal }),
    enabled,
  });
}

export function useRaiseDecision(companyId: string) {
  return useDecisionWrite(companyId, (body: DecisionCreate) => apiFetch(`/companies/${companyId}/decisions`, { method: "POST", body, schema: Decision }));
}

export function useDecide(companyId: string) {
  return useDecisionWrite(companyId, ({ decisionId, body }: { decisionId: string; body: DecideRequest }) =>
    apiFetch(`/companies/${companyId}/decisions/${decisionId}/decide`, { method: "POST", body, schema: Decision }),
  );
}

export function useBundleDecide(companyId: string) {
  return useDecisionWrite(companyId, (body: BundleDecideRequest) => apiFetch(`/companies/${companyId}/decisions/bundle-decide`, { method: "POST", body, schema: BundleDecideResult }));
}

export function useDismissDecision(companyId: string) {
  return useDecisionWrite(companyId, (decisionId: string) => apiFetch(`/companies/${companyId}/decisions/${decisionId}/dismiss`, { method: "POST", schema: Decision }));
}

export function useCancelDecision(companyId: string) {
  return useDecisionWrite(companyId, (decisionId: string) => apiFetch(`/companies/${companyId}/decisions/${decisionId}/cancel`, { method: "POST", schema: Decision }));
}

export function useArchiveDecision(companyId: string) {
  return useDecisionWrite(companyId, ({ decisionId, archived }: { decisionId: string; archived: boolean }) =>
    apiFetch(`/companies/${companyId}/decisions/${decisionId}/archive`, { method: archived ? "POST" : "DELETE", schema: Decision }),
  );
}

export function useTriageDecision(companyId: string) {
  return useDecisionWrite(companyId, ({ decisionId, body }: { decisionId: string; body: TriageDecision }) =>
    apiFetch(`/companies/${companyId}/decisions/${decisionId}/triage`, { method: "PUT", body, schema: Decision }),
  );
}

export function useDecisionQueues(companyId: string) {
  return useQuery({ queryKey: queryKeys.decisionQueues(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decision-queues`, { schema: DecisionQueueList, signal }) });
}

export function useDecisionQueueItems(companyId: string, key: string) {
  return useQuery({
    queryKey: queryKeys.decisionQueueItems(companyId, key),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decision-queues/${encodeURIComponent(key)}/items`, { schema: DecisionList, signal }),
  });
}

export function useCreateDecisionQueue(companyId: string) {
  return useDecisionWrite(companyId, (body: DecisionQueueCreate) => apiFetch(`/companies/${companyId}/decision-queues`, { method: "POST", body, schema: DecisionQueue }));
}

export function usePatchDecisionQueue(companyId: string) {
  return useDecisionWrite(companyId, ({ key, patch }: { key: string; patch: DecisionQueuePatch }) =>
    apiFetch(`/companies/${companyId}/decision-queues/${encodeURIComponent(key)}`, { method: "PATCH", body: patch, schema: DecisionQueue }),
  );
}

export function useDeleteDecisionQueue(companyId: string) {
  return useDecisionWrite(companyId, (key: string) => apiFetch(`/companies/${companyId}/decision-queues/${encodeURIComponent(key)}`, { method: "DELETE" }));
}

export function useReseedDecisionQueue(companyId: string) {
  return useDecisionWrite(companyId, (key: string) => apiFetch(`/companies/${companyId}/decision-queues/${encodeURIComponent(key)}/reseed`, { method: "POST", schema: DecisionQueue }));
}

export function useFileInQueue(companyId: string) {
  return useDecisionWrite(companyId, ({ key, decisionId, filed }: { key: string; decisionId: string; filed: boolean }) =>
    apiFetch(`/companies/${companyId}/decision-queues/${encodeURIComponent(key)}/items/${decisionId}`, { method: filed ? "PUT" : "DELETE" }),
  );
}

export function useDecisionRetention(companyId: string) {
  return useQuery({ queryKey: queryKeys.decisionRetention(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions-retention`, { schema: DecisionRetention, signal }) });
}

export function usePatchDecisionRetention(companyId: string) {
  return useDecisionWrite(companyId, (patch: DecisionRetentionPatch) => apiFetch(`/companies/${companyId}/decisions-retention`, { method: "PATCH", body: patch, schema: DecisionRetention }));
}

/** What archiving would do, fetched only when somebody opens the panel that shows it. */
export function useArchiveProposal(companyId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.decisionProposal(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions-retention/proposal`, { schema: DecisionArchiveProposal, signal }),
    enabled,
  });
}

export function useApplyArchiveProposal(companyId: string) {
  return useDecisionWrite(companyId, () => apiFetch(`/companies/${companyId}/decisions-retention/archive`, { method: "POST", schema: DecisionArchiveResult }));
}

export function useDecisionModel(companyId: string) {
  return useQuery({ queryKey: queryKeys.decisionModel(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions-model`, { schema: DecisionModelSetting, signal }) });
}

export function useDecisionModelAvailability(companyId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.decisionModelAvailability(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions-model/availability`, { schema: DecisionModelAvailability, signal }),
    enabled,
  });
}

export function useDecisionModelHistory(companyId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.decisionModelHistory(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decisions-model/history`, { schema: DecisionModelHistory, signal }),
    enabled,
  });
}

export function usePutDecisionModel(companyId: string) {
  return useDecisionWrite(companyId, (body: { harnessKind: string; model: string | null; note: string }) =>
    apiFetch(`/companies/${companyId}/decisions-model`, { method: "PUT", body, schema: DecisionModelSetting }),
  );
}

export function useTestDecisionModel(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: () => apiFetch(`/companies/${companyId}/decisions-model/test`, { method: "POST", schema: DecisionModelTest }), onError: (err) => toastError(err) });
}

export function useDecisionExamples(companyId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.decisionExamples(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decision-examples`, { schema: DecisionTrainingExampleList, signal }),
    enabled,
  });
}

export function useCreateDecisionExample(companyId: string) {
  return useDecisionWrite(companyId, (body: DecisionTrainingExampleCreate) => apiFetch(`/companies/${companyId}/decision-examples`, { method: "POST", body, schema: DecisionTrainingExample }));
}

export function usePatchDecisionExample(companyId: string) {
  return useDecisionWrite(companyId, ({ exampleId, patch }: { exampleId: string; patch: DecisionTrainingExamplePatch }) =>
    apiFetch(`/companies/${companyId}/decision-examples/${exampleId}`, { method: "PATCH", body: patch, schema: DecisionTrainingExample }),
  );
}

export function useDeleteDecisionExample(companyId: string) {
  return useDecisionWrite(companyId, (exampleId: string) => apiFetch(`/companies/${companyId}/decision-examples/${exampleId}`, { method: "DELETE" }));
}

export function useDecisionExportPreview(companyId: string, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.decisionExamples(companyId), "preview"],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/decision-examples/preview`, { schema: DecisionTrainingPreview, signal }),
    enabled,
  });
}

/** The download link for the export. A plain href, so the browser saves the file rather than a fetch holding it in memory. */
export const decisionExportHref = (companyId: string): string => `/api/v1/companies/${companyId}/decision-examples/export.jsonl`;
