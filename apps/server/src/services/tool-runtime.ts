import { newId, type Database } from "@hindsight-os/db";
import type { ToolRuntimeSlot, ToolStdioTemplate, ToolStdioTemplateCreate } from "@hindsight-os/shared";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { McpConnector, McpSession } from "../mcp/client";
import { findCompanyById } from "../repos/companies";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as connections from "../repos/tool-connections";
import * as slots from "../repos/tool-runtime-slots";
import * as templates from "../repos/tool-stdio-templates";
import type { SecretsService } from "./secrets";
import { sanitizeFailure } from "./tool-connections";
import type { TrustService } from "./trust";

/**
 * One slot per (company, connection). The row is the operator's view; the map is the live session. A server restart
 * leaves rows behind with no session, so every read checks the map first and treats a row with no entry as
 * stopped — the same reconciliation P2's orphan sweep does for runs, in one line instead of a phase.
 */
const slotKey = (companyId: string, connectionId: string) => `${companyId}:${connectionId}`;

/** 10 minutes. Long enough that a run's second call reuses the child, short enough that an idle one is not a resident. */
const IDLE_MS = 10 * 60 * 1000;

/** Long enough for `npx` to fetch a package the first time, short enough that a wedged spawn is not a hung request. */
const START_TIMEOUT_MS = 30_000;

/**
 * What a command template may express, and the whole of it.
 *
 * A template names an **executable and its literal arguments**. Nothing in it is interpolated — there is no
 * `${SECRET}` syntax and there never will be, because the one thing a credential must never reach is a command
 * line, which every process on the machine can read out of the process table. Credentials reach the child by
 * name, through `envKeys`, and are put on its environment at spawn time.
 *
 * Nothing is run through a shell either (`StdioClientTransport` spawns the executable directly), so a command
 * containing shell punctuation is not a pipeline — it is a mistake that would otherwise surface as a confusing
 * ENOENT weeks later. It is refused at save time instead.
 */
