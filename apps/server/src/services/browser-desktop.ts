import type { BrowserInputEvent } from "@hindsight-os/shared";
import type { RelayFetch } from "./browser-launcher";
import type { ScreencastFrame } from "./browser-local";

/**
 * The full browser view (D8), as the control plane reads it from the relay in the full image: a stream of JPEG
 * parts of the whole virtual display at `GET /sessions/:id/desktop/frames`, and the person's input replayed on
 * it at `POST /sessions/:id/desktop/input`. Both ride the relay's bearer token. What comes out is the same
 * `ScreencastFrame` the page view produces, so the SSE route and the tab draw it without knowing which view it
 * is; the frame's own size is read from its header, because that is what the tab scales its input by.
 */
export interface DesktopRelay {
  relayUrl: string;
  sessionId: string;
  token: string;
  fetchImpl?: RelayFetch | undefined;
}

/** Width and height from a JPEG's frame header (any SOF marker), or null for bytes that do not have one. */
export function jpegSize(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) return null;
    const marker = buf[pos + 1]!;
    // A fill byte, a restart marker or TEM carries no length; a scan or the end means the headers are over.
    if (marker === 0xff) {
      pos += 1;
      continue;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      pos += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (pos + 9 > buf.length) return null;
      return { height: (buf[pos + 5]! << 8) | buf[pos + 6]!, width: (buf[pos + 7]! << 8) | buf[pos + 8]! };
    }
    pos += 2 + ((buf[pos + 2]! << 8) | buf[pos + 3]!);
  }
  return null;
}

/**
 * Splits a `multipart/x-mixed-replace` body into its parts' bodies. A part with a `content-length` is cut by
 * it, which is what the relay sends; one without is cut at the next delimiter. A closing delimiter ends it.
 */
export function createMultipartReader(boundary: string, onPart: (body: Buffer) => void): (chunk: Uint8Array) => void {
  const delimiter = Buffer.from(`--${boundary}`);
  const headersEnd = Buffer.from("\r\n\r\n");
  let buf = Buffer.alloc(0);
  let closed = false;
  return (chunk) => {
    if (closed) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    for (;;) {
      const start = buf.indexOf(delimiter);
      if (start === -1) return;
      const afterDelimiter = start + delimiter.length;
      if (buf.length < afterDelimiter + 2) return;
      if (buf[afterDelimiter] === 0x2d && buf[afterDelimiter + 1] === 0x2d) {
        closed = true;
        return;
      }
      const headerEnd = buf.indexOf(headersEnd, afterDelimiter);
      if (headerEnd === -1) return;
      const headers = buf.subarray(afterDelimiter, headerEnd).toString("latin1");
      const declared = /content-length:\s*(\d+)/i.exec(headers);
      const bodyStart = headerEnd + headersEnd.length;
      let bodyEnd: number;
      let next: number;
      if (declared) {
        bodyEnd = bodyStart + Number(declared[1]);
        if (buf.length < bodyEnd) return;
        next = bodyEnd;
      } else {
        const following = buf.indexOf(delimiter, bodyStart);
        if (following === -1) return;
        // The CRLF before a delimiter belongs to the delimiter, not the part.
        bodyEnd = following >= 2 && buf[following - 2] === 0x0d && buf[following - 1] === 0x0a ? following - 2 : following;
        next = following;
      }
      onPart(buf.subarray(bodyStart, bodyEnd));
      buf = buf.subarray(next);
    }
  };
}

const request = (relay: DesktopRelay): RelayFetch => relay.fetchImpl ?? ((target, init) => fetch(target, init));
const route = (relay: DesktopRelay, what: "frames" | "input") => `${relay.relayUrl.replace(/\/+$/, "")}/sessions/${encodeURIComponent(relay.sessionId)}/desktop/${what}`;
/** The relay's refusal as a sentence, with the token it might have echoed taken out. */
const refused = async (relay: DesktopRelay, doing: string, res: Response): Promise<Error> => {
  const body = await res.text().catch(() => "");
  // Splitting on an empty token would put the placeholder between every character.
  const shown = (relay.token ? body.split(relay.token).join("[relay token]") : body).slice(0, 200);
  return new Error(`The browser relay answered ${res.status} to ${doing}${shown ? `: ${shown}` : ""}`);
};

