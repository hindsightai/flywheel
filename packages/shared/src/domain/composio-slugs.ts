/** One Composio toolkit as a slug parser needs it: the prefix of its tool slugs, in upper case, and its name. */
export interface ComposioSlugToolkit {
  prefix: string;
  name: string;
}

/**
 * A Composio tool slug as its toolkit's name and its words, in upper case. Null for a slug of no known toolkit, or
 * for a slug with no words after its prefix.
 *
 * The caller gives the toolkits, longest prefix first, so `GOOGLE_DRIVE_` wins over `GOOGLE_`. The server reads
 * the toolkits from the catalogue. Shared code does not import the catalogue, because the web app would then
 * carry it.
 */
export function slugParts(slug: string, toolkits: readonly ComposioSlugToolkit[]): { toolkit: string; words: string[] } | null {
  const upper = slug.toUpperCase();
  const toolkit = toolkits.find((entry) => upper.startsWith(entry.prefix));
  if (!toolkit) return null;
  const words = upper.slice(toolkit.prefix.length).split("_").filter(Boolean);
  return words.length === 0 ? null : { toolkit: toolkit.name, words };
}
