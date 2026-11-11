"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AgentSkillList,
  CatalogList,
  CatalogPreview,
  Skill,
  SkillCommentList,
  SkillDetail,
  SkillList,
  SkillPolicy,
  SkillSource,
  SkillSourceList,
  SkillTestInputList,
  SkillTestRun,
  SkillTestRunList,
  SkillUpdateUnedited,
  type CatalogInstall,
  type SkillPolicyPut,
  type SkillSourceCreate,
  type SkillTestInputWrite,
  type SkillWrite,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

function useSkillWrite<TArgs, TResult>(companyId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.skillsRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useSkills(companyId: string) {
  return useQuery({ queryKey: queryKeys.skills(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills`, { schema: SkillList, signal }) });
}
/** The skills one team owns. The list of the team's settings reads it. */
export function useTeamSkills(companyId: string, teamId: string) {
  return useQuery({ queryKey: [...queryKeys.skills(companyId), "team", teamId], queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills?teamId=${teamId}`, { schema: SkillList, signal }) });
}
export function useSkill(companyId: string, skillId: string) {
  return useQuery({ queryKey: queryKeys.skill(companyId, skillId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/${skillId}`, { schema: SkillDetail, signal }) });
}
export function useSkillCatalog(companyId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.skillCatalog(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/catalog`, { schema: CatalogList, signal }), enabled });
}
export function useCatalogPreview(companyId: string, slug: string | null, sourceId: string | null) {
  return useQuery({
    queryKey: [...queryKeys.skillCatalog(companyId), "preview", slug, sourceId],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/catalog/${slug}${sourceId ? `?sourceId=${sourceId}` : ""}`, { schema: CatalogPreview, signal }),
    enabled: slug !== null,
  });
}
export function useSkillSources(companyId: string) {
  return useQuery({ queryKey: queryKeys.skillSources(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skill-sources`, { schema: SkillSourceList, signal }) });
}
export function useSkillPolicy(companyId: string) {
  return useQuery({ queryKey: queryKeys.skillPolicy(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skill-policy`, { schema: SkillPolicy, signal }) });
}
export function useSkillTestInputs(companyId: string, skillId: string) {
  return useQuery({ queryKey: queryKeys.skillTestInputs(companyId, skillId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/${skillId}/test-inputs`, { schema: SkillTestInputList, signal }) });
}
export function useSkillTestRuns(companyId: string, skillId: string) {
  return useQuery({
    queryKey: queryKeys.skillTestRuns(companyId, skillId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/${skillId}/test-runs`, { schema: SkillTestRunList, signal }),
    // A try settles against its run, so the list is asked again while one is in flight.
    refetchInterval: (query) => (query.state.data?.items.some((run) => run.status === "queued" || run.status === "running") ? 2000 : false),
  });
}
export function useSkillComments(companyId: string, skillId: string) {
  return useQuery({ queryKey: queryKeys.skillComments(companyId, skillId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/skills/${skillId}/comments`, { schema: SkillCommentList, signal }) });
}

