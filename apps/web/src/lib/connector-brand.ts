/**
 * How a connector is drawn, so that every connector is drawn the same way.
 *
 * Two problems are solved here and nowhere else:
 *
 * 1. **A brand colour is not a usable ink.** GitHub's and Notion's marks are near-black and vanish on a dark
 *    page; a mark like Snapchat's is near-yellow and vanishes on a white one. So the brand colour is an *input*,
 *    and the colour actually painted is pushed toward white or black until it clears a contrast floor against
 *    the theme it will be painted on.
 * 2. **A connector with no glyph still has to look like a member of the set.** It gets the same tile and the same
 *    palette, derived from its slug, with its initials in it — never a broken image and never an empty square.
 *
 * The maths is plain sRGB relative luminance (WCAG 2.1 §1.4.3) and a mix in the same space. It is deliberately
 * not `color-mix(in oklab, …)`: this has to be computable in a test, and a contrast floor asserted by a test is
 * worth more than a slightly prettier gamut.
 */

export interface LogoPalette {
  light: { tint: string; ink: string };
  dark: { tint: string; ink: string };
}

/** The page's two backgrounds, as the tokens in `globals.css` resolve them. The floor is measured against these. */
const LIGHT_BACKGROUND = { r: 255, g: 255, b: 255 };
const DARK_BACKGROUND = { r: 23, g: 23, b: 26 };

/**
 * 3:1, the WCAG 2.1 floor for a graphical object or a large glyph (§1.4.11). A logo is not body text, and holding
 * brand marks to the 4.5:1 text ratio would push every one of them so far toward grey that the brand is gone.
 */
export const CONTRAST_FLOOR = 3;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!match) return null;
  const digits = match[1]!;
  const full = digits.length === 3 ? digits.replace(/./g, (c) => c + c) : digits;
  return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) };
}

