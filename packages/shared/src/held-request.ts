import { z } from "zod";
import { ApprovePayload, type RequestEffect } from "./api/interactions";
import type { ActKind } from "./domain/guardrails";
import { ACTS_THAT_CANNOT_BE_UNDONE } from "./api/rules";
import { PERMISSION_SOURCES, TOOL_PERMISSIONS } from "./domain/tool-permission";
import { DELETE_VERBS, PUBLISH_VERBS, READ_VERBS, SPEND_VERBS, WRITE_VERBS } from "./domain/tool-policy";
import { isBuiltInToolPhrase, toolDisplayName } from "./tool-labels";

/**
 * What a person must know about a held tool call or a held hire, read from the request's payload.
 *
 * A rule holds the act, and the server writes an `approve` request. Old requests carry a title such as "Approve
 * Composio remote workbench for Marketing team". That title does not say who asks, what for, or why it waits. The
 * screens read these facts from the payload, so an old request reads the same as a new one.
 */

/** Argument names that hold code the tool runs. A code runner gets the chip "Can run any code". */
const CODE_KEY = /^(code|source_?code|code_to_execute|script|command|cmd|shell_command|python|python_code|bash|shell|javascript|sql)$/iu;
/** Argument names that hold the agent's own reason for the call. */
const REASON_KEY = /^(thought|reason|reasoning|rationale|why|purpose|explanation|justification)$/iu;

/** True when this argument holds code for the tool to run. The decision reads the argument's name only. */
export const isCodeArgument = (key: string): boolean => CODE_KEY.test(key) || /(^|_)to_execute$/iu.test(key);
/** True when this argument holds the agent's own reason for the call. */
export const isReasonArgument = (key: string): boolean => REASON_KEY.test(key);

/** The sentence prefix the server writes before a rule's text. */
const RULE_PREFIX = "The rule says: ";

/** The rule's own text, from the detail the server wrote. Null when the detail names no rule. */
export function ruleTextOf(detail: string | undefined): string | null {
  if (!detail) return null;
  const at = detail.lastIndexOf(RULE_PREFIX);
  if (at < 0) return null;
  const text = detail.slice(at + RULE_PREFIX.length).trim();
  return text === "" ? null : text;
}

/**
 * The text before "The rule says:". It is the hiring agent's rationale on a held hire. On every other held request
 * the card shows it, and quotes the rule once on its own.
 */
export function detailBeforeRule(detail: string | undefined): string | null {
  if (!detail) return null;
  const at = detail.lastIndexOf(RULE_PREFIX);
  const text = (at < 0 ? detail : detail.slice(0, at)).trim();
  return text === "" ? null : text;
}

export const HeldToolCallFacts = z.object({
  kind: z.literal("tool_call"),
  /** The agent that made the call. Null when the payload does not name it. */
  agentId: z.string().nullable(),
  connectionName: z.string(),
  /** The application of the tool, such as `composio`. Old payloads do not have it. */
  applicationKey: z.string().optional(),
  /** The tool as a person reads it: "Composio remote workbench", "Google Search Console: list sites". */
  tool: z.string(),
  riskLevel: z.enum(["read", "write", "destructive"]),
  /** True when an argument holds code for the tool to run. */
  runsCode: z.boolean(),
  /** The agent's own reason, from an argument such as `thought`. Null when the call carries none. */
  reason: z.string().nullable(),
  /** The guardrail that held the call. Null when a tool setting asked for the approval. */
  ruleAct: z.enum(["delete_outside", "new_kind_of_act"]).nullable(),
  ruleText: z.string().nullable(),
  /** True when a yes also stops the team asking about this tool. */
  remembers: z.boolean(),
  /**
   * The tool's setting, when the setting held the call: Ask me first, from the person, from a row that a migration
   * wrote, or from the default. A call that a rule or a policy held does not have it, and neither does an old payload.
   */
  setting: z.object({ permission: z.enum(TOOL_PERMISSIONS), source: z.enum(PERMISSION_SOURCES), effect: z.enum(["delete", "spend", "publish", "other"]).optional() }).optional(),
});
export type HeldToolCallFacts = z.infer<typeof HeldToolCallFacts>;

