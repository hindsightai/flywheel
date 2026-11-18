"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";

import { AgentCharacter } from "./agent-character";
import { AgentGlyph } from "./agent-glyph";
import { agentColorFromHue, paletteColorForSeed } from "./colors";
import { useGpuWebGL } from "./webgl";

/**
 * One agent as its character. The color comes from the avatar seed, or from the id when the seed is empty, so an
 * agent has the same color on every page. The character is awake while the agent has a running run.
 *
 * A browser with no GPU shows the still image of the character. See `hasGpuWebGL`.
 */
export function AgentFace({ agent, working, size, className }: { agent: Pick<Agent, "id" | "name" | "avatarSeed">; working: boolean; size: number; className?: string }) {
  const t = useTranslations("agents.character");
  const gpu = useGpuWebGL();
  const palette = paletteColorForSeed(agent.avatarSeed || agent.id);
  const state = working ? "active" : "idle";
  const label = t(state, { name: agent.name });
  if (!gpu) return <AgentGlyph color={palette} size={size} label={label} {...(className ? { className } : {})} />;
  const color = agentColorFromHue(palette.hue);
  return <AgentCharacter color={color} state={state} size={size} label={label} {...(className ? { className } : {})} />;
}
