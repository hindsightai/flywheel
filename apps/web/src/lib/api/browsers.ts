"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserPage, BrowserProfileList, BrowserWindow, BrowserSettings, BrowserSignIn, BrowserSignedIn, BrowserViewer, CompanyBrowserList, TaskBrowser, TaskBrowserList, type BrowserControl, type BrowserOpen, type BrowserViewportPreset } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";

const LIVE = new Set(["starting", "running", "idle", "stopping"]);
export const isLiveBrowser = (b: Pick<TaskBrowser, "status">) => LIVE.has(b.status);
const taskBrowsersKey = (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "browsers"] as const;
const browserSettingsKey = (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "browser-settings"] as const;

export const companyBrowsersKey = (companyId: string) => ["company", companyId, "browsers"] as const;

/** Every browser of the company, for the Browser page. Polled while one is live, so a browser that closes drops off. */
export function useCompanyBrowsers(companyId: string) {
  return useQuery({
    queryKey: companyBrowsersKey(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/browsers`, { schema: CompanyBrowserList, signal }),
    refetchInterval: (query) => (query.state.data?.items.some(isLiveBrowser) ? 5000 : false),
  });
}

/** Open a browser as the person: at a URL, with a saved login, or blank. Answers the task its live view is on. */
export function useOpenBrowser(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: BrowserOpen) => apiFetch(`/companies/${companyId}/browsers`, { method: "POST", body, schema: BrowserSignIn }),
    onSuccess: () => void client.invalidateQueries({ queryKey: companyBrowsersKey(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * The browsers agents have opened on a task; polled while any is live, so the tab follows the run.
 *
 * `awaiting` is a browser somebody has just been sent to look at. It is polled for even when every row is
 * closed, because a browser that was opened a second ago is not in this list yet, and without this the panel
 * settles on the newest closed row and stays there.
 */
export function useTaskBrowsers(companyId: string, taskId: string, awaiting?: string | undefined) {
  return useQuery({
    queryKey: taskBrowsersKey(companyId, taskId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers`, { schema: TaskBrowserList, signal }),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      if (items.some(isLiveBrowser)) return 5000;
      return awaiting && !items.some((row) => row.id === awaiting || row.sessionId === awaiting) ? 1000 : false;
    },
  });
}

/** Where an open browser is, for the address bar. Re-read while it is open: the person clicks links in it. */
export function useBrowserPage(companyId: string, taskId: string, browserId: string | null) {
  return useQuery({
    queryKey: ["company", companyId, "tasks", "detail", taskId, "browsers", browserId, "page"] as const,
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/page`, { schema: BrowserPage, signal }),
    enabled: browserId !== null,
    refetchInterval: 5000,
    retry: false,
  });
}

/**
 * A link that opens this browser in a tab.
 *
 * The browser is a real window on a display in its own container, and what comes back is a page served from
 * this instance's own address. Nothing is forwarded by hand and nothing is installed. A mutation, because the
 * link carries a credential good for a minute and is asked for at the moment somebody wants it.
 */
export function useBrowserWindow(companyId: string, taskId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (browserId: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/window-link`, { schema: BrowserWindow }),
    onError: (err) => toastError(err),
  });
}

/** The address bar. The server refuses anything that is not a public http address, as it does for an agent. */
export function useBrowserNavigate(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ browserId, url }: { browserId: string; url: string }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/navigate`, { method: "POST", body: { url }, schema: BrowserPage }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId, "tasks", "detail", taskId, "browsers"] }),
    onError: (err) => toastError(err),
  });
}

/**
 * "I have signed in". The server reads the page open now. A page with an account finishes the sign-in: the ask is
 * answered and the person's sign-in browser closes. Anything else comes back as what the page showed.
 */
export function useConfirmSignIn(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (browserId: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/signed-in`, { method: "POST", schema: BrowserSignedIn }),
    onSuccess: (answer) => {
      if (answer.signedIn) void client.invalidateQueries({ queryKey: ["company", companyId] });
    },
    onError: (err) => toastError(err),
  });
}

/**
 * The live view. A mutation, not a query: the URL carries a viewer credential, so it is asked for when the tab
 * opens, kept in the component's own state, and never put in the query cache where another part of the page
 * could read it back.
 */
export function useBrowserViewer(companyId: string, taskId: string) {
  return useMutation({
    mutationFn: ({ browserId, viewport }: { browserId: string; viewport: BrowserViewportPreset }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/viewer?viewport=${viewport}`, { schema: BrowserViewer }),
  });
}

/** Somebody is watching: an idle browser is kept open a while longer. Quiet on failure; the next ping says more. */
export function useBrowserPresence(companyId: string, taskId: string) {
  return useMutation({ mutationFn: (browserId: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/presence`, { method: "POST", body: {} }) });
}

export function useBrowserControl(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ browserId, action }: { browserId: string; action: BrowserControl["action"] }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/control`, { method: "POST", body: { action }, schema: TaskBrowser }),
    onSuccess: () => void client.invalidateQueries({ queryKey: taskBrowsersKey(companyId, taskId) }),
    onError: (err) => toastError(err),
  });
}

export function useBrowserViewport(companyId: string, taskId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ browserId, preset }: { browserId: string; preset: BrowserViewportPreset }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/viewport`, { method: "POST", body: { preset } }),
    onError: (err) => toastError(err),
  });
}

/** The person's own mouse and keyboard in a self-hosted browser. Quiet on failure: the view says when it is lost. */
export function useBrowserSettings(companyId: string, connectionId: string) {
  return useQuery({ queryKey: browserSettingsKey(companyId, connectionId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-settings`, { schema: BrowserSettings, signal }) });
}
export function useSaveBrowserSettings(companyId: string, connectionId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: BrowserSettings) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-settings`, { method: "PUT", body, schema: BrowserSettings }),
    onSuccess: () => void client.invalidateQueries({ queryKey: browserSettingsKey(companyId, connectionId) }),
    onError: (err) => toastError(err),
  });
}
export function useBrowserProfiles(companyId: string, connectionId: string, enabled = true) {
  return useQuery({ queryKey: [...browserSettingsKey(companyId, connectionId), "profiles"], queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-profiles`, { schema: BrowserProfileList, signal }), retry: false, enabled });
}
