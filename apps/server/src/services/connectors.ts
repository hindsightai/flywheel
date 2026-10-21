import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { toolConnections, type Database } from "@hindsight-os/db";
import { connectorIdentity, type ConnectorCategory, type ConnectorDefinition, type ConnectorPage, type ConnectorSource } from "@hindsight-os/shared";

/**
 * The connector catalogue, read once at start-up and never written.
 *
 * It is a file rather than a table because it is not this company's data: every company sees the same fifteen
 * hundred services, and the only per-company fact is which of them are already connected. Putting it in Postgres
 * would mean a migration every time a provider adds an app.
 */
const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;

/** Lower-cased once at load, so a keystroke in the search box is a substring test and not fifteen hundred `toLowerCase` calls. */
const SEARCHABLE = ALL.map((connector) => ({ connector, haystack: `${connector.name} ${connector.slug} ${connector.description}`.toLowerCase() }));

export interface ConnectorQuery {
  q?: string | undefined;
  source?: ConnectorSource | undefined;
  category?: ConnectorCategory | undefined;
  cursor?: number | undefined;
  limit?: number | undefined;
}

export function createConnectorsService(deps: { db: Database }) {
  return {
    /**
     * One page of the catalogue, with the counts the filter chips carry.
     *
     * The counts are computed over everything the *other* filters leave, not over the page: an operator wants to
     * know how many Composio connectors match "mail", which is a different number from how many are on screen.
     */
    async list(companyId: string, query: ConnectorQuery): Promise<ConnectorPage> {
      const connectedRows = await deps.db
        .select({ name: toolConnections.name, applicationId: toolConnections.applicationId })
        .from(toolConnections)
        .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true)));
      const connected = new Set(connectedRows.map((row) => connectorIdentity(row.name)));

      const needle = query.q?.trim().toLowerCase() ?? "";
      const matchesText = (entry: (typeof SEARCHABLE)[number]) => needle.length === 0 || entry.haystack.includes(needle);
      const matchesSource = (connector: ConnectorDefinition) => !query.source || connector.sources.includes(query.source);
      const matchesCategory = (connector: ConnectorDefinition) => !query.category || connector.categories.includes(query.category);

      const textMatches = SEARCHABLE.filter(matchesText);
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
        const score = (connector: ConnectorDefinition) => (connected.has(connector.identity) ? 0 : connector.featured ? 1 : connector.description ? 2 : 3);
        return score(a) - score(b) || a.name.localeCompare(b.name);
      });

      const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
      const cursor = Math.max(query.cursor ?? 0, 0);
      const page = ranked.slice(cursor, cursor + limit);
      return {
        items: page.map((connector) => ({ ...connector, connected: connected.has(connector.identity) })),
        total: ranked.length,
        nextCursor: cursor + limit < ranked.length ? cursor + limit : null,
        sourceCounts,
        categoryCounts,
      };
    },
  };
}

export type ConnectorsService = ReturnType<typeof createConnectorsService>;
