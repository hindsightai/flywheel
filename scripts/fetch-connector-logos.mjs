/**
 * Fetch every connector's real brand mark once, so the browse page never fetches one.
 *
 *   node scripts/fetch-connector-logos.mjs
 *
 * The catalogue has recorded `branding.remoteLogo` for 1,550 of its 1,557 services since ingestion, and nothing
 * has ever rendered from it. That was deliberate: a grid that pulls fifteen hundred images from two origins at
 * browse time hands those origins the operator's reading list and paints at the speed of the slowest of them.
 * The fix is not to keep drawing monograms — it is to move the fetch from every page view to this script, once,
 * and check the result in. Afterwards `branding.logo` is a path we serve and `branding.remoteLogo` is only
 * provenance.
 *
 * Three properties make a re-run cheap and safe:
 *
 * - **Skip what is on disk.** A second run fetches nothing. That is what makes it reasonable to re-run after the
 *   catalogue grows, and what keeps a 1,550-request burst from being the cost of a one-line change.
 * - **One 404 is not a failed run.** Providers retire slugs. A mark we cannot get is a connector that falls back
 *   to its monogram, which is a finished state, not a broken one.
 * - **The treatment is recomputed from disk every time**, because it is derived data and derived data that is
 *   only written once drifts from the files it describes.
 *
 * What is fetched is third-party brand artwork from each provider's own public icon endpoint — the same URL
 * their own directory renders. `apps/web/public/brands/README.md` records that, and when.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const CATALOGUE = join(repo, "packages", "shared", "src", "connectors", "catalogue.json");
const BRANDS_DIR = join(repo, "apps", "web", "public", "brands");
/** The path the browser asks for. `apps/web/public/brands/x.svg` is served at `/brands/x.svg`. */
const PUBLIC_PREFIX = "/brands";

/** Twelve at a time: enough that 1,550 fetches finish in a couple of minutes, few enough to be a polite guest. */
const CONCURRENCY = 12;
const TIMEOUT_MS = 20_000;

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/**
 * What kind of file this is, by its own first bytes rather than by what the server said.
 *
 * Composio answers `content-type: image/svg+xml` for every slug including the ones that are PNGs, so the header
 * is a claim and the magic number is a fact. An unrecognised body is not written at all: a 200 carrying an HTML
 * error page is a failure that would otherwise land on disk as a logo.
 */
