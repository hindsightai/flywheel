"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CloudStackList,
  DatabaseBackup,
  DatabaseBackupList,
  InstanceExperimentalSettings,
  InstanceGeneralSettings,
  InstanceLifecycle,
  TaskDrain,
  type PatchInstanceExperimentalSettings,
  type PatchInstanceGeneralSettings,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Which unfinished surfaces are on.
 *
 * Readable by anybody signed in, not just an administrator, because every page asks it: a 403 here would
 * stop the application rendering for an ordinary member. A long `staleTime` because a flag changes about
 * once a month and this is on the critical path of every navigation.
 */
export function useExperimentalSettings() {
  return useQuery({
    queryKey: queryKeys.instanceExperimental,
    queryFn: ({ signal }) => apiFetch("/instance/settings/experimental", { schema: InstanceExperimentalSettings, signal }),
    staleTime: 5 * 60_000,
  });
}

/** One flag, for a page deciding whether its own surface exists. Undefined while unknown, never a guess. */
export function useFeature(flag: keyof InstanceExperimentalSettings): boolean | undefined {
  const settings = useExperimentalSettings();
  return settings.data ? settings.data[flag] : undefined;
}

export function useGeneralSettings() {
  return useQuery({ queryKey: queryKeys.instanceGeneral, queryFn: ({ signal }) => apiFetch("/instance/settings/general", { schema: InstanceGeneralSettings, signal }) });
}

export function usePatchGeneralSettings() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: PatchInstanceGeneralSettings) => apiFetch("/instance/settings/general", { method: "PATCH", body, schema: InstanceGeneralSettings }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.instanceGeneral, settings),
    onError: (err) => toastError(err),
  });
}

export function usePatchExperimentalSettings() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: PatchInstanceExperimentalSettings) => apiFetch("/instance/settings/experimental", { method: "PATCH", body, schema: InstanceExperimentalSettings }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.instanceExperimental, settings),
    onError: (err) => toastError(err),
  });
}

export function useLifecycle() {
  return useQuery({
    queryKey: queryKeys.instanceLifecycle,
    queryFn: ({ signal }) => apiFetch("/instance/lifecycle", { schema: InstanceLifecycle, signal }),
    // The page exists to answer "is it safe to restart"; a stale answer to that is the wrong answer.
    refetchInterval: 5_000,
  });
}

export function useSetDrain() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ draining, reason }: { draining: boolean; reason?: string }) =>
      draining
        ? apiFetch("/instance/task-drain", { method: "POST", body: { reason: reason ?? "" }, schema: TaskDrain })
        : apiFetch("/instance/task-drain", { method: "DELETE", schema: TaskDrain }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.instanceLifecycle }),
    onError: (err) => toastError(err),
  });
}

export function useBackups() {
  return useQuery({ queryKey: queryKeys.instanceBackups, queryFn: ({ signal }) => apiFetch("/instance/database-backups", { schema: DatabaseBackupList, signal }) });
}

export function useTakeBackup() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => apiFetch("/instance/database-backups", { method: "POST", schema: DatabaseBackup }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.instanceBackups }),
    onError: (err) => toastError(err),
  });
}

export function useCloudStacks() {
  return useQuery({ queryKey: queryKeys.instanceStacks, queryFn: ({ signal }) => apiFetch("/instance/stacks", { schema: CloudStackList, signal }) });
}
