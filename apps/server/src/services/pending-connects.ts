import type { AccessRequestService } from "./access-requests";
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, lt } from "drizzle-orm";
import { newId, pendingConnects, type Executor } from "@hindsight-os/db";
import type { ConnectAggregator, ConnectorConnectResult, ConnectorDefinition, PendingConnect, PendingConnectCreate } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { ConnectTasksService } from "./connect-tasks";
import type { ConnectorConnectService } from "./connector-connect";

/** A pending connect lives one hour. */
export const PENDING_CONNECT_TTL_MS = 60 * 60 * 1000;

const BY_IDENTITY = new Map((catalogue as { connectors: ConnectorDefinition[] }).connectors.map((entry) => [entry.identity, entry]));

type Row = typeof pendingConnects.$inferSelect;

export interface PendingConnectsServiceDeps {
  db: Executor;
  log: Pick<Logger, "info" | "warn">;
  connectorConnect: Pick<ConnectorConnectService, "connect" | "status">;
  connectTasks: Pick<ConnectTasksService, "connectedWithin">;
  accessRequests?: Pick<AccessRequestService, "beginConnector" | "checkConnectorAction" | "checkConnector">;
}

/**
 * A connect through an aggregator that the organization does not hold yet.
 *
 * The row carries the tool and the page to return to while the person sets up the aggregator. The aggregator's
 * page does not send the browser back, so the tab that started the connect reads the row until the tool connects.
 */
export function createPendingConnectsService(deps: PendingConnectsServiceDeps) {
  const { db } = deps;
  /** Deletes every row that is 1 hour old. Every read of the table runs it first. */
  const expire = () => db.delete(pendingConnects).where(lt(pendingConnects.createdAt, new Date(Date.now() - PENDING_CONNECT_TTL_MS)));

  async function rowOf(companyId: string, id: string): Promise<Row> {
    await expire();
    const [row] = await db.select().from(pendingConnects).where(and(eq(pendingConnects.id, id), eq(pendingConnects.companyId, companyId)));
    if (!row) throw new NotFoundError("No connect is waiting", { id });
    return row;
  }

  const remove = (id: string) => db.delete(pendingConnects).where(eq(pendingConnects.id, id));
  const closeTasks = (row: Row) => deps.connectTasks.connectedWithin(db, row.companyId, row.identity, { kind: "user", id: row.userId }, "organization");
  const toPending = (row: Row, status: PendingConnect["status"]): PendingConnect => ({ id: row.id, provider: row.provider as ConnectAggregator, identity: row.identity, returnPath: row.returnPath, status });

  return {
    async create(companyId: string, userId: string, input: PendingConnectCreate): Promise<PendingConnect> {
      await expire();
      const entry = BY_IDENTITY.get(input.identity);
      if (!entry?.toolkits[input.provider]) throw new ValidationError("That tool is not offered through this aggregator", { field: "identity" });
      if (input.accessRequest) await deps.accessRequests?.checkConnectorAction(companyId, userId, input.accessRequest, input.identity, input.provider);
      const [row] = await db.insert(pendingConnects).values({ id: newId(), companyId, userId, provider: input.provider,
        identity: input.identity, returnPath: input.returnPath, accessRequest: input.accessRequest ?? null }).returning();
      return toPending(row!, "not_connected");
    },

    /** The aggregator's own sign-in started. The callback finds the row by this state. */
    async attachState(companyId: string, id: string, state: string): Promise<void> {
      await expire();
      const updated = await db.update(pendingConnects).set({ oauthState: state }).where(and(eq(pendingConnects.id, id), eq(pendingConnects.companyId, companyId))).returning({ id: pendingConnects.id });
      if (updated.length === 0) throw new NotFoundError("No connect is waiting", { id });
    },

    async findByState(state: string): Promise<Row | null> {
      await expire();
      const [row] = await db.select().from(pendingConnects).where(eq(pendingConnects.oauthState, state));
      return row ?? null;
    },

    /**
     * Connects the tool now that the aggregator is set up. A connected tool closes its connect tasks and the row
     * goes. A sign-in still owed keeps the row. Any other answer, or an error, deletes it.
     *
     * Only the person who made the connect finishes it. For any other person the connect is not found.
     */
    async finish(companyId: string, id: string, userId: string): Promise<ConnectorConnectResult> {
      const row = await rowOf(companyId, id);
      if (row.userId !== userId) throw new NotFoundError("No connect is waiting", { id });
      let result: ConnectorConnectResult;
      try {
        result = row.accessRequest && deps.accessRequests
          ? await deps.accessRequests.beginConnector(companyId, userId, row.accessRequest, row.identity, row.provider as ConnectAggregator)
          : await deps.connectorConnect.connect(companyId, row.userId, row.identity, row.provider as ConnectAggregator);
      } catch (error) {
        await remove(row.id);
        throw error;
      }
      if (result.status === "connected" && !row.accessRequest) await closeTasks(row);
      if (result.status !== "authorization_required") await remove(row.id);
      deps.log.info("pending connect finished", { companyId, id: row.id, provider: row.provider, identity: row.identity, status: result.status });
      return result;
    },

    /**
     * The row and the tool's status now. On `connected` the tasks close and the row goes.
     *
     * A row exists because the organization has no account on the aggregator yet. While that holds, the status
     * read refuses with a conflict, and the tool is not connected.
     */
    async read(companyId: string, id: string, userId?: string): Promise<PendingConnect> {
      const row = await rowOf(companyId, id);
      if (row.accessRequest && deps.accessRequests) {
        if (userId !== row.userId) throw new NotFoundError("No connect is waiting", { id });
        const ready = await deps.accessRequests.checkConnector(companyId, row.userId, row.accessRequest, row.identity, row.provider as ConnectAggregator);
        if (ready) await remove(row.id);
        return toPending(row, ready ? "connected" : "not_connected");
      }
      let result: ConnectorConnectResult;
      try {
        result = await deps.connectorConnect.status(companyId, row.userId, row.identity, row.provider as ConnectAggregator);
      } catch (error) {
        if (error instanceof ConflictError) return toPending(row, "not_connected");
        throw error;
      }
      if (result.status === "connected") {
        await closeTasks(row);
        await remove(row.id);
      }
      return toPending(row, result.status);
    },
  };
}

export type PendingConnectsService = ReturnType<typeof createPendingConnectsService>;
