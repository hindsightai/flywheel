"use client";

import { useEffect, useRef } from "react";
import { bust, type Person } from "./portrait";

/**
 * One person, drawn once, in a square `size` px on screen (the canvas is twice that for sharpness). The team strip's
 * faces. The prototype drew a 54px face at 108x108 with the feet at y=146 and scale 1.2; both follow `size` here.
 */
export function Portrait({ person, size, className }: { person: Person; size: number; className?: string | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const px = size * 2;

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, px, px);
    bust(ctx, size, (146 / 54) * size, size / 45, person, 0);
  }, [person, size, px]);

  return <canvas ref={ref} width={px} height={px} style={{ width: size, height: size }} className={className} data-testid="portrait" aria-hidden="true" />;
}
