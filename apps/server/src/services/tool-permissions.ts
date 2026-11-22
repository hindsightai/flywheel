import { and, eq } from "drizzle-orm";
import { toolConnections, type Executor } from "@hindsight-os/db";
import { defaultToolPermission, strictest, type ToolEffectAnnotations, type ToolPermission, type ToolRiskLevel } from "@hindsight-os/shared";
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
function settingOfRows(name: string, functionId: string | null, rows: readonly repo.ToolPermissionRow[]): ToolPermission | null {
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
  input: { companyId: string; functionIds: readonly string[]; tool: PermissionTool; args: unknown },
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
      if (set === null) return byDefault;
      fromRow = true;
      return set;
    });
  });
  return { permission: strictest(settings), source: fromRow ? "person" : "default", names };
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
