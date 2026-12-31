import mcp from "@hindsightai/shared/connectors/mcp.json" with { type: "json" };
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { toolApplications, toolConnections, type Database, type Executor } from "@hindsightai/db";
import { connectorIdentity, type ConnectorCategory, type ConnectorDefinition, type ConnectorPage, type ConnectorSource } from "@hindsightai/shared";
import { matchesElevenLabs } from "./elevenlabs";
import type { ConnectorAppsService } from "./connector-apps";

/**
 * The connector catalogue, read once at start-up and never written.
 *
 * It is a file rather than a table because it is not this company's data: every company sees the same fifteen
 * hundred services, and the only per-company fact is which of them are already connected. Putting it in Postgres
 * would mean a migration every time a provider adds an app.
 */
const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors.map((connector) => ({
  ...connector,
  // Built-in descriptions also exist for services reached exclusively through another provider.
  sources: connector.sources.filter((source) => source !== "builtin" || connector.methods.some((method) => method.key !== "remote_mcp")),
}));
const mcpServers = new Map(mcp.connectors.map((entry) => [connectorIdentity(entry.name), entry]));

function methodsFor(connector: ConnectorDefinition, source?: ConnectorSource) {
  if (source === "builtin") return connector.methods.filter((method) => method.key !== "remote_mcp");
  if (source === "mcp") {
    const server = mcpServers.get(connector.identity);
    return connector.methods.filter((method) => server && method.serverUrl === server.serverUrl && method.auth === server.auth);
  }
  return connector.methods;
}

/** Lower-cased once at load, so a keystroke in the search box is a substring test and not fifteen hundred `toLowerCase` calls. */
const SEARCHABLE = ALL.map((connector) => ({ connector, haystack: `${connector.name} ${connector.slug} ${connector.description}`.toLowerCase() }));

export interface ConnectorQuery {
  q?: string | undefined;
  source?: ConnectorSource | undefined;
  category?: ConnectorCategory | undefined;
  cursor?: number | undefined;
  limit?: number | undefined;
}

/** An enabled account may be renamed. Only the registered ElevenLabs REST method represents that built-in service. */
export async function enabledDirectAccounts(db: Executor, companyId: string) {
  const rows = await db.select({ id: toolConnections.id, name: toolConnections.name, applicationKey: toolApplications.key,
    transport: toolConnections.transport, authKind: toolConnections.authKind, credentialPolicy: toolConnections.credentialPolicy,
    config: toolConnections.config }).from(toolConnections)
    .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
    .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true)));
  return rows.map(row => {
    const name = connectorIdentity(row.name);
    const identity = matchesElevenLabs(row.applicationKey, row) ? "elevenlabs" : name === "elevenlabs" ? null : name;
    return { id: row.id, identity };
  });
}

export function createConnectorsService(deps: { db: Database; apps: Pick<ConnectorAppsService, "connectedToolkits"> }) {
  return {
    /**
     * One page of the catalogue, with the counts the filter chips carry.
     *
     * The counts are computed over everything the *other* filters leave, not over the page: an operator wants to
     * know how many Composio connectors match "mail", which is a different number from how many are on screen.
     */
    async list(companyId: string, userId: string, query: ConnectorQuery): Promise<ConnectorPage> {
      /**
       * Two different facts, and the card needs both.
       *
       * A **tool connection** named after a service is that service: a builtin, or an MCP server the operator
       * pointed at directly. That is what this read finds, and for a long time it was the only one — which meant
       * a card could only ever report Composio and Arcade *themselves* as connected. GitHub, genuinely
       * authorized inside the operator's Composio account, showed nothing, because no row is named "github".
       *
       * A **snapshot** is the other fact: what the aggregator says it holds, swept in the background and read
       * here by toolkit. The two are unioned because a service can be reached either way, and an operator does
       * not care which of our tables knows.
       */
      const directly = new Set((await enabledDirectAccounts(deps.db, companyId)).map(row => row.identity));
      const provider = query.source === "composio" || query.source === "arcade" ? query.source : undefined;
      const authorized = await deps.apps.connectedToolkits(companyId, userId, provider);
      const isConnected = (connector: ConnectorDefinition) => {
        if (provider) {
          const toolkit = connector.toolkits[provider];
          return !!toolkit && authorized.has(toolkit.toLowerCase());
        }
        if (directly.has(connector.identity)) return true;
        if (query.source) return false;
        return Object.values(connector.toolkits).some((toolkit) => typeof toolkit === "string" && authorized.has(toolkit.toLowerCase()));
      };

      const needle = query.q?.trim().toLowerCase() ?? "";
      const matchesText = (entry: (typeof SEARCHABLE)[number]) => needle.length === 0 || entry.haystack.includes(needle);
      const matchesSource = (connector: ConnectorDefinition) => !query.source || connector.sources.includes(query.source);
      const matchesCategory = (connector: ConnectorDefinition) => !query.category || connector.categories.includes(query.category);

      const textMatches = SEARCHABLE.filter((entry) => entry.connector.sources.length > 0 && matchesText(entry));
      const sourceCounts: Record<string, number> = {};
      const categoryCounts: Record<string, number> = {};
      for (const { connector } of textMatches) {
        if (matchesCategory(connector)) for (const source of connector.sources) sourceCounts[source] = (sourceCounts[source] ?? 0) + 1;
        if (matchesSource(connector)) for (const category of connector.categories) categoryCounts[category] = (categoryCounts[category] ?? 0) + 1;
      }

      const filtered = textMatches.map(({ connector }) => connector).filter((connector) => matchesSource(connector) && matchesCategory(connector));
      // Connected first, then the ones we wrote a description for, then alphabetically: a catalogue whose first
      // screen is fifteen hundred bare names sorted by accident is a catalogue nobody finds anything in.
      const ranked = [...filtered].sort((a, b) => {
        const score = (connector: ConnectorDefinition) => (isConnected(connector) ? 0 : connector.featured ? 1 : connector.description ? 2 : 3);
        return score(a) - score(b) || a.name.localeCompare(b.name);
      });

      const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
      const cursor = Math.max(query.cursor ?? 0, 0);
      const page = ranked.slice(cursor, cursor + limit);
      return {
        items: page.map((connector) => ({ ...connector, methods: methodsFor(connector, query.source), connected: isConnected(connector) })),
        total: ranked.length,
        nextCursor: cursor + limit < ranked.length ? cursor + limit : null,
        sourceCounts,
        categoryCounts,
      };
    },
  };
}

export type ConnectorsService = ReturnType<typeof createConnectorsService>;
