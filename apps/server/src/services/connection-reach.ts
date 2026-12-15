import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  agents,
  browserIdentities,
  connectorAgentOff,
  connectorAppSnapshots,
  connectorScopeTeams,
  connectorScopes,
  teams,
  toolApplications,
  toolCatalogEntries,
  toolConnections,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import {
  connectorIdentity,
  kindsOf,
  READ_VERBS as SHARED_READ_VERBS,
  slugParts as sharedSlugParts,
  toolPermissionPhrase,
  type AgentConnections,
  type AgentToolSwitch,
  type ConnectorDefinition,
  type ConnectorKindKey,
  type KindTools,
  type ReachedConnection,
  type ToolScope,
  type ToolRiskLevel,
  type ToolScopePut,
  type ComposioToolkit as ComposioToolkitItem,
} from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import { browserScopeOfAgent, loginInScope, signInToolsOfScope } from "../repos/browser-scope";
import { toolkitKey } from "./connector-connect";
import { loginAnswers, loginHolds } from "./saved-login-answers";
import type { WaysToConnectService } from "./ways-to-connect";

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;
const BY_IDENTITY = new Map(ALL.map((entry) => [entry.identity, entry]));
/** Composio's toolkit slug, lower-cased, to the catalogue identity. */
const COMPOSIO_TOOLKIT = new Map(ALL.flatMap((entry) => (entry.toolkits.composio ? [[entry.toolkits.composio.toLowerCase(), entry.identity] as const] : [])));
/**
 * Arcade's toolkit, by its loose key, to the catalogue identity. Two toolkits can share a key: `slack` and
 * `slack-api` both give `slack`. The entry whose identity is the key wins.
 */
const ARCADE = new Map<string, string>();
for (const entry of ALL) {
  if (!entry.toolkits.arcade) continue;
  const key = toolkitKey(entry.toolkits.arcade);
  if (!ARCADE.has(key) || entry.identity === key) ARCADE.set(key, entry.identity);
}
/** Composio's read-only meta-tools. They find tools and read their schemas. They run nothing. */
const COMPOSIO_DISCOVERY = new Set(["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_GET_TOOL_SCHEMAS"]);
/** Composio's meta-tools that run the tools their arguments name. */
const COMPOSIO_EXECUTE = new Set(["COMPOSIO_MULTI_EXECUTE_TOOL", "COMPOSIO_EXECUTE_TOOL"]);
/** True for a Composio meta-tool that runs the tools its arguments name. Its setting is the setting of those tools. */
export const isComposioExecute = (toolName: string): boolean => COMPOSIO_EXECUTE.has(toolName.toUpperCase());
/** Composio's meta-tool that adds and removes the accounts of the toolkits its arguments name. */
const COMPOSIO_MANAGE = "COMPOSIO_MANAGE_CONNECTIONS";

/**
 * One Composio toolkit: the prefix of its tool slugs, its key for a name match, its catalogue identity, and the
 * name that `slugParts` in shared code gives.
 */
export interface ComposioToolkit {
  prefix: string;
  key: string;
  identity: string;
  name: string;
}

const keyOf = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/gu, "");
const toolkitOf = (slug: string, identity: string): ComposioToolkit => ({ prefix: `${slug.toUpperCase()}_`, key: keyOf(slug), identity, name: BY_IDENTITY.get(identity)?.name ?? identity });
const longestFirst = (toolkits: ComposioToolkit[]) => toolkits.sort((a, b) => b.prefix.length - a.prefix.length);
const CATALOGUE_TOOLKITS = longestFirst(ALL.flatMap((entry) => (entry.toolkits.composio ? [toolkitOf(entry.toolkits.composio, entry.identity)] : [])));

/** The catalogue's Composio toolkits and the toolkits the account sweep found on one connection, longest first. */
export function composioToolkits(snapshotToolkits: readonly string[] = []): ComposioToolkit[] {
  const extra = snapshotToolkits.map((toolkit) => toolkitOf(toolkit, COMPOSIO_TOOLKIT.get(toolkit.toLowerCase()) ?? connectorIdentity(toolkit)));
  return extra.length === 0 ? CATALOGUE_TOOLKITS : longestFirst([...CATALOGUE_TOOLKITS, ...extra]);
}

/** A tool of the `composio_search` toolkit. Only `COMPOSIO_SEARCH_TOOLS` of this prefix is a meta-tool. */
const isSearchToolkitSlug = (upper: string): boolean => upper.startsWith("COMPOSIO_SEARCH_") && upper !== "COMPOSIO_SEARCH_TOOLS";

