import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/**
 * Plan 2026-11-24, Task G2: "## Your team, from its records", for the lead. The agents with their stages, the routines,
 * the running tests and the open hypotheses. A list with no items is left out, and the section with no list.
 * Agents wrote the questions and the hypotheses, so the section quotes them as data.
 */
export function recordsSection(input: PromptInput): string[] {
  const records = input.records;
  if (!records) return [];
  const lists: string[] = [];
  const list = <T>(title: string, items: readonly T[], lineOf: (item: T) => string) => {
    if (items.length > 0) lists.push(title, ...items.map((item) => `- ${lineOf(item)}`));
  };
  list("Agents:", records.agents, (agent) => `${oneLine(agent.name)}: ${agent.stages.length > 0 ? `owns ${agent.stages.map(oneLine).join(", ")}` : "owns no stage"}.`);
  list("Routines:", records.routines, (routine) => {
    const when = routine.schedule ? routine.schedule.charAt(0).toLowerCase() + routine.schedule.slice(1) : "no schedule";
    const who = routine.agentName ? `, ${oneLine(routine.agentName)}` : "";
    const skills = routine.skills.length > 0 ? ` Skills: ${routine.skills.join(", ")}.` : "";
    return `${oneLine(routine.name)}: ${when}${who}.${skills}${routine.enabled ? "" : " It is turned off."}`;
  });
  list("Running experiments:", records.experiments, (experiment) => `${JSON.stringify(experiment.question)}, review on ${experiment.reviewOn}.`);
  list("Open hypotheses:", records.hypotheses, (h) => `${JSON.stringify(h.title)}: ${JSON.stringify(h.statement)} (${h.status})`);
  if (lists.length === 0) return [];
  return ["", "## Your team, from its records", "These are records. To change one, use its tool.", "", ...lists];
}
