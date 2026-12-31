import { companySecretBindings, toolApplications, toolConnections, type Database } from "@hindsightai/db";
import { and, eq, sql } from "drizzle-orm";
import { matchesElevenLabs } from "./elevenlabs";
import type { Logger } from "../log";
import { listConnectionsWithPendingToolCalls } from "../repos/interactions";
import { listConnectionsWithoutAnnotations } from "../repos/tool-catalog-entries";
import type { RuleService } from "./rules";
import type { ToolConnectionsService } from "./tool-connections";

/** The most time one start spends on all its work. A refresh still going at the cap is left, and the phase stops. */
export const CATALOG_START_CAP_MS = 5 * 60_000;
/** The most time one refresh may take. The session open has its own 20 second deadline under this one. */
const REFRESH_CAP_MS = 60_000;

export interface CatalogStartResult {
  /** The connections whose catalog the start read again. */
  refreshed: number;
  /** The refreshes that failed or ran past the cap. Each one is logged. */
  failed: number;
  /** The waiting calls that the start let go. */
  released: number;
}

/**
 * Task A7 of the tool permissions plan. An old version stored each catalog row with a label set by hand or derived
 * from old lists, and with no annotations. Once per process, the start:
 *
 * 1. Refreshes each enabled connection that has a row with no annotations. A refresh writes `{}` for a tool that
 *    has none, so the next start opens no session to that connection. A browser connection is left to the
 *    `browser-catalogs` phase, which refreshes it on each start.
 * 2. Reads each pending held tool call again through `holdNowWithin`, with every check of the call. It lets go a
 *    call when the tool's setting allows it now, from a row or from the default. A person who connects a tool wants
 *    it to run. A call that a setting, a rule or a rate limit still holds keeps waiting. A second start finds no
 *    call to let go, because each call it let go is no longer pending.
 *
 * A refresh that fails is logged with the connection's name, and the start goes on. A connection that fails is
 * tried again at the next start only. The caller runs it in the background, so it never blocks boot.
 */
export function createToolCatalogStart(deps: {
  db: Database;
  log: Logger;
  toolConnections: Pick<ToolConnectionsService, "refreshCatalog" | "healthCheck">;
  heldCalls: Pick<RuleService, "releaseCallsAtStartWithin" | "releaseCallsOfToolAfterStart">;
  isBrowserConnection: (row: { config: Record<string, unknown> }) => boolean;
}) {
  const { db, log } = deps;

  /** One refresh, with a cap. A refresh past the cap counts as failed, and the start does not wait for it. */
  async function refreshWithCap(companyId: string, connectionId: string, connectionName: string): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const cap = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The refresh ran past ${REFRESH_CAP_MS / 1000} seconds.`)), REFRESH_CAP_MS);
      timer.unref();
    });
    try {
      await Promise.race([deps.toolConnections.refreshCatalog(companyId, connectionId), cap]);
      return true;
    } catch (error) {
      log.warn(`the start refresh of the tool catalog of ${connectionName} failed`, { companyId, connectionId, connectionName, message: error instanceof Error ? error.message : String(error) });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async run(opts: { capMs?: number } = {}): Promise<CatalogStartResult> {
      const deadline = Date.now() + (opts.capMs ?? CATALOG_START_CAP_MS);
      const result: CatalogStartResult = { refreshed: 0, failed: 0, released: 0 };

      const legacyAccounts = await db.select({ row: toolConnections, applicationKey: toolApplications.key }).from(toolConnections)
        .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
        .innerJoin(companySecretBindings, and(eq(companySecretBindings.companyId, toolConnections.companyId),
          eq(companySecretBindings.targetType, "tool_connection"), eq(companySecretBindings.targetId, toolConnections.id),
          eq(companySecretBindings.configPath, "headers.xi-api-key")))
        .where(and(eq(toolApplications.key, "elevenlabs"), sql`${toolConnections.config}->'elevenLabsAccountCheck' IS NULL`));
      for (const {row, applicationKey} of legacyAccounts) {
        if (Date.now() > deadline) return result;
        if (!matchesElevenLabs(applicationKey, row)) continue;
        if (await refreshWithCap(row.companyId, row.id, row.name)) {
          result.refreshed += 1;
          try { await deps.toolConnections.healthCheck(row.companyId, row.id); }
          catch { log.warn("ElevenLabs account check failed at startup", { companyId: row.companyId, connectionId: row.id }); }
        } else result.failed += 1;
      }

      for (const row of await listConnectionsWithoutAnnotations(db)) {
        if (Date.now() > deadline) {
          log.warn("the start refresh of tool catalogs stopped at its time cap", { refreshed: result.refreshed, failed: result.failed });
          return result;
        }
        if (deps.isBrowserConnection(row)) continue;
        if (await refreshWithCap(row.companyId, row.id, row.name)) result.refreshed += 1;
        else result.failed += 1;
      }

      for (const { companyId, connectionId } of await listConnectionsWithPendingToolCalls(db)) {
        if (Date.now() > deadline) {
          log.warn("the start read of waiting tool calls stopped at its time cap", { released: result.released });
          return result;
        }
        try {
          const release = await db.transaction((tx) => deps.heldCalls.releaseCallsAtStartWithin(tx, companyId, connectionId));
          // `releaseAfter` logs and marks each request that it could not let go. The count is of the calls it tried to let go.
          await deps.heldCalls.releaseCallsOfToolAfterStart(companyId, release);
          result.released += release.approve.length;
        } catch (error) {
          log.warn("the start read of waiting tool calls failed", { companyId, connectionId, message: error instanceof Error ? error.message : String(error) });
        }
      }

      if (result.refreshed + result.failed + result.released > 0) log.info("the start read the tool catalogs and the waiting calls again", { ...result });
      return result;
    },
  };
}