/** The identity of a Composio tool slug, by the longest toolkit prefix. Null for a meta-tool or a slug of no known toolkit. */
function slugIdentity(slug: string, toolkits: readonly ComposioToolkit[]): string | null {
  const upper = slug.toUpperCase();
  if (upper.startsWith("COMPOSIO_") && !isSearchToolkitSlug(upper)) return null;
  return toolkits.find((toolkit) => upper.startsWith(toolkit.prefix))?.identity ?? null;
}

/** The identity of a Composio toolkit name, `google_analytics` or `GOOGLE_ANALYTICS`. Null for a toolkit no table names. */
function toolkitIdentity(name: string, toolkits: readonly ComposioToolkit[]): string | null {
  const key = keyOf(name);
  return toolkits.find((toolkit) => toolkit.key === key)?.identity ?? null;
}

/**
 * The catalogue identity of one tool entry. A direct connection has its application's. An Arcade tool has its
 * toolkit's. A Composio tool has its toolkit's, by the longest prefix of its slug. A Composio meta-tool, or a
 * Composio slug of no toolkit the catalogue names, has none.
 */
export function identityOfTool(applicationKey: string, toolName: string, toolkits: readonly ComposioToolkit[] = CATALOGUE_TOOLKITS): string | null {
  if (applicationKey === "composio") return slugIdentity(toolName, toolkits);
  if (applicationKey === "arcade") {
    const prefix = toolName.split(/[._]/u)[0] ?? toolName;
    return ARCADE.get(toolkitKey(prefix)) ?? connectorIdentity(prefix);
  }
  return connectorIdentity(applicationKey);
}

/** Deep enough for any argument a person writes, shallow enough that a hostile one cannot hang a call. */
const MAX_DEPTH = 16;
const SLUG_KEYS = new Set(["tool_slug", "toolslug", "slug", "tool", "tool_slugs", "toolslugs", "slugs", "tool_name", "toolname", "action", "action_name", "actionname"]);
const TOOLKIT_KEYS = new Set(["toolkits", "toolkit", "toolkit_slug", "toolkitslug"]);
const TOOLKIT_NAME_KEYS = ["name", "slug", "toolkit", "toolkit_slug", "toolkitslug"];

/** A string that holds JSON, parsed. Undefined when the string does not start like JSON or does not parse. */
function jsonIn(value: string): { parsed: unknown } | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return { parsed: JSON.parse(trimmed) as unknown };
  } catch {
    return undefined;
  }
}

