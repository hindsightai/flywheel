"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";

import { AgentCharacter } from "./agent-character";
import { agentColorFromHue, paletteColorForSeed } from "./colors";

/**
 * One agent as its character. The color comes from the avatar seed, or from the id when the seed is empty, so an
 * agent has the same color on every page. The character is awake while the agent has a running run.
 */
export function AgentFace({ agent, working, size, className }: { agent: Pick<Agent, "id" | "name" | "avatarSeed">; working: boolean; size: number; className?: string }) {
  const t = useTranslations("agents.character");
  const color = agentColorFromHue(paletteColorForSeed(agent.avatarSeed || agent.id).hue);
  const state = working ? "active" : "idle";
  return <AgentCharacter color={color} state={state} size={size} label={t(state, { name: agent.name })} {...(className ? { className } : {})} />;
}