export const HeldHireFacts = z.object({
  kind: z.literal("hire"),
  name: z.string(),
  title: z.string(),
  /** The hiring agent's reason. Null when it gave none. */
  reason: z.string().nullable(),
  ruleText: z.string().nullable(),
});
export type HeldHireFacts = z.infer<typeof HeldHireFacts>;

export const HeldRequestFacts = z.discriminatedUnion("kind", [HeldToolCallFacts, HeldHireFacts]).meta({ id: "HeldRequestFacts" });
export type HeldRequestFacts = z.infer<typeof HeldRequestFacts>;

/** The facts of a held tool call or a held hire. Null for every other request, and for a payload that does not parse. */
export function heldRequestFacts(rawPayload: unknown): HeldRequestFacts | null {
  const parsed = ApprovePayload.safeParse(rawPayload);
  if (!parsed.success) return null;
  const { effect, subject, detail, call } = parsed.data;
  if (effect?.kind === "run_tool_call" && subject?.kind === "tool_call") {
    const reason = subject.argumentsPreview.find((argument) => isReasonArgument(argument.key) && argument.value.trim() !== "")?.value.trim() ?? null;
    const ruleAct = call?.ruleAct ?? null;
    return {
      kind: "tool_call",
      agentId: call?.agentId ?? null,
      connectionName: subject.connectionName,
      ...(call?.applicationKey ? { applicationKey: call.applicationKey } : {}),
      tool: subject.label ?? toolDisplayName(subject.toolName),
      riskLevel: subject.riskLevel,
      runsCode: subject.argumentsPreview.some((argument) => isCodeArgument(argument.key)),
      reason,
      ruleAct,
      ruleText: ruleTextOf(detail),
      // The same choice the server makes on a yes: guardrail 6 alone remembers the tool. Guardrail 3 never does.
      remembers: ruleAct === "new_kind_of_act" && call?.ruleChangedDecision === true,
      ...(call?.permission ? { setting: call.permission } : {}),
    };
  }
  if (effect?.kind === "hire_agent" && subject?.kind === "hire") {
    return { kind: "hire", name: subject.name, title: subject.title, reason: detailBeforeRule(detail), ruleText: ruleTextOf(detail) };
  }
  return null;
}

/** The act each kind of effect is, when a rule holds it. A yes to `complete_task` follows a review, and no rule holds it. */
const ACT_OF_EFFECT: Record<Exclude<RequestEffect["kind"], "run_tool_call" | "send_out">, ActKind | null> = {
  complete_task: null,
  hire_agent: "hire_agent",
  accept_plan: "accept_plan",
  write_skill: "change_skill",
  merge_pull_request: "merge_pull_request",
  close_pull_request: "close_pull_request",
  cancel_task: "cancel_task",
  change_testing: "change_testing",
  change_pacing: "change_pacing",
  change_north_star: "change_north_star",
  decide_hypothesis: "decide_hypothesis",
  keep_page: "keep_page",
  set_goal: "set_goal",
  decide_goal: "decide_goal",
  schedule_work: "schedule_work",
  choose_repository: "choose_repository",
  retire_agent: "retire_agent",
  create_function: "create_function",
  turn_on_shell_network: null,
};

/**
 * The act that a rule held, read from the request's payload. Null when no rule held the request: a tool setting
 * asked, an agent asked on its own, or the payload does not parse. The card names the kind of rule from it.
 */
export function heldActOf(rawPayload: unknown): ActKind | null {
  const parsed = ApprovePayload.safeParse(rawPayload);
  if (!parsed.success || !parsed.data.ruleId || !parsed.data.effect) return null;
  const { effect, call, previewWorkProductId, ruleAct } = parsed.data;
  if (effect.kind === "run_tool_call") return call?.ruleAct ?? null;
  if (ruleAct) return ruleAct;
  if (effect.kind === "send_out") return previewWorkProductId ? "approve_preview" : "send_out_deliverable";
  return ACT_OF_EFFECT[effect.kind];
}

/** The acts among these held requests that nobody can undo, each once, in the order they first come. */
export function actsThatCannotBeUndone(payloads: readonly unknown[]): ActKind[] {
  const acts: ActKind[] = [];
  for (const payload of payloads) {
    const act = heldActOf(payload);
    if (act && ACTS_THAT_CANNOT_BE_UNDONE.includes(act) && !acts.includes(act)) acts.push(act);
  }
  return acts;
}

