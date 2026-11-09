import Image from "next/image";
import type { AgentColor } from "./colors";

/**
 * The agent character as a still image: the same 3D character the rail draws, awake, photographed once per palette
 * color into `public/agents/<color>.png` by `scripts/render-agent-stills.mjs`. A card, a thread or an audit row
 * shows the agent with one image, without the WebGL canvas.
 */
export function AgentGlyph({ color, size = 20, label, className }: { color: AgentColor; size?: number; label?: string; className?: string }) {
  return <Image src={`/agents/${color.name}.png`} alt={label ?? ""} aria-hidden={label ? undefined : true} width={size} height={size} unoptimized draggable={false} className={className} style={{ flexShrink: 0 }} />;
}
