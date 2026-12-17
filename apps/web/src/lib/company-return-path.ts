/** Preserve the originating view only when the normalized path stays in this organization. */
export function companyReturnPath(value: string | null, slug: string): string | null {
  const prefix = `/c/${slug}/`;
  if (!value?.startsWith(prefix) || value.includes("\\") || [...value].some((char) => char.charCodeAt(0) < 32)) return null;
  const url = new URL(value, "https://local.invalid");
  return url.pathname.startsWith(prefix) ? value : null;
}
