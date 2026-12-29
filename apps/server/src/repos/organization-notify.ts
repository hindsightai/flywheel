import { sql } from "drizzle-orm";
import type { Executor } from "@hindsightai/db";

/** The Postgres channel that carries the organization's live events from the writers to the stream. */
export const ORGANIZATION_EVENTS_CHANNEL = "flywheel_organization_events";

/**
 * Which row changed. The listener reads the row and writes the event.
 *
 * - `activity`: a task activity row. Task changes, comments and requests write one.
 * - `work_product`: a work product activity row. A stage change writes one.
 * - `run`: a run that started or stopped. `status` is the status it moved to.
 */
export type OrganizationNotice =
  | { source: "revision"; id: string; companyId: string }
  | { source: "hire"; id: string; companyId: string }
  | { source: "activity"; id: string; companyId: string }
  | { source: "work_product"; id: string; companyId: string }
  | { source: "run"; id: string; companyId: string; status: string };

/**
 * Tells the live stream that a row changed, on the writer's own transaction.
 *
 * Postgres delivers a NOTIFY only when its transaction commits, and drops it on a rollback. So the stream
 * never tells a page about a change the page cannot read yet, or about a change that never happened.
 */
export async function notifyOrganization(db: Executor, notice: OrganizationNotice): Promise<void> {
  await db.execute(sql`select pg_notify(${ORGANIZATION_EVENTS_CHANNEL}, ${JSON.stringify(notice)})`);
}

export function parseNotice(payload: string): OrganizationNotice | null {
  try {
    const value = JSON.parse(payload) as Partial<OrganizationNotice>;
    if (typeof value.id !== "string" || typeof value.companyId !== "string") return null;
    if (value.source === "revision" || value.source === "hire" || value.source === "activity" || value.source === "work_product") return { source: value.source, id: value.id, companyId: value.companyId };
    if (value.source === "run" && typeof (value as { status?: unknown }).status === "string") return { source: "run", id: value.id, companyId: value.companyId, status: (value as { status: string }).status };
    return null;
  } catch {
    return null;
  }
}
