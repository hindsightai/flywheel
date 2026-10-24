/**
 * P10a-ui: the drawn people of the game screen, ported from the approved prototype: the Chief on the stage and the
 * team in the strip. Every colour in this file is PAINT for a drawn character (skin, hair, a shirt, the whites of
 * eyes, a gold earring), never interface colour, so it is literal here and each line is marked for the token lint.
 * Pure functions over a 2D canvas context; nothing in here touches the DOM.
 */

export type Mood = "smile" | "grin" | "flat";

export interface Person {
  seed: number;
  skin: string;
  hair: string;
  /** 0 short, 1 a bob, 2 long, 3 pinned up with side locks (the Chief's). */
  hairStyle: 0 | 1 | 2 | 3;
  glasses: boolean;
  earrings: boolean;
  shirt: string;
  /** A jacket over the shirt, with a pale collar; the Chief wears one. */
  lapels?: boolean;
}

export const SKIN: readonly string[] = ["#F2C9A4", "#D9A066", "#A86B3C", "#6B4226", "#F7D7C4"]; /* token-lint-ignore */
export const HAIR: readonly string[] = ["#2B1B12", "#5A3A22", "#C9A063", "#1E1E2A", "#8C2F1F", "#D7D7E0"]; /* token-lint-ignore */
export const SHIRTS: readonly string[] = ["#E4482B", "#6FB6FF", "#E9B44C", "#C57BFF", "#43C99A", "#FF7AB6", "#9DF0CF"]; /* token-lint-ignore */

const INK = "#1a1a2e"; /* token-lint-ignore */ // eyes, mouth, glasses frames
const EYE_WHITE = "#fff"; /* token-lint-ignore */
const COLLAR = "#F1EEE7"; /* token-lint-ignore */
const EARRING = "#E9B44C"; /* token-lint-ignore */
const LAPEL_SHADE = "rgba(0,0,0,.18)";
const HAIR_SHEEN = "rgba(255,255,255,.18)";

/** Chief of Staff: a fixed face, so she is the same person on every company's stage. */
export const CHIEF: Person = { seed: 3, skin: "#D9A066", hair: "#5A3A22", hairStyle: 3, glasses: false, earrings: true, shirt: "#2b2f5a", lapels: true }; /* token-lint-ignore */

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Draws a person from the chest up, standing at (`cx`, `baseY`) at scale `s`, as they look at time `t` (ms): they
 * breathe, they blink now and then, and the mouth follows the mood. The same call at the same `t` draws the same thing.
 */