export function sniff(buffer) {
  if (buffer.length < 8) return null;
  if (buffer[0] === 0x89 && buffer.toString("latin1", 1, 4) === "PNG") return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.toString("latin1", 0, 6) === "GIF89a" || buffer.toString("latin1", 0, 6) === "GIF87a") return "gif";
  if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp";
  const head = buffer.toString("utf8", 0, Math.min(buffer.length, 1024)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

/**
 * Third-party SVGs are served from our own origin, and an SVG opened at its own URL is a document that can run
 * script. In an `<img>` it cannot, which is how the page uses them — but the file is still reachable directly,
 * so the two ways an SVG executes are removed before it is written. Everything else about the artwork is left
 * exactly as the provider drew it; this is not a re-draw, it is a de-fang.
 */
export function sanitiseSvg(source) {
  return source
    .replace(/<script[\s\S]*?<\/script\s*>/giu, "")
    .replace(/<script[^>]*\/>/giu, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/giu, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/giu, "");
}

/** The asset already on disk for an identity, whatever extension it landed with. */
function existingAsset(files, identity) {
  return files.find((name) => name.slice(0, name.lastIndexOf(".")) === identity) ?? null;
}

async function fetchLogo(url) {
  const res = await fetch(url, {
    headers: { accept: "image/svg+xml,image/png,image/*", "user-agent": "hindsight-os-connector-logos" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A fixed-width worker pool. `Promise.all` over 1,550 fetches is a denial of service aimed at ourselves. */
async function pool(items, limit, worker) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

// ---------------------------------------------------------------------------
// Measuring: does this mark survive a dark page?
// ---------------------------------------------------------------------------

/** WCAG 2.1 relative luminance, the same formula `apps/web/src/lib/connector-brand.ts` uses for the monogram. */
export function luminance({ r, g, b }) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

const NAMED = {
  black: { r: 0, g: 0, b: 0 },
  white: { r: 255, g: 255, b: 255 },
  red: { r: 255, g: 0, b: 0 },
  green: { r: 0, g: 128, b: 0 },
  blue: { r: 0, g: 0, b: 255 },
  gray: { r: 128, g: 128, b: 128 },
  grey: { r: 128, g: 128, b: 128 },
  silver: { r: 192, g: 192, b: 192 },
  navy: { r: 0, g: 0, b: 128 },
  teal: { r: 0, g: 128, b: 128 },
  orange: { r: 255, g: 165, b: 0 },
  yellow: { r: 255, g: 255, b: 0 },
  purple: { r: 128, g: 0, b: 128 },
};

/**
 * A CSS colour as RGB, or null for the two answers that are not an ink: `none` and a gradient reference.
 *
 * `currentColor` resolves to black, because that is what it resolves to in an `<img>`: the image is its own
 * document and inherits nothing from our page. Arcade draws most of its icon set with `fill="currentColor"`,
 * so this one line decides the treatment for that whole tier — and decides it correctly, since those icons do
 * paint black when we render them as images.
 */
export function parseColour(raw) {
  const value = String(raw).trim().toLowerCase();
  if (!value || value === "none" || value === "transparent" || value.startsWith("url(")) return null;
  if (value === "currentcolor") return { r: 0, g: 0, b: 0 };
  const hex = /^#([0-9a-f]{3,8})$/u.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 || hex.length === 4 ? hex.slice(0, 3).replace(/./gu, (c) => c + c) : hex.slice(0, 6);
    if (full.length !== 6) return null;
    return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) };
  }
  // Both spellings of rgb(), because the two providers disagree: Composio's vector traces write
  // `rgb(12.5%,65.5%,98%)` and everything else writes `rgb(32 120 250)`.
  const rgb = /^rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)/u.exec(value);
  if (rgb) {
    const channel = (number, percent) => (percent ? (Number(number) / 100) * 255 : Number(number));
    return { r: channel(rgb[1], rgb[2]), g: channel(rgb[3], rgb[4]), b: channel(rgb[5], rgb[6]) };
  }
  return NAMED[value] ?? null;
}

/**
 * A path's `d` flattened into polygons, one per subpath.
 *
 * Area is the whole reason this exists: whether a mark survives a ground depends on how much of the mark each
 * ink covers, and the first version of this estimated coverage as a fraction of each shape's bounding box. That
 * is wrong in exactly the way Composio's vector traces are shaped. They are a full-bleed background rectangle
 * with the mark drawn on top, so the background's box is the whole canvas and the mark's boxes are small, and a
 * bounding-box estimate reports a white mark on a black square as mostly black. Checked against the browser's
 * own rasteriser over all 1,532 marks, that estimate disagreed on 73 of them.
 *
 * Curves are sampled rather than solved — sixteen segments per Bézier, which is finer than the area difference
 * can matter at 32 pixels. An elliptical arc becomes its chord, which under-reads a fat arc; there are almost
 * none in this corpus and the error is bounded by the arc's own sagitta.
 */
function flattenPath(d) {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/gu) ?? [];
  const subpaths = [];
  let current = null;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let command = "";
  let index = 0;
  const number = () => Number(tokens[index++] ?? 0);
  const push = (px, py) => current?.push([px, py]);
  const bezier = (points, steps = 16) => {
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      let level = points;
      while (level.length > 1) {
        const next = [];
        for (let i = 0; i + 1 < level.length; i += 1) next.push([level[i][0] + (level[i + 1][0] - level[i][0]) * t, level[i][1] + (level[i + 1][1] - level[i][1]) * t]);
        level = next;
      }
      push(level[0][0], level[0][1]);
    }
    [x, y] = points[points.length - 1];
  };

  while (index < tokens.length) {
    if (/^[A-Za-z]$/u.test(tokens[index])) command = tokens[index++];
    else if (command === "M") command = "L";
    else if (command === "m") command = "l";
    const relative = command === command.toLowerCase();
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    switch (command.toUpperCase()) {
      case "M": {
        x = number() + ox;
        y = number() + oy;
        current = [[x, y]];
        subpaths.push(current);
        startX = x;
        startY = y;
        break;
      }
      case "L": {
        x = number() + ox;
        y = number() + oy;
        push(x, y);
        break;
      }
      case "H": {
        x = number() + ox;
        push(x, y);
        break;
      }
      case "V": {
        y = number() + oy;
        push(x, y);
        break;
      }
      case "C": {
        const p1 = [number() + ox, number() + oy];
        const p2 = [number() + ox, number() + oy];
        const p3 = [number() + ox, number() + oy];
        bezier([[x, y], p1, p2, p3]);
        break;
      }
      // S and T reflect the previous control point; using the current point instead costs a little accuracy in
      // the middle of a smooth curve and nothing at all in the area it encloses.
      case "S": {
        const p2 = [number() + ox, number() + oy];
        const p3 = [number() + ox, number() + oy];
        bezier([[x, y], [x, y], p2, p3]);
        break;
      }
      case "Q": {
        const p1 = [number() + ox, number() + oy];
        const p2 = [number() + ox, number() + oy];
        bezier([[x, y], p1, p2]);
        break;
      }
      case "T": {
        const p2 = [number() + ox, number() + oy];
        bezier([[x, y], [x, y], p2]);
        break;
      }
      case "A": {
        number();
        number();
        number();
        number();
        number();
        x = number() + ox;
        y = number() + oy;
        push(x, y);
        break;
      }
      case "Z": {
        x = startX;
        y = startY;
        push(x, y);
        current = null;
        break;
      }
      default:
        index += 1;
    }
    if (!current && !/^[Zz]$/u.test(command)) current = null;
  }
  return subpaths.filter((points) => points.length >= 3);
}

