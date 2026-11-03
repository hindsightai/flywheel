import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { agents, connectorAgentOff, connectorScopeTeams, connectorScopes, type Executor } from "@hindsight-os/db";
import { connectorIdentity, type ConnectorDefinition } from "@hindsight-os/shared";
import { toolkitKey } from "./connector-connect";

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;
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
  return {
    reaches(connectionId, identity) {
      const at = key(connectionId, identity);
      if (turnedOff.has(at)) return false;
      return (scopeOf.get(at) ?? "organization") === "organization" || ofTeam.has(at);
    },
  };
}
