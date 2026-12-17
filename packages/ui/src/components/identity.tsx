import * as React from "react";
import { cn } from "../lib/utils";

const PALETTES = 10;

/** FNV-1a over the id, so an agent keeps its colours for life and two agents rarely share one. */
export function identityPalette(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % PALETTES) + 1;
}

const sizes = {
  xs: { box: "size-5 rounded-[5px]", face: 10 },
  sm: { box: "size-6 rounded-[6px]", face: 12 },
  md: { box: "size-8 rounded-[8px]", face: 16 },
  lg: { box: "size-12 rounded-[12px]", face: 24 },
  xl: { box: "size-[72px] rounded-[18px]", face: 36 },
} as const;

export interface IdentityProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** What the palette is chosen from — the agent's id, never its name, so a rename keeps the face. */
  id: string;
  name: string;
  size?: keyof typeof sizes;
  /** A square without the face: a thing (a skill, a company), not someone. */
  plain?: boolean;
}

/**
 * P9 rule 5: an agent is an Identity; a person is an Avatar (initials in a circle). A rounded square on one of
 * ten gradient pairs, with a small geometric face — two dots and an arc — so a company of agents reads as a
 * company of someones rather than a list of initials. Drawn here from scratch.
 */
export function Identity({ id, name, size = "md", plain = false, className, style, ...props }: IdentityProps) {
  const palette = identityPalette(id);
  const { box, face } = sizes[size];
  return (
    <span
      role="img"
      aria-label={name}
      data-identity-palette={palette}
      className={cn("identity-mark inline-flex shrink-0 select-none items-center justify-center text-fg-on-accent", box, className)}
      style={style}
      {...props}
    >
      {plain ? (
        <span className="font-semibold" style={{ fontSize: face * 0.6 }}>
          {name.trim().charAt(0).toUpperCase()}
        </span>
      ) : (
        <svg aria-hidden viewBox="0 0 24 24" width={face} height={face} className="opacity-90">
          <circle cx="8.5" cy="10" r="1.6" fill="currentColor" />
          <circle cx="15.5" cy="10" r="1.6" fill="currentColor" />
          <path d="M8 15.2c1.2 1.3 2.5 2 4 2s2.8-.7 4-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
