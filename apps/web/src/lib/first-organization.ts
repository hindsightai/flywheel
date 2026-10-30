import { CompanyList } from "@hindsight-os/shared";
import { apiFetch } from "@/lib/api/client";

/**
 * The organization a link with none lands in.
 *
 * The catalog belongs to an organization: which teams exist and where a connection is made are both answers
 * about one of them. A bare `/catalog` has to pick, and the one this install starts with is the only sensible
 * answer. Every link inside the product names the organization, so this is the entry point and nothing else.
 */
export async function getFirstOrganizationSlug(): Promise<string> {
  const { items } = await apiFetch("/companies", { schema: CompanyList });
  const first = items[0];
  if (!first) throw new Error("this install has no organization");
  return first.slug;
}