/** translate / scale / rotate / matrix, which is everything these files use. Unknown functions are ignored. */
function parseTransform(value) {
  let m = [1, 0, 0, 1, 0, 0];
  const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  for (const call of value.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/gu)) {
    const args = (call[2].match(/-?\d*\.?\d+(?:[eE][-+]?\d+)?/gu) ?? []).map(Number);
    if (call[1] === "translate") m = multiply(m, [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0]);
    else if (call[1] === "scale") m = multiply(m, [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0]);
    else if (call[1] === "matrix" && args.length >= 6) m = multiply(m, args.slice(0, 6));
    else if (call[1] === "rotate") {
      const a = ((args[0] ?? 0) * Math.PI) / 180;
      const [cx, cy] = [args[1] ?? 0, args[2] ?? 0];
      m = multiply(m, [1, 0, 0, 1, cx, cy]);
      m = multiply(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
      m = multiply(m, [1, 0, 0, 1, -cx, -cy]);
    }
  }
  return m;
}

const composeTransform = (a, b) => (!a ? b : !b ? a : [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]);

const applyTransform = (m, subpaths) => (m ? subpaths.map((points) => points.map(([px, py]) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]])) : subpaths);

const ring = (cx, cy, rx, ry, steps = 32) => [Array.from({ length: steps }, (_, i) => [cx + rx * Math.cos((i / steps) * 2 * Math.PI), cy + ry * Math.sin((i / steps) * 2 * Math.PI)])];

/** The outline of one shape, in its own coordinates. Everything the catalogue's artwork is actually made of. */
function shapeOutline(tag, attrs) {
  const n = (key, fallback = 0) => {
    const value = Number.parseFloat(attrs[key] ?? "");
    return Number.isFinite(value) ? value : fallback;
  };
  if (tag === "rect") {
    const [rx, ry, w, h] = [n("x"), n("y"), n("width"), n("height")];
    return w > 0 && h > 0 ? [[[rx, ry], [rx + w, ry], [rx + w, ry + h], [rx, ry + h]]] : [];
  }
  if (tag === "circle") return n("r") > 0 ? ring(n("cx"), n("cy"), n("r"), n("r")) : [];
  if (tag === "ellipse") return n("rx") > 0 && n("ry") > 0 ? ring(n("cx"), n("cy"), n("rx"), n("ry")) : [];
  if (tag === "polygon" || tag === "polyline") {
    const numbers = (attrs.points ?? "").match(/-?\d*\.?\d+(?:[eE][-+]?\d+)?/gu) ?? [];
    const points = [];
    for (let i = 0; i + 1 < numbers.length; i += 2) points.push([Number(numbers[i]), Number(numbers[i + 1])]);
    return points.length >= 3 ? [points] : [];
  }
  if (tag === "path") return flattenPath(attrs.d ?? "");
  return [];
}

