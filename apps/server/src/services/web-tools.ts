import { newId, type Database, type Executor } from "@hindsight-os/db";
import { WEB_TOOL_DEFAULT, WEB_TOOLS, decidingWebToolRow, webToolAccess, type WebTool, type WebToolAccess, type WebToolPermission, type WebToolSetting } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findFunction } from "../repos/business-functions";
import { functionOfAgent } from "../repos/function-of-task";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as repo from "../repos/web-tool-permissions";

/**
 * Which web tools one agent has. The row of the agent's team decides, then the row for every team, then the
 * default, which is Allow. An agent with no team reads only the rows for every team.
 */
export async function webToolAccessOfAgent(db: Executor, companyId: string, agent: { id: string; businessFunctionId: string | null }): Promise<WebToolAccess> {
  const [functionId, rows] = await Promise.all([functionOfAgent(db, companyId, agent), repo.listRows(db, companyId)]);
  return webToolAccess(functionId, rows);
}

const narrow = (permission: string): WebToolPermission => (permission === "off" ? "off" : "allow");

/** The web tools as the Tools page of one team shows them, or of every team when `functionId` is null. */
export function webToolSettings(functionId: string | null, rows: readonly repo.WebToolPermissionRow[]): WebToolSetting[] {
  return WEB_TOOLS.map((toolName) => {
    const row = decidingWebToolRow(toolName, functionId, rows);
    if (!row) return { toolName, permission: WEB_TOOL_DEFAULT, source: "default", scope: null };
    return { toolName, permission: narrow(row.permission), source: "person", scope: row.businessFunctionId === null ? "everyTeam" : "team" };
  });
}

/** The keys of one setting. A null team means every team. */
export interface WebToolKey {
  businessFunctionId: string | null;
  toolName: WebTool;
}

/**
 * The person's setting for web search and web fetch. A write takes effect on the next run of each agent: a run
 * reads the setting when it starts.
 */
export function createWebToolService(deps: { db: Database; log: Logger }) {
  const { db } = deps;

  async function write(companyId: string, key: WebToolKey, permission: WebToolPermission | null, by: { id: string }): Promise<WebToolSetting> {
    const setting = await db.transaction(async (tx) => {
      if (key.businessFunctionId !== null && !(await findFunction(tx, companyId, key.businessFunctionId))) {
        throw new NotFoundError("This organization has no team with that id", { businessFunctionId: key.businessFunctionId });
      }
      const scope = { companyId, ...key };
      const previous = (await repo.listRows(tx, companyId)).find((row) => row.toolName === key.toolName && row.businessFunctionId === key.businessFunctionId)?.permission ?? null;
      if (permission === null) await repo.deleteRow(tx, scope);
      else await repo.upsertRow(tx, scope, permission, by.id);
      await insertAuditEvent(tx, {
        id: newId(),
        companyId,
        type: "permission_set",
        outcome: "success",
        actorKind: "user",
        actorId: by.id,
        toolName: key.toolName,
        details: { permission, previous, businessFunctionId: key.businessFunctionId, toolName: key.toolName },
      });
      return webToolSettings(key.businessFunctionId, await repo.listRows(tx, companyId)).find((one) => one.toolName === key.toolName)!;
    });
    deps.log.info(permission === null ? "a person cleared the setting of a web tool" : "a person set the setting of a web tool", { companyId, ...key, permission });
    return setting;
  }

  return {
    /** Sets one web tool to Allow or Off. A null team sets it for every team. */
    set: (companyId: string, key: WebToolKey, permission: WebToolPermission, by: { id: string }) => write(companyId, key, permission, by),
    /** Clears the person's choice. The tool goes back to the row for every team, or to Allow. */
    clear: (companyId: string, key: WebToolKey, by: { id: string }) => write(companyId, key, null, by),
  };
}

export type WebToolService = ReturnType<typeof createWebToolService>;
