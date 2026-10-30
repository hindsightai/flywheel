"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { companyHref } from "@/components/nav-items";

/**
 * The thin bar over the catalog and over one process in it.
 *
 * Neither page has the rail, so nothing else on them says which organization the team is built into. The bar
 * names it and carries the one way back.
 */
export function OrganizationBar({ organization }: { organization: { name: string; slug: string } | null }) {
  const t = useTranslations("catalog");
  if (!organization) return null;
  return (
    <div className="flex items-center justify-between gap-4 text-[12px] text-muted-foreground">
      <span>{t("buildingIn", { name: organization.name })}</span>
      <Link href={companyHref(organization.slug, "")} className="hover:text-foreground">
        {t("backTo", { name: organization.name })}
      </Link>
    </div>
  );
}
