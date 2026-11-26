import {
  AGENT_CHROMA,
  AGENT_LIGHTNESS,
  AGENT_PALETTE,
  agentColorFromHue,
  hashSeed,
  IDLE_CHROMA_SHARE,
  idleColor,
  oklchToSrgb,
  oklchToSrgbUnclamped,
  paletteColorForSeed,
  relativeLuminance,
  rgbToHex,
} from "../../../src/components/agent-character/colors";

describe("oklchToSrgb", () => {
  it("maps white and black to the sRGB ends", () => {
    expect(rgbToHex(oklchToSrgb({ l: 1, c: 0, h: 0 }))).toBe("#ffffff");
    expect(rgbToHex(oklchToSrgb({ l: 0, c: 0, h: 0 }))).toBe("#000000");
  });

  it("maps the reference OKLCH values of the sRGB primaries to the primaries", () => {
    expect(rgbToHex(oklchToSrgb({ l: 0.627955, c: 0.257683, h: 29.2339 }))).toBe("#ff0000");
    expect(rgbToHex(oklchToSrgb({ l: 0.86644, c: 0.294827, h: 142.4953 }))).toBe("#00ff00");
    expect(rgbToHex(oklchToSrgb({ l: 0.452014, c: 0.313214, h: 264.052 }))).toBe("#0000ff");
  });

  it("reduces the chroma of a color outside the gamut and keeps every channel in range", () => {
    const wild = { l: 0.66, c: 0.4, h: 200 };
    const raw = oklchToSrgbUnclamped(wild);
    expect([raw.r, raw.g, raw.b].some((v) => v < 0 || v > 1)).toBe(true);
    const fitted = oklchToSrgb(wild);
    for (const v of [fitted.r, fitted.g, fitted.b]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe("agentColorFromHue", () => {
  it("keeps the shared lightness and chroma and wraps the hue", () => {
    expect(agentColorFromHue(400)).toEqual({ l: AGENT_LIGHTNESS, c: AGENT_CHROMA, h: 40 });
    expect(agentColorFromHue(-30).h).toBe(330);
  });
});

describe("palette", () => {
  it("has ten hues spread evenly", () => {
    expect(AGENT_PALETTE).toHaveLength(10);
    const hues = AGENT_PALETTE.map((p) => p.hue);
    for (let i = 1; i < hues.length; i += 1) expect(hues[i]! - hues[i - 1]!).toBe(36);
  });
});

describe("paletteColorForSeed", () => {
  it("gives the same color for the same seed", () => {
    expect(paletteColorForSeed("agent-42")).toEqual(paletteColorForSeed("agent-42"));
  });

  it("uses the FNV-1a hash", () => {
    expect(hashSeed("")).toBe(0x811c9dc5);
    expect(hashSeed("a")).toBe(0xe40c292c);
  });

  it("spreads many seeds over every palette color", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) seen.add(paletteColorForSeed(`seed-${i}`).name);
    expect(seen.size).toBe(AGENT_PALETTE.length);
  });
});

describe("idleColor", () => {
  it("keeps the lightness and the hue, and lowers the chroma", () => {
    const red = agentColorFromHue(25);
    expect(idleColor(red)).toEqual({ l: red.l, h: red.h, c: red.c * IDLE_CHROMA_SHARE });
    // Muted, not grey: the idle color still has a hue.
    const rgb = oklchToSrgb(idleColor(red));
    expect(rgb.r - rgb.b).toBeGreaterThan(0.05);
  });
});
