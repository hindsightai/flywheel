import { connect } from "node:net";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { BrowserInputEvent } from "@hindsightai/shared";
import type { Logger } from "../log";
import type { BrowserService } from "../services/browsers";

/** `/api/v1/companies/{companyId}/tasks/{taskId}/browsers/{browserId}/live` */
const LIVE = /^\/api\/v1\/companies\/([0-9a-f-]{36})\/tasks\/([0-9a-f-]{36})\/browsers\/([0-9a-f-]{36})\/live$/;
/** The socket noVNC opens from the page a person has in a tab. */
const WINDOW_SOCKET = /^\/api\/v1\/companies\/([0-9a-f-]{36})\/tasks\/([0-9a-f-]{36})\/browsers\/([0-9a-f-]{36})\/window\/websockify$/;

/** The most input a single message may carry. The tab batches a burst of keys; it never sends a thousand. */
const MAX_EVENTS = 200;

export interface BrowserLiveDeps {
  browsers: Pick<BrowserService, "acceptTicket" | "watch" | "input" | "presence" | "windowRelay">;
  log: Logger;
}

/**
 * The live browser, over one socket.
 *
 * Frames go down as bytes and the person's mouse and keys come back up the same connection. What this replaces
 * is why it exists: the view used to be base64 JPEG wrapped in JSON wrapped in server-sent events, with input
 * going the other way as an HTTP request for every batch of keys. That is a third more bytes than the picture,
 * a JSON parse of every frame on the tab's main thread, and a round trip for each keystroke. It lagged wherever
 * the browser ran, and two requests in flight at once replayed a typed email out of order.
 *
 * A socket fixes all three: bytes, one parse-free message per frame, and an ordered stream for input.
 *
 * A frame is four bytes of size and then the JPEG: `uint16` width, `uint16` height, big-endian. Input is JSON
 * text, an array of events. Nothing else is said in either direction.
 */
export function createBrowserLive(deps: BrowserLiveDeps) {
  const sockets = new WebSocketServer({ noServer: true });

  /** True when this request was ours to take; false leaves it for whatever else is listening. */
  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://localhost");
    const toWindow = WINDOW_SOCKET.exec(url.pathname);
    if (toWindow) {
      const [, companyId, taskId, browserId] = toWindow as unknown as [string, string, string, string];
      // The page's own socket carries the cookie the first request left, not the query string.
      const cookie = /(?:^|;\s*)flywheel_window=([^;]+)/.exec(request.headers.cookie ?? "")?.[1] ?? "";
      const ticket = url.searchParams.get("ticket") ?? cookie;
      if (!deps.browsers.acceptTicket(ticket, { companyId, taskId, browserId })) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return true;
      }
      void pipeToRelay({ companyId, taskId, browserId }, request, socket, head);
      return true;
    }
    const match = LIVE.exec(url.pathname);
    if (!match) return false;
    const [, companyId, taskId, browserId] = match as unknown as [string, string, string, string];
    const ticket = url.searchParams.get("ticket") ?? "";
    if (!deps.browsers.acceptTicket(ticket, { companyId, taskId, browserId })) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return true;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => void serve(ws, { companyId, taskId, browserId }));
    return true;
  }

  async function serve(ws: WebSocket, of: { companyId: string; taskId: string; browserId: string }): Promise<void> {
    let stop: (() => void) | null = null;
    try {
      stop = await deps.browsers.watch(of.companyId, of.taskId, of.browserId, (frame) => {
        if (ws.readyState !== ws.OPEN) return;
        const picture = Buffer.from(frame.data, "base64");
        const message = Buffer.allocUnsafe(4 + picture.length);
        message.writeUInt16BE(Math.min(frame.width, 65535), 0);
        message.writeUInt16BE(Math.min(frame.height, 65535), 2);
        picture.copy(message, 4);
        // Dropped rather than queued: a socket that cannot keep up is better behind by a frame than by a second.
        if (ws.bufferedAmount > 4_000_000) return;
        ws.send(message);
      });
    } catch (err) {
      ws.close(1011, err instanceof Error ? err.message.slice(0, 120) : "this browser could not be watched");
      return;
    }

    ws.on("message", (raw) => {
      let events: BrowserInputEvent[];
      try {
        events = BrowserInputEvent.array().max(MAX_EVENTS).parse(JSON.parse(String(raw)));
      } catch {
        return; // A message this socket does not speak is dropped; the next one is whole.
      }
      // In order, because they arrive in order and each is awaited before the next one is read.
      void deps.browsers.input(of.companyId, of.taskId, of.browserId, events).catch((err: unknown) => {
        deps.log.warn("a browser did not take the person's input", { browserId: of.browserId, message: err instanceof Error ? err.message : String(err) });
      });
    });

    // The tab is open and somebody is looking, which is what keeps an idle browser from closing under them.
    void deps.browsers.presence(of.companyId, of.taskId, of.browserId).catch(() => undefined);
    const presence = setInterval(() => void deps.browsers.presence(of.companyId, of.taskId, of.browserId).catch(() => undefined), 60_000);
    ws.on("close", () => {
      clearInterval(presence);
      stop?.();
    });
  }

  /**
   * The socket noVNC opens, carried to the relay.
   *
   * The person's tab talks only to this server. The relay's address and its token stay here, and what goes out
   * is one ordinary socket to the container that holds the browser.
   */
  async function pipeToRelay(of: { companyId: string; taskId: string; browserId: string }, request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const relay = await deps.browsers.windowRelay(of.companyId, of.taskId, of.browserId, true).catch(() => null);
    if (!relay) {
      socket.write("HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const target = new URL(`${relay.relayUrl}/sessions/${encodeURIComponent(relay.sessionId)}/window/websockify`);
    const upstream = connect({ host: target.hostname, port: Number(target.port || (target.protocol === "https:" ? 443 : 80)) });
    const lines = [`GET ${target.pathname} HTTP/1.1`, `Host: ${target.host}`, `Authorization: Bearer ${relay.token}`];
    for (let i = 0; i < request.rawHeaders.length; i += 2) {
      const name = request.rawHeaders[i]!.toLowerCase();
      if (name === "host" || name === "authorization") continue;
      lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
    }
    upstream.once("connect", () => {
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  }

  return { upgrade, close: () => sockets.close() };
}