const toHex = ({ r, g, b }: Rgb): string => `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** WCAG relative luminance: sRGB channels linearised, then weighted. */
export function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number): number => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const mix = (from: Rgb, to: Rgb, amount: number): Rgb => ({ r: from.r + (to.r - from.r) * amount, g: from.g + (to.g - from.g) * amount, b: from.b + (to.b - from.b) * amount });

/**
 * Walk the brand colour toward white (on a dark page) or black (on a light one) until it clears the floor.
 *
 * Stepwise rather than solved in closed form because luminance is not linear in the mix amount, and because
 * stopping at the *first* step that clears the floor keeps as much of the brand as the floor allows. Twenty steps
 * of 5% is finer than the eye resolves and terminates in bounded time; the last step is pure white or pure black,
 * which always clears it, so the loop cannot fall through without an answer.
 */
function readableInk(brand: Rgb, background: Rgb): string {
  const target = luminance(background) < 0.5 ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mix(brand, target, step / 20);
    if (contrast(candidate, background) >= CONTRAST_FLOOR) return toHex(candidate);
  }
  return toHex(target);
}

/** The tile behind the glyph: the brand colour at low opacity, so the tile reads as the brand without competing with it. */
const tint = (brand: Rgb, alpha: number): string => `rgb(${Math.round(brand.r)} ${Math.round(brand.g)} ${Math.round(brand.b)} / ${alpha})`;

/** A slug with no brand colour still gets a stable one, so the same connector is the same colour on every page. */
function derivedBrand(seed: string): Rgb {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  // Mid lightness, modest saturation: a hue wheel that never produces a colour the floor has to fight.
  const h = hash / 60;
  const c = 0.42;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] = (h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]) as [number, number, number];
  return { r: (r + 0.32) * 255, g: (g + 0.32) * 255, b: (b + 0.32) * 255 };
}

/**
 * Brand colours and single-path glyphs, drawn on a 24×24 grid so every one of them lands at the same optical
 * weight inside the tile. Only what the product actually shows today: the aggregators themselves, and the
 * services a first company is most likely to reach for. Everything else falls through to initials, which is a
 * finished state rather than a placeholder.
 */
interface Brand {
  hex: string;
  path?: string;
}

const BRANDS: Record<string, Brand> = {
  composio: { hex: "#6366F1", path: "M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 2.3 6.9 3.8L12 12 5.1 8.1 12 4.3ZM5 9.9l6 3.4v6.8l-6-3.3V9.9Zm8 10.2v-6.8l6-3.4v6.9l-6 3.3Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  arcade: { hex: "#F43F5E", path: "M7.5 3h9a1.5 1.5 0 0 1 1.47 1.2l2.5 12.5A1.5 1.5 0 0 1 19 18.5h-2.2l-.6 2.3a1 1 0 0 1-.97.75H8.77a1 1 0 0 1-.97-.75l-.6-2.3H5a1.5 1.5 0 0 1-1.47-1.8l2.5-12.5A1.5 1.5 0 0 1 7.5 3Zm1.1 4.8v2h-2v2h2v2h2v-2h2v-2h-2v-2h-2Zm7.4.7a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Zm-1.6 3.6a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  github: { hex: "#181717", path: "M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  slack: { hex: "#611F69", path: "M5 15.2a2 2 0 1 1-2-2h2v2Zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5ZM8 5a2 2 0 1 1 2-2v2H8Zm0 1a2 2 0 1 1 0 4H3a2 2 0 1 1 0-4h5Zm11 2a2 2 0 1 1 2 2h-2V8Zm-1 0a2 2 0 1 1-4 0V3a2 2 0 1 1 4 0v5Zm-2 11a2 2 0 1 1-2 2v-2h2Zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  notion: { hex: "#000000", path: "M4.5 3.2 16 2.3c1.4-.1 1.8.0 2.7.6l3 2.1c.6.4.8.5.8 1v13.1c0 .9-.3 1.4-1.5 1.5l-13.4.8c-.9 0-1.3-.1-1.7-.7l-2.3-3c-.5-.6-.7-1.1-.7-1.7V4.6c0-.7.3-1.3 1.6-1.4Zm11.2 1.6L4.9 5.6c-.3 0-.3.3-.1.5l1.6 1.2c.3.2.6.4 1.2.4l10.4-.6c.3 0 .1-.3-.1-.4l-1.6-1.2c-.2-.2-.5-.4-1.1-.3ZM7.9 9.4v10.2c0 .6.3.8.9.7l11.1-.6c.6 0 .7-.4.7-.9V8.7c0-.5-.2-.8-.6-.7l-11.5.7c-.5 0-.6.3-.6.7Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  linear: { hex: "#5E6AD2", path: "M2.1 13.6a10 10 0 0 0 8.3 8.3L2.1 13.6Zm-.1-2.3 10.7 10.7a10 10 0 0 0 2-.3L2.3 9.3a10 10 0 0 0-.3 2Zm.9-3.9 12.7 12.7a10 10 0 0 0 1.5-.9L4.1 6.3a10 10 0 0 0-.9 1.5Zm2-2.7a10 10 0 1 1 14.1 14.1L4.9 4.7Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  gmail: { hex: "#EA4335", path: "M1.6 19.5h3.2v-7.9L.2 8.2v9.9c0 .8.6 1.4 1.4 1.4Zm17.6 0h3.2c.8 0 1.4-.6 1.4-1.4V8.2l-4.6 3.4v7.9ZM19.2 4.8v6.8l4.6-3.4v-2c0-1.9-2.1-3-3.6-1.8l-1 .8Zm-14.4 0v6.8L.2 8.2v-2C.2 4.3 2.3 3.2 3.8 4.4l1 .4Zm0 .4L12 11l7.2-5.8v6.4L12 17.1 4.8 11.6V5.2Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  jira: { hex: "#0052CC", path: "M11.6 11.6 2.1 2.1h9c0 2.5 2 4.6 4.6 4.6v4.9h-4.1Zm.8.8h4.1c0 2.5 2.1 4.6 4.6 4.6v5l-8.7-9.6Zm-.4-.4L21.9 2v9c-2.5 0-4.6 2.1-4.6 4.6h-4.9v-3.6Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  stripe: { hex: "#635BFF", path: "M13.4 10.3c0-.8.7-1.1 1.8-1.1 1.6 0 3.6.5 5.2 1.4V5.7a13.9 13.9 0 0 0-5.2-1C11.1 4.7 8.3 6.9 8.3 10.6c0 5.8 8 4.8 8 7.3 0 .9-.8 1.2-2 1.2-1.7 0-4-.7-5.8-1.7v5c1.9.8 3.9 1.2 5.8 1.2 4.3 0 7.3-2.1 7.3-5.9 0-6.2-8.2-5.1-8.2-7.4Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
  google_drive: { hex: "#4285F4", path: "M8.2 2.5 1 15h4.9l7.2-12.5H8.2Zm6.5 0L21.9 15h-7.2L7.5 2.5h7.2ZM1.6 16.2 4 20.4h15.9l2.4-4.2H1.6Z" }, // token-lint-ignore: a third party's brand colour is data, not one of our tokens
};

export const brandGlyph = (slug: string): string | undefined => BRANDS[slug.toLowerCase().replace(/[-\s]/g, "_")]?.path;

/**
 * The four colours one connector is drawn with. Pure — the same slug always gives the same answer — so a test can
 * assert the floor for every brand in the table and for arbitrary slugs that fall through to a derived colour.
 */
export function logoPalette(slug: string, name = slug): LogoPalette {
  const key = slug.toLowerCase().replace(/[-\s]/g, "_");
  const declared = BRANDS[key]?.hex;
  const brand = (declared ? parseHex(declared) : null) ?? derivedBrand(key || name);
  return {
    light: { tint: tint(brand, 0.12), ink: readableInk(brand, LIGHT_BACKGROUND) },
    // A heavier tint in the dark, because 12% of a colour over a near-black page is not visible as a tile at all.
    dark: { tint: tint(brand, 0.22), ink: readableInk(brand, DARK_BACKGROUND) },
  };
}

export const KNOWN_BRAND_SLUGS = Object.keys(BRANDS);
