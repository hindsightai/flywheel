import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatDiscordInstallStarted, ChatEndpoint, ChatEndpointList, ChatSlackInstallStarted, type ChatEndpointPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * The company's channels. Three credentials travel in one direction only — out, in the install's body — and
 * `ChatEndpoint` has no field any of them could come back in; what it carries is the *names* of the vault keys.
 */
const path = (companyId: string) => `/companies/${companyId}/chat/endpoints`;

export async function fetchChatEndpoints(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(path(companyId), { schema: ChatEndpointList, ...(signal ? { signal } : {}) })).items;
}

/**
 * `poll` is on while an install is in flight, for the same reason the aggregators query polls: the operator
 * finishes in Slack's own tab and the callback reaches the server, not this page. Without asking, the dialog
 * would sit there while the channel behind it was already listening.
 */
export function useChatEndpoints(companyId: string, options: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.chatEndpoints(companyId),
    queryFn: ({ signal }) => fetchChatEndpoints(companyId, signal),
    refetchInterval: options.poll ? 2000 : false,
  });
}

/** The four rules every install chooses, written once so four forms cannot drift apart. */
type DoorRules = { allowDirectMessages: boolean; requireAtMention: boolean; allowGroupChats: boolean; allowUnlinkedPeople: boolean };

/** Begin an install. The answer is a URL; the caller's own click opens it, because a popup from a promise is blocked. */
export function useStartSlackInstall(companyId: string) {
  return useMutation({
    mutationFn: (body: { agentId: string; clientId: string; clientSecret: string; signingSecret: string } & DoorRules) =>
      apiFetch(`${path(companyId)}/slack/install`, { method: "POST", body, schema: ChatSlackInstallStarted }),
  });
}

/** The same two-step shape, because Discord's install also finishes in a tab the operator's own click opened. */
export function useStartDiscordInstall(companyId: string) {
  return useMutation({
    mutationFn: (body: { agentId: string; applicationId: string; clientSecret: string; botToken: string; publicKey: string } & DoorRules) =>
      apiFetch(`${path(companyId)}/discord/install`, { method: "POST", body, schema: ChatDiscordInstallStarted }),
  });
}

/**
 * Telegram and Teams finish in one call, so both answer with the channel itself and the list is replaced rather
 * than polled: there is no second tab to wait on.
 */
export function useInstallTelegram(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { agentId: string; botToken: string } & DoorRules) => apiFetch(`${path(companyId)}/telegram/install`, { method: "POST", body, schema: ChatEndpoint }),
    onSuccess: (endpoint) => client.setQueryData<ChatEndpoint[]>(queryKeys.chatEndpoints(companyId), (current) => [...(current ?? []), endpoint]),
  });
}

export function useInstallTeams(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { agentId: string; appId: string; appPassword: string; tenantId: string } & DoorRules) => apiFetch(`${path(companyId)}/teams/install`, { method: "POST", body, schema: ChatEndpoint }),
    onSuccess: (endpoint) => client.setQueryData<ChatEndpoint[]>(queryKeys.chatEndpoints(companyId), (current) => [...(current ?? []), endpoint]),
  });
}

/** The door, changed. Answers with the channel as it now stands, so the list is replaced rather than re-fetched. */
export function usePatchChatEndpoint(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ChatEndpointPatch }) => apiFetch(`${path(companyId)}/${id}`, { method: "PATCH", body: patch, schema: ChatEndpoint }),
    onSuccess: (endpoint) => {
      client.setQueryData<ChatEndpoint[]>(queryKeys.chatEndpoints(companyId), (current) => (current ?? []).map((item) => (item.id === endpoint.id ? endpoint : item)));
    },
  });
}
