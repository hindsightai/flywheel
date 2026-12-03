"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * How long after the thread first shows the page may still make its one opening scroll. A person who has read for
 * longer than this keeps the place he is at.
 */
const OPENING_WINDOW_MS = 3000;

/** The element that scrolls the thread: the nearest ancestor that scrolls, else `main`, else the document. */
function scrollerOf(element: Element): HTMLElement {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === "auto" || overflow === "scroll") return parent;
  }
  return (element.closest("main") as HTMLElement | null) ?? ((document.scrollingElement ?? document.documentElement) as HTMLElement);
}

/** The part of the screen the scroller shows, in viewport coordinates. */
function viewOf(scroller: HTMLElement): { top: number; bottom: number } {
  if (scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body) return { top: 0, bottom: window.innerHeight };
  const rect = scroller.getBoundingClientRect();
  return { top: rect.top, bottom: rect.bottom };
}

/** The blocks a reader's place is measured against: each entry of the thread, and each other block of the conversation. */
function blocksOf(root: HTMLElement): Element[] {
  return Array.from(root.children).flatMap((child) => (child.tagName === "OL" ? Array.from(child.children) : [child]));
}

/** True when any of the element is on screen. An element with no height at the edge counts. */
const inView = (element: Element, view: { top: number; bottom: number }) => {
  const rect = element.getBoundingClientRect();
  return rect.bottom >= view.top && rect.top <= view.bottom;
};

const entryElement = (root: HTMLElement, key: string) => root.querySelector(`[data-entry="${key}"]`);

/**
 * Where the person reads on a task page, and what the page may do about it. Issue 4: a person read a long script to
 * approve while agents worked on the task, and the page moved under him.
 *
 * - The page scrolls by itself once, when it opens: to the top of the request form when one waits, else to the end of
 *   the thread. It skips that scroll when the person reads a document, has already scrolled, pressed a key or touched
 *   the page, or has looked at the thread for more than three seconds.
 * - After that it never scrolls by itself. When the thread grows above what the person reads, the page moves the
 *   scroll by the same height, so the text he reads stays where it is on the screen. Browsers do this on their own
 *   with `overflow-anchor`, but Safari does not, and Chrome gives up on it in some cases. The hook turns it off on
 *   the scroller and does it itself, so it is the same in every browser and testable.
 * - A new entry that arrives out of view sets `fresh`. The page shows a notice for it, and `showFresh` scrolls to it
 *   when the person asks.
 *
 * `entryKeys` are the keys of the thread's entries, in order. Each entry's element carries `data-entry` with its key.
 */
