"use client";

import { useEffect, useRef } from "react";
import { bust, CHIEF, type Mood } from "./portrait";

/** The stage canvas is drawn at twice its 280px slot so she stays crisp on a dense screen. */
export const CHIEF_CANVAS = { width: 560, height: 1120 } as const;

/**
 * The Chief on the stage: a canvas redrawn every frame so she breathes and blinks, with a gold glow rising behind
 * her. `mood` is her mouth. The loop stops when the figure unmounts; with reduced motion preferred she is drawn once
 * and stands still (and is redrawn once when the mood changes).
 */
export function ChiefFigure({ mood, className }: { mood: Mood; className?: string | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = (ts: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Gold at 16%, fading to nothing: the warm light the figure stands in. A gradient, so no token can carry it.
      const glow = ctx.createRadialGradient(280, 700, 40, 280, 700, 480);
      glow.addColorStop(0, "rgba(233,180,76,.16)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      bust(ctx, 280, 1180, 6.2, CHIEF, ts, mood);
    };
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      draw(0);
      return;
    }
    let frame = 0;
    const loop = (ts: number) => {
      draw(ts);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [mood]);

  return <canvas ref={ref} width={CHIEF_CANVAS.width} height={CHIEF_CANVAS.height} className={className} data-testid="chief-figure" data-mood={mood} aria-hidden="true" />;
}
