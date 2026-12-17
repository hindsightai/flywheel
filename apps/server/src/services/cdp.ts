/**
 * The Chrome DevTools Protocol, as little of it as a browser session needs: one socket, flat sessions, commands
 * answered by id, events by name. Node 22's global WebSocket, so nothing is added to the install.
 */
export interface CdpEvent {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string | undefined;
}
export interface CdpConnection {
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  on(method: string, handler: (event: CdpEvent) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}
export type CdpConnect = (wsUrl: string) => Promise<CdpConnection>;

export class CdpError extends Error {
  constructor(public readonly method: string, message: string) {
    super(`${method}: ${message}`);
  }
}

export const connectCdp: CdpConnect = async (wsUrl) => {
  const socket = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("The browser's debugging socket did not open within thirty seconds"));
      socket.close();
    }, 30_000);
    socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("The browser's debugging socket could not be opened")); }, { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string }>();
  const handlers = new Map<string, Set<(event: CdpEvent) => void>>();
  const closers = new Set<() => void>();
  socket.addEventListener("message", (event) => {
    let message: { id?: number; result?: unknown; error?: { message?: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (typeof message.id === "number") {
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      if (message.error) waiting.reject(new CdpError(waiting.method, message.error.message ?? "failed"));
      else waiting.resolve(message.result ?? {});
      return;
    }
    if (message.method) for (const handler of handlers.get(message.method) ?? []) handler({ method: message.method, params: message.params ?? {}, sessionId: message.sessionId });
  });
  socket.addEventListener("close", () => {
    for (const waiting of pending.values()) waiting.reject(new CdpError(waiting.method, "the browser went away"));
    pending.clear();
    for (const handler of closers) handler();
  });
  return {
    send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
      return new Promise<T>((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(new CdpError(method, "the browser went away"));
        const id = nextId++;
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, method });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        setTimeout(() => {
          if (pending.delete(id)) reject(new CdpError(method, "did not answer in time"));
        }, 30_000).unref?.();
      });
    },
    on(method, handler) {
      if (!handlers.has(method)) handlers.set(method, new Set());
      handlers.get(method)!.add(handler);
      return () => handlers.get(method)?.delete(handler);
    },
    onClose(handler) {
      closers.add(handler);
      return () => closers.delete(handler);
    },
    close() {
      socket.close();
    },
  };
};
