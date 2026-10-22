"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plugin,
  PluginConfigTestResult,
  PluginConfigValues,
  PluginDashboard,
  PluginExampleList,
  PluginHealth,
  PluginJobRun,
  PluginJobRunList,
  PluginLifecycleAckList,
  PluginList,
  PluginLogList,
  PluginManagedResourceList,
  PluginWebhookDeliveryList,
  type PluginConfigWrite,
  type PluginInstall,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Plugins, two ways in: the instance (install, enable, the worker) and a company (on or off here, its
 * config, its pages). Every write invalidates the whole prefix, because enabling a plugin changes what the
 * company's navigation shows as much as what the manager lists.
 */
function usePluginWrite<TArgs, TResult>(call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.pluginsRoot() }),
    onError: (err) => toastError(err),
  });
}

// ---- instance ----

export function useInstancePlugins(companyId?: string) {
  return useQuery({ queryKey: queryKeys.instancePlugins(companyId ?? null), queryFn: ({ signal }) => apiFetch(`/plugins${companyId ? `?companyId=${companyId}` : ""}`, { schema: PluginList, signal }) });
}
export function usePluginExamples() {
  return useQuery({ queryKey: queryKeys.pluginExamples(), queryFn: ({ signal }) => apiFetch("/plugins/examples", { schema: PluginExampleList, signal }) });
}
export function useInstallPlugin() {
  return usePluginWrite((input: PluginInstall) => apiFetch("/plugins", { method: "POST", body: input, schema: Plugin }));
}
export function usePluginAction() {
  return usePluginWrite(({ pluginId, action }: { pluginId: string; action: "enable" | "disable" | "restart" | "upgrade" }) => apiFetch(`/plugins/${pluginId}/${action}`, { method: "POST", schema: Plugin }));
}
export function useUninstallPlugin() {
  return usePluginWrite((pluginId: string) => apiFetch(`/plugins/${pluginId}`, { method: "DELETE" }));
}
export function usePluginHealth(pluginId: string) {
  return useQuery({ queryKey: queryKeys.pluginHealth(pluginId), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/health`, { schema: PluginHealth, signal }) });
}
export function useInstancePluginConfig(pluginId: string) {
  return useQuery({ queryKey: queryKeys.pluginConfig(pluginId, null), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/config`, { schema: PluginConfigValues, signal }) });
}
export function useWriteInstancePluginConfig() {
  return usePluginWrite(({ pluginId, values }: { pluginId: string; values: PluginConfigWrite["values"] }) => apiFetch(`/plugins/${pluginId}/config`, { method: "PUT", body: { values }, schema: PluginConfigValues }));
}
export function usePluginLogs(pluginId: string, companyId?: string) {
  return useQuery({ queryKey: queryKeys.pluginLogs(pluginId, companyId ?? null), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/logs${companyId ? `?companyId=${companyId}` : ""}`, { schema: PluginLogList, signal }) });
}
export function usePluginAcks(pluginId: string) {
  return useQuery({ queryKey: queryKeys.pluginAcks(pluginId), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/acknowledgments`, { schema: PluginLifecycleAckList, signal }) });
}
export function usePluginDeliveries(pluginId: string, companyId?: string) {
  return useQuery({ queryKey: queryKeys.pluginDeliveries(pluginId, companyId ?? null), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/deliveries${companyId ? `?companyId=${companyId}` : ""}`, { schema: PluginWebhookDeliveryList, signal }) });
}
export function useInstancePluginJobRuns(pluginId: string, jobKey: string) {
  return useQuery({ queryKey: queryKeys.pluginJobRuns(pluginId, jobKey, null), queryFn: ({ signal }) => apiFetch(`/plugins/${pluginId}/jobs/${jobKey}/runs`, { schema: PluginJobRunList, signal }) });
}
export function useRunInstancePluginJob() {
  return usePluginWrite(({ pluginId, jobKey, companyId }: { pluginId: string; jobKey: string; companyId: string | null }) => apiFetch(`/plugins/${pluginId}/jobs/${jobKey}/run`, { method: "POST", body: { companyId }, schema: PluginJobRun }));
}

// ---- company ----

export function useCompanyPlugins(companyId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.companyPlugins(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/plugins`, { schema: PluginList, signal }), enabled });
}
export function useCompanyPlugin(companyId: string, pluginKey: string) {
  return useQuery({ queryKey: queryKeys.companyPlugin(companyId, pluginKey), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}`, { schema: Plugin, signal }) });
}
export function useCompanyPluginToggle(companyId: string) {
  return usePluginWrite(({ pluginKey, on }: { pluginKey: string; on: boolean }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/${on ? "enable" : "disable"}`, { method: "POST", schema: Plugin }));
}
export function useCompanyPluginConfig(companyId: string, pluginKey: string) {
  return useQuery({ queryKey: queryKeys.pluginConfig(pluginKey, companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/config`, { schema: PluginConfigValues, signal }) });
}
export function useWriteCompanyPluginConfig(companyId: string) {
  return usePluginWrite(({ pluginKey, values }: { pluginKey: string; values: PluginConfigWrite["values"] }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/config`, { method: "PUT", body: { values }, schema: PluginConfigValues }));
}
export function useTestCompanyPluginConfig(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: (pluginKey: string) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/config/test`, { method: "POST", schema: PluginConfigTestResult }), onError: (err) => toastError(err) });
}
export function useCompanyPluginDashboard(companyId: string, pluginKey: string) {
  return useQuery({
    queryKey: queryKeys.pluginDashboard(companyId, pluginKey),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/dashboard`, { schema: PluginDashboard, signal }),
    refetchInterval: 10_000,
  });
}
export function useRunCompanyPluginJob(companyId: string) {
  return usePluginWrite(({ pluginKey, jobKey }: { pluginKey: string; jobKey: string }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/jobs/${jobKey}/run`, { method: "POST", schema: PluginJobRun }));
}
export function useCompanyPluginManagedResources(companyId: string, pluginKey: string) {
  return useQuery({ queryKey: queryKeys.pluginManaged(companyId, pluginKey), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/plugins/${pluginKey}/managed-resources`, { schema: PluginManagedResourceList, signal }) });
}