const looksLikeJson = (value: string): boolean => /^\s*[[{]/u.test(value);

/**
 * The tool slugs a Composio call names, read from its arguments.
 *
 * Untested against live Composio: the shape of its execute meta-tool is not in this repository. So every value
 * under a key named tool_slug, toolSlug, slug, tool, tool_name, action or action_name counts, in any case, at any depth. A string in an
 * array under such a key counts. A string in a `tools` array, and the `name` of an object in it, counts. A string
 * that holds JSON is parsed and read the same way. A value under such a key that is not a string, an array or an
 * object, a key named like one whose JSON does not parse, and arguments deeper than the limit are `unparseable`.
 * The reader also reads the arguments of the tools a call runs, so an unrelated key named `slug` there can deny a
 * call. That is the price of deny by default.
 */
export function composioSlugsOf(args: unknown): { slugs: string[]; unparseable: boolean } {
  const slugs = new Set<string>();
  let unparseable = false;
  const visit = (value: unknown, depth: number, slugHere: boolean, inTools: boolean): void => {
    if (depth > MAX_DEPTH) {
      unparseable = true;
      return;
    }
    if (typeof value === "string") {
      const json = jsonIn(value);
      if (json) return visit(json.parsed, depth + 1, slugHere, inTools);
      if (slugHere || inTools) {
        if (looksLikeJson(value)) unparseable = true;
        else slugs.add(value);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1, slugHere, inTools);
      return;
    }
    if (value === null || typeof value !== "object") {
      if (slugHere) unparseable = true;
      return;
    }
    for (const [key, inner] of Object.entries(value)) {
      const lower = key.toLowerCase();
      visit(inner, depth + 1, SLUG_KEYS.has(lower) || (inTools && lower === "name"), lower === "tools");
    }
  };
  visit(args, 0, false, false);
  return { slugs: [...slugs], unparseable };
}

/** The first word after the toolkit in a Composio tool slug that only reads: `GOOGLE_SEARCH_CONSOLE_LIST_SITES`. */
const READ_VERBS = new Set(SHARED_READ_VERBS.map((verb) => verb.toUpperCase()));
/** Every value under a key named `action` in a manage call, at any depth, lower-cased. A string that holds JSON is read too. */
function manageActionsOf(args: unknown): string[] {
  const actions: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    if (typeof value === "string") {
      const json = jsonIn(value);
      if (json) visit(json.parsed, depth + 1);
      return;
    }
    if (Array.isArray(value)) return value.forEach((item) => visit(item, depth + 1));
    if (value === null || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      if (key.toLowerCase() === "action" && typeof inner === "string") actions.push(inner.toLowerCase());
      else visit(inner, depth + 1);
    }
  };
  visit(args, 0);
  return actions;
}
/** The first word after the toolkit in a Composio tool slug that removes something. */
const DELETE_VERBS = new Set(["DELETE", "REMOVE", "DESTROY", "TRASH", "PURGE", "ERASE", "CLEAR", "REVOKE"]);

/** A Composio tool slug of a catalogue toolkit as its toolkit's name and its words. Null for a slug of no known toolkit. */
const slugParts = (slug: string) => sharedSlugParts(slug, CATALOGUE_TOOLKITS);

/** One Composio tool slug in a person's words: "Gmail: delete message". Null for a slug of no known toolkit. */
export function composioToolLabel(slug: string): string | null {
  const parts = slugParts(slug);
  return parts ? `${parts.toolkit}: ${parts.words.join(" ").toLowerCase()}` : null;
}

/**
 * The risk of one call of a Composio execute meta-tool, from the tools its arguments name.
 *
 * The meta-tool runs any Composio tool, so its catalog entry carries the worst risk. A call is as risky as the
 * worst tool it names. A read verb reads, a delete verb destroys, and any other verb writes. A call whose tools
 * this cannot read keeps the stored risk, and the server refuses it before any rule reads it. Any other tool keeps
 * the stored risk.
 */
export function composioCallRisk(toolName: string, args: unknown, stored: ToolRiskLevel): ToolRiskLevel {
  /*
   * A manage call keeps its stored risk, whatever action it names. On 2026-11-05 a call with the action "list" for
   * GitHub made two new pending connections in Composio. Its action words do not say what it does.
   */
  if (toolName.toUpperCase() === COMPOSIO_MANAGE) return stored;
  if (!COMPOSIO_EXECUTE.has(toolName.toUpperCase())) return stored;
  const { slugs, unparseable } = composioSlugsOf(args);
  if (unparseable || slugs.length === 0) return stored;
  let risk: ToolRiskLevel = "read";
  for (const slug of slugs) {
    const parts = slugParts(slug);
    if (!parts) {
      // A toolkit the catalogue does not list. Its name and its verb cannot be told apart, so any delete verb in the
      // slug destroys, and any other slug writes.
      if (slug.toUpperCase().split("_").some((word) => DELETE_VERBS.has(word))) return "destructive";
      risk = "write";
      continue;
    }
    const verb = parts.words[0]!;
    if (DELETE_VERBS.has(verb)) return "destructive";
    if (!READ_VERBS.has(verb)) risk = "write";
  }
  return risk;
}

/**
 * True when a Composio execute call names no tool the server can read: its tool list is not valid JSON, or it names
 * no tool. The server refuses such a call and tells the agent, so it never goes to the person. On 2026-11-20 a call
 * with one brace missing went to the person as a delete, again and again (MYORGA-626).
 */
export function composioCallUnreadable(toolName: string, args: unknown): boolean {
  if (!COMPOSIO_EXECUTE.has(toolName.toUpperCase())) return false;
  const { slugs, unparseable } = composioSlugsOf(args);
  return unparseable || slugs.length === 0;
}

/**
 * The tool names an allow rule has to match for one call to pass. Empty when no allow rule can pass the call.
 *
 * A Composio execute meta-tool runs every tool its arguments name. So the names are those tools, in upper case, and
 * the meta-tool's own name is not one of them. A call whose tools this cannot read gives no name. Every other tool
 * gives its own name.
 */
export function toolNamesAnAllowMustMatch(applicationKey: string, toolName: string, args: unknown): string[] {
  if (applicationKey !== "composio" || !COMPOSIO_EXECUTE.has(toolName.toUpperCase())) return [toolName];
  const { slugs, unparseable } = composioSlugsOf(args);
  return unparseable ? [] : [...new Set(slugs.map((slug) => slug.toUpperCase()))];
}

/**
 * What one tool call does, in words a person reads: "Google Search Console: list sites".
 *
 * A Composio execute call names the tools it runs. Each one becomes its toolkit and its words. A built-in tool
 * gives its connection and its phrase: "Hindsight Browser: close a browser window". Any other tool gives its
 * connection and its own name, without the connection prefix. Null when the call names no tool this can read.
 */
export function toolCallLabel(toolName: string, args: unknown, connectionName: string, builtIn = false): string | null {
  const bare = toolName.includes("__") ? toolName.slice(toolName.lastIndexOf("__") + 2) : toolName;
  const words = (value: string[]) => value.join(" ").toLowerCase();
  if (builtIn) return `${connectionName}: ${toolPermissionPhrase(bare, true)}`.slice(0, 200);
  if (COMPOSIO_EXECUTE.has(bare.toUpperCase())) {
    const { slugs, unparseable } = composioSlugsOf(args);
    if (unparseable || slugs.length === 0) return null;
    const labels: string[] = [];
    for (const slug of slugs) {
      const parts = slugParts(slug);
      if (!parts) return null;
      labels.push(`${parts.toolkit}: ${words(parts.words)}`);
    }
    return labels.join("; ").slice(0, 200);
  }
  if (bare.toUpperCase() === COMPOSIO_MANAGE) {
    const { names, unparseable } = composioToolkitNamesOf(args);
    const actions = [...new Set(manageActionsOf(args))];
    if (unparseable || names.length === 0 || actions.length === 0) return null;
    const tools = names.map((name) => BY_IDENTITY.get(toolkitIdentity(name, CATALOGUE_TOOLKITS) ?? "")?.name ?? name);
    const what = actions.length === 1 && actions[0] === "list" ? "list connections" : `${actions.join(", ")} connections`;
    return `${connectionName}: ${what} for ${[...new Set(tools)].join(", ")}`.slice(0, 200);
  }
  if (bare.toUpperCase().startsWith("COMPOSIO_")) return null;
  const label = words(bare.split(/[_\s]+/u).filter(Boolean));
  return label ? `${connectionName}: ${label}`.slice(0, 200) : null;
}

/**
 * The toolkit names a Composio manage call names. Its arguments are `toolkits: [{ name, action }]`. A plain string
 * in the list counts too, and so does a string that holds JSON. An entry with no name is `unparseable`.
 */
export function composioToolkitNamesOf(args: unknown): { names: string[]; unparseable: boolean } {
  const names = new Set<string>();
  let unparseable = false;
  const entry = (value: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) {
      unparseable = true;
      return;
    }
    if (typeof value === "string") {
      const json = jsonIn(value);
      if (json) return entry(json.parsed, depth + 1);
      if (looksLikeJson(value)) unparseable = true;
      else names.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) entry(item, depth + 1);
      return;
    }
    if (value === null || typeof value !== "object") {
      unparseable = true;
      return;
    }
    const fields = Object.entries(value).filter(([key]) => TOOLKIT_NAME_KEYS.includes(key.toLowerCase()));
    if (fields.length === 0) unparseable = true;
    for (const [, inner] of fields) entry(inner, depth + 1);
  };
  const visit = (value: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) {
      unparseable = true;
      return;
    }
    if (typeof value === "string") {
      const json = jsonIn(value);
      if (json) visit(json.parsed, depth + 1);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (value === null || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      if (TOOLKIT_KEYS.has(key.toLowerCase())) entry(inner, depth + 1);
      else visit(inner, depth + 1);
    }
  };
  visit(args, 0);
  return { names: [...names], unparseable };
}

