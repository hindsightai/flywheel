import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inksOf, legibleShare, sanitiseSvg, sniff, svgInks, treatmentFor } from "./fetch-connector-logos.mjs";

/**
 * The catalogue claims a file on disk for 1,532 of its connectors, and a claim about a file is checkable.
 * These run against the real catalogue and the real assets rather than fixtures, because the failure this
 * suite exists to catch — an entry that points at a mark we do not have — only exists in the real pair.
 */
const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGUE = JSON.parse(readFileSync(join(repo, "packages", "shared", "src", "connectors", "catalogue.json"), "utf8"));
const WEB_PUBLIC = join(repo, "apps", "web", "public");

const entry = (identity) => {
  const found = CATALOGUE.connectors.find((connector) => connector.identity === identity);
  assert.ok(found, `the catalogue no longer has a connector called ${identity}; pick another real one`);
  return found;
};
const assetOf = (identity) => readFileSync(join(WEB_PUBLIC, entry(identity).branding.logo));

test("every connector that claims a local mark has one on disk", () => {
  const claimed = CATALOGUE.connectors.filter((connector) => connector.branding.logo);
  assert.ok(claimed.length > 1000, `only ${claimed.length} connectors claim a mark — did the fetch run?`);

  const missing = claimed.filter((connector) => !connector.branding.logo.startsWith("/") || !existsSync(join(WEB_PUBLIC, connector.branding.logo)));
  assert.deepEqual(
    missing.map((connector) => `${connector.identity} -> ${connector.branding.logo}`),
    [],
  );
});

test("a connector with no mark claims none, rather than a path that would render broken", () => {
  const withoutAsset = CATALOGUE.connectors.filter((connector) => !connector.branding.logo);
  // `anthropic` has no `remoteLogo` at all; `luma`'s 404s at the provider. Both must fall back, not point.
  assert.equal(entry("anthropic").branding.logo, null);
  assert.equal(entry("luma").branding.logo, null);
  for (const connector of withoutAsset) assert.equal(connector.branding.treatment, undefined, `${connector.identity} has a treatment but no mark`);
});

test("every claimed mark carries a treatment the page knows how to render", () => {
  for (const connector of CATALOGUE.connectors) {
    if (!connector.branding.logo) continue;
    assert.ok(["none", "plate", "inverse"].includes(connector.branding.treatment), `${connector.identity} has treatment ${connector.branding.treatment}`);
  }
});

/**
 * The two ends of the measurement, on real marks rather than invented ones. GitHub's is a single `#24292F`
 * path — the case the whole treatment exists for — and Slack's is four saturated colours that need no help on
 * either card. If these two ever come out the same way, the measurement has stopped measuring.
 */
test("a near-black mark is plated and a mid-tone one is left alone", () => {
  assert.equal(entry("github").branding.treatment, "plate");
  assert.equal(entry("slack").branding.treatment, "none");

  const darkCard = { r: 15, g: 23, b: 36 };
  assert.ok(legibleShare(inksOf(assetOf("github"), "svg"), darkCard) < 0.1, "GitHub's mark should be swallowed by the dark card");
  assert.ok(legibleShare(inksOf(assetOf("slack"), "svg"), darkCard) > 0.9, "Slack's mark should survive the dark card");
});

test("a near-white mark is plated the other way round", () => {
  const white = { r: 255, g: 255, b: 255 };
  const inverted = CATALOGUE.connectors.filter((connector) => connector.branding.treatment === "inverse");
  assert.ok(inverted.length > 0, "the inverse case was measured as real; it should still be");
  for (const connector of inverted.slice(0, 10)) {
    assert.ok(legibleShare(inksOf(readFileSync(join(WEB_PUBLIC, connector.branding.logo)), "svg"), white) < 0.1, `${connector.identity} is marked inverse but survives white`);
  }
});

