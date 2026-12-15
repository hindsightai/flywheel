import { and, asc, eq, sql } from "drizzle-orm";
import { connectorScopes, connectorScopeTeams, newId, toolApplications, toolCatalogEntries, toolConnections, toolInvocations, type Database, type Executor } from "@hindsight-os/db";
import {
  EVERY_OTHER_TOOL,
  defaultToolPermission,
  matchesSelector,
  strictest,
  toolEffect,
  toolPermissionPhrase,
  type PermissionSource,
  type ToolCallTarget,
  type ToolEffect,
  type ToolEffectAnnotations,
  type ToolPermission,
  type ToolPermissionConnection,
  type ToolPermissionList,
  type ToolPermissionSetting,
  type ToolPermissionWriteResult,
  type ToolPolicyInput,
  type ToolRiskLevel,
  type ToolSelector,
} from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as repo from "../repos/tool-permissions";
import { listRows as listWebToolRows } from "../repos/web-tool-permissions";
import { providerOf } from "./browsers";
import { webToolSettings } from "./web-tools";
import { identityOfTool, toolNamed, composioToolLabel, composioToolkits, isComposioExecute, snapshotToolkitsOf, toolNamesAnAllowMustMatch, toolsOfConnection, type ConnectionTool } from "./connection-reach";

/** The tool of one call, as the catalog row gives it. */
export interface PermissionTool {
  connectionId: string;
  applicationKey: string;
  toolName: string;
  storedRisk: ToolRiskLevel;
  /** Null when the catalog row has no stored annotations. */
  annotations: ToolEffectAnnotations | null;
}

/**
 * The setting of one call. `source` says who decided it: among the settings equal to the strictest one, a row of the
 * person or an allow policy that names the agent gives `person`. Else a row that a migration wrote gives `migration`.
 * Else the default decided it.
 */
type PermissionOrigin = { kind: "team" | "organization" | "agent" | "default"; functionId?: string; toolName?: string };

export interface EffectivePermission {
  origin?: PermissionOrigin;
  permission: ToolPermission;
  source: PermissionSource;
  /** The tool names the setting was read for. A Composio execute call gives the slugs it names. */
  names: string[];
  /** What the first tool that asks does. Old cards carry it. The default never asks now, so no new card gets it. */
  effect?: ToolEffect;
}

/**
 * The setting of one name for one team from its rows, or null when no row decides it. A null team reads only the
 * rows for every team. An Off row at any level wins. Else the first level that has a row decides: the team's tool
 * row, the team's `*` row, the tool row for every team, then the `*` row for every team.
 */
export function settingOfRows(name: string, functionId: string | null, rows: readonly repo.ToolPermissionRow[]): ToolPermission | null {
  return decidingRow(name, functionId, rows)?.permission ?? null;
}

/**
 * The row that decides the setting of one name for one team, or null when no row decides it. The order is the
 * order of `settingOfRows`. When more than one row is Off, the first Off row in that order is returned.
 */
export function decidingRow(name: string, functionId: string | null, rows: readonly repo.ToolPermissionRow[]): repo.ToolPermissionRow | null {
  const own = rows.filter((row) => (row.toolName === name || row.toolName === "*") && (row.businessFunctionId === null || row.businessFunctionId === functionId));
  const ordered = [
    own.find((row) => row.businessFunctionId !== null && row.toolName === name),
    own.find((row) => row.businessFunctionId !== null && row.toolName === "*"),
    own.find((row) => row.businessFunctionId === null && row.toolName === name),
    own.find((row) => row.businessFunctionId === null && row.toolName === "*"),
  ].filter((row): row is repo.ToolPermissionRow => row !== undefined);
  return ordered.find((row) => row.permission === "off") ?? ordered[0] ?? null;
}

/**
 * The one setting that decides a call: Allow, Ask me first or Off.
 *
 * Each name of the call gets the setting of its rows, or else its default. A Composio execute call has one name
 * for each slug that it names, and the strictest setting over them decides. A call whose slugs the server cannot
 * read has no name, and it is Off. The call path refuses such a call before it reads this.
 *
 * The function reads the connection once, the rows once, and for a Composio call the toolkits of the connection
 * once. The count of names does not change the count of queries.
 */