/** Why an agent cannot make a call: the person turned it off, the tool is for other teams, or the server cannot tell what the call reaches. */
export type ReachRefusal = "off" | "scope" | "unknown";

export interface Reach {
  /** True when the agent can use this tool of this connection. */
  reaches(connectionId: string, identity: string): boolean;
  /** True when the tool's scope holds the agent. The agent switch is not read. */
  inScope(connectionId: string, identity: string): boolean;
  /** True when the person turned the agent off for this tool. */
  isOff(connectionId: string, identity: string): boolean;
  /** Why the agent cannot use this tool, or null when it can. */
  whyNot(connectionId: string, identity: string): Exclude<ReachRefusal, "unknown"> | null;
  /** True when at least one tool of this connection is out of the agent's reach. */
  constrained(connectionId: string): boolean;
}

/**
 * Which tools one agent can reach.
 *
 * No `connector_scopes` row, or the scope `organization`: every agent. The scope `teams`: the agents of the teams in
 * `connector_scope_teams`. A row of `connector_agent_off` turns one agent off for one tool. An agent with no team
 * reaches only tools with scope `organization`.
 */
export async function connectorReach(db: Executor, companyId: string, agentId: string): Promise<Reach> {
  const [agent] = await db.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  const [scopes, teams, off] = await Promise.all([
    db.select().from(connectorScopes).where(eq(connectorScopes.companyId, companyId)),
    agent?.teamId ? db.select().from(connectorScopeTeams).where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.teamId, agent.teamId))) : Promise.resolve([]),
    db.select().from(connectorAgentOff).where(and(eq(connectorAgentOff.companyId, companyId), eq(connectorAgentOff.agentId, agentId))),
  ]);
  const key = (connectionId: string, identity: string) => `${connectionId}:${identity}`;
  const scopeOf = new Map(scopes.map((row) => [key(row.connectionId, row.identity), row.scope]));
  const ofTeam = new Set(teams.map((row) => key(row.connectionId, row.identity)));
  const turnedOff = new Set(off.map((row) => key(row.connectionId, row.identity)));
  const inScope = (connectionId: string, identity: string) => {
    const at = key(connectionId, identity);
    return (scopeOf.get(at) ?? "organization") === "organization" || ofTeam.has(at);
  };
  const isOff = (connectionId: string, identity: string) => turnedOff.has(key(connectionId, identity));
  const whyNot = (connectionId: string, identity: string) => (!inScope(connectionId, identity) ? "scope" : isOff(connectionId, identity) ? "off" : null);
  // A tool with no row is in reach. So the rows alone say whether a tool of the connection is out of reach.
  const named = [...scopes, ...off].map((row) => ({ connectionId: row.connectionId, identity: row.identity }));
  const constrainedOn = new Set(named.filter((row) => whyNot(row.connectionId, row.identity) !== null).map((row) => row.connectionId));
  return {
    reaches: (connectionId, identity) => whyNot(connectionId, identity) === null,
    inScope,
    isOff,
    whyNot,
    constrained: (connectionId) => constrainedOn.has(connectionId),
  };
}

