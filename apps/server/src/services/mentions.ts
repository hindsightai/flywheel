/** `@slug` tokens at the start of the body or after whitespace; slugs are lowercase letters, digits, and hyphens. */
const MENTION = /(^|\s)@([a-z0-9][a-z0-9-]{1,63})/g;

export function extractMentions(body: string): string[] {
  const slugs = new Set<string>();
  for (const match of body.matchAll(MENTION)) {
    const slug = match[2];
    if (slug) slugs.add(slug);
  }
  return [...slugs];
}