export function useReadingPosition(entryKeys: readonly string[], { requestWaits, stayAtTop, ready }: { requestWaits: boolean; stayAtTop: boolean; ready: boolean }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The conversation draws a skeleton first, so the observer starts when the root appears.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const attachRoot = useCallback((element: HTMLDivElement | null) => {
    rootRef.current = element;
    setRoot(element);
  }, []);
  const endRef = useRef<HTMLDivElement | null>(null);
  const requestsRef = useRef<HTMLDivElement | null>(null);
  const opened = useRef(false);
  const touched = useRef(false);
  const shownAt = useRef<number | null>(null);
  const seen = useRef<Set<string> | null>(null);
  // The blocks in view at the last known place, with their top on screen, and the scroll at that moment.
  const place = useRef<{ blocks: Map<Element, number>; scrollTop: number } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const freshRef = useRef<string | null>(null);
  freshRef.current = fresh;
  const changed = useRef(new Map<HTMLElement, string>());

  const scroller = useCallback((): HTMLElement | null => {
    const root = rootRef.current;
    if (!root) return null;
    const element = scrollerOf(root);
    if (!changed.current.has(element)) {
      changed.current.set(element, element.style.overflowAnchor);
      element.style.overflowAnchor = "none";
    }
    return element;
  }, []);

  const record = useCallback(() => {
    const root = rootRef.current;
    const element = scroller();
    if (!root || !element) return;
    const view = viewOf(element);
    const blocks = new Map<Element, number>();
    // A block with no height, such as an empty one that is hidden, sits at 0 whatever moves, so it holds nothing.
    for (const block of blocksOf(root)) {
      const rect = block.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom) blocks.set(block, rect.top);
    }
    place.current = { blocks, scrollTop: element.scrollTop };
  }, [scroller]);

  /** Puts the first block that was in view, and is still on the page, back where it was on the screen. */
  const hold = useCallback(() => {
    const element = scroller();
    if (!opened.current || !element || !place.current) return;
    // A scroll the person made since the last record moved every block by the same amount. That part stays. At the
    // foot of the page, something above that gets shorter makes the browser lower the scroll by itself. The person did
    // not make that scroll, so it does not count as his.
    const lowest = element.scrollHeight - element.clientHeight;
    const clamped = element.scrollHeight > 0 && place.current.scrollTop > lowest && element.scrollTop >= lowest - 1;
    const scrolled = clamped ? 0 : element.scrollTop - place.current.scrollTop;
    for (const [block, top] of place.current.blocks) {
      if (!block.isConnected) continue;
      const moved = block.getBoundingClientRect().top - (top - scrolled);
      if (Math.abs(moved) >= 1) element.scrollTop += moved;
      break;
    }
    record();
  }, [record, scroller]);

  // A person who scrolls, touches, presses a key or clicks before the opening scroll keeps his place.
  useEffect(() => {
    const touch = () => {
      touched.current = true;
    };
    const events = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true });
    return () => {
      for (const name of events) window.removeEventListener(name, touch);
    };
  }, []);

  // Any scroll, the person's or the page's, sets the place to hold. A fresh entry the person scrolls to is seen.
  useEffect(() => {
    const onScroll = (event: Event) => {
      const root = rootRef.current;
      if (!root || !(event.target instanceof Node) || !(event.target === document || event.target.contains(root))) return;
      if (!opened.current) return;
      record();
      const key = freshRef.current;
      const element = key ? entryElement(root, key) : null;
      if (key && (!element || inView(element, viewOf(scrollerOf(root))))) setFresh(null);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [record]);

  // A change inside an entry, such as a run's events that load, changes the height without a render here.
  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => hold());
    observer.observe(root);
    return () => observer.disconnect();
  }, [root, hold]);

  // Put back what the hook changed on the scroller.
  useEffect(() => {
    const changes = changed.current;
    return () => {
      for (const [element, value] of changes) element.style.overflowAnchor = value;
      changes.clear();
    };
  }, []);

  // The thread shows as soon as its entries load. The opening scroll may come up to three seconds after that.
  if ((ready || entryKeys.length > 0) && shownAt.current === null) shownAt.current = Date.now();

  // The opening scroll, once.
  useEffect(() => {
    if (opened.current || !ready) return;
    const late = shownAt.current !== null && Date.now() - shownAt.current > OPENING_WINDOW_MS;
    if (entryKeys.length > 0 && !stayAtTop && !touched.current && !late) {
      if (requestWaits) requestsRef.current?.scrollIntoView({ block: "start" });
      else endRef.current?.scrollIntoView({ block: "end" });
    }
    opened.current = true;
    seen.current = new Set(entryKeys);
    record();
  }, [entryKeys, requestWaits, stayAtTop, ready, record]);

  // After each render: keep the place, then look for new entries out of view. The keys are a new list on each render.
  useLayoutEffect(() => {
    if (!opened.current || !seen.current) return;
    hold();
    const root = rootRef.current;
    const element = root ? scroller() : null;
    if (!root || !element) return;
    const view = viewOf(element);
    for (const key of entryKeys) {
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      const entry = entryElement(root, key);
      if (entry && !inView(entry, view) && freshRef.current === null) {
        freshRef.current = key;
        setFresh(key);
      }
    }
  }, [entryKeys, hold, scroller]);

  const showFresh = useCallback(() => {
    const root = rootRef.current;
    const key = freshRef.current;
    const element = root && key ? entryElement(root, key) : null;
    element?.scrollIntoView({ block: "start" });
    setFresh(null);
  }, []);

  return { rootRef: attachRoot, endRef, requestsRef, fresh: fresh !== null, showFresh };
}