/** One call, or one tool before any call. `args` is undefined when no call is made yet. */
export interface ReachCall {
  applicationKey: string;
  connectionId: string;
  toolName: string;
  args?: unknown;
  /** The Composio toolkits to resolve slugs by. The catalogue's when absent. */
  toolkits?: readonly ComposioToolkit[];
}

/**
 * Why the agent cannot make this call, or null when it can.
 *
 * A direct or Arcade tool is checked by its identity. A Composio connection denies by default for a constrained
 * agent: a call passes only when the server can show that every toolkit it reaches is in reach. A discovery
 * meta-tool runs nothing and passes. An execute meta-tool passes when it names at least one slug and every slug
 * resolves to a toolkit in reach. The manage meta-tool passes when every toolkit it names is in reach. Every other
 * meta-tool is denied. With no arguments, as on the tool list and the "what would happen" page, an execute or a
 * manage meta-tool passes, and the call is checked again with its arguments. An agent with every tool of the
 * connection in reach is not checked at all.
 */
export function refusalOf(reach: Reach, call: ReachCall): ReachRefusal | null {
  if (call.applicationKey !== "composio") return reach.whyNot(call.connectionId, identityOfTool(call.applicationKey, call.toolName)!);
  if (!reach.constrained(call.connectionId)) return null;
  const toolkits = call.toolkits ?? CATALOGUE_TOOLKITS;
  const each = (identities: (string | null)[]): ReachRefusal | null => {
    if (identities.length === 0) return "unknown";
    for (const identity of identities) {
      if (identity === null) return "unknown";
      const why = reach.whyNot(call.connectionId, identity);
      if (why) return why;
    }
    return null;
  };
  const name = call.toolName.toUpperCase();
  if (!name.startsWith("COMPOSIO_") || isSearchToolkitSlug(name)) return each([slugIdentity(name, toolkits)]);
  if (COMPOSIO_DISCOVERY.has(name)) return null;
  if (COMPOSIO_EXECUTE.has(name)) {
    if (call.args === undefined) return null;
    const { slugs, unparseable } = composioSlugsOf(call.args);
    return unparseable ? "unknown" : each(slugs.map((slug) => slugIdentity(slug, toolkits)));
  }
  if (name === COMPOSIO_MANAGE) {
    if (call.args === undefined) return null;
    const { names, unparseable } = composioToolkitNamesOf(call.args);
    return unparseable ? "unknown" : each(names.map((toolkit) => toolkitIdentity(toolkit, toolkits)));
  }
  return "unknown";
}

/** The toolkits the account sweep found connected on one Composio connection. */
export async function snapshotToolkitsOf(db: Executor, companyId: string, connectionId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ toolkit: connectorAppSnapshots.toolkit })
    .from(connectorAppSnapshots)
    .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connectionId), eq(connectorAppSnapshots.status, "connected")));
  return rows.map((row) => row.toolkit);
}

