import { createHash } from "node:crypto";

/** One fingerprint per item. It changes when the item's text changes, so a changed skill or document goes again. */
export const fingerprint = (kind: string, ...parts: string[]): string => `${kind}:${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 16)}`;

/**
 * What a resumed session holds already, and what this prompt adds to it.
 *
 * A section calls `fresh` with its items. `fresh` returns the items that the session does not hold, and records them.
 */
export function createHeld(held: readonly string[] | undefined) {
  const before = new Set(held ?? []);
  const sent = new Set(before);
  let leftOut = 0;
  const fresh = <T,>(items: readonly T[], print: (item: T) => string): T[] =>
    items.filter((item) => {
      const id = print(item);
      if (before.has(id)) {
        leftOut += 1;
        return false;
      }
      sent.add(id);
      return true;
    });
  return { fresh, sent: (): string[] => [...sent], leftOut: (): number => leftOut };
}

export type Held = ReturnType<typeof createHeld>;
