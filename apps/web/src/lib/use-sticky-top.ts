import { useEffect, useState, type RefObject } from "react";

/**
 * The `top` a sticky side column takes, so the page keeps one scrollbar.
 *
 * A column that fits under the header sticks under it. A taller column sticks with its foot at the foot of the
 * window, so most of it stays in view, and the page's own scroll reaches its top. A column that stuck and scrolled on
 * its own gave the person a second place to scroll.
 */
export function useStickyTop(ref: RefObject<HTMLElement | null>, headerPx: number, gapPx: number): number {
  const [top, setTop] = useState(headerPx);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const room = window.innerHeight - headerPx - gapPx;
      const height = element.getBoundingClientRect().height;
      setTop(height <= room ? headerPx : window.innerHeight - height - gapPx);
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [ref, headerPx, gapPx]);
  return top;
}
