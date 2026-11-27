import type { PromptInput } from "./types";

/** What this run can do, as facts. `starting-and-ending-a-task` holds the method for each fact. */
export function thisRunSection(input: PromptInput): string[] {
  // A harness with no tool server gets its routes, and none of these facts was ever printed for it.
  if (input.tools !== "mcp") return [];
  const lines: string[] = [];
  const abilities = input.abilities;
  if (input.sharedDir && abilities?.runsCommands) lines.push(`- Shared directory: ${input.sharedDir}.`);
  if (abilities && !abilities.runsCommands) lines.push("- No shell on this run.");
  else if (abilities && !abilities.fetchesFiles) lines.push("- The shell cannot reach the network on this run.");
  return lines.length > 0 ? ["", "## This run", ...lines] : [];
}
