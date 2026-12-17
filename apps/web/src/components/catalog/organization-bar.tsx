"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { companyHref } from "@/components/nav-items";

/**
 * The top bar over the catalog and over one entry in it.
 *
 * Neither page has the rail, so nothing else on them names the product or the organization the team is built
 * into. The bar names both and carries the one way back. It wraps on a narrow screen instead of clipping.
 */
export function OrganizationBar({ organization }: { organization: { name: string; slug: string } | null }) {
  const t = useTranslations("catalog");
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border pb-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="font-semibold text-foreground">{t("product")}</span>
        {organization ? <span className="text-muted-foreground">{t("buildingIn", { name: organization.name })}</span> : null}
      </div>
      {organization ? (
        <Link
          href={companyHref(organization.slug, "")}
          className="inline-flex min-h-11 items-center text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("backTo", { name: organization.name })}
        </Link>
      ) : null}
    </div>
  );
}