export async function effectivePermission(
  db: Executor,
  input: {
    companyId: string;
    functionIds: readonly string[];
    tool: PermissionTool;
    args: unknown;
    /**
     * True when an allow policy that names the calling agent matches the call. It counts as a row of the person for
     * that agent: below each row of the person, and above the default.
     */
    agentAllowed?: boolean | undefined;
    explain?: boolean;
  },
): Promise<EffectivePermission> {
  const { companyId, tool } = input;
  const names = toolNamesAnAllowMustMatch(tool.applicationKey, tool.toolName, input.args);
  const [connection] = await db
    .select({ config: toolConnections.config })
    .from(toolConnections)
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, tool.connectionId)))
    .limit(1);
  if (!connection) throw new NotFoundError("Connection not found", { connectionId: tool.connectionId });
  if (names.length === 0) return { permission: strictest([]), source: "default", names };
  const provider = providerOf(connection);
  // The names are slugs when they are not the tool's own name. Only a Composio execute call gives slugs.
  const slugs = tool.applicationKey === "composio" && !(names.length === 1 && names[0] === tool.toolName);
  const toolkits = slugs ? composioToolkits(await snapshotToolkitsOf(db, companyId, tool.connectionId)) : undefined;
  const rows = await repo.listRowsForCall(db, { companyId, connectionId: tool.connectionId, functionIds: input.functionIds, toolNames: names });
  // Each team of the call gets its own setting, and the strictest one wins. So one team's row never hides the
  // setting of another team. A call of no known team reads only the rows for every team.
  const teams: Array<string | null> = input.functionIds.length > 0 ? [...input.functionIds] : [null];
  let askedEffect: ToolEffect | undefined;
  const settings = names.flatMap((name) => {
    // The stored label and the annotations belong to the meta-tool, not to a slug that it runs.
    const ofName = slugs
      ? { provider, applicationKey: tool.applicationKey, toolName: name, composioSlug: true, toolkits }
      : { provider, applicationKey: tool.applicationKey, toolName: name, annotations: tool.annotations, storedRisk: tool.storedRisk };
    const byDefault = defaultToolPermission(ofName);
    if (byDefault === "ask" && askedEffect === undefined) askedEffect = toolEffect({ ...ofName, name });
    return teams.map((team): { permission: ToolPermission; source: PermissionSource; origin: PermissionOrigin } => {
      const row = decidingRow(name, team, rows);
      if (row) return { permission: row.permission, source: row.setByKind === "migration" ? "migration" : "person", origin: row.businessFunctionId ? { kind: "team", functionId: row.businessFunctionId, toolName: row.toolName } : { kind: "organization", toolName: row.toolName } };
      if (!input.agentAllowed) return { permission: byDefault, source: "default", origin: { kind: "default" } };
      return { permission: "allow", source: "person", origin: { kind: "agent" } };
    });
  });
  const permission = strictest(settings.map((one) => one.permission));
  const deciding = new Set(settings.filter((one) => one.permission === permission).map((one) => one.source));
  const source: PermissionSource = deciding.has("person") ? "person" : deciding.has("migration") ? "migration" : "default";
  const origin = input.explain && settings.find((one) => one.permission === permission && one.source === source)?.origin;
  return { permission, source, names, ...(origin ? { origin } : {}), ...(source === "default" && permission === "ask" && askedEffect ? { effect: askedEffect } : {}) };
}

/** The policy types that a permission replaces for one tool. A rate limit stays a limit. */
const PERMISSION_TYPES: readonly string[] = ["allow", "block", "require_approval"];

/**
 * True when this policy is the permission of one tool or one connection: an allow, a block or an ask whose selector
 * names one catalog entry, or one connection with or without one tool name, and no agent and no risk level. The
 * migration 0098 reads the same three shapes.
 */