export function bust(ctx: CanvasRenderingContext2D, cx: number, baseY: number, s: number, p: Person, t: number, mood: Mood = "smile"): void {
  const breathe = Math.sin(t / 900 + p.seed) * 1.2 * s;
  ctx.save();
  ctx.translate(cx, baseY + breathe);
  // Shoulders and shirt.
  ctx.fillStyle = p.shirt;
  roundRect(ctx, -40 * s, -46 * s, 80 * s, 60 * s, 14 * s);
  ctx.fill();
  if (p.lapels) {
    ctx.fillStyle = LAPEL_SHADE;
    ctx.beginPath();
    ctx.moveTo(-10 * s, -46 * s);
    ctx.lineTo(0, -20 * s);
    ctx.lineTo(10 * s, -46 * s);
    ctx.fill();
    ctx.fillStyle = COLLAR;
    ctx.beginPath();
    ctx.moveTo(-9 * s, -46 * s);
    ctx.lineTo(0, -30 * s);
    ctx.lineTo(9 * s, -46 * s);
    ctx.fill();
  }
  // Neck.
  ctx.fillStyle = p.skin;
  ctx.fillRect(-8 * s, -62 * s, 16 * s, 20 * s);
  // Side locks go behind the head.
  if (p.hairStyle === 3) {
    ctx.fillStyle = p.hair;
    roundRect(ctx, -30 * s, -90 * s, 12 * s, 56 * s, 6 * s);
    ctx.fill();
    roundRect(ctx, 18 * s, -90 * s, 12 * s, 56 * s, 6 * s);
    ctx.fill();
  }
  // Head.
  ctx.beginPath();
  ctx.ellipse(0, -80 * s, 21 * s, 24 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = p.skin;
  ctx.fill();
  // Hair.
  ctx.fillStyle = p.hair;
  if (p.hairStyle === 0) {
    ctx.beginPath();
    ctx.ellipse(0, -90 * s, 22 * s, 18 * s, 0, Math.PI, 2 * Math.PI);
    ctx.fill();
  }
  if (p.hairStyle === 1) {
    ctx.beginPath();
    ctx.ellipse(0, -92 * s, 23 * s, 20 * s, 0, Math.PI, 2 * Math.PI);
    ctx.fill();
    ctx.fillRect(-23 * s, -92 * s, 46 * s, 10 * s);
  }
  if (p.hairStyle === 2) {
    ctx.beginPath();
    ctx.ellipse(0, -90 * s, 23 * s, 19 * s, 0, Math.PI, 2 * Math.PI);
    ctx.fill();
    ctx.fillRect(-23 * s, -90 * s, 9 * s, 30 * s);
    ctx.fillRect(14 * s, -90 * s, 9 * s, 30 * s);
  }
  if (p.hairStyle === 3) {
    ctx.beginPath();
    ctx.ellipse(0, -95 * s, 23 * s, 14 * s, 0, Math.PI, 2 * Math.PI);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-23 * s, -95 * s);
    ctx.quadraticCurveTo(-10 * s, -90 * s, 2 * s, -96 * s);
    ctx.quadraticCurveTo(14 * s, -92 * s, 23 * s, -95 * s);
    ctx.lineTo(23 * s, -97 * s);
    ctx.lineTo(-23 * s, -97 * s);
    ctx.fill();
    ctx.strokeStyle = HAIR_SHEEN;
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.moveTo(-6 * s, -104 * s);
    ctx.quadraticCurveTo(-8 * s, -98 * s, -12 * s, -94 * s);
    ctx.stroke();
  }
  // Eyes: a blink every so often, offset per person so a team never blinks in unison.
  const blink = Math.floor(t / 160 + p.seed * 10) % 29 === 0;
  ctx.fillStyle = INK;
  if (blink) {
    ctx.fillRect(-10 * s, -80 * s, 6 * s, 1.5 * s);
    ctx.fillRect(4 * s, -80 * s, 6 * s, 1.5 * s);
  } else {
    ctx.beginPath();
    ctx.ellipse(-7 * s, -80 * s, 2.6 * s, 3 * s, 0, 0, 7);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(7 * s, -80 * s, 2.6 * s, 3 * s, 0, 0, 7);
    ctx.fill();
    ctx.fillStyle = EYE_WHITE;
    ctx.fillRect(-7.5 * s, -82 * s, 1.2 * s, 1.2 * s);
    ctx.fillRect(6.5 * s, -82 * s, 1.2 * s, 1.2 * s);
  }
  // Brows.
  ctx.strokeStyle = p.hair;
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  ctx.moveTo(-11 * s, -87 * s);
  ctx.lineTo(-3 * s, -88 * s);
  ctx.moveTo(3 * s, -88 * s);
  ctx.lineTo(11 * s, -87 * s);
  ctx.stroke();
  // Mouth.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  if (mood === "smile") ctx.arc(0, -70 * s, 5 * s, 0.15 * Math.PI, 0.85 * Math.PI);
  else if (mood === "grin") ctx.arc(0, -71 * s, 7 * s, 0.1 * Math.PI, 0.9 * Math.PI);
  else {
    ctx.moveTo(-4 * s, -68 * s);
    ctx.lineTo(4 * s, -68 * s);
  }
  ctx.stroke();
  if (p.earrings) {
    ctx.fillStyle = EARRING;
    ctx.beginPath();
    ctx.arc(-21 * s, -72 * s, 1.8 * s, 0, 7);
    ctx.arc(21 * s, -72 * s, 1.8 * s, 0, 7);
    ctx.fill();
  }
  if (p.glasses) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2 * s;
    ctx.strokeRect(-13 * s, -84 * s, 11 * s, 8 * s);
    ctx.strokeRect(2 * s, -84 * s, 11 * s, 8 * s);
  }
  ctx.restore();
}

/** A name to a stable small number in [0, 97), so the same person always gets the same face. */
export function hashSeed(str: string): number {
  let h = 7;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 97;
}

/** A person from a seed: every feature is a function of it, so `mk(hashSeed(name))` is deterministic. */
export function mk(seed: number, shirt?: string): Person {
  return {
    seed,
    skin: SKIN[seed % SKIN.length] as string,
    hair: HAIR[(seed * 7) % HAIR.length] as string,
    hairStyle: (seed % 4) as Person["hairStyle"],
    glasses: seed % 5 === 1,
    earrings: seed % 3 === 0,
    shirt: shirt ?? (SHIRTS[seed % SHIRTS.length] as string),
  };
}
