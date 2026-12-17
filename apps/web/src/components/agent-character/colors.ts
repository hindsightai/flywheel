/**
 * Agent character colors. Every agent color shares one OKLCH lightness and chroma.
 * Only the hue changes, so each color has the same weight on the light page and on the dark page.
 */

/** The lightness that every agent color uses. */
export const AGENT_LIGHTNESS = 0.66;
/** The chroma that every agent color uses, before the gamut fit. */
export const AGENT_CHROMA = 0.17;

export type Oklch = { l: number; c: number; h: number };
/** Gamma-encoded sRGB channels, each from 0 to 1. */
export type Rgb = { r: number; g: number; b: number };

export type AgentColor = { name: string; hue: number };

/** Ten hues, 36 degrees apart. The first one is the red of the favicon. */
export const AGENT_PALETTE: readonly AgentColor[] = [
  { name: "red", hue: 25 },
  { name: "orange", hue: 61 },
  { name: "gold", hue: 97 },
  { name: "lime", hue: 133 },
  { name: "green", hue: 169 },
  { name: "teal", hue: 205 },
  { name: "blue", hue: 241 },
  { name: "indigo", hue: 277 },
  { name: "violet", hue: 313 },
  { name: "pink", hue: 349 },
];

function toGamma(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** OKLCH to sRGB without a clamp. A channel outside 0 to 1 means the color is outside the sRGB gamut. */
export function oklchToSrgbUnclamped({ l, c, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const L = l_ * l_ * l_;
  const M = m_ * m_ * m_;
  const S = s_ * s_ * s_;

  const lr = 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S;
  const lg = -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S;
  const lb = -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S;

  return { r: toGamma(lr), g: toGamma(lg), b: toGamma(lb) };
}

const EPSILON = 1e-4;

function inGamut({ r, g, b }: Rgb): boolean {
  return [r, g, b].every((v) => v >= -EPSILON && v <= 1 + EPSILON);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * OKLCH to sRGB. When the color is outside the sRGB gamut, the chroma goes down until it fits.
 * The lightness and the hue do not change.
 */
export function oklchToSrgb(color: Oklch): Rgb {
  let rgb = oklchToSrgbUnclamped(color);
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = color.c;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToSrgbUnclamped({ ...color, c: mid }))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToSrgbUnclamped({ ...color, c: lo });
  }
  return { r: clamp01(rgb.r), g: clamp01(rgb.g), b: clamp01(rgb.b) };
}

/** sRGB channels as a CSS hex string, for swatches and reports. */
export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** A custom hue from 0 to 360, at the shared agent lightness and chroma. */
export function agentColorFromHue(hue: number): Oklch {
  const h = ((hue % 360) + 360) % 360;
  return { l: AGENT_LIGHTNESS, c: AGENT_CHROMA, h };
}

/** A stable 32-bit hash (FNV-1a). The same seed gives the same number on every machine. */
export function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The default palette color for an agent, from its `avatar_seed`. */
export function paletteColorForSeed(seed: string): AgentColor {
  return AGENT_PALETTE[hashSeed(seed) % AGENT_PALETTE.length]!;
}

/** Relative luminance (WCAG) of an sRGB color. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** The share of the agent chroma an idle character keeps. Its hue still says whose it is. */
export const IDLE_CHROMA_SHARE = 0.35;

/** The muted color an idle character fades to: the same lightness and hue, with less chroma. */
export function idleColor(color: Oklch): Oklch {
  return { ...color, c: color.c * IDLE_CHROMA_SHARE };
}