/** `refusalOf` with the agent's reach and the connection's toolkits read here. */
export async function refusalOfCall(db: Executor, companyId: string, agentId: string, call: Omit<ReachCall, "toolkits">): Promise<ReachRefusal | null> {
  const reach = await connectorReach(db, companyId, agentId);
  if (call.applicationKey === "composio" && !reach.constrained(call.connectionId)) return null;
  const toolkits = call.applicationKey === "composio" ? composioToolkits(await snapshotToolkitsOf(db, companyId, call.connectionId)) : undefined;
  return refusalOf(reach, { ...call, ...(toolkits ? { toolkits } : {}) });
}

/** One tool a connection holds: its catalogue identity and its name. */
export interface ConnectionTool {
  identity: string;
  name: string;
}

/** What an agent reads about a saved login that holds no session, or whose session a check found lapsed. */
const notSignedIn = (login: { name: string; origins: readonly string[] }): string =>
  `The saved login ${JSON.stringify(login.name)} for ${login.origins.join(", ")} is not signed in. The browser reaches no tool through that saved login until the boss signs in.`;

export const toolNamed = (identity: string): ConnectionTool => ({ identity, name: BY_IDENTITY.get(identity)?.name ?? identity });

/** One connection with the application it is of, or null when the organization has no such connection. */
async function findConnectionOf(db: Executor, companyId: string, connectionId: string) {
  const [row] = await db
    .select({ id: toolConnections.id, name: toolConnections.name, enabled: toolConnections.enabled, applicationKey: toolApplications.key })
    .from(toolConnections)
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId)))
    .limit(1);
  return row ?? null;
}

/** The application key of one connection, or null when the organization has no such connection. */
export async function applicationKeyOf(db: Executor, companyId: string, connectionId: string): Promise<string | null> {
  return (await findConnectionOf(db, companyId, connectionId))?.applicationKey ?? null;
}

/**
 * The tools one connection holds, by name.
 *
 * A direct connection holds one: its application's. An Arcade connection holds one per toolkit of its active
 * catalog entries. A Composio connection holds one per toolkit the account sweep found connected.
 */
export async function toolsOfConnection(db: Executor, companyId: string, connectionId: string): Promise<ConnectionTool[] | null> {
  const connection = await findConnectionOf(db, companyId, connectionId);
  if (!connection) return null;
  return toolsOf(db, companyId, connection);
}

async function toolsOf(db: Executor, companyId: string, connection: { id: string; applicationKey: string }): Promise<ConnectionTool[]> {
  const identities = new Set<string>();
  if (connection.applicationKey === "composio") {
    for (const toolkit of await snapshotToolkitsOf(db, companyId, connection.id)) identities.add(COMPOSIO_TOOLKIT.get(toolkit.toLowerCase()) ?? connectorIdentity(toolkit));
  } else if (connection.applicationKey === "arcade") {
    const rows = await db
      .select({ toolName: toolCatalogEntries.toolName })
      .from(toolCatalogEntries)
      .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.connectionId, connection.id), eq(toolCatalogEntries.status, "active")));
    for (const row of rows) identities.add(identityOfTool("arcade", row.toolName)!);
  } else {
    identities.add(connectorIdentity(connection.applicationKey));
  }
  return [...identities].map(toolNamed).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The tools of a kind as this agent sees them. A connected way through a connection the agent cannot reach is
 * dropped, so a tool the agent cannot use reads as not connected and names no connection. A direct or browser way
 * counts when its connection is in reach. An aggregator way counts when the tool itself is in reach.
 */
function onlyReached(kind: KindTools, reached: readonly ReachedConnection[]): KindTools {
  const toolsOn = new Map(reached.map((connection) => [connection.connectionId, new Set(connection.tools.map((tool) => tool.identity))]));
  const tools = kind.tools.map((tool) => {
    const ways = tool.ways.filter((way) => {
      if (way.kind !== "connected") return true;
      const held = way.connectionId ? toolsOn.get(way.connectionId) : undefined;
      return held !== undefined && (way.through === "direct" || way.through === "browser" || held.has(tool.identity));
    });
    return { ...tool, ways, connected: ways[0]?.kind === "connected" };
  });
  return { ...kind, tools };
}