export function useCreateSkill(companyId: string) {
  return useSkillWrite(companyId, (input: SkillWrite) => apiFetch(`/companies/${companyId}/skills`, { method: "POST", body: input, schema: SkillDetail }));
}
export function useWriteSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, input }: { skillId: string; input: SkillWrite }) => apiFetch(`/companies/${companyId}/skills/${skillId}`, { method: "PUT", body: input, schema: SkillDetail }));
}
export function usePatchSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, enabled }: { skillId: string; enabled: boolean }) => apiFetch(`/companies/${companyId}/skills/${skillId}`, { method: "PATCH", body: { enabled }, schema: Skill }));
}
export function useDeleteSkill(companyId: string) {
  return useSkillWrite(companyId, (skillId: string) => apiFetch(`/companies/${companyId}/skills/${skillId}`, { method: "DELETE" }));
}
export function useRenameSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, slug }: { skillId: string; slug: string }) => apiFetch(`/companies/${companyId}/skills/${skillId}/rename`, { method: "POST", body: { slug }, schema: SkillDetail }));
}
export function useForkSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, slug }: { skillId: string; slug: string }) => apiFetch(`/companies/${companyId}/skills/${skillId}/fork`, { method: "POST", body: { slug }, schema: SkillDetail }));
}
export function useResetSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, versionNumber }: { skillId: string; versionNumber: number }) => apiFetch(`/companies/${companyId}/skills/${skillId}/versions/${versionNumber}/reset`, { method: "POST", schema: SkillDetail }));
}
export function useInstallUpdate(companyId: string) {
  return useSkillWrite(companyId, (skillId: string) => apiFetch(`/companies/${companyId}/skills/${skillId}/install-update`, { method: "POST", schema: SkillDetail }));
}
/** Updates each skill with an update that nobody changed here. A changed skill keeps its files. */
export function useUpdateUneditedSkills(companyId: string) {
  return useSkillWrite(companyId, () => apiFetch(`/companies/${companyId}/skills/update-unedited`, { method: "POST", schema: SkillUpdateUnedited }));
}
export function useAgentSkills(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentSkills(companyId, agentId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/agents/${agentId}/skills`, { schema: AgentSkillList, signal }) });
}
export function useGiveAgentSkill(companyId: string, agentId: string) {
  return useSkillWrite(companyId, (skillId: string) => apiFetch(`/companies/${companyId}/agents/${agentId}/skills/${skillId}`, { method: "PUT", schema: AgentSkillList }));
}
export function useTakeAgentSkill(companyId: string, agentId: string) {
  return useSkillWrite(companyId, (skillId: string) => apiFetch(`/companies/${companyId}/agents/${agentId}/skills/${skillId}`, { method: "DELETE", schema: AgentSkillList }));
}
export function usePutSkillAgents(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, agentIds }: { skillId: string; agentIds: string[] }) => apiFetch(`/companies/${companyId}/skills/${skillId}/agents`, { method: "PUT", body: { agentIds }, schema: SkillDetail }));
}
export function useStarSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, on }: { skillId: string; on: boolean }) => apiFetch(`/companies/${companyId}/skills/${skillId}/star`, { method: on ? "PUT" : "DELETE", schema: Skill }));
}
export function useCommentOnSkill(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, body }: { skillId: string; body: string }) => apiFetch(`/companies/${companyId}/skills/${skillId}/comments`, { method: "POST", body: { body }, schema: SkillCommentList }));
}
export function useInstallSkill(companyId: string) {
  return useSkillWrite(companyId, (input: CatalogInstall) => apiFetch(`/companies/${companyId}/skills/install`, { method: "POST", body: input, schema: SkillDetail }));
}
export function useInstallCatalog(companyId: string) {
  return useSkillWrite(companyId, () => apiFetch(`/companies/${companyId}/skills/install-catalog`, { method: "POST", schema: SkillList }));
}
export function useCreateSkillSource(companyId: string) {
  return useSkillWrite(companyId, (input: SkillSourceCreate) => apiFetch(`/companies/${companyId}/skill-sources`, { method: "POST", body: input, schema: SkillSource }));
}
export function useRefreshSkillSource(companyId: string) {
  return useSkillWrite(companyId, (sourceId: string) => apiFetch(`/companies/${companyId}/skill-sources/${sourceId}/refresh`, { method: "POST", schema: SkillSource }));
}
export function useDeleteSkillSource(companyId: string) {
  return useSkillWrite(companyId, (sourceId: string) => apiFetch(`/companies/${companyId}/skill-sources/${sourceId}`, { method: "DELETE" }));
}
export function usePutSkillPolicy(companyId: string) {
  return useSkillWrite(companyId, (input: SkillPolicyPut) => apiFetch(`/companies/${companyId}/skill-policy`, { method: "PUT", body: input, schema: SkillPolicy }));
}
export function useCreateTestInput(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, input }: { skillId: string; input: SkillTestInputWrite }) => apiFetch(`/companies/${companyId}/skills/${skillId}/test-inputs`, { method: "POST", body: input, schema: SkillTestInputList }));
}
export function useCreateTestRun(companyId: string) {
  return useSkillWrite(companyId, ({ skillId, inputId, agentId }: { skillId: string; inputId: string; agentId: string }) => apiFetch(`/companies/${companyId}/skills/${skillId}/test-runs`, { method: "POST", body: { inputId, agentId }, schema: SkillTestRun }));
}
