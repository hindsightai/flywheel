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
  type AgentConnections,
  type AgentToolSwitch,
  type ConnectorDefinition,
  type ConnectorKindKey,
  type ReachedConnection,
  type ToolScope,
  type ToolScopePut,
} from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import { toolkitKey } from "./connector-connect";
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
/** Composio's toolkit slugs, upper-cased, longest first, with their identities. */
const COMPOSIO = ALL.flatMap((entry) => (entry.toolkits.composio ? [{ prefix: `${entry.toolkits.composio.toUpperCase()}_`, identity: entry.identity }] : [])).sort((a, b) => b.prefix.length - a.prefix.length);
const SLUG_KEYS = new Set(["tool_slug", "toolSlug", "slug"]);

/**
 * The catalogue identity of one tool entry. A direct connection has its application's. An Arcade tool has its
 * toolkit's. A Composio meta-tool has none: the call names the tools it reaches.
 */
export function identityOfTool(applicationKey: string, toolName: string): string | null {
  if (applicationKey === "composio") return null;
  if (applicationKey === "arcade") {
    const prefix = toolName.split(/[._]/u)[0] ?? toolName;
    return ARCADE.get(toolkitKey(prefix)) ?? connectorIdentity(prefix);
  }
  return connectorIdentity(applicationKey);
}

/**
 * The identities a Composio call reaches, read from the tool slugs in its arguments.
 *
 * Untested against live Composio: the shape of its execute meta-tool is not in this repository. So every string
 * under a key named tool_slug, toolSlug or slug counts, at any depth.
 */
export function composioIdentitiesOf(args: unknown): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value === null || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      if (SLUG_KEYS.has(key) && typeof inner === "string") {
        const slug = inner.toUpperCase();
        if (slug.startsWith("COMPOSIO_")) continue;
        found.add(COMPOSIO.find((toolkit) => slug.startsWith(toolkit.prefix))?.identity ?? connectorIdentity(slug.split("_")[0] ?? slug));
      } else visit(inner);
    }
  };
  visit(args);
  return [...found];
}

export interface Reach {
  /** True when the agent can use this tool of this connection. */
  reaches(connectionId: string, identity: string): boolean;
  /** True when the tool's scope holds the agent. The agent switch is not read. */
  inScope(connectionId: string, identity: string): boolean;
  /** True when the person turned the agent off for this tool. */
  isOff(connectionId: string, identity: string): boolean;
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
  return {
    reaches: (connectionId, identity) => !isOff(connectionId, identity) && inScope(connectionId, identity),
    inScope,
    isOff,
  };
}

/** One tool a connection holds: its catalogue identity and its name. */
export interface ConnectionTool {
  identity: string;
  name: string;
}

const originOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

const toolNamed = (identity: string): ConnectionTool => ({ identity, name: BY_IDENTITY.get(identity)?.name ?? identity });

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
    const rows = await db
      .selectDistinct({ toolkit: connectorAppSnapshots.toolkit })
      .from(connectorAppSnapshots)
      .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connection.id), eq(connectorAppSnapshots.status, "connected")));
    for (const row of rows) identities.add(COMPOSIO_TOOLKIT.get(row.toolkit.toLowerCase()) ?? connectorIdentity(row.toolkit));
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
     * organization connected it. A connection with saved logins also holds one tool per catalogue entry whose
     * sign-in page is on a saved site. A connection with no tool the agent can reach is left out. With a kind,
     * also every tool of the kind and its ways. Nothing is ranked here.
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
        db.select({ connectionId: browserIdentities.connectionId, origins: browserIdentities.origins }).from(browserIdentities).where(eq(browserIdentities.companyId, companyId)),
      ]);
      const sitesOf = new Map<string, Set<string>>();
      for (const login of logins) {
        const sites = sitesOf.get(login.connectionId) ?? new Set<string>();
        for (const origin of login.origins) sites.add(originOf(origin) ?? origin);
        sitesOf.set(login.connectionId, sites);
      }
      const reached: ReachedConnection[] = [];
      for (const connection of connections) {
        const sites = sitesOf.get(connection.id);
        const through: ReachedConnection["through"] =
          connection.applicationKey === "composio" || connection.applicationKey === "arcade" ? connection.applicationKey : sites ? "browser" : "direct";
        const tools = (await toolsOf(db, companyId, connection)).filter((tool) => reach.reaches(connection.id, tool.identity));
        // A browser tool is reached only through its connection, so the connection's own scope fences it too.
        if (sites && tools.length > 0) {
          const signIns = ALL.filter((entry) => {
            const origin = originOf(entry.signInUrl);
            return origin !== null && sites.has(origin) && reach.reaches(connection.id, entry.identity);
          });
          for (const entry of signIns) if (!tools.some((tool) => tool.identity === entry.identity)) tools.push(toolNamed(entry.identity));
        }
        if (tools.length === 0) continue;
        reached.push({
          connectionId: connection.id,
          name: connection.name,
          through,
          tools: tools.map((tool) => ({ identity: tool.identity, name: tool.name, kinds: kindsOf(tool.identity).map((found) => found.key) })),
        });
      }
      return { connections: reached, kind: kind ? await deps.waysToConnect.toolsOfKind(companyId, kind, null) : null };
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