/**
 * Frames of the whole display for as long as the subscriber stays. Resolves once the relay has answered the
 * stream's headers, so a relay that refuses (a page-mode relay's 409, a session that is gone) is an error to
 * the caller rather than a view that never draws; the frames then arrive in the background until the returned
 * function is called, which ends the request and, at the relay, the ffmpeg behind it. `onEnd` is told once
 * the frames have stopped for any reason, the unsubscribe included.
 */
export async function watchDesktop(relay: DesktopRelay, onFrame: (frame: ScreencastFrame) => void, onEnd?: () => void): Promise<() => void> {
  const controller = new AbortController();
  const res = await request(relay)(route(relay, "frames"), { method: "GET", headers: { authorization: `Bearer ${relay.token}` }, signal: controller.signal });
  if (!res.ok || !res.body) throw await refused(relay, "the full browser view", res);
  const boundary = /boundary=("?)([^";]+)\1/i.exec(res.headers.get("content-type") ?? "")?.[2];
  if (!boundary) {
    controller.abort();
    throw new Error("The browser relay's desktop stream named no part boundary");
  }
  const read = createMultipartReader(boundary, (part) => {
    const size = jpegSize(part);
    if (size) onFrame({ data: part.toString("base64"), ...size });
  });
  const body = res.body;
  void (async () => {
    const reader = body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) read(value);
      }
    } catch {
      // Unsubscribed, the relay went, or a frame's handler threw: either way the frames stop, and the tab's
      // reconnect asks again.
    } finally {
      // The relay's ffmpeg runs for as long as this request stays open, and a loop that left by a throw has
      // not closed it; aborting here is what ends it, and is nothing new after an unsubscribe.
      controller.abort();
      onEnd?.();
    }
  })();
  return () => controller.abort();
}

/**
 * One desktop stream per session however many tabs watch it, the way the page view is one `Page.startScreencast`
 * behind a set of watchers: the first opens the relay's stream, the ones after share it, and the last to leave
 * ends it. A session therefore has one ffmpeg grabbing its display, not one per tab that happens to be open on it.
 */
export interface DesktopStreams {
  watch(relay: DesktopRelay, onFrame: (frame: ScreencastFrame) => void): Promise<() => void>;
}

type FrameSink = (frame: ScreencastFrame) => void;
interface SharedStream {
  watchers: Set<FrameSink>;
  last?: ScreencastFrame;
  opened: Promise<() => void>;
}

export function createDesktopStreams(open: typeof watchDesktop = watchDesktop): DesktopStreams {
  const streams = new Map<string, SharedStream>();
  // A relay's session is one display; two of this control plane's sessions never share one.
  const keyOf = (relay: DesktopRelay) => `${relay.relayUrl}\n${relay.sessionId}`;
  // Only the stream that was put there is taken out: a later one under the same key is somebody else's.
  const forget = (key: string, stream: SharedStream) => {
    if (streams.get(key) === stream) streams.delete(key);
  };
  return {
    async watch(relay, onFrame) {
      const key = keyOf(relay);
      let stream = streams.get(key);
      if (!stream) {
        const watchers = new Set<FrameSink>();
        const fresh: SharedStream = {
          watchers,
          opened: open(
            relay,
            (frame) => {
              fresh.last = frame;
              for (const watcher of watchers) watcher(frame);
            },
            // Ended at the relay's side (ffmpeg died, the session was deleted) or by the last watcher: either
            // way the next watcher opens a stream of their own rather than joining one that sends nothing.
            () => forget(key, fresh),
          ),
        };
        fresh.opened.catch(() => forget(key, fresh));
        streams.set(key, fresh);
        stream = fresh;
      }
      const held = stream;
      held.watchers.add(onFrame);
      if (held.last) onFrame(held.last);
      try {
        await held.opened;
      } catch (err) {
        held.watchers.delete(onFrame);
        throw err;
      }
      let left = false;
      return () => {
        if (left) return;
        left = true;
        held.watchers.delete(onFrame);
        if (held.watchers.size > 0) return;
        forget(key, held);
        void held.opened.then((stop) => stop(), () => undefined);
      };
    },
  };
}

/** The person's mouse and keyboard, replayed on the display by the relay in the order given. */
export async function sendDesktopInput(relay: DesktopRelay, events: BrowserInputEvent[]): Promise<void> {
  const res = await request(relay)(route(relay, "input"), { method: "POST", headers: { authorization: `Bearer ${relay.token}`, "content-type": "application/json" }, body: JSON.stringify({ events }) });
  if (!res.ok) throw await refused(relay, "the full browser view's input", res);
}
