"use client";

import { useEffect, useId, useRef } from "react";

import type { Oklch } from "./colors";
import { putCharacter, removeCharacter, type AgentCharacterState } from "./character-registry";

export type { AgentCharacterState } from "./character-registry";

export type AgentCharacterProps = {
  /** The agent color. Use `agentColorFromHue` or a palette hue so every agent has the same lightness and chroma. */
  color: Oklch;
  state: AgentCharacterState;
  /** The width and height of the square box, in CSS pixels. */
  size: number;
  className?: string;
  /** The accessible name of the character. */
  label?: string;
  /** The icon framing at any size. By default only a box of 48 pixels or less gets it. */
  compact?: boolean;
  /** No blink and no motion: the source of the flat agent images. */
  still?: boolean;
};

/** At this size and below the character is an icon: closer framing and no floor shadow. */
const COMPACT_MAX = 48;

/**
 * The 3D agent character.
 *
 * This component draws only an empty box with the accessible name. It puts the box in the character registry. The
 * one shared WebGL canvas of `AgentCharacterLayer` draws the character inside the box. Until three.js loads, and in
 * tests, the box stays empty.
 */
export function AgentCharacter({ color, state, size, className, label, compact: compactProp, still = false }: AgentCharacterProps) {
  const id = useId();
  const track = useRef<HTMLDivElement>(null);
  const compact = compactProp ?? size <= COMPACT_MAX;

  useEffect(() => {
    putCharacter({ id, track, color: { l: color.l, c: color.c, h: color.h }, state, compact, still });
  }, [id, color.l, color.c, color.h, state, compact, still]);
  useEffect(() => () => removeCharacter(id), [id]);

  return <div ref={track} role="img" aria-label={label} className={className} style={{ width: size, height: size, position: "relative", flexShrink: 0 }} />;
}
