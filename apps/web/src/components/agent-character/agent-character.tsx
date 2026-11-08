"use client";

import dynamic from "next/dynamic";

import type { Oklch } from "./colors";

export type AgentCharacterState = "idle" | "active";

export type AgentCharacterProps = {
  /** The agent color. Use `agentColorFromHue` or a palette hue so every agent has the same lightness and chroma. */
  color: Oklch;
  state: AgentCharacterState;
  /** The width and height of the square canvas, in CSS pixels. */
  size: number;
  className?: string;
  /** The accessible name of the character. */
  label?: string;
};

// three.js is large. The scene loads only in the browser and only on a page that renders this component,
// so no other page carries it in its bundle.
const AgentCharacterScene = dynamic(() => import("./agent-character-scene"), {
  ssr: false,
  loading: () => null,
});

/** At this size and below the character is an icon: closer framing and no floor shadow. */
const COMPACT_MAX = 48;

export function AgentCharacter({ color, state, size, className, label }: AgentCharacterProps) {
  return (
    <div
      role="img"
      aria-label={label}
      className={className}
      style={{ width: size, height: size, position: "relative" }}
    >
      <AgentCharacterScene color={color} state={state} compact={size <= COMPACT_MAX} />
    </div>
  );
}