test("ink inside a clipPath is not ink", () => {
  // The bug this guards: GitHub ships a black path plus a white rect in a <clipPath>, and counting that rect
  // measures the blackest mark in the catalogue as light enough to need nothing.
  const black = '<svg><g clip-path="url(#c)"><path d="M0 0H99V99H0Z" fill="#24292F"/></g><defs><clipPath id="c"><rect width="99" height="99" fill="white"/></clipPath></defs></svg>';
  assert.equal(treatmentFor(svgInks(black)), "plate");
});

test("a bare path inherits the root fill, which is how Arcade draws its whole icon set", () => {
  const inherited = '<svg fill="currentColor"><path d="M0 0H99V99H0Z"/></svg>';
  assert.equal(treatmentFor(svgInks(inherited)), "plate");
  const lifted = '<svg fill="#ffffff"><path d="M0 0H99V99H0Z"/></svg>';
  assert.equal(treatmentFor(svgInks(lifted)), "inverse");
});

/**
 * The measurement's own cliff edge, in the shape the catalogue's artwork actually comes in. Composio's vector
 * traces are a full-bleed background with the mark drawn on top of it, so whichever of the two the reading
 * counts as the ink decides the treatment — and counting the background is counting paint nobody can see.
 */
test("a shape covered by a later one is not ink", () => {
  // A 100×100 white page with a 20×80 black bar on it: 10,000 square units laid down, 1,600 of them covered.
  const inks = svgInks('<svg><path fill="#ffffff" d="M0 0H100V100H0Z"/><rect fill="#000000" x="40" y="10" width="20" height="80"/></svg>');
  assert.deepEqual(
    inks.map((ink) => ink.weight),
    [8400, 1600],
  );

  // And the consequence, which is the whole reason for it: a bar thin enough to be swallowed sends a mark that
  // is 96% white to the dark plate, where measuring the white as 10,000 units of ink would have said "none".
  const thin = '<svg><path fill="#ffffff" d="M0 0H100V100H0Z"/><rect fill="#000000" x="48" y="10" width="4" height="80"/></svg>';
  assert.equal(treatmentFor(svgInks(thin)), "inverse");
});

test("a fill from the file's own stylesheet beats the attribute, as it does in the renderer", () => {
  const styled = '<svg><style>.bg{fill:#ffffff}</style><rect class="bg" width="100" height="100"/></svg>';
  assert.equal(treatmentFor(svgInks(styled)), "inverse");
  // Without the stylesheet the same rect has no fill at all, which in SVG means black — the opposite answer.
  assert.equal(treatmentFor(svgInks('<svg><rect width="100" height="100"/></svg>')), "plate");
});

/**
 * A pale stroke, deliberately: an unread mark is plated, so asserting that dark line art is plated would pass
 * whether the stroke was read or not. `inverse` is an answer only the stroke itself can produce.
 */
test("line art is measured by its stroke, because that is all the ink it has", () => {
  const pale = '<svg fill="none" stroke="#eeeeee" stroke-width="3"><path d="M10 10L90 10L90 90"/></svg>';
  assert.equal(treatmentFor(svgInks(pale)), "inverse");
  assert.equal(treatmentFor(svgInks('<svg fill="none" stroke="#111111" stroke-width="3"><path d="M10 10L90 10L90 90"/></svg>')), "plate");
});

test("a mark we cannot read at all is plated rather than assumed safe", () => {
  assert.equal(treatmentFor([]), "plate");
  assert.equal(treatmentFor(inksOf(Buffer.from("not an image"), "bmp")), "plate");
});

test("a file is identified by its own bytes, not by what the server claimed", () => {
  assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), "svg");
  assert.equal(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "png");
  assert.equal(sniff(Buffer.from("<!doctype html><html><body>404</body></html>")), null);
});

test("script is stripped from artwork before it is served from our origin", () => {
  const hostile = '<svg onload="alert(1)"><script>alert(2)</script><path d="M0 0H9V9H0Z" fill="#fff"/></svg>';
  const clean = sanitiseSvg(hostile);
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("onload"));
  assert.ok(clean.includes('fill="#fff"'));
});
