import type { BrowserProvider } from "../api/browsers";
import type { HostedBrowserToolName, LocalBrowserToolName } from "./browsers";
import { slugParts, type ComposioSlugToolkit } from "./composio-slugs";
import { DELETE_VERBS, leadingVerb, PUBLISH_VERBS, SPEND_VERBS, type ToolRiskLevel } from "./tool-policy";

/**
 * The person's setting for one tool. Allow runs the call. Ask means "Ask me first": the call waits on a card.
 * Off refuses the call, and the agent's tool list leaves the tool out.
 */
export const TOOL_PERMISSIONS = ["allow", "ask", "off"] as const;
export type ToolPermission = (typeof TOOL_PERMISSIONS)[number];

/**
 * Who decided the setting of a call. `person` is a row that a person set, or an allow policy that names the agent.
 * `migration` is a row that Hindsight OS wrote from an old rule when it moved the rules to permissions. `default` is
 * the tool's default, with no row.
 */
export const PERMISSION_SOURCES = ["person", "migration", "default"] as const;
export type PermissionSource = (typeof PERMISSION_SOURCES)[number];

/** What a tool does, as far as its permission cares. Only a delete, a spend and a publish ask first by default. */
export type ToolEffect = "delete" | "spend" | "publish" | "other";

/** The annotations of an MCP tool that this module reads. */
export interface ToolEffectAnnotations {
  readOnlyHint?: boolean | undefined;
  destructiveHint?: boolean | undefined;
}

export interface ToolEffectInput {
  name: string;
  /** Null when the catalog row has no stored annotations. Then a stored `destructive` label counts as a delete. */
  annotations?: ToolEffectAnnotations | null | undefined;
  storedRisk?: ToolRiskLevel | undefined;
  /** True when `name` is a Composio tool slug. Its verb comes after its toolkit. */
  composioSlug?: boolean | undefined;
  /** The Composio toolkits, longest prefix first. Only a Composio slug reads them. */
  toolkits?: readonly ComposioSlugToolkit[] | undefined;
}

const DELETE = new Set(DELETE_VERBS.map((verb) => verb.toUpperCase()));
const SPEND = new Set(SPEND_VERBS.map((verb) => verb.toUpperCase()));
const PUBLISH = new Set(PUBLISH_VERBS.map((verb) => verb.toUpperCase()));
const DELETE_NAME = leadingVerb(DELETE_VERBS);
const SPEND_NAME = leadingVerb(SPEND_VERBS);
const PUBLISH_NAME = leadingVerb(PUBLISH_VERBS);

/** The effect of one verb in upper case. */
function effectOfWord(word: string): ToolEffect {
  if (DELETE.has(word)) return "delete";
  if (SPEND.has(word)) return "spend";
  if (PUBLISH.has(word)) return "publish";
  return "other";
}

/**
 * What one tool does. The annotation decides first. A catalog row with no stored annotations and a stored
 * `destructive` label is a delete. Else the verb decides: the first word of the name, or the first word after the
 * toolkit of a Composio slug. A Composio slug of a toolkit that is not known has no clear verb. Then the strictest
 * effect of any of its words decides.
 */
export function toolEffect(tool: ToolEffectInput): ToolEffect {
  if (tool.annotations?.destructiveHint === true) return "delete";
  if (tool.annotations === null && tool.storedRisk === "destructive") return "delete";
  if (tool.composioSlug) {
    const parts = slugParts(tool.name, tool.toolkits ?? []);
    if (parts) return effectOfWord(parts.words[0]!);
    const effects = tool.name.toUpperCase().split("_").filter(Boolean).map(effectOfWord);
    for (const effect of ["delete", "spend", "publish"] as const) if (effects.includes(effect)) return effect;
    return "other";
  }
  if (DELETE_NAME.test(tool.name)) return "delete";
  if (SPEND_NAME.test(tool.name)) return "spend";
  if (PUBLISH_NAME.test(tool.name)) return "publish";
  return "other";
}

/**
 * The defaults of the built-in tools, written by hand. The person decided on 2026-11-21 that every browser tool is
 * Allow, `browser_start` of Browser Use included. Each name list is in `browsers.ts`, and the types make each map
 * name every tool of its browser.
 */
export const BUILTIN_DEFAULTS: {
  self_hosted: Record<LocalBrowserToolName, ToolPermission>;
  browser_use_cloud: Record<HostedBrowserToolName, ToolPermission>;
} = {
  self_hosted: {
    browser_start: "allow",
    browser_status: "allow",
    browser_navigate: "allow",
    browser_click: "allow",
    browser_upload: "allow",
    browser_type: "allow",
    browser_press: "allow",
    browser_scroll: "allow",
    browser_read: "allow",
    browser_screenshot: "allow",
    browser_end: "allow",
    browser_sessions: "allow",
    browser_profiles: "allow",
  },
  browser_use_cloud: {
    browser_start: "allow",
    browser_status: "allow",
    browser_continue: "allow",
    browser_cancel: "allow",
    browser_end: "allow",
    browser_sessions: "allow",
    browser_profiles: "allow",
  },
};

/**
 * The defaults of Composio's own meta-tools, written by hand. The connection manager makes and removes accounts,
 * so it asks first. A slug that the execute meta-tool names takes the default of an outside tool.
 */
export const COMPOSIO_DEFAULTS: Readonly<Record<string, ToolPermission>> = {
  COMPOSIO_MANAGE_CONNECTIONS: "ask",
};

export interface DefaultToolPermissionInput extends Omit<ToolEffectInput, "name"> {
  /** The browser provider of the connection, or null for a connection that is not a browser. */
  provider: BrowserProvider | null;
  applicationKey: string;
  toolName: string;
}

/**
 * The default permission of one tool. A built-in tool takes its default written by hand. Any other tool asks first
 * when it deletes, spends or publishes, and is allowed otherwise.
 */
export function defaultToolPermission(input: DefaultToolPermissionInput): ToolPermission {
  if (input.provider !== null) {
    const builtin = (BUILTIN_DEFAULTS[input.provider] as Readonly<Record<string, ToolPermission>>)[input.toolName];
    if (builtin !== undefined) return builtin;
  }
  if (input.applicationKey === "composio" && !input.composioSlug) {
    const composio = COMPOSIO_DEFAULTS[input.toolName.toUpperCase()];
    if (composio !== undefined) return composio;
  }
  const effect = toolEffect({ ...input, name: input.toolName });
  return effect === "other" ? "allow" : "ask";
}

const ORDER: readonly ToolPermission[] = ["off", "ask", "allow"];

/**
 * The strictest of some settings: Off, then Ask me first, then Allow. An empty list gives Off. Only a call that names
 * no tool gives an empty list, such as a Composio execute call whose slugs the server cannot read. Such a call runs
 * nothing, so the server refuses it.
 */
export function strictest(permissions: readonly ToolPermission[]): ToolPermission {
  return ORDER.find((permission) => permissions.includes(permission)) ?? "off";
}
