"use client";

import { useState } from "react";
import type { ConnectorLogoTreatment } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { brandGlyph, logoPalette } from "@/lib/connector-brand";

/**
 * One tile, one size, one radius, for every connector there will ever be.
 *
 * What goes inside it is the provider's own mark where we have one. `scripts/fetch-connector-logos.mjs` fetched
 * 1,532 of them once and checked them in, so the grid serves everything from our own origin: a catalogue that
 * pulled fifteen hundred images from two hosts at browse time would hand those hosts the operator's reading
 * list and paint at the speed of the slowest of them.
 *
 * The uniformity is still the point, and three things hold it together:
 *
 * - **The tile is unchanged.** Same box, same radius, same brand tint behind the artwork, whether the tile
 *   holds a logo, a hand-drawn glyph or two letters. A directory that renders each service's artwork at its own
 *   aspect ratio on its own ground reads as a ransom note.
 * - **A mark drawn for one ground gets a plate on the other.** Black line art vanishes on our dark card and
 *   white-on-transparent marks vanish on our light one; recolouring somebody's logo is not an option, so the
 *   tile puts a plate behind it. Which marks need which was measured from their own pixels at fetch time and
 *   recorded as `branding.treatment`, not guessed here.
 * - **Nothing here can show a broken image.** No asset, or an asset that fails to load, falls through to the
 *   same glyph-or-initials tile this component has always drawn, which is a finished state and not a gap.
 *
 * The two themes are two pairs of custom properties and a data attribute rather than two rendered trees, so
 * there is one element in the DOM and one thing to inspect. `globals.css` reads them. Nothing here sets
 * `background-color` or `color` inline, because an inline declaration would outrank the dark rule and the tile
 * would keep its light palette in the dark.
 */
export function ConnectorLogo({
  slug,
  name,
  logo = null,
  treatment,
  size = 40,
  className,
}: {
  slug: string;
  name: string;
  logo?: string | null;
  treatment?: ConnectorLogoTreatment | undefined;
  size?: number;
  className?: string;
}) {
  // A provider can retire an asset between the fetch and the page view. One failed load drops this tile to its
  // monogram for the rest of the session; it does not retry, because a URL that 404s once will 404 again.
  const [assetBroken, setAssetBroken] = useState(false);
  const asset = logo && !assetBroken ? logo : null;

  const glyph = brandGlyph(slug);
  const palette = logoPalette(slug, name);
  const initials =
    name
      .replace(/[^\p{L}\p{N} ]/gu, " ")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0] ?? "")
      .join("")
      .toUpperCase() || "?";

  return (
    <span
      aria-hidden="true"
      data-connector-logo={slug}
      data-logo-treatment={asset ? (treatment ?? "none") : undefined}
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-border/40", className)}
      style={
        {
          width: size,
          height: size,
          "--logo-tint": palette.light.tint,
          "--logo-ink": palette.light.ink,
          "--logo-tint-dark": palette.dark.tint,
          "--logo-ink-dark": palette.dark.ink,
        } as React.CSSProperties
      }
    >
      {asset ? (
        // Proportional padding rather than a fixed one: the same tile is drawn at 32px in the catalogue and
        // 40px beside an account, and a mark has to sit off the tile's edge — and off a plate's edge — at both.
        <img
          src={asset}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
          style={{ padding: Math.round(size * 0.16) }}
          onError={() => setAssetBroken(true)}
        />
      ) : glyph ? (
        <svg viewBox="0 0 24 24" width={size * 0.55} height={size * 0.55} fill="currentColor" role="presentation" focusable="false">
          <path d={glyph} />
        </svg>
      ) : (
        <span style={{ fontSize: size * 0.36, lineHeight: 1 }} className="font-semibold tracking-tight">
          {initials}
        </span>
      )}
    </span>
  );
}
