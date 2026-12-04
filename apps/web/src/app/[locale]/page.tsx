import { cookies } from "next/headers";
import { setRequestLocale } from "next-intl/server";
import { ACCESS_COOKIE, CompanyList, Slug } from "@hindsight-os/shared";
import { redirect } from "@/i18n/navigation";
import { apiFetch } from "@/lib/api/client";
import { LAST_COMPANY_COOKIE } from "@/lib/last-company";

/**
 * `/` opens the organization.
 *
 * There is no sign-in and no registration, so there is nobody to send anywhere else. The server seeds an
 * organization at boot, and this reads it: the one the person used last, or the first one there is.
 *
 * The cookie can name an organization that was deleted. The list of organizations decides, so a deleted
 * slug opens the first organization and not an error page.
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const jar = await cookies();
  const remembered = Slug.safeParse(jar.get(LAST_COMPANY_COOKIE)?.value);
  const href = await organizationHref(remembered.success ? remembered.data : null, jar.get(ACCESS_COOKIE)?.value);
  redirect({ href, locale });
}

/**
 * The remembered organization if it still exists, else the first one, else the catalog.
 *
 * If the API is still coming up, the remembered organization is the best choice, because its page retries.
 * With no remembered organization, the catalog is the screen that says what this product does.
 */
async function organizationHref(remembered: string | null, access: string | undefined): Promise<string> {
  try {
    const headers = access ? { cookie: ACCESS_COOKIE + "=" + encodeURIComponent(access) } : undefined;
    const items = (await apiFetch("/companies", { schema: CompanyList, headers })).items;
    const open = items.find((item) => item.slug === remembered) ?? items[0];
    return open ? `/c/${open.slug}` : "/catalog";
  } catch {
    return remembered ? `/c/${remembered}` : "/catalog";
  }
}