export function isOneToolPermission(policyType: string, selector: ToolSelector): boolean {
  if (!PERMISSION_TYPES.includes(policyType)) return false;
  if (selector.agentId !== undefined || selector.riskLevel !== undefined) return false;
  return selector.catalogEntryId !== undefined || selector.connectionId !== undefined;
}

/** The policies that still change a permission, by their ids. Task A5 turns the other policies into rows or limits. */
export interface PermissionPolicies {
  /** Each require_approval policy that matches the call. One makes the setting at least Ask me first. */
  asks: string[];
  /** Each allow policy that matches the call and names an agent. See `agentAllowed` above. */
  agentAllows: string[];
}

/**
 * Which enabled policies change the permission of this call. A block and a rate limit are read by the decision.
 *
 * A require_approval policy for one tool is skipped. Migration 0098 wrote its choice as the tool's Ask me first row,
 * and the row decides. So the person can set the tool to Allow, and the old policy does not raise it back to Ask.
 * The policy still gives reach, because `decideToolAccess` reads it. A require_approval policy that names a risk
 * level or an agent still makes an Allow into Ask me first.
 */
export function permissionPolicies(policies: readonly ToolPolicyInput[], target: ToolCallTarget): PermissionPolicies {
  const matching = policies.filter((policy) => policy.enabled && matchesSelector(policy.selector, target));
  return {
    asks: matching.filter((policy) => policy.type === "require_approval" && !isOneToolPermission(policy.type, policy.selector)).map((policy) => policy.id),
    agentAllows: matching.filter((policy) => policy.type === "allow" && policy.selector.agentId !== undefined).map((policy) => policy.id),
  };
}

/** The permission of one call, after the policies that remain. */
export interface CallPermission {
  /** The setting of the tool: the person's rows, an allow policy for the agent, or the default. */
  effective: EffectivePermission;
  /** The setting that decides the call. A require_approval policy makes an Allow into Ask me first. */
  permission: ToolPermission;
  /** The require_approval policies that made an Allow into Ask me first. Empty when the tool's setting decided. */
  askedBy: string[];
  /**
   * True when the server cannot read which tools a Composio execute call runs. Then `permission` is Off, and the
   * call path refuses the call with its own reason. The person did not turn anything off.
   */
  unreadable: boolean;
}

/**
 * The permission that decides one call. The order: an Off setting refuses the call. A setting of Ask me first holds
 * it. A require_approval policy that matches the call holds an Allow. Else the call is allowed.
 */
export async function permissionOfCall(
  db: Executor,
  input: { companyId: string; functionIds: readonly string[]; tool: PermissionTool; args: unknown; policies: PermissionPolicies; explain?: boolean },
): Promise<CallPermission> {
  const effective = await effectivePermission(db, { ...input, agentAllowed: input.policies.agentAllows.length > 0 });
  if (effective.names.length === 0) return { effective, permission: "off", askedBy: [], unreadable: true };
  if (effective.permission !== "allow") return { effective, permission: effective.permission, askedBy: [], unreadable: false };
  if (input.policies.asks.length > 0) return { effective, permission: "ask", askedBy: input.policies.asks, unreadable: false };
  return { effective, permission: "allow", askedBy: [], unreadable: false };
}

/**
 * The tools that are Off for a caller of these teams, keyed `connectionId:toolName`. A default is never Off, so only
 * the rows of the person decide. One query for the organization, whatever the count of tools. A Composio meta-tool
 * reads the row of its own name and the `*` row. A row for one slug does not turn the meta-tool off.
 */
export async function offTools(db: Executor, input: { companyId: string; functionIds: readonly string[]; tools: ReadonlyArray<{ connectionId: string; toolName: string }> }): Promise<Set<string>> {
  const rows = await repo.listRows(db, input.companyId);
  const off = new Set<string>();
  if (rows.length === 0) return off;
  const teams: Array<string | null> = input.functionIds.length > 0 ? [...input.functionIds] : [null];
  for (const tool of input.tools) {
    const own = rows.filter((row) => row.connectionId === tool.connectionId);
    if (teams.some((team) => settingOfRows(tool.toolName, team, own) === "off")) off.add(`${tool.connectionId}:${tool.toolName}`);
  }
  return off;
}

