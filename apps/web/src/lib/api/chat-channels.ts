import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatDiscordInstallStarted, ChatGithubInstallStarted, ChatEndpoint, ChatEndpointList, ChatExternalPrincipalList, ChatSlackInstallStarted, type ChatEndpointPatch, type ChatIdentityLinkCreate } from "@hindsight-os/shared";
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

/** Begin a GitHub install. The answer is a URL of ours that holds the form GitHub needs, and a person's click opens it. */
export function useStartGithubInstall(companyId: string) {
  return useMutation({
    mutationFn: (body: { agentId: string; appName: string; organization?: string }) => apiFetch(`${path(companyId)}/github/install`, { method: "POST", body, schema: ChatGithubInstallStarted }),
  });
}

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

/**
 * Connect a mailbox, which unlike Slack finishes here.
 *
 * There is no third-party tab to visit and nothing to come back from: an AgentMail key authorises us directly,
 * so this one request creates the channel and answers with it. Which is why it replaces the list rather than
 * starting a poll — the thing the Slack flow needs a poll for has already happened.
 */
export function useInstallEmailChannel(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { agentId: string; apiKey: string; address: string; allowDirectMessages: boolean; allowGroupChats: boolean; allowUnlinkedPeople: boolean }) =>
      apiFetch(`${path(companyId)}/email/install`, { method: "POST", body, schema: ChatEndpoint }),
    onSuccess: (endpoint) => {
      client.setQueryData<ChatEndpoint[]>(queryKeys.chatEndpoints(companyId), (current) => [...(current ?? []).filter((item) => item.id !== endpoint.id), endpoint]);
      // The key landed in the vault, which the Secrets page lists, and the channel is a tool connection now.
      void client.invalidateQueries({ queryKey: queryKeys.secretsVault(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
    },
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

/**
 * People on the other side nobody here has vouched for.
 *
 * This list is the point of the section it feeds. A channel refuses an unlinked person — that is the security
 * rule and it is the right default — but until now it refused them *silently*, which from the operator's chair
 * is indistinguishable from the product being broken: a colleague posts in `#marketing`, nothing happens, and
 * nowhere in Hindsight says why. See `docs/superpowers/archive/research/2026-10-21-who-may-do-what.md`, scenario 1.
 */
export function useChatPrincipals(companyId: string, endpointId: string) {
  return useQuery({
    queryKey: queryKeys.chatPrincipals(companyId, endpointId),
    queryFn: ({ signal }) => apiFetch(`${path(companyId)}/${endpointId}/principals`, { schema: ChatExternalPrincipalList, signal }).then((page) => page.items),
  });
}

/**
 * "This Slack account is this person."
 *
 * Operator-created and nothing else, which is the whole security property: a link is what turns words in a
 * channel into an instruction an agent will act on, so a stranger who could link themselves could make
 * themselves an operator. There is no self-service path to this and there should not be one.
 */
export function useLinkChatIdentity(companyId: string, endpointId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ChatIdentityLinkCreate) => apiFetch(`${path(companyId)}/${endpointId}/identity-links`, { method: "POST", body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.chatPrincipals(companyId, endpointId) });
    },
  });
}
