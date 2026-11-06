import { heldTitleShape, type HeldRequestFacts } from "@hindsight-os/shared";

/** A translator scoped to `interactions.held`. */
type HeldT = (key: string, values?: Record<string, string | number>) => string;

/**
 * The title of a held tool call or a held hire: who wants to do what. "Editor wants to run code in Composio".
 *
 * The web writes it from the payload. A request stored before 2026-11-06 has the title "Approve <tool> for <team>",
 * and it reads the same as a new one here.
 */
export function heldTitle(t: HeldT, facts: HeldRequestFacts, agentName: string | null): string {
  const agent = agentName ?? t("anAgent");
  const shape = heldTitleShape(facts);
  switch (shape.key) {
    case "runCode":
      return t("title.runCode", { agent, connection: shape.connection });
    case "toolAction":
      return t("title.toolAction", { agent, action: shape.action, where: shape.where });
    case "useTool":
      return t("title.useTool", { agent, tool: shape.tool, connection: shape.connection });
    case "hire":
      return t("title.hire", { agent, name: shape.name, title: shape.title });
  }
}

/** The chip on a held tool call. It says what the tool can do. A code runner can do anything its code does. */
export function heldChipKey(facts: Extract<HeldRequestFacts, { kind: "tool_call" }>): "runsCode" | "destructive" | "write" | "read" {
  return facts.runsCode ? "runsCode" : facts.riskLevel;
}
