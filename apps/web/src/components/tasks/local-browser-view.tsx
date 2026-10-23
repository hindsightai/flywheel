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
export function LocalBrowserView({ companyId, taskId, browserId, streamUrl, style }: { companyId: string; taskId: string; browserId: string; streamUrl: string; style: CSSProperties }) {
  const t = useTranslations("browsers");
  const input = useBrowserInput(companyId, taskId);
  const [frame, setFrame] = useState<{ data: string; width: number; height: number } | null>(null);
  const [lost, setLost] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const queue = useRef<BrowserInputEvent[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMove = useRef(0);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(streamUrl, { withCredentials: true });
    source.addEventListener("frame", (event) => {
      try {
        setFrame(JSON.parse((event as MessageEvent<string>).data));
        setLost(false);
      } catch {
        // A frame that is not JSON is dropped; the next one is whole.
      }
    });
    source.onerror = () => setLost(true);
    return () => source.close();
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
    if (!el || !frame || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const sx = rect.width > 0 ? frame.width / rect.width : 1;
    const sy = rect.height > 0 ? frame.height / rect.height : 1;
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
      {frame ? (
        <img ref={img} alt={t("viewTitle")} src={`data:image/jpeg;base64,${frame.data}`} draggable={false} style={{ ...style, cursor: "default", userSelect: "none" }} className="block bg-background" onPointerDown={onPointer("down")} onPointerUp={onPointer("up")} onPointerMove={onPointer("move")} onWheel={onWheel} />
      ) : (
        <div style={style} className="flex items-center justify-center text-[13px] text-muted-foreground">
          {lost ? t("viewUnavailable") : t("connecting")}
        </div>
      )}
      {lost && frame ? <div className="absolute inset-x-0 bottom-0 bg-background/90 px-3 py-1 text-[12px] text-danger">{t("viewLost")}</div> : null}
    </div>
  );
}