/** Writes the person's setting for one tool, or replaces it. A null team means every team. */
export async function setPermission(
  db: Executor,
  input: repo.ToolPermissionScope & { permission: ToolPermission; setBy: repo.ToolPermissionSetBy },
): Promise<void> {
  const { permission, setBy, ...scope } = input;
  await repo.upsertRow(db, scope, permission, setBy);
}

/** Deletes the person's setting for one tool, so the tool goes back to its default. */
export async function clearPermission(db: Executor, scope: repo.ToolPermissionScope): Promise<void> {
  await repo.deleteRow(db, scope);
}

/** The requests that a read of the waiting calls lets go or refuses. */
interface HeldRelease {
  approve: string[];
  refuse: Array<{ id: string; reason: string }>;
}

/** The service of the rules reads each waiting call again through `holdNowWithin`. */
export interface HeldCallsOfTool {
  releaseCallsOfToolWithin(tx: Executor, companyId: string, connectionId: string): Promise<HeldRelease>;
  releaseCallsOfToolAfter(companyId: string, ruleId: string | null, release: HeldRelease): Promise<void>;
}

/** The person who writes a setting. Only a person writes one. The route refuses an agent. */
export interface PermissionWriter {
  kind: "user";
  id: string;
}

/** The keys of one setting. A null team means every team. */
export interface PermissionKey {
  businessFunctionId: string | null;
  connectionId: string;
  toolName: string;
}

const scopeOfRow = (row: repo.ToolPermissionRow | null): "team" | "everyTeam" | null => (row === null ? null : row.businessFunctionId === null ? "everyTeam" : "team");

/**
 * True when the team can reach at least one tool of the connection. A tool with no scope row is for every team. A
 * connection that holds no tool yet is in reach unless each of its scope rows keeps a tool for other teams.
 */
function reachesConnection(tools: readonly ConnectionTool[], connectionId: string, scopes: ReadonlyArray<{ connectionId: string; identity: string; scope: string }>, ofTeam: ReadonlySet<string>): boolean {
  const own = scopes.filter((row) => row.connectionId === connectionId);
  const inScope = (identity: string) => {
    const row = own.find((one) => one.identity === identity);
    return row === undefined || row.scope === "organization" || ofTeam.has(`${connectionId}:${identity}`);
  };
  if (tools.length === 0) return own.length === 0 || own.some((row) => inScope(row.identity));
  return tools.some((tool) => inScope(tool.identity));
}

/**
 * Task A8: the Tools page. It lists the setting of each tool, and it sets and clears the person's choice.
 *
 * Each write is in one transaction with its audit event. A write to Allow and a clear read each call on the
 * connection that waits again through `releaseCallsOfToolWithin`. So a call goes ahead only when every check of
 * `holdNowWithin` passes. A write to Ask me first or Off lets no call go.
 */
