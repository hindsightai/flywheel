import type { ComposioToolkit } from "@hindsight-os/shared";

/**
 * Composio tool names on the rules screen.
 *
 * A Composio connection lists meta-tools, such as `COMPOSIO_MULTI_EXECUTE_TOOL`, that run the tools their arguments
 * name. The server matches a run of such a tool by the slugs of the tools it runs (`toolNamesAnAllowMustMatch` in
 * `apps/server/src/services/connection-reach.ts`). So an allow rule that names a meta-tool never lets a run through.
 * The rules screen never offers a meta-tool name, and it names each slug as the card does: "Gmail: send email".
 */

/** The application key of every Composio connection. */
export const COMPOSIO = "composio";

/** True for a Composio meta-tool. Every one of them has a name that starts with `COMPOSIO_`. */
export const isComposioMeta = (name: string): boolean => name.toUpperCase().startsWith("COMPOSIO_");

/** True for a Composio meta-tool that runs the tools its arguments name. An allow rule that names it matches no call. */
export const runsOtherTools = (name: string): boolean => ["COMPOSIO_MULTI_EXECUTE_TOOL", "COMPOSIO_EXECUTE_TOOL"].includes(name.toUpperCase());

/** A Composio tool slug: the toolkit first, then the words, joined by underscores. */
const SLUG = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/u;

/** The slug the person wrote, in capitals, or null when it is not a slug or names a meta-tool. */
export function slugOf(written: string): string | null {
  const slug = written.trim().toUpperCase();
  return SLUG.test(slug) && !isComposioMeta(slug) ? slug : null;
}

/** One slug as its toolkit's name and its words, by the longest prefix: "Gmail: send email". Null for no known toolkit. */
export function composioLabel(slug: string, toolkits: readonly ComposioToolkit[]): string | null {
  const upper = slug.toUpperCase();
  const toolkit = [...toolkits].sort((a, b) => b.prefix.length - a.prefix.length).find((candidate) => upper.startsWith(candidate.prefix));
  if (!toolkit) return null;
  const words = upper.slice(toolkit.prefix.length).split("_").filter(Boolean).join(" ").toLowerCase();
  return words === "" ? null : `${toolkit.name}: ${words}`;
}
