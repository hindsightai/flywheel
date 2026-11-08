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
  if (old && old.track === entry.track && old.state === entry.state && old.compact === entry.compact && old.color.l === entry.color.l && old.color.c === entry.color.c && old.color.h === entry.color.h) return;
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
