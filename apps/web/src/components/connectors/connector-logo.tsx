import { cn } from "@hindsight-os/ui";
import { brandGlyph, logoPalette } from "@/lib/connector-brand";

/**
 * One tile, one size, one radius, for every connector there will ever be.
 *
 * The uniformity is the point. A directory that renders each service's own artwork at its own aspect ratio reads
 * as a ransom note, and half of it disappears in one theme or the other — a black GitHub mark on a near-black
 * page, a pale Snapchat mark on a white one. So nothing here renders a provider's own image: a connector is one
 * single-colour glyph on a tint of its own brand colour, and both colours come from `logoPalette`, which pushes
 * them until they clear a contrast floor against the theme they will actually be painted on.
 *
 * A connector we have no glyph for gets the same tile with its initials in it, so an unknown service looks like a
 * member of the set rather than like a missing image.
 *
 * The two themes are two pairs of custom properties rather than two rendered trees, so there is one element in
 * the DOM and one thing to inspect. `globals.css` reads them: `[data-connector-logo]` for light, `.dark
 * [data-connector-logo]` for dark. Nothing here sets `background-color` or `color` inline, because an inline
 * declaration would outrank the dark rule and the tile would keep its light palette in the dark.
 */
export function ConnectorLogo({ slug, name, size = 40, className }: { slug: string; name: string; size?: number; className?: string }) {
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
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[10px] border border-border/40", className)}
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
      {glyph ? (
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
