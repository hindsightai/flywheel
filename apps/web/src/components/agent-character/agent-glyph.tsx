import { idleColor, oklchToSrgb, rgbToHex, type Oklch } from "./colors";

/** Six stalks, each from the body to an eye at its tip, in a 64-unit box. The two top ones lean in, as in the mark. */
const STALKS: readonly { d: string; tip: [number, number] }[] = [
  { d: "M27 26 C26 20 23 16 21 12", tip: [21, 12] },
  { d: "M37 26 C38 20 41 16 43 12", tip: [43, 12] },
  { d: "M18 34 C14 32 11 28 9.5 24", tip: [9.5, 24] },
  { d: "M46 34 C50 32 53 28 54.5 24", tip: [54.5, 24] },
  { d: "M17 44 C13 45 11 47 9.5 50", tip: [9.5, 50] },
  { d: "M47 44 C51 45 53 47 54.5 50", tip: [54.5, 50] },
];

/**
 * The agent character as a flat, static icon. It costs one SVG, so a card, a thread or an audit row can show the
 * agent without the WebGL canvas the rail and the agent page use. Awake, the eyes are open in the agent's color.
 * Idle, the color is muted and the eyes are closed, as the 3D character shows it.
 */
export function AgentGlyph({ color, awake = false, size = 20, label, className }: { color: Oklch; awake?: boolean; size?: number; label?: string; className?: string }) {
  const body = rgbToHex(oklchToSrgb(awake ? color : idleColor(color)));
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={className} style={{ flexShrink: 0 }}>
      <g stroke={body} strokeWidth={6} strokeLinecap="round" fill="none">
        {STALKS.map((stalk) => (
          <path key={stalk.d} d={stalk.d} />
        ))}
      </g>
      {STALKS.map(({ tip: [x, y] }) => (
        <g key={`${x}-${y}`}>
          <circle cx={x} cy={y} r={6} fill={body} />
          {awake ? <circle cx={x} cy={y} r={2.6} fill="#fff" /> : <path d={`M${x - 2.8} ${y + 0.4} Q${x} ${y + 2.4} ${x + 2.8} ${y + 0.4}`} stroke="#fff" strokeWidth={1.6} strokeLinecap="round" fill="none" />}
        </g>
      ))}
      <ellipse cx={32} cy={39} rx={19.5} ry={17} fill={body} />
      {awake ? (
        <>
          <path d="M17 39 Q32 26 47 39 Q32 52 17 39 Z" fill="#fff" />
          <circle cx={32} cy={39} r={6} fill={body} />
          <circle cx={32} cy={39} r={2.2} fill="#fff" />
        </>
      ) : (
        <path d="M19 39 Q32 48 45 39" stroke="#fff" strokeWidth={3.4} strokeLinecap="round" fill="none" />
      )}
    </svg>
  );
}