/** The person's settings: who can use each tool of a connection, and the switch that turns one agent off. */
export function createConnectionReachService(deps: { db: Database; waysToConnect: WaysToConnectService }) {
  const { db } = deps;

  async function requireTool(executor: Executor, companyId: string, connectionId: string, identity: string): Promise<ConnectionTool> {
    const tools = await toolsOfConnection(executor, companyId, connectionId);
    if (!tools) throw new NotFoundError("No such connection", { connectionId });
    const tool = tools.find((candidate) => candidate.identity === identity);
    if (!tool) throw new NotFoundError("This connection does not hold that tool", { connectionId, identity });
    return tool;
  }

  async function scopeOf(executor: Executor, companyId: string, connectionId: string, tool: ConnectionTool): Promise<ToolScope> {
    const [row] = await executor
      .select({ scope: connectorScopes.scope })
      .from(connectorScopes)
      .where(and(eq(connectorScopes.companyId, companyId), eq(connectorScopes.connectionId, connectionId), eq(connectorScopes.identity, tool.identity)))
      .limit(1);
    const scope = (row?.scope ?? "organization") as ToolScope["scope"];
    const teamRows =
      scope === "teams"
        ? await executor
            .select({ teamId: connectorScopeTeams.teamId })
            .from(connectorScopeTeams)
            .where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.connectionId, connectionId), eq(connectorScopeTeams.identity, tool.identity)))
        : [];
    return { identity: tool.identity, name: tool.name, scope, teamIds: teamRows.map((team) => team.teamId) };
  }

  async function requireAgent(companyId: string, agentId: string): Promise<void> {
    const [agent] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
    if (!agent) throw new NotFoundError("No such agent", { agentId });
  }

  return {
    /** One scope per tool of the connection. A tool with no row has the scope `organization`. */
    async scopes(companyId: string, connectionId: string): Promise<ToolScope[]> {
      const tools = await toolsOfConnection(db, companyId, connectionId);
      if (!tools) throw new NotFoundError("No such connection", { connectionId });
      return Promise.all(tools.map((tool) => scopeOf(db, companyId, connectionId, tool)));
    },

    /**
     * The Composio toolkits the account sweep found connected on this connection, each with its slug prefix. The
     * rules screen reads them to name a tool slug and to check its prefix. The catalogue holds over 1,500 Composio
     * toolkits, so the list holds only the connected ones. The `composio` toolkit holds only meta-tools, so it is left
     * out. A connection that is not Composio has none.
     */
    async composioToolkitsOf(companyId: string, connectionId: string): Promise<ComposioToolkitItem[]> {
      const connection = await findConnectionOf(db, companyId, connectionId);
      if (!connection) throw new NotFoundError("No such connection", { connectionId });
      if (connection.applicationKey !== "composio") return [];
      const items = new Map<string, ComposioToolkitItem>();
      for (const toolkit of await snapshotToolkitsOf(db, companyId, connectionId)) {
        const prefix = `${toolkit.toUpperCase()}_`;
        if (prefix === "COMPOSIO_" || items.has(prefix)) continue;
        const identity = COMPOSIO_TOOLKIT.get(toolkit.toLowerCase());
        items.set(prefix, { prefix, name: (identity ? BY_IDENTITY.get(identity)?.name : undefined) ?? toolkit, connected: true });
      }
      return [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
    },

    /** Set who can use one tool. The teams must be teams of this organization. */
    async setScope(companyId: string, connectionId: string, identity: string, put: ToolScopePut): Promise<ToolScope> {
      return db.transaction(async (tx) => {
        const tool = await requireTool(tx, companyId, connectionId, identity);
        const teamIds = put.scope === "teams" ? [...new Set(put.teamIds)] : [];
        if (teamIds.length > 0) {
          const found = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), inArray(teams.id, teamIds)));
          if (found.length !== teamIds.length) throw new ValidationError("Pick teams of this organization", { field: "teamIds" });
        }
        await tx
          .insert(connectorScopes)
          .values({ companyId, connectionId, identity, scope: put.scope })
          .onConflictDoUpdate({ target: [connectorScopes.connectionId, connectorScopes.identity], set: { scope: put.scope, updatedAt: new Date() } });
        await tx.delete(connectorScopeTeams).where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.connectionId, connectionId), eq(connectorScopeTeams.identity, identity)));
        if (teamIds.length > 0) await tx.insert(connectorScopeTeams).values(teamIds.map((teamId) => ({ companyId, connectionId, identity, teamId })));
        return scopeOf(tx, companyId, connectionId, tool);
      });
    },

    /**
     * Every tool of every enabled connection that the agent's scope reaches, with its switch. The switch itself does
     * not hide a tool here: the person must see it to turn it on again.
     */
    async agentSwitches(companyId: string, agentId: string): Promise<AgentToolSwitch[]> {
      await requireAgent(companyId, agentId);
      const reach = await connectorReach(db, companyId, agentId);
      const connections = await db
        .select({ id: toolConnections.id, name: toolConnections.name, applicationKey: toolApplications.key })
        .from(toolConnections)
        .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
        .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true)))
        .orderBy(asc(toolConnections.name));
      const items: AgentToolSwitch[] = [];
      for (const connection of connections) {
        for (const tool of await toolsOf(db, companyId, connection)) {
          if (!reach.inScope(connection.id, tool.identity)) continue;
          items.push({ connectionId: connection.id, connectionName: connection.name, identity: tool.identity, name: tool.name, on: !reach.isOff(connection.id, tool.identity) });
        }
      }
      return items;
    },

    /**
     * §6.1: what `list_connections` answers. Each enabled connection with the tools the agent can reach, and how the
     * organization connected it. A connection with saved logins also holds each tool that a signed-in saved login
     * answers, by the rule of the Connectors page. A saved login that is not signed in gives no tool and 1 sentence.
     * A connection with no tool the agent can reach is left out. With a kind, also every tool of the kind and its
     * ways. Nothing is ranked here.
     */
    async listForAgent(companyId: string, agentId: string, kind: ConnectorKindKey | null): Promise<AgentConnections> {
      await requireAgent(companyId, agentId);
      const [reach, connections, logins] = await Promise.all([
        connectorReach(db, companyId, agentId),
        db
          .select({ id: toolConnections.id, name: toolConnections.name, applicationKey: toolApplications.key })
          .from(toolConnections)
          .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
          .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true)))
          .orderBy(asc(toolConnections.name)),
        db
          .select({ id: browserIdentities.id, name: browserIdentities.name, connectionId: browserIdentities.connectionId, origins: browserIdentities.origins, hasState: browserIdentities.hasState, status: browserIdentities.status, teamId: browserIdentities.teamId, profileQuarantined: browserIdentities.profileQuarantined })
          .from(browserIdentities)
          .where(eq(browserIdentities.companyId, companyId))
          .orderBy(asc(browserIdentities.name), asc(browserIdentities.id)),
      ]);
      // The agent reads only the saved logins of its function's scope: its own, for a later install of an entry.
      const scope = await browserScopeOfAgent(db, companyId, agentId);
      // Nor does it read an aggregator's connection of a tool its entry signs in to: no aggregator account is bound to
      // one function yet.
      const apart = await signInToolsOfScope(db, companyId, scope);
      const reached: ReachedConnection[] = [];
      for (const connection of connections) {
        const saved = logins.filter((login) => login.connectionId === connection.id && loginInScope(login, scope));
        const through: ReachedConnection["through"] =
          connection.applicationKey === "composio" || connection.applicationKey === "arcade" ? connection.applicationKey : saved.length > 0 ? "browser" : "direct";
        const aggregator = through === "composio" || through === "arcade";
        const tools = (await toolsOf(db, companyId, connection)).filter((tool) => reach.reaches(connection.id, tool.identity) && !(aggregator && apart.has(tool.identity)));
        if (tools.length === 0) continue;
        // A sign-in tool has no scope of its own. The browser connection's own scope fences it: no tool of the
        // connection in reach, no sign-in tool either.
        const signedIn = saved.filter(loginHolds);
        for (const entry of ALL) {
          if (tools.some((tool) => tool.identity === entry.identity)) continue;
          if (signedIn.some((login) => loginAnswers(login, { identityId: null, origins: [], identity: entry.identity }))) tools.push(toolNamed(entry.identity));
        }
        reached.push({
          connectionId: connection.id,
          name: connection.name,
          through,
          tools: tools.map((tool) => ({ identity: tool.identity, name: tool.name, kinds: kindsOf(tool.identity).map((found) => found.key) })),
          notSignedIn: saved.filter((login) => !loginHolds(login)).map(notSignedIn),
        });
      }
      return { connections: reached, kind: kind ? onlyReached(await deps.waysToConnect.toolsOfKind(companyId, kind, null, scope), reached) : null };
    },

    /** Turn one agent off or on for one tool. The tool's scope does not change. */
    async setAgentSwitch(companyId: string, agentId: string, connectionId: string, identity: string, on: boolean): Promise<AgentToolSwitch> {
      await requireAgent(companyId, agentId);
      const connection = await findConnectionOf(db, companyId, connectionId);
      const tool = await requireTool(db, companyId, connectionId, identity);
      if (on) {
        await db
          .delete(connectorAgentOff)
          .where(and(eq(connectorAgentOff.companyId, companyId), eq(connectorAgentOff.connectionId, connectionId), eq(connectorAgentOff.identity, identity), eq(connectorAgentOff.agentId, agentId)));
      } else {
        await db.insert(connectorAgentOff).values({ companyId, connectionId, identity, agentId }).onConflictDoNothing();
      }
      return { connectionId, connectionName: connection!.name, identity: tool.identity, name: tool.name, on };
    },
  };
}

export type ConnectionReachService = ReturnType<typeof createConnectionReachService>;
