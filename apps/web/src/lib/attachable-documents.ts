import type { Actor } from "@hindsight-os/shared";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";

/** The pipeline whose documents a person may attach, or null. `ready` is false until the reads that give it end. */
export interface AttachableDocuments {
  pipelineId: string | null;
  ready: boolean;
}

/**
 * The business function whose documents a person may attach to a task, as its pipeline.
 *
 * It is the function of the task when the task has one. With no such function, it is the function of the team of
 * the assignee agent. A team with more than 1 function gives the first function of the list. A task with no function
 * and no assignee agent has none.
 */
export function useAttachableDocuments(companyId: string, { businessFunctionId, assignee, enabled }: { businessFunctionId: string | null; assignee: Actor | null; enabled: boolean }): AttachableDocuments {
  const agentId = businessFunctionId === null && assignee?.kind === "agent" ? assignee.id : null;
  const teams = useTeams(companyId, { enabled: enabled && agentId !== null });
  const functions = useBusinessFunctions(companyId, { enabled: enabled && (businessFunctionId !== null || agentId !== null) });
  if (businessFunctionId !== null) return { pipelineId: functions.data?.items.find((fn) => fn.id === businessFunctionId)?.pipelineId ?? null, ready: functions.data !== undefined };
  if (agentId === null) return { pipelineId: null, ready: true };
  const teamId = teams.data?.items.find((team) => team.agentIds.includes(agentId))?.id ?? null;
  const pipelineId = teamId === null ? null : (functions.data?.items.find((fn) => fn.teamId === teamId)?.pipelineId ?? null);
  return { pipelineId, ready: teams.data !== undefined && functions.data !== undefined };
}
