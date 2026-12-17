import { brandGlyph, CONTRAST_FLOOR, contrast, KNOWN_BRAND_SLUGS, logoPalette, luminance, parseHex } from "../../src/lib/connector-brand";

/**
 * "Looks nice in both light and dark mode" is a claim, and a claim about colour is checkable. These assert the
 * floor rather than the appearance: every connector's glyph must stay legible on both of the page's backgrounds,
 * including the brands that are pure black and the ones that are nearly white, which is exactly where picking the
 * brand colour and hoping goes wrong.
 */
const LIGHT = parseHex("#ffffff")!;
const DARK = parseHex("#17171a")!;

const ink = (slug: string, theme: "light" | "dark") => parseHex(logoPalette(slug)[theme].ink)!;

describe("a connector's colours", () => {
  it.each(KNOWN_BRAND_SLUGS)("%s clears the contrast floor on both backgrounds", (slug) => {
    expect(contrast(ink(slug, "light"), LIGHT)).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
    expect(contrast(ink(slug, "dark"), DARK)).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
  });

  /**
   * The two cases the floor exists for. GitHub is `#181717` and would be invisible in the dark if the brand hex
   * were painted as given; the dark ink must therefore be lighter than the brand, not equal to it.
   */
  it("lifts a near-black brand off a dark page instead of painting it as given", () => {
    const darkInk = ink("github", "dark");
    expect(luminance(darkInk)).toBeGreaterThan(luminance(parseHex("#181717")!));
    expect(contrast(darkInk, DARK)).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
  });

  it("keeps a mid-tone brand close to itself, because the floor is a floor and not a filter", () => {
    // Linear's #5E6AD2 already clears 3:1 on white, so the light ink should be the brand, untouched.
    expect(logoPalette("linear").light.ink).toBe("#5e6ad2");
  });

  it("gives a connector we have never seen a stable colour of its own", () => {
    const first = logoPalette("some-unknown-service");
    expect(logoPalette("some-unknown-service")).toEqual(first);
    expect(logoPalette("a-different-service")).not.toEqual(first);
    expect(contrast(parseHex(first.light.ink)!, LIGHT)).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
    expect(contrast(parseHex(first.dark.ink)!, DARK)).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
  });

  it("treats a slug's separators as the same connector, so composio and Composio are one brand", () => {
    expect(logoPalette("google-drive")).toEqual(logoPalette("google_drive"));
    expect(brandGlyph("GitHub")).toBe(brandGlyph("github"));
  });

  it("has no glyph for an unknown connector, which is what sends it to initials", () => {
    expect(brandGlyph("some-unknown-service")).toBeUndefined();
  });

  /** A tile nobody can see is not a tile. The tint is translucent, so it is checked for presence, not contrast. */
  it("tints the tile more heavily in the dark, where a 12% wash does not register", () => {
    for (const slug of KNOWN_BRAND_SLUGS) {
      const { light, dark } = logoPalette(slug);
      expect(light.tint).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0\.12\)$/);
      expect(dark.tint).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0\.22\)$/);
    }
  });

  it("reads both hex forms and refuses anything else", () => {
    expect(parseHex("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex("635BFF")).toEqual({ r: 99, g: 91, b: 255 });
    expect(parseHex("not a colour")).toBeNull();
  });
});