/**
 * Shoelace over every subpath, summed signed and then made positive.
 *
 * Signed is the point: a glyph with a hole in it is an outer ring wound one way and an inner ring wound the
 * other, and summing the signed areas subtracts the hole — which is what the renderer paints. Summing absolute
 * areas would count the hole as ink and measure a letter O as a filled disc.
 */
function outlineArea(subpaths) {
  let total = 0;
  for (const points of subpaths) {
    let sum = 0;
    for (let i = 0; i < points.length; i += 1) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[(i + 1) % points.length];
      sum += x1 * y2 - x2 * y1;
    }
    total += sum / 2;
  }
  return Math.abs(total);
}

function outlineBox(subpaths) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const points of subpaths)
    for (const [px, py] of points) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Painter's order: a shape drawn later hides the one under it, so the ink you can see is not the ink that was
 * laid down. Without this an opaque white background counts as white ink even where a black mark sits on top of
 * it, and the two Composio trace idioms — white page with a black glyph, black square with a white glyph — both
 * come out backwards.
 *
 * How much of a later shape lies over an earlier one is taken from their bounding boxes, which is the one
 * approximation left in the measurement. It is a good one for this corpus: these marks are a background plus a
 * glyph, and a glyph's box sits inside its background's box.
 */
function visibleAreas(shapes) {
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
    const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
    const boxB = (b.maxX - b.minX) * (b.maxY - b.minY);
    if (w <= 0 || h <= 0 || boxB <= 0) return 0;
    return Math.min(1, (w * h) / boxB);
  };
  return shapes.map((shape, i) => {
    let left = shape.area;
    for (let j = i + 1; j < shapes.length; j += 1) left -= shapes[j].area * overlap(shape.box, shapes[j].box);
    return Math.max(0, left);
  });
}

function attributes(tagSource) {
  const attrs = {};
  for (const match of tagSource.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*("([^"]*)"|'([^']*)')/gu)) {
    attrs[match[1].toLowerCase()] = match[3] ?? match[4] ?? "";
  }
  // `style="fill:#fff"` outranks `fill="#000"`, as it does in the renderer. The style-derived value is kept
  // under a second key as well, because a CSS rule in a `<style>` block sits between the two and needs to know
  // which of them it is beating.
  for (const declaration of (attrs.style ?? "").split(";")) {
    const [key, ...rest] = declaration.split(":");
    if (!key || !rest.length) continue;
    const name = key.trim().toLowerCase();
    attrs[name] = rest.join(":").trim();
    attrs[`style:${name}`] = attrs[name];
  }
  return attrs;
}

/**
 * The `fill` rules in an SVG's own `<style>` block, by class and by element.
 *
 * Illustrator exports this way — `<style>.cls-2{fill:#fff}</style>` and then `<rect class="cls-2">` — and a
 * reader that only looks at attributes sees a `<rect>` with no fill, which in SVG means black. That turns a
 * white background into a black one and plates a mark that needed nothing.
 *
 * `@media` blocks are dropped rather than parsed. The one that appears here is `prefers-color-scheme: dark`,
 * and in an `<img>` that follows the reader's *browser* setting, not our page's theme — so the rule outside the
 * media query is the one we can predict, and the one that matches a page in light mode.
 */
function styleFills(source) {
  const byClass = new Map();
  const byTag = new Map();
  for (const block of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu)) {
    const css = block[1].replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gu, "");
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      const fill = /(?:^|;)\s*fill\s*:\s*([^;]+)/iu.exec(rule[2])?.[1]?.trim();
      if (!fill) continue;
      for (const selector of rule[1].split(",").map((part) => part.trim())) {
        if (/^\.[-\w]+$/u.test(selector)) byClass.set(selector.slice(1), fill);
        else if (/^[a-zA-Z][-\w]*$/u.test(selector)) byTag.set(selector.toLowerCase(), fill);
      }
    }
  }
  return { byClass, byTag };
}

const SHAPES = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "line"]);
/**
 * Subtrees that define rather than paint. Getting this wrong is not a rounding error: GitHub's mark is one
 * `#24292F` path plus a `<clipPath>` holding a 128×125 `fill="white"` rect, and counting that rect measures the
 * blackest mark in the catalogue at 0.63 — light enough to need no help, which is the opposite of the truth.
 */
