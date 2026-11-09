import type { RefObject } from "react";

import type { Oklch } from "./colors";

export type AgentCharacterState = "idle" | "active";

/** One character on the page. The shared canvas draws it inside the box of `track`. */
export type CharacterEntry = {
  id: string;
  track: RefObject<HTMLDivElement | null>;
  color: Oklch;
  state: AgentCharacterState;
  compact: boolean;
  /** A still: no blink, no breathing and no motion, so a photograph of it is the same every time. */
  still?: boolean;
};

/*
 * The list of characters on the page. This module imports no three.js, so the rail and the agent page can register a
 * character without the large scene code in their bundle. The canvas layer reads the list and loads three.js only
 * when the list has an entry.
 */
const entries = new Map<string, CharacterEntry>();
let snapshot: readonly CharacterEntry[] = [];
const listeners = new Set<() => void>();

function publish() {
  snapshot = [...entries.values()];
  for (const listener of listeners) listener();
}

export function putCharacter(entry: CharacterEntry) {
  const old = entries.get(entry.id);
  if (old && old.track === entry.track && old.state === entry.state && old.compact === entry.compact && old.still === entry.still && old.color.l === entry.color.l && old.color.c === entry.color.c && old.color.h === entry.color.h) return;
  entries.set(entry.id, entry);
  publish();
}

export function removeCharacter(id: string) {
  if (entries.delete(id)) publish();
}

export function subscribeCharacters(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCharacters(): readonly CharacterEntry[] {
  return snapshot;
}

const NONE: readonly CharacterEntry[] = [];
export function getServerCharacters(): readonly CharacterEntry[] {
  return NONE;
}

/** How far a point is from the box of a character, in CSS pixels. Zero inside the box. */
export function distanceToBox(rect: { left: number; top: number; right: number; bottom: number }, x: number, y: number): number {
  return Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom));
}

/**
 * Whether this compact character is the one nearest the pointer, within the radius. Icons in a list sit closer
 * together than the radius, so without this two neighbours looked at once.
 */
export function isNearestCompact(id: string, x: number, y: number, radius: number): boolean {
  let best: string | null = null;
  let bestDistance = radius;
  for (const entry of snapshot) {
    const rect = entry.compact ? entry.track.current?.getBoundingClientRect() : undefined;
    if (!rect || rect.width === 0) continue;
    const distance = distanceToBox(rect, x, y);
    if (distance <= bestDistance) {
      best = entry.id;
      bestDistance = distance;
    }
  }
  return best === id;
}