const SHELL_PUNCTUATION = /[\s;|&<>$`'"\\(){}[\]*?!#~\n]/;

/**
 * Variables the child's loader and runtime read *before* its own code runs. A vault key is allowed to be called
 * anything, but a template may not hand one of these to a child: `LD_PRELOAD` is not a credential, it is a way to
 * run someone else's code inside the tool server. `PATH` and `HOME` are on the list for the same reason in a
 * quieter register — the child gets a known-good environment, not one an operator typo can redirect.
 */
const RESERVED_ENV_KEYS = new Set(["PATH", "HOME", "SHELL", "IFS", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "NODE_OPTIONS", "PYTHONSTARTUP", "BASH_ENV"]);

export interface ToolRuntimeDeps {
  requestScoped?: boolean;
  db: Database;
  log: Logger;
  /** The same seam the connections service was given: the app chooses it once, the tests hand over a fake. */
  connector: McpConnector;
  /** `readValue` for an `envKeys` entry, `keys` for the save-time check, `recordAccess` for the usage trail. */
  secrets: Pick<SecretsService, "readValue" | "keys" | "recordAccess" | "resolveForTool">;
  /** The reviewed-agent fence, applied again here because a boundary can be narrowed after a template was written. */
  trust: Pick<TrustService, "boundarySecretKeys">;
}

/** Who the call is for. A slot is shared, so this decides whether it may be *used*, not what it is started with. */
export interface SlotCaller {
  agentId: string | null;
  runId: string | null;
  taskId: string | null;
}

export interface SessionInput {
  companyId: string;
  connection: connections.ToolConnectionRow;
  /** The connection's bindings, already resolved by the caller, keyed by config path (`env.FOO`). */
  credentials: Record<string, string>;
  caller: SlotCaller;
}

export function createToolRuntimeService(deps: ToolRuntimeDeps) {
  const { db } = deps;

  /** The live children, by slot key. Never serialized, never logged, and gone the moment the process is. */
  const live = new Map<string, { session: McpSession; slotId: string }>();
  /** One start per slot key at a time, so two calls arriving together cannot each spawn a child. */
  const starting = new Map<string, Promise<McpSession>>();
  const requestSessions = new Map<McpSession, string>();

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const templateView = (row: templates.ToolStdioTemplateRow): ToolStdioTemplate => ({
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    command: row.command,
    args: row.args,
    envKeys: row.envKeys,
    status: row.status as ToolStdioTemplate["status"],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  /**
   * A row that says `running` with nothing behind it is a row from before a restart. The map is the truth, so the
   * view says `stopped` rather than inviting an operator to stop something that is already gone.
   */
  const slotView = (view: slots.ToolRuntimeSlotView): ToolRuntimeSlot => {
    const alive = live.has(view.row.slotKey);
    const status = !alive && (view.row.status === "running" || view.row.status === "starting" || view.row.status === "idle") ? "stopped" : (view.row.status as ToolRuntimeSlot["status"]);
    return {
      id: view.row.id,
      companyId: view.row.companyId,
      connectionId: view.row.connectionId,
      connectionName: view.connectionName,
      slotKey: view.row.slotKey,
      status,
      health: view.row.health as ToolRuntimeSlot["health"],
      healthMessage: view.row.healthMessage,
      startedAt: view.row.startedAt?.toISOString() ?? null,
      lastUsedAt: view.row.lastUsedAt?.toISOString() ?? null,
      idleExpiresAt: view.row.idleExpiresAt?.toISOString() ?? null,
      workspaceId: view.row.workspaceId,
      createdAt: view.row.createdAt.toISOString(),
    };
  };

  const audit = (companyId: string, type: "runtime_started" | "runtime_stopped", connectionId: string, details: Record<string, unknown>) =>
    insertAuditEvent(db, { id: newId(), companyId, type, outcome: "success", connectionId, details });

  /** The row behind a slot key, made if it is not there yet. One row per (company, connection), for ever. */
  async function upsertSlotRow(companyId: string, connectionId: string, key: string): Promise<string> {
    const existing = await slots.findSlotByKey(db, companyId, key);
    if (existing) {
      await slots.updateSlot(db, companyId, existing.id, { status: "starting", health: "unchecked", healthMessage: null, lastError: null });
      return existing.id;
    }
    // `workspaceId` and `workspaceScope` stay null through every path in P5a: a slot is connection-scoped until
    // P4's workspaces exist to scope it to (roadmap Sequencing note).
    const row = await slots.insertSlot(db, { id: newId(), companyId, connectionId, slotKey: key, status: "starting", health: "unchecked", workspaceId: null, workspaceScope: null });
    return row.id;
  }

  /**
   * The credentials the child is started with: the connection's own bindings (already resolved) plus one entry per
   * `envKeys` name, read from the vault here and nowhere else. Every one is keyed `env.<KEY>` — the connector puts
   * those on the child's environment and drops everything else, which is how "never on a command line" is a
   * property of the code rather than a rule someone has to remember.
   */
  async function resolveEnv(companyId: string, template: templates.ToolStdioTemplateRow, connectionId: string, caller: SlotCaller): Promise<Record<string, string>> {
    if (template.envKeys.length === 0) return {};
    // The second gate. `null` means the caller is not a reviewed agent and no allowlist applies; an empty array
    // means a reviewed agent whose operator has named no keys, which is the default and refuses everything.
    const allowed = caller.agentId ? await deps.trust.boundarySecretKeys(companyId, caller.agentId) : null;
    const actor = caller.agentId ? ({ kind: "agent", id: caller.agentId } as const) : null;
    const env: Record<string, string> = {};
    for (const key of template.envKeys) {
      const record = (outcome: "resolved" | "missing" | "refused", errorCode: string | null) =>
        deps.secrets.recordAccess({ companyId, key, version: null, consumer: `runtime_slot:${connectionId}`, outcome, actor, connectionId, runId: caller.runId, taskId: caller.taskId, errorCode });
      if (allowed && !allowed.includes(key)) {
        await record("refused", "secret_not_bound");
        throw new Error(`${key} is not one of the credentials this agent may use`);
      }
      const value = await deps.secrets.readValue(companyId, key);
      if (value === null) {
        await record("missing", "not_found");
        throw new Error(`The vault has nothing behind ${key}`);
      }
      env[`env.${key}`] = value;
      await record("resolved", null);
    }
    return env;
  }

  /**
   * A lease on the shared child, not the child itself. Every caller closes its session in a `finally`; if that
   * closed the process, "reused on the second call" could never be true. Releasing bumps the idle deadline out.
   */
  function lease(session: McpSession, companyId: string, slotId: string): McpSession {
    return {
      listTools: () => session.listTools(),
      callTool: (name, args) => session.callTool(name, args),
      close: async () => {
        const now = new Date();
        await slots.updateSlot(db, companyId, slotId, { status: "running", lastUsedAt: now, idleExpiresAt: new Date(now.getTime() + IDLE_MS) });
      },
    };
  }

  async function activeTemplate(companyId: string, connection: connections.ToolConnectionRow) {
    const template = connection.stdioTemplateKey ? await templates.findTemplateByKey(db, companyId, connection.stdioTemplateKey) : null;
    if (!template || template.status !== "active") {
      throw new NotFoundError("This connection's command template is gone or turned off", { connectionId: connection.id, templateKey: connection.stdioTemplateKey });
    }
    return template;
  }

  async function openChild(companyId: string, connection: connections.ToolConnectionRow, bound: Record<string, string>, caller: SlotCaller, template: templates.ToolStdioTemplateRow) {
    const env = await resolveEnv(companyId, template, connection.id, caller);
    return deps.connector({
      transport: "local_stdio",
      // `__connectionId` is test-only plumbing, exactly as in the connections service: `McpConnector`'s
      // signature deliberately says nothing about connections.
      config: { ...connection.config, __connectionId: connection.id },
      credentials: { ...bound, ...env },
      // Literal, always: the template's own strings, with nothing substituted into them.
      command: { command: template.command, args: [...template.args] },
      signal: AbortSignal.timeout(START_TIMEOUT_MS),
    });
  }

  async function start(companyId: string, connection: connections.ToolConnectionRow, bound: Record<string, string>, caller: SlotCaller): Promise<McpSession> {
    const key = slotKey(companyId, connection.id);
    const template = await activeTemplate(companyId, connection);
    const slotId = await upsertSlotRow(companyId, connection.id, key);
    try {
      const session = await openChild(companyId, connection, bound, caller, template);
      const now = new Date();
      live.set(key, { session, slotId });
      await slots.updateSlot(db, companyId, slotId, {
        status: "running",
        health: "healthy",
        healthMessage: null,
        lastError: null,
        startedAt: now,
        stoppedAt: null,
        lastUsedAt: now,
        idleExpiresAt: new Date(now.getTime() + IDLE_MS),
      });
      await connections.updateConnection(db, companyId, connection.id, { health: "healthy", healthMessage: null, healthCheckedAt: now });
      await audit(companyId, "runtime_started", connection.id, { slotId });
      deps.log.info("local tool server started", { companyId, connectionId: connection.id, slotId, command: template.command });
      return session;
    } catch (error) {
      // The operator's slot row is the one place the real message belongs: nothing in it is a credential, and
      // "spawn ENOENT" is the whole of what they need. The sanitizer still strips URLs and long opaque tokens.
      const reason = sanitizeFailure(error instanceof Error ? error.message : String(error));
      const now = new Date();
      await slots.updateSlot(db, companyId, slotId, { status: "failed", health: "failed", healthMessage: reason, lastError: reason, stoppedAt: now, idleExpiresAt: null });
      await connections.updateConnection(db, companyId, connection.id, { health: "failed", healthMessage: reason, healthCheckedAt: now });
      live.delete(key);
      deps.log.warn("local tool server would not start", { companyId, connectionId: connection.id, slotId, reason });
      // The agent gets a sentence and the operator gets the errno. An errno in a tool result is a detail about
      // this machine that the model has no use for and a transcript should not carry.
      throw new DomainError("tool_runtime_unavailable", 502, `The local tool server behind ${connection.name} could not be started.`, { connectionId: connection.id });
    }
  }

  /** Close the live child behind a slot, if there is one, and write the row as stopped. */
  async function halt(companyId: string, row: { id: string; slotKey: string }, reason: "idle" | "operator" | "shutdown"): Promise<void> {
    const entry = live.get(row.slotKey);
    live.delete(row.slotKey);
    if (entry) await entry.session.close().catch(() => undefined);
    await slots.updateSlot(db, companyId, row.id, { status: "stopped", stoppedAt: new Date(), idleExpiresAt: null });
    deps.log.info("local tool server stopped", { companyId, slotId: row.id, reason });
  }

  const service = {
    // ---- The slot itself ----

    /**
     * The live session for this connection, starting a child if there is none and reusing it if there is. What
     * comes back is a lease: closing it releases the slot and pushes the idle deadline out, and the process keeps
     * running until the reaper or the operator stops it.
     */
    async session(input: SessionInput): Promise<McpSession> {
      if (deps.requestScoped) {
        const template = await activeTemplate(input.companyId, input.connection);
        const child = await openChild(input.companyId, input.connection, input.credentials, input.caller, template);
        requestSessions.set(child, input.companyId);
        return {
          listTools: () => child.listTools(),
          callTool: (name, args) => child.callTool(name, args),
          close: async () => { if (requestSessions.delete(child)) await child.close(); },
        };
      }
      const key = slotKey(input.companyId, input.connection.id);
      const existing = live.get(key);
      if (existing) {
        const now = new Date();
        await slots.updateSlot(db, input.companyId, existing.slotId, { status: "running", lastUsedAt: now, idleExpiresAt: new Date(now.getTime() + IDLE_MS) });
        return lease(existing.session, input.companyId, existing.slotId);
      }
      const inflight = starting.get(key);
      if (inflight) {
        const session = await inflight;
        const entry = live.get(key);
        // No entry means the start that was in flight has already been reaped or stopped. The session is still
        // usable for this call; there is simply no row left to touch, so the lease releases into nothing.
        return entry ? lease(session, input.companyId, entry.slotId) : { listTools: () => session.listTools(), callTool: (n, a) => session.callTool(n, a), close: async () => {} };
      }
      const promise = start(input.companyId, input.connection, input.credentials, input.caller);
      starting.set(key, promise);
      try {
        const session = await promise;
        return lease(session, input.companyId, live.get(key)!.slotId);
      } finally {
        starting.delete(key);
      }
    },

    /** The `tool-slot-reaper` phase: a child nobody has used for ten minutes is not a child anybody needs. */
    async reapIdle(now: Date): Promise<number> {
      if (deps.requestScoped) return 0;
      const expired = await slots.listExpiredSlots(db, now);
      for (const row of expired) await halt(row.companyId, row, "idle");
      return expired.length;
    },

    /**
     * Stop every live slot — one company's, on the operator's say-so, or all of them on shutdown and between
     * tests. The second loop is the one that matters: a row can be gone (a truncated test database, a deleted
     * connection) while the child it described is still running, and a child nobody has a row for is exactly the
     * orphan this method exists to prevent.
     */
    async stopAll(companyId: string | null = null): Promise<number> {
      if (deps.requestScoped) {
        const owned = [...requestSessions].filter(([, company]) => !companyId || company === companyId);
        await Promise.all(owned.map(async ([child]) => {
          if (requestSessions.delete(child)) await child.close().catch(() => undefined);
        }));
        return owned.length;
      }
      const rows = await slots.listLiveSlots(db, companyId);
      for (const row of rows) await halt(row.companyId, row, companyId ? "operator" : "shutdown");
      let orphans = 0;
      for (const [key, entry] of [...live]) {
        if (companyId && !key.startsWith(`${companyId}:`)) continue;
        live.delete(key);
        await entry.session.close().catch(() => undefined);
        orphans += 1;
      }
      return rows.length + orphans;
    },

    // ---- What the operator reads and presses ----

    async listSlots(companyId: string): Promise<ToolRuntimeSlot[]> {
      await requireCompany(companyId);
      if (deps.requestScoped) return [];
      return (await slots.listSlots(db, companyId)).map(slotView);
    },

    async stop(companyId: string, id: string): Promise<ToolRuntimeSlot> {
      if (deps.requestScoped) throw new ConflictError("Distributed tool sessions close at the end of each request");
      const view = await slots.findSlot(db, companyId, id);
      if (!view) throw new NotFoundError("No such runtime slot", { slotId: id });
      await halt(companyId, view.row, "operator");
      await audit(companyId, "runtime_stopped", view.row.connectionId, { slotId: id });
      const after = await slots.findSlot(db, companyId, id);
      return slotView(after!);
    },

    /**
     * Stop and start again. The credentials are resolved fresh, with no agent in the picture: a restart is the
     * operator's action, and what it starts is what the connection and its template say right now.
     */
    async restart(companyId: string, id: string): Promise<ToolRuntimeSlot> {
      if (deps.requestScoped) throw new ConflictError("Distributed tool sessions close at the end of each request");
      const view = await slots.findSlot(db, companyId, id);
      if (!view) throw new NotFoundError("No such runtime slot", { slotId: id });
      await halt(companyId, view.row, "operator");
      const connection = await connections.findConnection(db, companyId, view.row.connectionId);
      if (!connection) throw new NotFoundError("Connection not found", { connectionId: view.row.connectionId });
      const resolved = await deps.secrets.resolveForTool({ companyId, connectionId: connection.row.id, agentId: null, runId: null, taskId: null });
      await service.session({ companyId, connection: connection.row, credentials: resolved.values, caller: { agentId: null, runId: null, taskId: null } });
      const after = await slots.findSlot(db, companyId, id);
      return slotView(after!);
    },

    // ---- The command a local server is started with ----

    async listTemplates(companyId: string): Promise<ToolStdioTemplate[]> {
      await requireCompany(companyId);
      return (await templates.listTemplates(db, companyId)).map(templateView);
    },

    /**
     * A template names a command and the vault keys its child is given. Both halves are checked here rather than
     * at spawn time: a key the company has not got is a `404` the operator can fix now, and a command that is
     * really a shell line is a `400` before anything depends on it.
     */
    async createTemplate(companyId: string, input: ToolStdioTemplateCreate): Promise<ToolStdioTemplate> {
      await requireCompany(companyId);
      await assertCommand(input.command);
      await assertEnvKeys(companyId, input.envKeys);
      if (await templates.findTemplateByKey(db, companyId, input.key)) throw new ConflictError("This organization already has a command template with that key", { key: input.key });
      const row = await templates.insertTemplate(db, {
        id: newId(),
        companyId,
        key: input.key,
        name: input.name,
        command: input.command,
        args: input.args,
        envKeys: input.envKeys,
        status: "active",
      });
      deps.log.info("stdio command template saved", { companyId, key: row.key, command: row.command });
      return templateView(row);
    },

    async patchTemplate(
      companyId: string,
      id: string,
      patch: { name?: string | undefined; command?: string | undefined; args?: string[] | undefined; envKeys?: string[] | undefined; status?: "active" | "disabled" | undefined },
    ): Promise<ToolStdioTemplate> {
      await requireCompany(companyId);
      const existing = await templates.findTemplate(db, companyId, id);
      if (!existing) throw new NotFoundError("No such command template", { templateId: id });
      if (patch.command !== undefined) await assertCommand(patch.command);
      if (patch.envKeys !== undefined) await assertEnvKeys(companyId, patch.envKeys);
      const next: Partial<templates.NewToolStdioTemplateRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.command !== undefined) next.command = patch.command;
      if (patch.args !== undefined) next.args = patch.args;
      if (patch.envKeys !== undefined) next.envKeys = patch.envKeys;
      if (patch.status !== undefined) next.status = patch.status;
      const row = await templates.updateTemplate(db, companyId, id, next);
      if (!row) throw new NotFoundError("No such command template", { templateId: id });
      return templateView(row);
    },

    /** Removing a template a connection still names would leave that connection unable to start, so it is refused. */
    async removeTemplate(companyId: string, id: string): Promise<void> {
      await requireCompany(companyId);
      const existing = await templates.findTemplate(db, companyId, id);
      if (!existing) throw new NotFoundError("No such command template", { templateId: id });
      const users = (await connections.listConnections(db, companyId)).filter((c) => c.row.stdioTemplateKey === existing.key);
      if (users.length > 0) throw new ConflictError("A connection still starts from this command", { key: existing.key, connectionId: users[0]!.row.id });
      await templates.deleteTemplate(db, companyId, id);
    },
  };

  /** See `SHELL_PUNCTUATION`: a command is an executable, because nothing here is run through a shell. */
  async function assertCommand(command: string): Promise<void> {
    if (SHELL_PUNCTUATION.test(command)) {
      throw new ValidationError("Request validation failed", {
        fields: [{ path: "command", message: "Name one executable. A command is run directly, not through a shell, so arguments belong in args and a shell line will not work." }],
      });
    }
  }

  async function assertEnvKeys(companyId: string, envKeys: string[]): Promise<void> {
    const reserved = envKeys.filter((key) => RESERVED_ENV_KEYS.has(key));
    if (reserved.length > 0) {
      throw new ValidationError("Request validation failed", {
        fields: [{ path: "envKeys", message: `${reserved.join(", ")} decides how the child starts, not what it may reach, so it cannot be handed to one.` }],
      });
    }
    if (envKeys.length === 0) return;
    const held = await deps.secrets.keys(companyId);
    const missing = envKeys.filter((key) => !held.includes(key));
    if (missing.length > 0) throw new NotFoundError("The vault has nothing behind one of these keys yet", { keys: missing });
  }

  return service;
}

export type ToolRuntimeService = ReturnType<typeof createToolRuntimeService>;
