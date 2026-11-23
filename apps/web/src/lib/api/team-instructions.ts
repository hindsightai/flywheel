"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SetupChangeList, TeamInstruction, TeamInstructionList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

const path = (companyId: string, teamId: string) => `/companies/${companyId}/teams/${teamId}/instructions`;

/** Plan Task B4: the lines that say how a team works, oldest first. */
export function useTeamInstructions(companyId: string, teamId: string) {
  return useQuery({
    queryKey: queryKeys.teamInstructions(companyId, teamId),
    queryFn: ({ signal }) => apiFetch(path(companyId, teamId), { schema: TeamInstructionList, signal }),
    enabled: companyId !== "" && teamId !== "",
  });
}

/** Plan Task C5: the setup changes the lead made after a note of the person, newest first. */
export function useSetupChanges(companyId: string, teamId: string) {
  return useQuery({
    queryKey: queryKeys.setupChanges(companyId, teamId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/teams/${teamId}/setup-changes`, { schema: SetupChangeList, signal }),
    enabled: companyId !== "" && teamId !== "",
  });
}

function useInstructionWrite<TArgs, TResult>(companyId: string, teamId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.teamInstructions(companyId, teamId) }),
    onError: (err: unknown) => toastError(err),
  });
}

export function useAddTeamInstruction(companyId: string, teamId: string) {
  return useInstructionWrite(companyId, teamId, (text: string) => apiFetch(path(companyId, teamId), { method: "POST", body: { text }, schema: TeamInstruction }));
}

export function useEditTeamInstruction(companyId: string, teamId: string) {
  return useInstructionWrite(companyId, teamId, ({ id, text }: { id: string; text: string }) => apiFetch(`${path(companyId, teamId)}/${id}`, { method: "PATCH", body: { text }, schema: TeamInstruction }));
}

export function useRemoveTeamInstruction(companyId: string, teamId: string) {
  return useInstructionWrite(companyId, teamId, (id: string) => apiFetch(`${path(companyId, teamId)}/${id}`, { method: "DELETE" }));
}