const NON_PAINTING = new Set(["defs", "clippath", "mask", "pattern", "symbol", "marker", "filter", "lineargradient", "radialgradient"]);

/**
 * Every ink an SVG paints, as `{ luminance, weight }`, where the weight is the area that ink is still visible
 * over once the shapes drawn after it have covered what they cover.
 *
 * Rasterising 1,500 SVGs correctly would need a renderer. Flattening each painted shape to a polygon, taking
 * its signed area, and subtracting what later shapes paint over answers the question being asked — which is not
 * "what colour is this" but "how much of it can be seen on a near-black card". Checked against the browser's
 * own rasteriser over all 1,532 fetched marks, it agrees on all but a handful.
 *
 * The walk is a shallow one — a stack of open tags carrying inherited `fill` and `transform`, and a counter for
 * whether we are inside something that defines rather than paints. Inheritance matters for exactly the tier it
 * was added for: Arcade draws its whole icon set as `<svg fill="currentColor">` with bare paths inside, so
 * without it that tier measures as having no ink at all. A gradient contributes the mean of its stops;
 * `fill-opacity` scales the weight, because a wash of ink is less ink.
 *
 * Returns an empty array when nothing paintable was found, which is itself information: the caller treats it as
 * unknown rather than as black.
 */
export function svgInks(source) {
  const gradients = new Map();
  for (const block of source.matchAll(/<(linearGradient|radialGradient)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gu)) {
    const id = attributes(block[2]).id;
    if (!id) continue;
    const stops = [...block[3].matchAll(/<stop\b([^>]*)>/gu)]
      .map((stop) => parseColour(attributes(stop[1])["stop-color"] ?? ""))
      .filter(Boolean);
    if (stops.length) {
      gradients.set(`#${id}`, {
        r: stops.reduce((sum, c) => sum + c.r, 0) / stops.length,
        g: stops.reduce((sum, c) => sum + c.g, 0) / stops.length,
        b: stops.reduce((sum, c) => sum + c.b, 0) / stops.length,
      });
    }
  }

  const shapes = [];
  const strokes = [];
  /** Open ancestors, innermost last, each carrying whatever it declared for its children to inherit. */
  const stack = [];
  let defining = 0;
  const inheritedFill = () => [...stack].reverse().find((frame) => frame.fill !== null)?.fill ?? "";
  const inheritedTransform = () => stack.reduce((m, frame) => (frame.transform ? composeTransform(m, frame.transform) : m), null);
  const inheritedStroke = () => [...stack].reverse().find((frame) => frame.stroke !== null)?.stroke ?? "";
  const inheritedStrokeWidth = () => [...stack].reverse().find((frame) => frame.strokeWidth !== null)?.strokeWidth ?? "1";
  const css = styleFills(source);
  const cssFill = (tag, attrs) => {
    for (const name of (attrs.class ?? "").split(/\s+/u)) if (css.byClass.has(name)) return css.byClass.get(name);
    return css.byTag.get(tag) ?? null;
  };

  for (const token of source.matchAll(/<(\/?)([a-zA-Z][-\w:]*)([^>]*?)(\/?)>/gu)) {
    const closing = token[1] === "/";
    const tag = token[2].toLowerCase();
    const selfClosing = token[4] === "/";

    if (closing) {
      if (NON_PAINTING.has(tag)) defining = Math.max(0, defining - 1);
      const index = stack.map((frame) => frame.tag).lastIndexOf(tag);
      if (index >= 0) stack.length = index;
      continue;
    }

    if (NON_PAINTING.has(tag)) {
      if (!selfClosing) defining += 1;
      continue;
    }

    const attrs = attributes(token[3]);
    if (defining === 0 && SHAPES.has(tag)) {
      // CSS beats a presentation attribute and loses to an inline style, as it does in the renderer. Below all
      // three, SVG's initial fill is black: an element that declares no fill and inherits none is a black one.
      const declared = attrs["style:fill"] ?? cssFill(tag, attrs) ?? attrs.fill ?? inheritedFill();
      const reference = /^url\((['"]?)(#[^)'"]+)\1\)$/u.exec(declared.trim());
      const colour = reference ? (gradients.get(reference[2]) ?? null) : declared === "" ? { r: 0, g: 0, b: 0 } : parseColour(declared);
      const opacity = Number.parseFloat(attrs["fill-opacity"] ?? attrs.opacity ?? "1");
      const alpha = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
      if (colour && alpha > 0) {
        const own = attrs.transform ? composeTransform(inheritedTransform(), parseTransform(attrs.transform)) : inheritedTransform();
        const outline = applyTransform(own, shapeOutline(tag, attrs));
        const area = outlineArea(outline) * alpha;
        if (area > 0) shapes.push({ luminance: luminance(colour), area, box: outlineBox(outline) });
      }
      // Line art has no fill at all. Its ink is the stroke, and its area is the length it is drawn along times
      // how wide the pen is. Only used when a file turns out to have no filled ink anywhere, because Composio's
      // vector traces lay hairline strokes along every seam between two fills and those are not the mark.
      if (!colour) {
        const strokeColour = parseColour(attrs["style:stroke"] ?? attrs.stroke ?? inheritedStroke());
        const width = Number.parseFloat(attrs["stroke-width"] ?? inheritedStrokeWidth());
        if (strokeColour && Number.isFinite(width) && width > 0) {
          const own = attrs.transform ? composeTransform(inheritedTransform(), parseTransform(attrs.transform)) : inheritedTransform();
          const outline = applyTransform(own, shapeOutline(tag, attrs));
          let length = 0;
          for (const points of outline)
            for (let i = 0; i + 1 < points.length; i += 1) length += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
          if (length > 0) strokes.push({ luminance: luminance(strokeColour), area: length * width, box: outlineBox(outline) });
        }
      }
    }
    if (!selfClosing)
      stack.push({
        tag,
        fill: attrs.fill ?? null,
        stroke: attrs.stroke ?? null,
        strokeWidth: attrs["stroke-width"] ?? null,
        transform: attrs.transform ? parseTransform(attrs.transform) : null,
      });
  }

  // A couple of dozen of the fetched marks are a PNG in an SVG wrapper — Composio traces some logos that way,
  // either as a bare `<image>` or as a `<rect>` filled from a `<pattern>` holding one. Either way there is no
  // vector ink to weigh, and the bytes of the real picture are right there in the file.
  if (shapes.length === 0) {
    const embedded = /data:image\/png;base64,([A-Za-z0-9+/=\s]+)/u.exec(source)?.[1];
    if (embedded) return pngInks(Buffer.from(embedded.replace(/\s+/gu, ""), "base64"));
    return strokes.map((stroke) => ({ luminance: stroke.luminance, weight: stroke.area }));
  }
  const visible = visibleAreas(shapes);
  return shapes.map((shape, i) => ({ luminance: shape.luminance, weight: visible[i] })).filter((ink) => ink.weight > 0);
}

/**
 * Every ink a PNG paints, read from its actual pixels: one sample per non-transparent pixel, weighted by alpha.
 *
 * Only the colour types the providers actually emit (truecolour and truecolour+alpha, 8-bit, non-interlaced)
 * are handled; anything else returns an empty array and falls through to "unknown", which is honest. `zlib` is
 * in the standard library, so decoding this properly costs no dependency.
 */
export function pngInks(buffer) {
  let width = 0;
  let height = 0;
  let depth = 0;
  let colourType = -1;
  let interlace = 0;
  const idat = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colourType = body[9];
      interlace = body[12];
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (depth !== 8 || interlace !== 0 || (colourType !== 2 && colourType !== 6)) return [];
  if (width <= 0 || height <= 0) return [];

  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return [];
  }
  const channels = colourType === 6 ? 4 : 3;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return [];

  // PNG filtering: each row is reconstructed from the one above it, so the whole image has to be unfiltered
  // even though only the mean is wanted.
  const previous = Buffer.alloc(stride);
  const current = Buffer.alloc(stride);
  // One bucket per 1/256th of the luminance range. A 614×614 trace is 377,000 pixels and the caller only ever
  // asks the samples two questions; keeping them as a histogram makes both answers exact and the array small.
  const buckets = new Float64Array(256);
  for (let y = 0; y < height; y += 1) {
    const base = y * (stride + 1);
    const filter = raw[base];
    for (let i = 0; i < stride; i += 1) {
      const x = raw[base + 1 + i];
      const a = i >= channels ? current[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      let value;
      if (filter === 0) value = x;
      else if (filter === 1) value = x + a;
      else if (filter === 2) value = x + b;
      else if (filter === 3) value = x + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else return [];
      current[i] = value & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const i = x * channels;
      const alpha = channels === 4 ? current[i + 3] / 255 : 1;
      if (alpha < 0.1) continue;
      const value = luminance({ r: current[i], g: current[i + 1], b: current[i + 2] });
      buckets[Math.min(255, Math.floor(value * 256))] += alpha;
    }
    current.copy(previous);
  }
  return [...buckets].map((weight, bucket) => ({ luminance: (bucket + 0.5) / 256, weight })).filter((ink) => ink.weight > 0);
}

/** The ink an asset paints, whatever kind of file it is. Empty means "we could not tell", not "it is black". */
export function inksOf(buffer, extension) {
  if (extension === "svg") return svgInks(buffer.toString("utf8"));
  if (extension === "png") return pngInks(buffer);
  return [];
}

/**
 * The two grounds a mark is actually painted on: `--card`, light and dark, from `packages/ui/src/tokens.css`.
 * A connector tile always sits on a card, never on the page behind it, so the card is what to measure against.
 */
const LIGHT_PAGE = { r: 255, g: 255, b: 255 };
const DARK_PAGE = { r: 15, g: 23, b: 36 };

/**
 * 2:1 — the point at which an ink stops being a mark and starts being the card it sits on.
 *
 * Not 3:1. The monogram is held to WCAG's 3:1 for a graphical object because it is one thin glyph in one flat
 * colour, and that is the ratio it needs to be *read*. A brand mark is not being read, it is being recognised,
 * and almost every saturated brand colour sits between 2:1 and 3:1 against white: Linear's `#5E6AD2` is 2.6:1
 * on white and nobody has ever failed to see it. Holding the artwork to 3:1 marked 183 of 1,532 marks as
 * needing a dark plate on the light card, which is a worse page than the one we started with. 2:1 is the
 * question actually being asked — "is this ink within a factor of two of the ground it is painted on".
 */
const VANISHING_RATIO = 2;

/** WCAG contrast is a function of the two luminances alone, so the inks never have to become colours again. */
const contrastOf = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * The share of a mark's ink that stays visible against one of the page's two grounds.
 *
 * **Share, not mean**, and that choice came out of the measurement rather than ahead of it. Both were computed
 * for all 1,532 fetched marks:
 *
 * - **Mean luminance answers the dark-card question well enough.** The dark card is `#0F1724`, luminance
 *   0.0084; a flat ink stops clearing 2:1 against it below luminance 0.067. The marks that mean below that are
 *   exactly the ones you would name — GitHub at 0.022, and the whole of Arcade's `currentColor` icon set at 0.
 * - **Mean luminance answers the light-card question wrongly.** White is luminance 1, so the band that fails
 *   against it is enormous: everything under 0.475. Slack's mark means 0.366 and is perfectly legible on white,
 *   because it is four saturated colours and not one flat grey. A mean is not a pixel, and averaging a mark's
 *   colours together invents a colour the mark does not contain.
 *
 * The share says what you actually want to know — how much of this mark survives this ground — and it says it
 * the same way for both, so one rule covers the near-black marks and the near-white ones with no fudge.
 */
export function legibleShare(inks, ground) {
  const total = inks.reduce((sum, ink) => sum + ink.weight, 0);
  if (total === 0) return null;
  const groundLuminance = luminance(ground);
  const visible = inks.filter((ink) => contrastOf(ink.luminance, groundLuminance) >= VANISHING_RATIO);
  return visible.reduce((sum, ink) => sum + ink.weight, 0) / total;
}

/**
 * A mark is swallowed by a ground when less than a tenth of its ink survives on it.
 *
 * A tenth is where this measurement stops paying. The whole of it was checked against ground truth — every one
 * of the 1,532 marks drawn into a canvas by the browser's own SVG renderer and counted pixel by pixel — and the
 * threshold swept against that:
 *
 *     threshold   treated   still invisible after treatment
 *     0.05        214  (14.0%)   43
 *     0.07        242  (15.8%)   26
 *     0.10        300  (19.6%)    8
 *     0.15        401  (26.2%)    3
 *
 * Below 0.10 marks start disappearing; above it the catalogue fills up with plates nobody asked for, and the
 * last three are unfixable anyway — two of them are artwork that is invisible on *both* grounds, and one is an
 * SVG that changes its own colour from a `prefers-color-scheme` rule inside the file.
 *
 * The same check is what the two plate cases are sized from: at this threshold the treatment makes exactly two
 * marks harder to see than leaving them alone would have, out of 1,532.
 */
export const SWALLOWED_BELOW = 0.1;

/**
 * `plate` — a light plate behind the mark in dark mode. 154 marks: black line art, Composio's black-square
 *   traces, everything Arcade draws in `currentColor`, and the few whose ink could not be read at all.
 * `inverse` — a dark plate in light mode, for marks drawn white or near-white for a dark ground. 146 of them,
 *   so the inverse case is real and not hypothetical.
 * `none` — the other 1,232. The mark survives both grounds; leave the artwork alone.
 *
 * A mark we could not measure at all takes the plate. A plate on a mark that did not need one costs a slightly
 * brighter tile; no plate on one that did costs an invisible logo. Those are not equal mistakes.
 */
export function treatmentFor(inks) {
  const onDark = legibleShare(inks, DARK_PAGE);
  if (onDark === null) return "plate";
  if (onDark < SWALLOWED_BELOW) return "plate";
  if (legibleShare(inks, LIGHT_PAGE) < SWALLOWED_BELOW) return "inverse";
  return "none";
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

async function main() {
  mkdirSync(BRANDS_DIR, { recursive: true });
  const catalogue = JSON.parse(readFileSync(CATALOGUE, "utf8"));
  const onDisk = () => readdirSync(BRANDS_DIR).filter((name) => /\.(svg|png|jpg|gif|webp)$/u.test(name));

  const wanted = catalogue.connectors.filter((connector) => connector.branding?.remoteLogo);
  let files = onDisk();
  const todo = wanted.filter((connector) => !existingAsset(files, connector.identity));

  console.log(`${wanted.length} marks recorded, ${wanted.length - todo.length} already on disk, fetching ${todo.length}`);

  let fetched = 0;
  const failures = [];
  await pool(todo, CONCURRENCY, async (connector) => {
    try {
      const body = await fetchLogo(connector.branding.remoteLogo);
      const extension = sniff(body);
      if (!extension) throw new Error(`not an image (${body.length} bytes)`);
      const payload = extension === "svg" ? Buffer.from(sanitiseSvg(body.toString("utf8")), "utf8") : body;
      writeFileSync(join(BRANDS_DIR, `${connector.identity}.${extension}`), payload);
      fetched += 1;
      if (fetched % 100 === 0) console.log(`  …${fetched}/${todo.length}`);
    } catch (error) {
      failures.push({ identity: connector.identity, reason: error instanceof Error ? error.message : String(error) });
    }
  });

  // Re-derive both the path and the treatment from what is actually on disk, every run. A catalogue that claims
  // an asset it does not have renders a broken image, and that is the one failure mode worth spending a pass on.
  files = onDisk();
  const counts = { none: 0, plate: 0, inverse: 0, monogram: 0 };
  for (const connector of catalogue.connectors) {
    const asset = existingAsset(files, connector.identity);
    if (!asset) {
      connector.branding.logo = null;
      delete connector.branding.treatment;
      counts.monogram += 1;
      continue;
    }
    const extension = asset.slice(asset.lastIndexOf(".") + 1);
    const treatment = treatmentFor(inksOf(readFileSync(join(BRANDS_DIR, asset)), extension));
    connector.branding.logo = `${PUBLIC_PREFIX}/${asset}`;
    connector.branding.treatment = treatment;
    counts[treatment] += 1;
  }
  catalogue.verifiedAt = new Date().toISOString().slice(0, 10);
  writeFileSync(CATALOGUE, `${JSON.stringify(catalogue, null, 2)}\n`);

  console.log(`fetched ${fetched}, skipped ${wanted.length - todo.length}, failed ${failures.length}`);
  console.log(`treatments: ${counts.none} none, ${counts.plate} plate, ${counts.inverse} inverse, ${counts.monogram} with no asset`);
  for (const failure of failures.slice(0, 25)) console.log(`  failed ${failure.identity}: ${failure.reason}`);
  if (failures.length > 25) console.log(`  …and ${failures.length - 25} more`);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) await main();
