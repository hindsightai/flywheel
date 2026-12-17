export function slackInboxUrl(publicUrl: string, companySlug: string, item: string, attempt?: { id: string; revisionId?: string | null }) {
  const url = new URL(`/c/${encodeURIComponent(companySlug)}/inbox`, publicUrl);
  url.search = new URLSearchParams({ view: "all", team: "", item }).toString();
  if (attempt) url.searchParams.set("attempt", attempt.id);
  if (attempt?.revisionId) url.searchParams.set("revision", attempt.revisionId);
  return url.toString();
}
