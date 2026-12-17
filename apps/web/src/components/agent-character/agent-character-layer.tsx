"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";

import { getCharacters, getServerCharacters, subscribeCharacters } from "./character-registry";

// three.js is large. The canvas loads only in the browser and only when a character is on the page.
const SharedCharacterCanvas = dynamic(() => import("./agent-character-scene"), { ssr: false, loading: () => null });

/**
 * The one WebGL canvas for every agent character on the page. Mount it once, near the root of the app. It draws
 * nothing and loads nothing until an `AgentCharacter` mounts.
 */
export function AgentCharacterLayer() {
  const characters = useSyncExternalStore(subscribeCharacters, getCharacters, getServerCharacters);
  if (characters.length === 0) return null;
  return <SharedCharacterCanvas characters={characters} />;
}
