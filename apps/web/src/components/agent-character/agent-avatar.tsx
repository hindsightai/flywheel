"use client";

import { cn } from "@hindsight-os/ui";
import { useCompanyMaybe } from "@/components/company-context";
import { useAgents } from "@/lib/api/agents";
import { useWorkingAgents } from "@/lib/api/runs";
import { AgentGlyph } from "./agent-glyph";
import { agentColorFromHue, paletteColorForSeed } from "./colors";

/** The sizes the old letter marks had, in pixels, so a row keeps its height. */
const PIXELS = { xs: 20, sm: 24, md: 32, lg: 40 } as const;
export type AgentAvatarSize = keyof typeof PIXELS;

/**
 * One agent as its flat character, for a row, a card or a thread. The rail and the agent page draw the 3D one.
 *
 * The color comes from the agent's avatar seed, read from the agents list the page already holds, so this icon and
 * the 3D character are the same color. The eyes are open while the agent has a running run. The label is the name
 * alone, as the letter mark's was, because the row beside it says what the agent is doing.
 */
export function AgentAvatar({ id, name, size = "xs", className }: { id: string; name: string; size?: AgentAvatarSize | number; className?: string | undefined }) {
  const company = useCompanyMaybe();
  const agents = useAgents(company?.id ?? "", { enabled: Boolean(company) });
  const working = useWorkingAgents(company?.id ?? "", { enabled: Boolean(company) }).has(id);
  const seed = agents.data?.find((agent) => agent.id === id)?.avatarSeed || id;
  const pixels = typeof size === "number" ? size : PIXELS[size];
  return (
    <span data-agent-avatar={id} className={cn("inline-flex shrink-0 items-center justify-center", className)} style={{ width: pixels, height: pixels }}>
      <AgentGlyph color={agentColorFromHue(paletteColorForSeed(seed).hue)} awake={working} size={pixels} label={name} />
    </span>
  );
}
