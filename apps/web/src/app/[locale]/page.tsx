import { cookies } from "next/headers";
import { setRequestLocale } from "next-intl/server";
import { CompanyList, Slug } from "@hindsight-os/shared";
import { redirect } from "@/i18n/navigation";
import { apiFetch } from "@/lib/api/client";
import { LAST_COMPANY_COOKIE } from "@/lib/last-company";

/**
 * Spec §8: `/` redirects to the last company's home (P10a: the Chief's conversation, or the dashboard when the
 * company has no Chief; the home page decides), or to the onboarding wizard on first run. The cookie
 * is written by the client (see lib/last-company.ts); when it is absent the server asks the API for
 * the first company, and when the API is down the create page's shell shows the outage banner.
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const remembered = Slug.safeParse((await cookies()).get(LAST_COMPANY_COOKIE)?.value);
  const href = remembered.success ? `/c/${remembered.data}` : await firstCompanyHref();
  redirect({ href, locale });
}

// Straight through client.ts (pure) rather than companies.ts, so no hook module enters the server component graph.
async function firstCompanyHref(): Promise<string> {
  try {
    const first = (await apiFetch("/companies", { schema: CompanyList })).items[0];
    // First run: the wizard, which is the whole install-to-first-result path. An unreachable API cannot be onboarded
    // through either, but the wizard's shell carries the outage banner, so that is still where to wait.
    return first ? `/c/${first.slug}` : "/onboarding";
  } catch {
    return "/onboarding";
  }
}
