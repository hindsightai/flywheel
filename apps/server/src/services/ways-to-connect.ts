import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { aggregatorAccounts, browserIdentities, connectorAppSnapshots, toolApplications, toolConnections, type Executor } from "@hindsight-os/db";
import { connectorIdentity, findKind, type ConnectAggregator, type ConnectorDefinition, type ConnectWay, type KindTools, type ToolWays } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { loginInScope, signInToolsOfScope } from "../repos/browser-scope";
import { loginAnswers, loginHolds } from "./saved-login-answers";

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;
const BY_IDENTITY = new Map(ALL.map((entry) => [entry.identity, entry]));
const AGGREGATORS: readonly ConnectAggregator[] = ["composio", "arcade"];

const toolkitKey = (provider: string, toolkit: string): string => `${provider}:${toolkit.toLowerCase()}`;

/** What the organization already holds, read once for a list of tools. */
interface Held {
  direct: Map<string, string>;
  /** By provider and toolkit, as `composio:youtube`. Two aggregators may name a toolkit the same way. */
  toolkits: Map<string, string>;
  /** The saved logins that hold a session, on the connections that are on. */
  logins: Array<{ id: string; connectionId: string; origins: string[] }>;
  aggregators: Set<string>;
  /** The tools whose aggregator connections the scope does not see: a function that signs in apart connects them itself. */
  apart: ReadonlySet<string>;
}

/**
 * What the organization holds, as one scope sees it. Null is the shared scope. A function that signs in apart (see
 * `browserScopeOfFunction`) sees only its own saved logins, and no aggregator connection of a tool its entry signs in to.
 */
async function heldBy(db: Executor, companyId: string, scope: string | null): Promise<Held> {
  const [direct, snapshots, logins, accounts, apart] = await Promise.all([
    db.select({ id: toolConnections.id, name: toolConnections.name }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true))),
    // A snapshot is per person. Any person of the organization counts.
    db
      .select({ toolkit: connectorAppSnapshots.toolkit, connectionId: connectorAppSnapshots.connectionId, provider: toolApplications.key })
      .from(connectorAppSnapshots)
      .innerJoin(toolConnections, eq(toolConnections.id, connectorAppSnapshots.connectionId))
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.status, "connected"))),
    db
      .select({ id: browserIdentities.id, origins: browserIdentities.origins, connectionId: browserIdentities.connectionId, hasState: browserIdentities.hasState, status: browserIdentities.status, teamId: browserIdentities.teamId, profileQuarantined: browserIdentities.profileQuarantined })
      .from(browserIdentities)
      .where(eq(browserIdentities.companyId, companyId)),
    db.select({ provider: aggregatorAccounts.provider }).from(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.status, "connected"))),
    signInToolsOfScope(db, companyId, scope),
  ]);
  return {
    direct: new Map(direct.map((row) => [connectorIdentity(row.name), row.id])),
    toolkits: new Map(snapshots.map((row) => [toolkitKey(row.provider, row.toolkit), row.connectionId])),
    // A saved login on a connection that is off signs nobody in.
    logins: logins.filter((login) => loginInScope(login, scope) && loginHolds(login) && direct.some((connection) => connection.id === login.connectionId)),
    aggregators: new Set(accounts.map((row) => row.provider)),
    apart,
  };
}

function waysOf(entry: ConnectorDefinition, held: Held): ToolWays {
  const ways: ConnectWay[] = [];
  // A function that signs in apart neither sees nor is offered an aggregator for a tool its entry signs in to. The
  // aggregator account is the organization's, and it would not reach this function.
  const apart = held.apart.has(entry.identity);
  const direct = held.direct.get(entry.identity);
  if (direct) ways.push({ kind: "connected", through: "direct", connectionId: direct });
  // One look per aggregator, for its own toolkit. A lookup by toolkit name alone found one Composio connection
  // twice when Composio and Arcade both call the toolkit "youtube".
  for (const provider of AGGREGATORS) {
    const toolkit = apart ? undefined : entry.toolkits[provider];
    const connectionId = toolkit ? held.toolkits.get(toolkitKey(provider, toolkit)) : undefined;
    if (connectionId) ways.push({ kind: "connected", through: provider, connectionId });
  }
  // The same rule answers a request for this tool.
  const login = held.logins.find((row) => loginAnswers(row, { identityId: null, origins: [], identity: entry.identity }));
  if (login) ways.push({ kind: "connected", through: "browser", connectionId: login.connectionId });
  // An aggregator the tool is already connected through is not offered again.
  const through = new Set(ways.map((way) => (way.kind === "connected" ? way.through : null)));
  for (const provider of AGGREGATORS) if (!apart && entry.toolkits[provider] && !through.has(provider)) ways.push({ kind: "aggregator", provider, held: held.aggregators.has(provider) });
  for (const method of entry.methods) ways.push({ kind: "direct", methodKey: method.key, label: method.label, auth: method.auth });
  if (entry.signInUrl) ways.push({ kind: "browser", signInUrl: entry.signInUrl });
  return { identity: entry.identity, name: entry.name, logo: entry.branding.logo ?? null, connected: ways[0]?.kind === "connected", ways };
}

export function createWaysToConnectService(deps: { db: Executor }) {
  const entryOf = (identity: string): ConnectorDefinition => {
    const entry = BY_IDENTITY.get(identity);
    if (!entry) throw new NotFoundError("No such tool in the catalogue", { identity });
    return entry;
  };
  return {
    /** Every way to connect one tool in one organization, as one scope sees it, best first. No way is hidden. */
    async waysFor(companyId: string, identity: string, scope: string | null = null): Promise<ToolWays> {
      return waysOf(entryOf(identity), await heldBy(deps.db, companyId, scope));
    },

    /** The aggregator toolkit of each tool of a kind that the aggregator offers. */
    toolkitsOfKind(kindKey: string, provider: ConnectAggregator): { identity: string; toolkit: string }[] {
      return (findKind(kindKey)?.tools ?? []).flatMap((tool) => {
        const toolkit = BY_IDENTITY.get(tool.identity)?.toolkits[provider];
        return toolkit ? [{ identity: tool.identity, toolkit }] : [];
      });
    },

    /**
     * The tools of a kind: connected, then the suggested one, then the rest by name. With nothing suggested, the
     * kind's recommended tool is the suggested one. A way already on this machine comes with them, by name.
     */
    async toolsOfKind(companyId: string, kindKey: string, requested: string | null, scope: string | null = null): Promise<KindTools> {
      const kind = findKind(kindKey);
      if (!kind) throw new NotFoundError("No such kind of tool", { kind: kindKey });
      const suggested = requested ?? kind.recommended ?? null;
      const held = await heldBy(deps.db, companyId, scope);
      const tools = kind.tools.map((tool) => ({ ...waysOf(entryOf(tool.identity), held), name: tool.name }));
      const rank = (tool: ToolWays) => (tool.connected ? 0 : tool.identity === suggested ? 1 : 2);
      tools.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
      return { kind: kind.key, label: kind.label, tools, ...(kind.recommended ? { recommended: kind.recommended } : {}), ...(kind.onThisMachine ? { onThisMachine: kind.onThisMachine } : {}) };
    },
  };
}

export type WaysToConnectService = ReturnType<typeof createWaysToConnectService>;
