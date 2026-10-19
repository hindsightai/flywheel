import { EventEmitter } from "node:events";
import type { RunEvent } from "@hindsight-os/shared";

/** In-process fan-out for SSE subscribers: one emitter, one channel per run id (and `company:<id>` for the live list). */
export class RunEventBus {
  private readonly emitter = new EventEmitter({ captureRejections: false });
  constructor() {
    this.emitter.setMaxListeners(10_000);
  }
  publish(runId: string, companyId: string, event: RunEvent): void {
    this.emitter.emit(runId, event);
    this.emitter.emit(`company:${companyId}`, event);
  }
  subscribe(channel: string, listener: (event: RunEvent) => void): () => void {
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }
  listenerCount(channel: string): number {
    return this.emitter.listenerCount(channel);
  }
}
