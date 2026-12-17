import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Compact count formatting per DESIGN.md "Numerics":
 * 432, 4.3k, 342k, 1.2M, 999M. The exact value belongs in a title tooltip.
 */
export function formatCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "0";
  const abs = Math.abs(n);
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const trim = (v: number) => {
    const r = round1(v);
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  };
  // Promote to the next unit when one-decimal rounding in the smaller unit would read "1000".
  if (abs >= 1e9 || round1(abs / 1e6) >= 1000) return `${trim(n / 1e9)}B`;
  if (abs >= 1e6 || round1(abs / 1e3) >= 1000) return `${trim(n / 1e6)}M`;
  if (abs >= 1e3 || round1(abs) >= 1000) return `${trim(n / 1e3)}k`;
  return String(n);
}
