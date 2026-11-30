import { findKind } from "@hindsight-os/shared";
import { oneLine } from "./safe-text";
import type { PromptInput } from "./types";

/** The tools that the agent can reach, each slot of the function with no tool, and what the person sets for a tool. */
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
  for (const connection of connections) for (const sentence of connection.notSignedIn) lines.push(`- ${oneLine(sentence)}`);
  for (const slot of input.emptySlots ?? []) lines.push(`- No tool for: ${JSON.stringify(oneLine(slot.label))} (kind ${slot.kind}). ${slot.fallback.trim() ? `Until then: ${oneLine(slot.fallback)}` : "The function needs it."}`);
  lines.push(
    "",
    "The boss sets each tool to Allow, Ask me first or Off.",
    "A call of a tool set to Allow runs, unless a rule holds it.",
    "A call of a tool set to Ask me first waits for the boss's approval.",
    "A tool set to Off is not in your tool list. The server refuses each call of it.",
  );
  return lines;
}
