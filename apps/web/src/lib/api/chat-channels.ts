import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatEndpoint, ChatEndpointList, ChatExternalPrincipalList, ChatSlackInstallStarted, type ChatEndpointPatch, type ChatIdentityLinkCreate } from "@hindsight-os/shared";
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

/** Begin an install. The answer is a URL; the caller's own click opens it, because a popup from a promise is blocked. */
export function useStartSlackInstall(companyId: string) {
  return useMutation({
    mutationFn: (body: { agentId: string; clientId: string; clientSecret: string; signingSecret: string; allowDirectMessages: boolean; requireAtMention: boolean; allowGroupChats: boolean; allowUnlinkedPeople: boolean }) =>
      apiFetch(`${path(companyId)}/slack/install`, { method: "POST", body, schema: ChatSlackInstallStarted }),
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
 * nowhere in Hindsight says why. See `docs/superpowers/research/2026-10-21-who-may-do-what.md`, scenario 1.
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
