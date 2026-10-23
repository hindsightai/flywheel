"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LearningEventList, SupervisorActionList, SupervisorFindingList, SupervisorLimits, TaskMonitor } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";

const key = (companyId: string, ...rest: string[]) => ["company", companyId, "supervision", ...rest] as const;

/** One sentence in the task's rail: what the system last concluded, when, and after how many acts. */
export function useTaskMonitor(companyId: string, taskId: string) {
  return useQuery({ queryKey: key(companyId, "monitor", taskId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/monitor`, { schema: TaskMonitor, signal }), refetchInterval: 30_000 });
}
/** Check now: ask the supervisor to look at this task, within the hourly bound. */
export function useCheckNow(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => apiFetch(`/companies/${companyId}/tasks/${taskId}/monitor/check`, { method: "POST", body: {}, schema: TaskMonitor }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId] }),
    onError: (err) => toastError(err),
  });
}

export function useSupervisorLimits(companyId: string) {
  return useQuery({ queryKey: key(companyId, "limits"), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/supervisor-limits`, { schema: SupervisorLimits, signal }) });
}
export function useSaveSupervisorLimits(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: SupervisorLimits) => apiFetch(`/companies/${companyId}/supervisor-limits`, { method: "PUT", body, schema: SupervisorLimits }),
    onSuccess: () => void client.invalidateQueries({ queryKey: key(companyId) }),
    onError: (err) => toastError(err),
  });
}
export function useSupervisorFindings(companyId: string) {
  return useQuery({ queryKey: key(companyId, "findings"), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/supervisor-findings`, { schema: SupervisorFindingList, signal }) });
}
export function useSupervisorActions(companyId: string) {
  return useQuery({ queryKey: key(companyId, "actions"), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/supervisor-actions`, { schema: SupervisorActionList, signal }) });
}
/** What the company learned, newest first, a page at a time. */
export function useLearnings(companyId: string, before: string | null) {
  return useQuery({ queryKey: key(companyId, "learnings", before ?? "latest"), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/learnings?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`, { schema: LearningEventList, signal }) });
}