export function createToolPermissionService(deps: { db: Database; log: Logger; heldCalls?: HeldCallsOfTool | undefined }) {
  const { db } = deps;

  /** The function of one organization, or 404. */
  async function requireFunction(executor: Executor, companyId: string, businessFunctionId: string) {
    const fn = await findFunction(executor, companyId, businessFunctionId);
    if (!fn) throw new NotFoundError("This organization has no team with that id", { businessFunctionId });
    return fn;
  }

  /** The Composio slugs that past calls on one connection named. One query, whatever the count of calls. */
  async function calledSlugsOf(companyId: string, connectionId: string): Promise<string[]> {
    const rows = await db
      .selectDistinct({ slug: sql<string>`jsonb_array_elements_text(${toolInvocations.argumentsSummary} -> 'slugs')` })
      .from(toolInvocations)
      .where(and(eq(toolInvocations.companyId, companyId), eq(toolInvocations.connectionId, connectionId), sql`jsonb_typeof(${toolInvocations.argumentsSummary} -> 'slugs') = 'array'`));
    return rows.map((row) => row.slug.toUpperCase());
  }

  /**
   * The Tools page of one team, or of every team when `businessFunctionId` is null. A team's page lists each
   * connection that the team can reach. The page for every team lists each connection, and reads only the rows for
   * every team. A Composio connection lists its meta-tools that run no other tool, each slug with a row or a past
   * call, and one row for every other tool. Each page also lists the web tools, which no connection holds.
   */
  async function list(companyId: string, businessFunctionId: string | null, inspection?: { functionIds: readonly string[] }): Promise<ToolPermissionList> {
    const fn = businessFunctionId ? await requireFunction(db, companyId, businessFunctionId) : null;
    const [connections, catalog, allRows, webRows, scopes, scopeTeams] = await Promise.all([
      db
        .select({ id: toolConnections.id, name: toolConnections.name, enabled: toolConnections.enabled, config: toolConnections.config, applicationKey: toolApplications.key })
        .from(toolConnections)
        .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
        .where(eq(toolConnections.companyId, companyId))
        .orderBy(asc(toolConnections.name)),
      db
        .select({ connectionId: toolCatalogEntries.connectionId, toolName: toolCatalogEntries.toolName, riskLevel: toolCatalogEntries.riskLevel, annotations: toolCatalogEntries.annotations })
        .from(toolCatalogEntries)
        .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.status, "active")))
        .orderBy(asc(toolCatalogEntries.toolName)),
      repo.listRows(db, companyId),
      listWebToolRows(db, companyId),
      fn ? db.select().from(connectorScopes).where(eq(connectorScopes.companyId, companyId)) : Promise.resolve([]),
      fn ? db.select().from(connectorScopeTeams).where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.teamId, fn.teamId))) : Promise.resolve([]),
    ]);
    const ofTeam = new Set(scopeTeams.map((row) => `${row.connectionId}:${row.identity}`));
    // The rows that this page reads: the team's rows and the rows for every team, or only the rows for every team.
    const rows = allRows.filter((row) => row.businessFunctionId === null || (fn !== null && row.businessFunctionId === fn.id));
    const items: ToolPermissionConnection[] = [];
    for (const connection of connections) {
      if (fn && !inspection && !reachesConnection((await toolsOfConnection(db, companyId, connection.id)) ?? [], connection.id, scopes, ofTeam)) continue;
      const provider = providerOf(connection);
      const own = rows.filter((row) => row.connectionId === connection.id);
      const setting = (toolName: string, byDefault: ToolPermission | null, effect: ToolEffect | null, phrase: string): ToolPermissionSetting => {
        const row = decidingRow(toolName, fn?.id ?? null, own);
        return { toolName, ...(row && row.toolName !== toolName ? { governingToolName: row.toolName } : {}), phrase, note: null, effect, permission: row?.permission ?? byDefault, source: row ? "person" : "default", scope: scopeOfRow(row), defaultPermission: byDefault };
      };
      /** The `*` row. Each tool keeps its own default under it. */
      const everyOther = (): ToolPermissionSetting => ({
        ...setting("*", null, null, EVERY_OTHER_TOOL),
        defaultPermission: "eachTool",
      });
      const ofEntry = (entry: (typeof catalog)[number], builtIn: boolean, name = entry.toolName) => {
        const input = { provider, applicationKey: connection.applicationKey, toolName: entry.toolName, annotations: entry.annotations ?? null, storedRisk: entry.riskLevel as ToolRiskLevel };
        return setting(name, defaultToolPermission(input), toolEffect({ ...input, name: entry.toolName }), toolPermissionPhrase(entry.toolName, builtIn));
      };
      const tools: ToolPermissionSetting[] = [];
      const entries = catalog.filter((entry) => entry.connectionId === connection.id);
      const toolkits = connection.applicationKey === "composio" ? composioToolkits(await snapshotToolkitsOf(db, companyId, connection.id)) : undefined;
      if (toolkits) {
        // A meta-tool that runs no other tool has a setting of its own. An execute call reads the setting of each slug.
        const meta = entries.filter((entry) => !isComposioExecute(entry.toolName));
        const metaNames = new Set(meta.map((entry) => entry.toolName.toUpperCase()));
        for (const entry of meta) tools.push(ofEntry(entry, false, entry.toolName.toUpperCase()));
        const called = await calledSlugsOf(companyId, connection.id);
        // A taskless agent can be governed by any function it serves. Include its configured slugs in that preview.
        const configured = !fn && inspection
          ? allRows.filter((row) => row.connectionId === connection.id && (!row.businessFunctionId || inspection.functionIds.includes(row.businessFunctionId)))
          : own;
        const slugs = [...new Set([...configured.map((row) => row.toolName), ...called])].filter((name) => name !== "*" && !metaNames.has(name)).sort();
        for (const slug of slugs) {
          const input = { provider, applicationKey: connection.applicationKey, toolName: slug, composioSlug: true, toolkits };
          tools.push(setting(slug, defaultToolPermission(input), toolEffect({ ...input, name: slug }), composioToolLabel(slug) ?? toolPermissionPhrase(slug, false)));
        }
        tools.push(everyOther());
      } else {
        for (const entry of entries) tools.push(ofEntry(entry, provider !== null));
        // A `*` row of an old rule holds every tool of the connection. The page shows it, so the person can clear it.
        if (own.some((row) => row.toolName === "*")) tools.push(everyOther());
      }
      for (const tool of tools) {
        const identity = identityOfTool(connection.applicationKey, tool.toolName, toolkits);
        if (identity && (connection.applicationKey === "composio" || connection.applicationKey === "arcade")) {
          tool.serviceIdentity = identity;
          tool.serviceName = toolNamed(identity).name;
        }
      }
      items.push({ connectionId: connection.id, name: connection.name, applicationKey: connection.applicationKey, enabled: connection.enabled, tools });
    }
    return { businessFunctionId, webTools: webToolSettings(fn?.id ?? null, webRows), items, hindsightOs: null };
  }

  /**
   * The scope of one write, checked against the organization. A team or a connection of another organization gets
   * 404. A Composio tool name is written in upper case. Any other tool name is `*` or a tool of the connection's
   * catalog. A Composio slug is not in the catalog, so the person can set a slug before its first call. An execute
   * meta-tool gets 400: the call path reads the setting of each slug that it runs, and never the meta-tool's row.
   */
  async function scopeOfWrite(tx: Executor, companyId: string, key: PermissionKey): Promise<repo.ToolPermissionScope & { composio: boolean }> {
    if (key.businessFunctionId !== null) await requireFunction(tx, companyId, key.businessFunctionId);
    const [connection] = await tx
      .select({ id: toolConnections.id, applicationKey: toolApplications.key })
      .from(toolConnections)
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, key.connectionId)))
      .limit(1);
    if (!connection) throw new NotFoundError("Connection not found", { connectionId: key.connectionId });
    const composio = connection.applicationKey === "composio";
    const toolName = composio && key.toolName !== "*" ? key.toolName.toUpperCase() : key.toolName;
    if (composio && toolName !== "*" && !/^[A-Z0-9][A-Z0-9_]*$/.test(toolName)) throw new ValidationError("A Composio tool name has only letters, digits and underscores.", { toolName: key.toolName });
    if (composio && isComposioExecute(toolName)) throw new ValidationError("This tool runs other Composio tools. Set each tool that it runs, or every other tool.", { toolName });
    if (!composio && toolName !== "*") {
      const [entry] = await tx
        .select({ id: toolCatalogEntries.id })
        .from(toolCatalogEntries)
        .where(and(eq(toolCatalogEntries.companyId, companyId), eq(toolCatalogEntries.connectionId, connection.id), eq(toolCatalogEntries.toolName, toolName)))
        .limit(1);
      if (!entry) throw new NotFoundError("This connection has no tool with that name", { connectionId: connection.id, toolName });
    }
    return { companyId, businessFunctionId: key.businessFunctionId, connectionId: connection.id, toolName, composio };
  }

  /**
   * The teams whose own row still decides the tool after a write for every team. A team's tool row and a team's `*`
   * row both come before a row for every team. An Off for every team wins over each team row, so then the list is empty.
   */
  async function overriddenAfter(tx: Executor, scope: repo.ToolPermissionScope, permission: ToolPermission): Promise<Array<{ businessFunctionId: string; permission: ToolPermission }>> {
    if (scope.businessFunctionId !== null || permission === "off") return [];
    const rows = (await repo.listRows(tx, scope.companyId)).filter((row) => row.connectionId === scope.connectionId);
    const teams = [...new Set(rows.filter((row) => row.businessFunctionId !== null && (row.toolName === scope.toolName || row.toolName === "*")).map((row) => row.businessFunctionId!))].sort();
    return teams.flatMap((team) => {
      const row = decidingRow(scope.toolName, team, rows);
      return row && row.businessFunctionId !== null ? [{ businessFunctionId: team, permission: row.permission }] : [];
    });
  }

  /** The person's choice in one scope now, or null when the scope has no row. */
  async function currentOf(tx: Executor, scope: repo.ToolPermissionScope): Promise<ToolPermission | null> {
    const rows = await repo.listRowsForCall(tx, { companyId: scope.companyId, connectionId: scope.connectionId, functionIds: scope.businessFunctionId ? [scope.businessFunctionId] : [], toolNames: [scope.toolName] });
    return rows.find((row) => row.toolName === scope.toolName && row.businessFunctionId === scope.businessFunctionId)?.permission ?? null;
  }

  async function write(companyId: string, key: PermissionKey, permission: ToolPermission | null, by: PermissionWriter, confirmAllowsRisky = false): Promise<ToolPermissionWriteResult> {
    const { scope, previous, release, overriddenBy } = await db.transaction(async (tx) => {
      const { composio: _composio, ...scope } = await scopeOfWrite(tx, companyId, key);
      const previous = await currentOf(tx, scope);
      if (permission === null) await clearPermission(tx, scope);
      else await setPermission(tx, { ...scope, permission, setBy: { kind: "person", id: by.id } });
      await insertAuditEvent(tx, {
        id: newId(),
        companyId,
        type: "permission_set",
        outcome: "success",
        actorKind: by.kind,
        actorId: by.id,
        connectionId: scope.connectionId,
        toolName: scope.toolName,
        details: { permission, previous, businessFunctionId: scope.businessFunctionId, toolName: scope.toolName, confirmAllowsRisky },
      });
      // The person's Allow, or the person's clear of a row, can let a call go. Each call on the connection that waits
      // is read again with the rows as they are now. A call that a row or a default still asks about keeps waiting.
      const releases = permission === "allow" || permission === null;
      const release = releases && deps.heldCalls ? await deps.heldCalls.releaseCallsOfToolWithin(tx, companyId, scope.connectionId) : null;
      const overriddenBy = permission === null ? [] : await overriddenAfter(tx, scope, permission);
      return { scope, previous, release, overriddenBy };
    });
    deps.log.info(permission === null ? "a person cleared the setting of a tool" : "a person set the setting of a tool", { companyId, businessFunctionId: scope.businessFunctionId, connectionId: scope.connectionId, toolName: scope.toolName, permission, previous });
    if (release && deps.heldCalls) await deps.heldCalls.releaseCallsOfToolAfter(companyId, null, release);
    return {
      businessFunctionId: scope.businessFunctionId,
      connectionId: scope.connectionId,
      toolName: scope.toolName,
      scope: scope.businessFunctionId === null ? "everyTeam" : "team",
      permission,
      previous,
      released: release?.approve.length ?? 0,
      overriddenBy,
    };
  }

  return {
    list,
    /** Sets the person's choice for one tool. A null team means every team. */
    set: (companyId: string, key: PermissionKey, permission: ToolPermission, by: PermissionWriter, confirmAllowsRisky = false) => write(companyId, key, permission, by, confirmAllowsRisky),
    /** Clears the person's choice for one tool. The tool goes back to a wider row or to its default. */
    clear: (companyId: string, key: PermissionKey, by: PermissionWriter) => write(companyId, key, null, by),
  };
}

export type ToolPermissionService = ReturnType<typeof createToolPermissionService>;
