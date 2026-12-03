"use client";

import { useEffect, useRef, useState, type CSSProperties, type ClipboardEvent as ReactClipboardEvent, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type WheelEvent as ReactWheelEvent } from "react";
import { useTranslations } from "next-intl";
import type { BrowserInputEvent } from "@hindsight-os/shared";

const FLUSH_MS = 16;
const MOVE_MIN_MS = 33;
/** CDP's modifier bits. */
const modifiersOf = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
const BUTTONS = ["left", "middle", "right"] as const;
/** Keys that only ever make a character; the character itself is what gets sent. */
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Dead", "Process", "Unidentified"]);

/** `/api/v1/…/live?ticket=…` as the socket the tab opens: the same host, and wss wherever the page is https. */
export function socketUrlOf(path: string, location: { protocol: string; host: string }): string {
  if (/^wss?:\/\//i.test(path)) return path;
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
}

/**
 * The live view of a browser this instance runs, over one socket.
 *
 * Frames arrive as bytes and are drawn on a canvas; the person's pointer and keys go back up the same socket.
 * Coordinates are scaled from the drawn size to the page's own, so a click lands where it was aimed at any zoom.
 *
 * It is a socket rather than a stream of events and a series of requests because of what that cost. A frame as
 * base64 inside JSON is a third larger than the picture and is parsed on the tab's main thread; input sent as
 * one HTTP request per batch both lagged and arrived out of order when two were in flight, which turned a typed
 * email into nonsense. The socket carries bytes, needs no parse, and is ordered by construction.
 */
export function LocalBrowserView({ streamUrl, style, placeholderStyle, expanded = false }: { expanded?: boolean; streamUrl: string; style: CSSProperties; placeholderStyle?: CSSProperties }) {
  const t = useTranslations("browsers");
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 0, height: 0 });
  const socket = useRef<WebSocket | null>(null);
  const queue = useRef<BrowserInputEvent[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ ready: false, lost: false });
  const lastMove = useRef(0);
  /** The button the person is holding down, so a move made during a click is sent as the drag it is. */
  const held = useRef<(typeof BUTTONS)[number] | null>(null);

  /**
   * One socket, reopened when it drops.
   *
   * The ticket in the address is good for a minute, so a socket that falls over comes back on its own without
   * anybody pressing anything. After that the panel's Reconnect asks for a new one.
   */
  useEffect(() => {
    if (typeof WebSocket === "undefined") return;
    let drawing = false;
    let shut = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const draw = async (data: ArrayBuffer) => {
      // Four bytes of page size, then the JPEG. A frame that arrives while the last is still decoding is
      // dropped: it is already out of date, and decoding every one of them is what used to eat the tab.
      if (drawing) return;
      const header = new DataView(data);
      const width = header.getUint16(0);
      const height = header.getUint16(2);
      drawing = true;
      try {
        const picture = await createImageBitmap(new Blob([data.slice(4)], { type: "image/jpeg" }));
        const target = canvas.current;
        if (target) {
          // The canvas holds the frame's own pixels, which on a 2x display is twice the page's own size.
          // Drawing into a canvas sized in page pixels throws half the picture away before it is ever shown.
          if (target.width !== picture.width || target.height !== picture.height) {
            target.width = picture.width;
            target.height = picture.height;
          }
          target.getContext("2d")?.drawImage(picture, 0, 0);
        }
        picture.close();
        // The page's own size, which is what a click is scaled by; the frame may be twice it.
        size.current = { width, height };
        if (!live.current.ready) {
          live.current.ready = true;
          setReady(true);
        }
        if (live.current.lost) {
          live.current.lost = false;
          setLost(false);
        }
      } catch {
        // A frame that will not decode is dropped; the next one is whole.
      } finally {
        drawing = false;
      }
    };

    const connect = () => {
      const ws = new WebSocket(socketUrlOf(streamUrl, window.location));
      ws.binaryType = "arraybuffer";
      socket.current = ws;
      ws.onopen = () => {
        attempt = 0;
        // Whatever the person did while it was away.
        flush();
      };
      ws.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
        if (typeof event.data !== "string") void draw(event.data);
      };
      ws.onclose = () => {
        if (shut) return;
        if (!live.current.lost) {
          live.current.lost = true;
          setLost(true);
        }
        attempt += 1;
        retry = setTimeout(connect, Math.min(1000 * 2 ** (attempt - 1), 8000));
      };
    };
    connect();

    return () => {
      shut = true;
      if (retry) clearTimeout(retry);
      const ws = socket.current;
      socket.current = null;
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `flush` only touches refs; the socket is what changes
  }, [streamUrl]);

  /**
   * Input goes back up the socket it came down.
   *
   * One connection is one ordered stream, so keys arrive in the order they were pressed without anything having
   * to wait for anything. The short gather is only so that a burst becomes one message.
   */
  const send = (event: BrowserInputEvent) => {
    queue.current.push(event);
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      flush();
    }, FLUSH_MS);
  };

  /**
   * What is waiting goes, or keeps waiting.
   *
   * A socket that is down is a socket that is coming back: the view reconnects on its own. Throwing the
   * person's clicks away while it does is how a browser comes back to life having ignored everything that was
   * done to it, with nothing on screen to say why. So the queue holds, and the first thing a new socket does
   * is send it.
   */
  const flush = () => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || queue.current.length === 0) return;
    const events = queue.current.splice(0, 200);
    ws.send(JSON.stringify(events));
    if (queue.current.length > 0) flush();
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const el = canvas.current;
    const page = size.current;
    if (!el || page.width === 0 || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const sx = rect.width > 0 ? page.width / rect.width : 1;
    const sy = rect.height > 0 ? page.height / rect.height : 1;
    return { x: Math.round((e.clientX - rect.left) * sx), y: Math.round((e.clientY - rect.top) * sy) };
  };
  /**
   * A move made while a button is down is a drag, and says so.
   *
   * A click is not an instant: a hand rests on the button for a tenth of a second and moves a pixel or two
   * while it does. A move sent in the middle of that with no button held tells the far end the button came up
   * somewhere else, so the press is cancelled and the click never happens. Which is why hovering over a button
   * and then pressing it did nothing at all, while typing into a field that already had focus was fine.
   */
  const onPointer = (kind: "down" | "up" | "move") => (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (kind === "move") {
      const now = Date.now();
      if (now - lastMove.current < MOVE_MIN_MS) return;
      lastMove.current = now;
    } else {
      e.preventDefault();
      e.currentTarget.parentElement?.focus({ preventScroll: true });
      /*
       * The release always comes back here.
       *
       * Without the capture, a press whose release happens a pixel outside the view — or after the page has
       * shifted under the cursor — never reaches this element. The far end is then holding a button nobody
       * ever let go of: that click does nothing, and so does every click after it, because they are all one
       * long drag. `pointercancel` is the same story by another name, so it ends the press too.
       */
      if (kind === "down") e.currentTarget.setPointerCapture?.(e.pointerId);
      else e.currentTarget.releasePointerCapture?.(e.pointerId);
      held.current = kind === "down" ? (BUTTONS[e.button] ?? "left") : null;
    }
    const { x, y } = at(e);
    const button = kind === "move" ? held.current : (BUTTONS[e.button] ?? "left");
    send({ type: "mouse", kind, x, y, ...(button ? { button } : {}), ...(kind === "move" ? {} : { clickCount: 1 }) });
  };
  /** The capture ended without a release reaching us: let the button go, so the far end is not left holding it. */
  const onRelease = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!held.current) return;
    const { x, y } = at(e);
    send({ type: "mouse", kind: "up", x, y, button: held.current, clickCount: 1 });
    held.current = null;
  };

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    const { x, y } = at(e);
    send({ type: "wheel", x, y, deltaX: Math.round(e.deltaX), deltaY: Math.round(e.deltaY) });
  };
  /**
   * A character goes as the character it is; everything else goes as a key.
   *
   * The browser has already done the hard part: whatever the layout, the modifiers, or the dead keys involved,
   * `event.key` is the character the person produced. Sending the key and the modifier bits instead asks the
   * far end to work the character out again from a virtual key code, and it gets it wrong — an `@`, which is a
   * modifier combination on every layout, was the character that stopped a person signing in.
   *
   * Modifier keys on their own are not sent at all: they exist to make the character, and the character is
   * already here. A combination that is a shortcut rather than a character, anything with Control or Command,
   * is sent as a key, because that is what it is.
   */
  /**
   * Paste carries the text, because the clipboard does not travel.
   *
   * The clipboard belongs to the person's own machine. The browser they are watching has its own, somewhere
   * else entirely, so Command-V there pastes whatever that machine last copied, which is nothing. The text
   * comes with the paste event, so it is sent as text and typed in at the far end.
   */
  const onPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    // The wire takes four thousand characters at a time; a longer paste goes in pieces, in order.
    for (let at = 0; at < text.length; at += 4000) send({ type: "text", text: text.slice(at, at + 4000) });
  };

  const onKey = (kind: "down" | "up") => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (MODIFIER_KEYS.has(e.key)) return;
    // Paste is the clipboard's, not the keyboard's: `onPaste` has the text, and this would ask the browser at
    // the far end for its own clipboard instead.
    if ((e.metaKey || e.ctrlKey) && (e.key === "v" || e.key === "V")) return;
    const character = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
    if (character) {
      e.preventDefault();
      if (kind === "down") send({ type: "text", text: e.key });
      return;
    }
    if (e.key === "Tab" || ["Enter", "Backspace", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) e.preventDefault();
    send({ type: "key", kind, key: e.key, code: e.code, modifiers: modifiersOf(e) });
  };

  return (
    <div
      role="application"
      aria-label={t("viewTitle")}
      tabIndex={0}
      className={`relative overflow-auto rounded-[10px] border border-border/60 bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring ${expanded ? "min-h-48 flex-1 [container-type:size]" : ""}`}
      onKeyDown={onKey("down")}
      onKeyUp={onKey("up")}
      onPaste={onPaste}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="local-browser-view"
    >
      {/* Mounted from the start so the first frame has something to be drawn on; hidden until one arrives. */}
      <canvas
        ref={canvas}
        data-testid="browser-frame"
        aria-label={t("viewTitle")}
        hidden={!ready}
        style={{ ...style, cursor: "default", userSelect: "none", touchAction: "none" }}
        className="mx-auto block bg-background"
        onPointerDown={onPointer("down")}
        onPointerUp={onPointer("up")}
        onPointerCancel={onPointer("up")}
        onLostPointerCapture={onRelease}
        onPointerMove={onPointer("move")}
        onWheel={onWheel}
      />
      {ready ? null : (
        <div style={placeholderStyle ?? style} className="flex items-center justify-center text-[13px] text-muted-foreground">
          {lost ? t("viewUnavailable") : t("connecting")}
        </div>
      )}
      {lost && ready ? <div className="absolute inset-x-0 bottom-0 bg-background/90 px-3 py-1 text-[12px] text-danger-text">{t("viewLost")}</div> : null}
    </div>
  );
}
