import { EventEmitter } from "node:events";
import { and, eq, sql } from "drizzle-orm";
import { runEvents, type Executor } from "@hindsightai/db";
import { RunEvent } from "@hindsightai/shared";
import type postgres from "postgres";
import type { Logger } from "../log";
import { toRunEvent } from "../repos/run-events";

const channel = "flywheel_run_events";
interface Transport { db: Executor; sql: postgres.Sql; log: Logger }

/** A writer in another process sends only a row reference. Even a large model response stays in Postgres. */
export class RunEventBus {
  private readonly emitter = new EventEmitter({ captureRejections: false });
  private listener: Promise<{ unlisten: () => Promise<void> }> | undefined;
  private delivery = Promise.resolve();

  constructor(private readonly transport?: Transport) {
    this.emitter.setMaxListeners(10_000);
  }

  private emit(companyId: string, event: RunEvent): void {
    this.emitter.emit(event.runId, event);
    this.emitter.emit(`company:${companyId}`, event);
  }

  async publish(runId: string, companyId: string, event: RunEvent, tx?: Executor): Promise<void> {
    if (!this.transport) {
      this.emit(companyId, event);
      return;
    }
    // Sequence zero frames are small transient hints (queued status or log-byte counts), not replayable events.
    const notice = event.seq === 0 ? { runId, companyId, transient: event } : { runId, companyId, id: event.id };
    await (tx ?? this.transport.db).execute(sql`select pg_notify(${channel}, ${JSON.stringify(notice)})`);
  }

  async listen(): Promise<void> {
    const transport = this.transport;
    if (!transport) return;
    this.listener ??= transport.sql.listen(channel, (payload) => {
      this.delivery = this.delivery.then(async () => {
        const notice = JSON.parse(payload) as { companyId: string; runId: string; id?: string; transient?: RunEvent };
        if (!this.listenerCount(notice.runId) && !this.listenerCount(`company:${notice.companyId}`)) return;
        if (notice.transient) {
          const event = RunEvent.parse(notice.transient);
          if (event.seq === 0 && event.runId === notice.runId) this.emit(notice.companyId, event);
        } else if (notice.id) {
          const [row] = await transport.db.select().from(runEvents).where(and(eq(runEvents.id, notice.id), eq(runEvents.runId, notice.runId), eq(runEvents.companyId, notice.companyId)));
          if (row) this.emit(row.companyId, toRunEvent(row));
        }
      }).catch((err: unknown) => transport.log.warn("run event notification failed", { error: String(err) }));
    });
    try {
      await this.listener;
    } catch (error) {
      this.listener = undefined;
      throw error;
    }
  }

  async stop(): Promise<void> {
    const listener = this.listener;
    this.listener = undefined;
    await (await listener)?.unlisten();
    await this.delivery;
  }

  subscribe(name: string, listener: (event: RunEvent) => void): () => void {
    this.emitter.on(name, listener);
    return () => this.emitter.off(name, listener);
  }
  listenerCount(name: string): number {
    return this.emitter.listenerCount(name);
  }
}
