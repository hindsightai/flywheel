import { cookies } from "next/headers";
import { setRequestLocale } from "next-intl/server";
import { CompanyList, Slug } from "@hindsight-os/shared";
import { redirect } from "@/i18n/navigation";
import { apiFetch } from "@/lib/api/client";
import { LAST_COMPANY_COOKIE } from "@/lib/last-company";

/**
 * `/` opens the organization.
 *
 * There is no sign-in and no registration, so there is nobody to send anywhere else. The server seeds an
 * organization at boot, and this reads it: the one the person used last, or the first one there is.
 *
 * It used to ask the API without the caller's cookie, take the 401, and send the person to a sign-in form. A
 * person who had just signed in went back to the form, signed in again, and went back again.
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const remembered = Slug.safeParse((await cookies()).get(LAST_COMPANY_COOKIE)?.value);
  const href = remembered.success ? `/c/${remembered.data}` : await firstOrganizationHref();
  redirect({ href, locale });
}

/**
 * The first organization, or the catalog with no organization named.
 *
 * The boot seed means there is one. If the API is still coming up, the catalog is the screen that says what
 * this product does, which beats a blank page or a form nobody can fill in.
 */
async function firstOrganizationHref(): Promise<string> {
  try {
    const first = (await apiFetch("/companies", { schema: CompanyList })).items[0];
    return first ? `/c/${first.slug}` : "/catalog";
  } catch {
    return "/catalog";
  }
}
