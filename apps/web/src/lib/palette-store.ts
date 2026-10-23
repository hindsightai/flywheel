import { useSyncExternalStore } from "react";

/**
 * Whether the command palette is open, as a tiny store rather than component state, because two things open it
 * that share no parent: the ⌘K listener and the sidebar's Search entry.
 */
let open = false;
const listeners = new Set<() => void>();

export function setPaletteOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  listeners.forEach((fn) => fn());
}

export function togglePalette(): void {
  setPaletteOpen(!open);
}

export function usePaletteOpen(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => open,
    () => false,
  );
}
