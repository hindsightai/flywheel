import { findKind } from "@hindsight-os/shared";
import { toolLessonsLines } from "./capped-sections";
import type { PromptInput } from "./types";

/** The tools the agent can reach, so a plan names only tools that are connected. */
export function toolsSection(input: PromptInput): string[] {
  const connections = input.connections;
  if (connections === undefined) return [];
  const lines = ["", "## Tools you can reach", ""];
  const tools = connections.flatMap((c) => c.tools.map((tool) => ({ tool, through: c.through })));
  if (tools.length === 0) lines.push("You can reach no tool of the organization.");
  for (const { tool, through } of tools) {
    const kinds = tool.kinds.map((k) => findKind(k)?.phrase ?? k).join(", ");
    const suffix = through === "browser" ? "through the signed-in browser" : "";
    const detail = [kinds, suffix].filter((part) => part !== "").join(", ");
    lines.push(detail === "" ? `- ${tool.name}.` : `- ${tool.name}: ${detail}.`);
  }
  lines.push(
    "",
    "The person sets each tool to Allow, Ask me first or Off.",
    "A call of a tool set to Allow runs, unless a rule holds it.",
    "A call of a tool set to Ask me first waits for the person's approval.",
    "A tool set to Off is not in your tool list. The server refuses each call of it.",
    "Name only these tools in a plan, a charter or a task.",
    "For a tool that is not here, call request_access. Say what goes unmeasured without it.",
    "Then say what the team does until the tool is connected.",
  );
  lines.push(...toolLessonsLines(input.toolLessons ?? []));
  return lines;
}
