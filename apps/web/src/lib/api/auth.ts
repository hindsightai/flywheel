"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AcceptInviteResponse,
  BoardApiKeyList,
  CreatedBoardApiKey,
  CreatedInvite,
  InviteLanding,
  InviteList,
  JoinRequestList,
  MemberList,
  SessionResponse,
  SignInResponse,
  User,
  UserDirectory,
  type AcceptInviteRequest,
  type Capability,
  type ChangePasswordRequest,
  type ClaimInstanceRequest,
  type CreateBoardApiKeyRequest,
  type CreateInviteRequest,
  type MemberRole,
  type SignInRequest,
  type UpdateProfileRequest,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Whether anybody is signed in, and whether this instance needs a password at all.
 *
 * Asked on every page load before anything else, and deliberately a 200 with `user: null` rather than a 401:
 * "who am I" is the question the app asks *before* it knows, and answering it with an error would make the
 * sign-in screen itself look like a failure.
 *
 * `staleTime` is zero and the retry is off: a stale answer here means showing the wrong application.
 */
export function useSession() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: ({ signal }) => apiFetch("/auth/session", { schema: SessionResponse, signal }),
    staleTime: 0,
    retry: false,
  });
}

export function useSignIn() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: SignInRequest) => apiFetch("/auth/sign-in", { method: "POST", body, schema: SignInResponse }),
    // Everything cached was fetched as somebody else (or as nobody). None of it survives a sign-in.
    onSuccess: () => queryClient.clear(),
    onError: (err) => toastError(err),
  });
}

export function useClaimInstance() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: ClaimInstanceRequest) => apiFetch("/bootstrap/claim", { method: "POST", body, schema: SignInResponse }),
    onSuccess: () => queryClient.clear(),
    onError: (err) => toastError(err),
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch("/auth/sign-out", { method: "POST" }),
    // Same reasoning as sign-in, and more important: leaving a cache behind would leave one person's work on
    // screen for the next person to use the browser.
    onSuccess: () => queryClient.clear(),
  });
}

export function useChangePassword() {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) => apiFetch("/auth/password", { method: "POST", body }),
    onError: (err) => toastError(err),
  });
}

export function useProfile() {
  return useQuery({ queryKey: queryKeys.profile, queryFn: ({ signal }) => apiFetch("/me/profile", { schema: User, signal }) });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: UpdateProfileRequest) => apiFetch("/me/profile", { method: "PATCH", body, schema: User }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
    onError: (err) => toastError(err),
  });
}

export function useMembers(companyId: string) {
  return useQuery({ queryKey: queryKeys.members(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/members`, { schema: MemberList, signal }) });
}

export function useUserDirectory(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.userDirectory(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/user-directory`, { schema: UserDirectory, signal }),
    enabled: options.enabled ?? true,
  });
}

/** Every member mutation answers with the whole listing, so the page never has to guess what changed. */
function useMemberMutation<T>(companyId: string, call: (input: T) => Promise<MemberList>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: (listing) => {
      queryClient.setQueryData(queryKeys.members(companyId), listing);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useSetMemberRole(companyId: string) {
  return useMemberMutation(companyId, ({ userId, role }: { userId: string; role: MemberRole }) =>
    apiFetch(`/companies/${companyId}/members/${userId}`, { method: "PATCH", body: { role }, schema: MemberList }),
  );
}

export function useSetMemberGrants(companyId: string) {
  return useMemberMutation(companyId, ({ userId, grants }: { userId: string; grants: Capability[] }) =>
    apiFetch(`/companies/${companyId}/members/${userId}/grants`, { method: "PATCH", body: { grants }, schema: MemberList }),
  );
}

export function useRemoveMember(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (userId: string) => apiFetch(`/companies/${companyId}/members/${userId}/archive`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.members(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useInvites(companyId: string) {
  return useQuery({ queryKey: queryKeys.invites(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/invites`, { schema: InviteList, signal }) });
}

export function useCreateInvite(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: CreateInviteRequest) => apiFetch(`/companies/${companyId}/invites`, { method: "POST", body, schema: CreatedInvite }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.invites(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useRevokeInvite(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (inviteId: string) => apiFetch(`/invites/${inviteId}/revoke`, { method: "POST" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.invites(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useInviteLanding(token: string) {
  return useQuery({ queryKey: queryKeys.inviteLanding(token), queryFn: ({ signal }) => apiFetch(`/invites/${token}`, { schema: InviteLanding, signal }), retry: false });
}

export function useAcceptInvite(token: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: AcceptInviteRequest) => apiFetch(`/invites/${token}/accept`, { method: "POST", body, schema: AcceptInviteResponse }),
    onSuccess: () => queryClient.clear(),
    onError: (err) => toastError(err),
  });
}

export function useJoinRequests(companyId: string) {
  return useQuery({ queryKey: queryKeys.joinRequests(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/join-requests`, { schema: JoinRequestList, signal }) });
}

export function useDecideJoinRequest(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ requestId, decision, role }: { requestId: string; decision: "approve" | "reject"; role?: MemberRole }) =>
      apiFetch(`/companies/${companyId}/join-requests/${requestId}/${decision}`, { method: "POST", ...(decision === "approve" ? { body: { role: role ?? "member" } } : {}) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.joinRequests(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.members(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useBoardApiKeys() {
  return useQuery({ queryKey: queryKeys.boardApiKeys, queryFn: ({ signal }) => apiFetch("/board-api-keys", { schema: BoardApiKeyList, signal }) });
}

export function useCreateBoardApiKey() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: CreateBoardApiKeyRequest) => apiFetch("/board-api-keys", { method: "POST", body, schema: CreatedBoardApiKey }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.boardApiKeys }),
    onError: (err) => toastError(err),
  });
}

export function useRevokeBoardApiKey() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (keyId: string) => apiFetch(`/board-api-keys/${keyId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.boardApiKeys }),
    onError: (err) => toastError(err),
  });
}

export function useApproveCliAuth() {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ userCode, decision }: { userCode: string; decision: "approve" | "cancel" }) =>
      apiFetch(`/cli-auth/challenges/${encodeURIComponent(userCode)}/${decision}`, { method: "POST" }),
    onError: (err) => toastError(err),
  });
}