/**
 * The shape of the title, without its words. The web writes the words from `en.json`. The server writes the same
 * words in `heldRequestTitle`, for the stored title and for the agent.
 */
export type HeldTitleShape =
  | { key: "runCode"; connection: string }
  | { key: "toolAction"; action: string; where: string }
  | { key: "useTool"; tool: string; connection: string }
  | { key: "hire"; name: string; title: string };

/** The verbs that can start the act of a title: "wants to send email". The tool lists of the server read the same words. */
const TITLE_VERBS: ReadonlySet<string> = new Set([...DELETE_VERBS, ...WRITE_VERBS, ...SPEND_VERBS, ...PUBLISH_VERBS, ...READ_VERBS]);

/** True when the act starts with a verb, such as "send email" or "add, remove connections for Gmail". */
const startsWithVerb = (action: string): boolean => TITLE_VERBS.has((action.split(/\s+/u)[0] ?? "").replace(/[^a-z]/giu, "").toLowerCase());

export function heldTitleShape(facts: HeldRequestFacts): HeldTitleShape {
  if (facts.kind === "hire") return { key: "hire", name: facts.name, title: facts.title };
  if (facts.runsCode) return { key: "runCode", connection: facts.connectionName };
  // A label such as "Google Search Console: list sites" names one tool and its act. A built-in tool's label gives
  // its phrase: "Hindsight Browser: close a browser window". An act that starts with no verb, such as
  // "browser end", does not read after "wants to", so the title quotes it.
  const parts = facts.tool.split(": ");
  if (parts.length === 2 && !facts.tool.includes(";") && parts[0]!.trim() && parts[1]!.trim()) {
    const action = parts[1]!.trim();
    const where = parts[0]!.trim();
    if (isBuiltInToolPhrase(action) || startsWithVerb(action)) return { key: "toolAction", action, where };
    return { key: "useTool", tool: action, connection: where };
  }
  return { key: "useTool", tool: facts.tool, connection: facts.connectionName };
}

/**
 * The tool and the place that the card names with the tool's setting: "delete page" in Notion. A built-in tool
 * gives its phrase. A label with no single act gives the whole label and the connection.
 */
export function heldSettingWords(facts: HeldToolCallFacts): { tool: string; where: string } {
  // A code runner has its own title, but its label names one tool as well: "Sandbox: run code".
  const shape = heldTitleShape({ ...facts, runsCode: false });
  if (shape.key === "toolAction") return { tool: shape.action, where: shape.where };
  if (shape.key === "useTool") return { tool: shape.tool, where: shape.connection };
  return { tool: facts.tool, where: facts.connectionName };
}

/** The title in words, as the server stores it. The web writes the same words from `en.json`. */
export function heldRequestTitle(facts: HeldRequestFacts, agentName: string | null): string {
  const who = agentName ?? "An agent";
  const shape = heldTitleShape(facts);
  switch (shape.key) {
    case "runCode":
      return `${who} wants to run code in ${shape.connection}`.slice(0, 200);
    case "toolAction":
      return `${who} wants to ${shape.action} in ${shape.where}`.slice(0, 200);
    case "useTool":
      return `${who} wants to use "${shape.tool}" in ${shape.connection}`.slice(0, 200);
    case "hire":
      return `${who} wants to hire ${shape.name} as ${shape.title}`.slice(0, 200);
  }
}

/**
 * What the agent reads when a rule holds its act. The agent alone knows why it acted, so it explains on the task.
 *
 * The sentence names the task by its identifier and its id. The comment tool takes the id. It names no request id.
 */
export function explainHoldInstruction(task: { id: string; identifier: string }, act: "call" | "hire"): string {
  const what = act === "call" ? "what the call does, and what it changes or does not change" : "what the new agent will do, and what it costs or changes";
  return [
    `Now post one comment on task ${task.identifier} with hos_add_comment, taskId ${task.id}.`,
    "The person reads it before they decide, and the person is not technical.",
    `Say what you want to do, why you want it, and which task it serves. Say ${what}.`,
    "Use plain words. Do not name tools or paste code.",
  ].join(" ");
}
