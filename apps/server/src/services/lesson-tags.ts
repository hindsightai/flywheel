import type { LessonAuthority } from "@hindsight-os/shared";
import type { LessonTarget } from "./lessons";

/**
 * Spec §6.6: the tags of a write to the memory bank that is a lesson input. The skill loop reads the inputs of one
 * skill by `skill:<id>`, and of one agent by `agent:<id>`. `retainEvent` adds `kind:<kind>`.
 */
export interface LessonInputTagsInput {
  teamId: string;
  targets: readonly LessonTarget[];
  authority: LessonAuthority;
  workProductId?: string | null | undefined;
  /** A reviewer's finding: the reviewer, and the agent whose work it sent back. */
  fromAgentId?: string | null | undefined;
  toAgentId?: string | null | undefined;
}

export function lessonInputTags(input: LessonInputTagsInput): string[] {
  return [
    `team:${input.teamId}`,
    ...input.targets.map((target) => ("skillId" in target ? `skill:${target.skillId}` : `agent:${target.agentId}`)),
    `authority:${input.authority}`,
    ...(input.workProductId ? [`work-product:${input.workProductId}`] : []),
    ...(input.fromAgentId ? [`from-agent:${input.fromAgentId}`] : []),
    ...(input.toAgentId ? [`to-agent:${input.toAgentId}`] : []),
  ];
}
