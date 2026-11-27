import { fingerprint, type Held } from "./held";
import { fence } from "./safe-text";
import type { PromptInput } from "./types";

/** "What you and your team already know". A resumed session gets only the new memories. */
export function knownSection(input: PromptInput, held: Held): string[] {
  const lines: string[] = [];
  const memory = held.fresh(input.memory, (m) => fingerprint("memory", m.replace(/\s+/g, " ").trim()));
  if (memory.length > 0) {
    // Recalled memories were written by people and agents too: one fenced block of bullets, never bare lines.
    lines.push("", "## What you and your team already know", ...(memory.length < input.memory.length ? ["The memories earlier in this conversation still hold. These are new."] : []), fence(memory.map((m) => `- ${m.replace(/\s+/g, " ").trim()}`).join("\n")));
  }
  return lines;
}
