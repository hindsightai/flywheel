import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { toolApplications, toolConnections, type Database } from "@hindsight-os/db";
import { RoleEnv, Slug } from "@hindsight-os/shared";
import type { RoleMcpServer } from "../adapters/mcp-config";
import { remoteUrl } from "../mcp/client";
import { findTemplateByKey } from "../repos/tool-stdio-templates";
import type { SecretsService } from "../services/secrets";

/**
 * Media parity, Task B3: the parts of a catalog role's harness that the executor resolves before a run.
 *
 * The install writes the role's `env`, `mcp` and `limits` into the hire's harness config (`services/solutions.ts`,
 * `roleHarnessOf`). An env row or an MCP server names a connection, never a value. This module reads each value
 * from the organization's connection at the start of each run. The values go to the child and to the adapter's
 * 0600 MCP config file. They never go into a run log, an event or the harness config.
 */

/** Who asks for a value. The vault records each read against the agent, the run and the task. */
export interface RoleCaller {
  agentId: string;
  runId: string;
  taskId: string | null;
}

/** Where the values come from. The executor's tests can replace it. */
export interface RoleConnections {
  /** The value an env row reads from a connection. Null when the organization has no such connection, or it holds no value. */
  secret(companyId: string, connection: string, caller: RoleCaller): Promise<string | null>;
  /** The MCP server a connection provides. Null when the organization has no such connection, or it is not an MCP server. */
  server(companyId: string, connection: string, caller: RoleCaller): Promise<RoleMcpServer | null>;
}

export type ResolvedRoleHarness =
  | {
      ok: true;
      /** The role's environment for the child. */
      env: Record<string, string>;
      /** Every value read from a connection, so the executor can remove each one from the run's logs and events. */
      secrets: string[];
      /** The MCP servers for the adapter's own MCP config, by connection. */
      mcp: Record<string, RoleMcpServer>;
      /** The wall-clock limit of the run, in seconds. Null when the role sets none. */
      timeoutSec: number | null;
    }
  | { ok: false; message: string };

const RoleMcp = z.array(z.object({ connection: Slug }));

/** A value this short is too common to search for in a log. It still reaches the child. */
const SHORTEST_REDACTED = 4;

/** The harness config's role fields, read again with the catalog's own schema. A malformed field reads as absent. */
function roleFieldsOf(config: Record<string, unknown>) {
  const env = z.array(RoleEnv).safeParse(config.env);
  const mcp = RoleMcp.safeParse(config.mcp);
  const limits = typeof config.limits === "object" && config.limits !== null ? (config.limits as Record<string, unknown>) : {};
  const timeoutSec = typeof limits.timeoutSec === "number" && limits.timeoutSec > 0 ? limits.timeoutSec : null;
  return { env: env.success ? env.data : [], mcp: mcp.success ? mcp.data : [], timeoutSec };
}

/**
 * The strings inside one MCP server entry that can be credentials: its env values, its header values, and its URL,
 * because some servers carry a token in the URL.
 */
function valuesOf(server: RoleMcpServer): string[] {
  return server.type === "stdio" ? Object.values(server.env) : [...Object.values(server.headers), server.url];
}

export async function resolveRoleHarness(config: Record<string, unknown>, companyId: string, caller: RoleCaller, connections: RoleConnections | undefined): Promise<ResolvedRoleHarness> {
  const fields = roleFieldsOf(config);
  const env: Record<string, string> = {};
  const secrets: string[] = [];
  const mcp: Record<string, RoleMcpServer> = {};
  for (const row of fields.env) {
    if (row.value !== undefined) {
      env[row.name] = row.value;
      continue;
    }
    const value = connections && row.fromConnection ? await connections.secret(companyId, row.fromConnection, caller) : null;
    if (value === null) return { ok: false, message: `This agent's role reads ${row.name} from the connection ${row.fromConnection}. The organization has no such connection, or the connection holds no value. Connect ${row.fromConnection}, then start the task again.` };
    env[row.name] = value;
    secrets.push(value);
  }
  for (const { connection } of fields.mcp) {
    const server = connections ? await connections.server(companyId, connection, caller) : null;
    if (server === null) return { ok: false, message: `This agent's role uses the tools of the connection ${connection}. The organization has no such connection, or it is not a tool server. Connect ${connection}, then start the task again.` };
    mcp[connection] = server;
    secrets.push(...valuesOf(server));
  }
  return { ok: true, env, secrets: secrets.filter((value) => value.length >= SHORTEST_REDACTED), mcp, timeoutSec: fields.timeoutSec };
}

/** The text with each secret replaced by `<secret>`. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join("<secret>");
  return out;
}

/** The same for an event's data, at every depth. */
export function redactValue<T>(value: T, secrets: readonly string[]): T {
  if (secrets.length === 0) return value;
  if (typeof value === "string") return redactSecrets(value, secrets) as T;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item, secrets)])) as T;
  return value;
}

/**
 * The connections of the organization, found by their application key, such as `gemini`.
 *
 * A value comes from the vault through `resolveForTool`, the same door a tool call uses. So the vault records each
 * read, and a reviewed agent gets only the keys its boundary allows.
 */
export function createRoleConnections(deps: { db: Database; secrets: Pick<SecretsService, "resolveForTool"> }): RoleConnections {
  async function find(companyId: string, key: string) {
    const [row] = await deps.db
      .select({ connection: toolConnections })
      .from(toolConnections)
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .where(and(eq(toolConnections.companyId, companyId), eq(toolApplications.key, key), eq(toolConnections.enabled, true), eq(toolConnections.status, "active")))
      .limit(1);
    return row?.connection ?? null;
  }
  async function credentials(companyId: string, connectionId: string, caller: RoleCaller): Promise<Record<string, string> | null> {
    const resolved = await deps.secrets.resolveForTool({ companyId, connectionId, agentId: caller.agentId, runId: caller.runId, taskId: caller.taskId });
    return resolved.ok ? resolved.values : null;
  }
  return {
    async secret(companyId, key, caller) {
      const row = await find(companyId, key);
      if (!row) return null;
      const values = await credentials(companyId, row.id, caller);
      return values ? (Object.values(values)[0] ?? null) : null;
    },
    async server(companyId, key, caller) {
      const row = await find(companyId, key);
      if (!row) return null;
      const values = await credentials(companyId, row.id, caller);
      if (!values) return null;
      if (row.transport === "mcp_http") {
        const headers: Record<string, string> = {};
        const configured = row.config.headers;
        if (configured && typeof configured === "object") for (const [name, value] of Object.entries(configured as Record<string, unknown>)) if (typeof value === "string") headers[name] = value;
        for (const [path, value] of Object.entries(values)) if (path.startsWith("headers.")) headers[path.slice("headers.".length)] = value;
        return { type: "http", url: remoteUrl(row.config, values).href, headers };
      }
      if (row.transport === "local_stdio" && row.stdioTemplateKey) {
        const template = await findTemplateByKey(deps.db, companyId, row.stdioTemplateKey);
        if (!template || template.status !== "active") return null;
        const env: Record<string, string> = {};
        for (const [path, value] of Object.entries(values)) if (path.startsWith("env.")) env[path.slice("env.".length)] = value;
        return { type: "stdio", command: template.command, args: [...template.args], env };
      }
      return null;
    },
  };
}
