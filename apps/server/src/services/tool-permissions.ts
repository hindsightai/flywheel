import { and, eq } from "drizzle-orm";
import { toolConnections, type Executor } from "@hindsight-os/db";
import { defaultToolPermission, matchesSelector, strictest, type ToolCallTarget, type ToolEffectAnnotations, type ToolPermission, type ToolPolicyInput, type ToolRiskLevel, type ToolSelector } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import * as repo from "../repos/tool-permissions";
import { providerOf } from "./browsers";
import { composioToolkits, snapshotToolkitsOf, toolNamesAnAllowMustMatch } from "./connection-reach";

/** The tool of one call, as the catalog row gives it. */
export interface PermissionTool {
  connectionId: string;
  applicationKey: string;
  toolName: string;
  storedRisk: ToolRiskLevel;
  /** Null when the catalog row has no stored annotations. */
  annotations: ToolEffectAnnotations | null;
}

/** The setting of one call. `source` is `person` when a row decided the setting of any name. */
export interface EffectivePermission {
  permission: ToolPermission;
  source: "person" | "default";
  /** The tool names the setting was read for. A Composio execute call gives the slugs it names. */
  names: string[];
}

/**
 * The setting of one name for one team from its rows, or null when no row decides it. A null team reads only the
 * rows for every team. An Off row at any level wins. Else the first level that has a row decides: the team's tool
 * row, the team's `*` row, the tool row for every team, then the `*` row for every team.
 */
export function settingOfRows(name: string, functionId: string | null, rows: readonly repo.ToolPermissionRow[]): ToolPermission | null {
  const own = rows.filter((row) => (row.toolName === name || row.toolName === "*") && (row.businessFunctionId === null || row.businessFunctionId === functionId));
  if (own.some((row) => row.permission === "off")) return "off";
  const level = [
    own.find((row) => row.businessFunctionId !== null && row.toolName === name),
    own.find((row) => row.businessFunctionId !== null && row.toolName === "*"),
    own.find((row) => row.businessFunctionId === null && row.toolName === name),
    own.find((row) => row.businessFunctionId === null && row.toolName === "*"),
  ].find((row) => row !== undefined);
  return level ? level.permission : null;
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
  let fromRow = false;
  // Each team of the call gets its own setting, and the strictest one wins. So one team's row never hides the
  // setting of another team. A call of no known team reads only the rows for every team.
  const teams: Array<string | null> = input.functionIds.length > 0 ? [...input.functionIds] : [null];
  const settings = names.flatMap((name) => {
    // The stored label and the annotations belong to the meta-tool, not to a slug that it runs.
    const byDefault = slugs
      ? defaultToolPermission({ provider, applicationKey: tool.applicationKey, toolName: name, composioSlug: true, toolkits })
      : defaultToolPermission({ provider, applicationKey: tool.applicationKey, toolName: name, annotations: tool.annotations, storedRisk: tool.storedRisk });
    return teams.map((team) => {
      const set = settingOfRows(name, team, rows);
      if (set !== null) {
        fromRow = true;
        return set;
      }
      if (!input.agentAllowed) return byDefault;
      fromRow = true;
      return "allow" as const;
    });
  });
  return { permission: strictest(settings), source: fromRow ? "person" : "default", names };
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
  input: { companyId: string; functionIds: readonly string[]; tool: PermissionTool; args: unknown; policies: PermissionPolicies },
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
