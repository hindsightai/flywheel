"use client";

import { useTranslations } from "next-intl";
import type { InstalledServiceAccount } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useBrowserIdentityInventory } from "@/lib/api/browser-identities";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { ServiceCard } from "./service-cards";

export function installedHref(slug: string, connectionId: string, params: Record<string, string>) {
  return `/c/${slug}/connectors/${connectionId}?${new URLSearchParams(params)}`;
}

export function accountState(row: InstalledServiceAccount) {
  if (!row.account || row.account.status === "ACTIVE" || row.account.status === "CONNECTED") return "connected";
  return row.account.status;
}

export function SavedBrowserAccounts({ companyId, connectionId, slug }: { companyId: string; connectionId: string; slug: string }) {
  const identities = useBrowserIdentityInventory(companyId, connectionId);
  const t = useTranslations("browsers.identities");
  const connectors = useTranslations("connectors");
  if (identities.isPending) return <li><TableSkeleton rows={1} /></li>;
  if (identities.error) return <li><ErrorState error={identities.error} onRetry={() => void identities.refetch()} /></li>;
  return identities.data.items.map(login => {
    const hosts = login.origins.map(origin => new URL(origin).hostname).join(", ");
    return (
      <ServiceCard key={login.id} logoSlug={hosts} name={
        <Link className="hover:underline" href={installedHref(slug, connectionId, { login: login.id })}>{hosts}</Link>
      } badge={<Badge variant="outline">{t(`status.${login.status}`)}</Badge>}>
        <p className="truncate text-[12px] leading-[17px] text-muted-foreground">{login.name}</p>
        <p className="text-[11.5px] text-muted-foreground">{connectors("savedBrowser")}</p>
      </ServiceCard>
    );
  });
}
