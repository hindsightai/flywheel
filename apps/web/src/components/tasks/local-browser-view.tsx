"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type WheelEvent as ReactWheelEvent } from "react";
import { useTranslations } from "next-intl";
import type { BrowserInputEvent } from "@hindsight-os/shared";
import { useBrowserInput } from "@/lib/api/browsers";

const FLUSH_MS = 40;
const MOVE_MIN_MS = 33;
/** CDP's modifier bits. */
const modifiersOf = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
const BUTTONS = ["left", "middle", "right"] as const;

/**
 * The live view of a browser this instance runs: frames arrive as server-sent events and are drawn as an image;
 * the person's pointer and keys on that image go back as input the server replays. Coordinates are scaled from
 * the drawn size to the page's own, so a click lands where it was aimed at any zoom.
 */
export function LocalBrowserView({ companyId, taskId, browserId, streamUrl, style, placeholderStyle }: { companyId: string; taskId: string; browserId: string; streamUrl: string; style: CSSProperties; placeholderStyle?: CSSProperties }) {
  const t = useTranslations("browsers");
  const input = useBrowserInput(companyId, taskId);
  /**
   * A frame is drawn straight onto the image, outside React.
   *
   * Frames arrive as fast as the page repaints, and typing repaints on every keystroke. Holding each one in
   * state re-rendered this tree and decoded a fresh 100KB data URL many times a second, which ate the main
   * thread until the person's own keys stopped being handled. So the newest frame is written to the element and
   * older ones are dropped, and React is told only the two things that change the layout: the first frame, and
   * whether the stream is lost.
   */
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const size = useRef({ width: 0, height: 0 });
  const pending = useRef<string | null>(null);
  const painting = useRef<number | null>(null);
  const live = useRef({ ready: false, lost: false });
  const queue = useRef<BrowserInputEvent[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMove = useRef(0);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const paint = () => {
      painting.current = null;
      const data = pending.current;
      pending.current = null;
      if (data && img.current) img.current.src = `data:image/jpeg;base64,${data}`;
    };
    const source = new EventSource(streamUrl, { withCredentials: true });
    source.addEventListener("frame", (event) => {
      let frame: { data: string; width: number; height: number };
      try {
        frame = JSON.parse((event as MessageEvent<string>).data);
      } catch {
        return; // A frame that is not JSON is dropped; the next one is whole.
      }
      size.current = { width: frame.width, height: frame.height };
      pending.current = frame.data;
      // One paint per animation frame, with the newest frame: the ones in between are already out of date.
      if (painting.current === null) painting.current = requestAnimationFrame(paint);
      if (!live.current.ready) {
        live.current.ready = true;
        setReady(true);
      }
      if (live.current.lost) {
        live.current.lost = false;
        setLost(false);
      }
    });
    source.onerror = () => {
      if (live.current.lost) return;
      live.current.lost = true;
      setLost(true);
    };
    return () => {
      source.close();
      if (painting.current !== null) cancelAnimationFrame(painting.current);
      painting.current = null;
    };
  }, [streamUrl]);

  const send = (event: BrowserInputEvent) => {
    queue.current.push(event);
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      const events = queue.current.splice(0, 200);
      if (events.length) input.mutate({ browserId, events });
    }, FLUSH_MS);
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const el = img.current;
    const page = size.current;
    if (!el || page.width === 0 || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const sx = rect.width > 0 ? page.width / rect.width : 1;
    const sy = rect.height > 0 ? page.height / rect.height : 1;
    return { x: Math.round((e.clientX - rect.left) * sx), y: Math.round((e.clientY - rect.top) * sy) };
  };
  const onPointer = (kind: "down" | "up" | "move") => (e: ReactPointerEvent<HTMLImageElement>) => {
    if (kind === "move") {
      const now = Date.now();
      if (now - lastMove.current < MOVE_MIN_MS) return;
      lastMove.current = now;
    } else {
      e.preventDefault();
      e.currentTarget.parentElement?.focus();
    }
    const { x, y } = at(e);
    send({ type: "mouse", kind, x, y, ...(kind === "move" ? {} : { button: BUTTONS[e.button] ?? "left", clickCount: 1 }) });
  };
  const onWheel = (e: ReactWheelEvent<HTMLImageElement>) => {
    e.preventDefault();
    const { x, y } = at(e);
    send({ type: "wheel", x, y, deltaX: Math.round(e.deltaX), deltaY: Math.round(e.deltaY) });
  };
  const onKey = (kind: "down" | "up") => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab" || e.key.length === 1 || ["Enter", "Backspace", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) e.preventDefault();
    send({ type: "key", kind, key: e.key, code: e.code, modifiers: modifiersOf(e) });
  };

  return (
    <div
      role="application"
      aria-label={t("viewTitle")}
      tabIndex={0}
      className="relative overflow-auto rounded-[10px] border border-border/60 bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onKeyDown={onKey("down")}
      onKeyUp={onKey("up")}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="local-browser-view"
    >
      {/* Mounted from the start so the first frame has an element to be written onto; hidden until it arrives. */}
      <img ref={img} alt={t("viewTitle")} hidden={!ready} draggable={false} style={{ ...style, cursor: "default", userSelect: "none" }} className="mx-auto block bg-background" onPointerDown={onPointer("down")} onPointerUp={onPointer("up")} onPointerMove={onPointer("move")} onWheel={onWheel} />
      {ready ? null : (
        <div style={placeholderStyle ?? style} className="flex items-center justify-center text-[13px] text-muted-foreground">
          {lost ? t("viewUnavailable") : t("connecting")}
        </div>
      )}
      {lost && ready ? <div className="absolute inset-x-0 bottom-0 bg-background/90 px-3 py-1 text-[12px] text-danger">{t("viewLost")}</div> : null}
    </div>
  );
}
