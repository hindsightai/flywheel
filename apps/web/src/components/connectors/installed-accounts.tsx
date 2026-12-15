"use client";

import { useTranslations } from "next-intl";
import type { InstalledServiceAccount } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useBrowserIdentityInventory } from "@/lib/api/browser-identities";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

export function installedHref(slug: string, connectionId: string, params: Record<string, string>) {
  return `/c/${slug}/connectors/${connectionId}?${new URLSearchParams(params)}`;
}

export function accountState(row: InstalledServiceAccount) {
  if (!row.account || row.account.status === "ACTIVE" || row.account.status === "CONNECTED") return "connected";
  return row.account.status;
}

export function ServiceAccountRow({ row, slug }: { row: InstalledServiceAccount; slug: string }) {
  const t = useTranslations("connectors");
  const state = accountState(row);
  const params: Record<string, string> = { service: row.identity };
  if (row.account) params.account = row.account.id;
  return (
    <li className="rounded-lg border border-border bg-card px-4 py-3">
      <Link className="flex flex-wrap items-center gap-x-2 text-sm hover:underline" href={installedHref(slug, row.connectionId, params)}>
        <strong>{row.name}</strong>
        {row.account && <span className="break-all">{row.account.alias ? `${row.account.alias} · ${row.account.id}` : row.account.id}</span>}
      </Link>
      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{t("via", { provider: t(`accounts.provider.${row.provider}`) })}</span>
        <Badge variant={state === "connected" ? "success" : "outline"}>{state === "connected" ? t("health.healthy") : state}</Badge>
      </div>
    </li>
  );
}

export function SavedBrowserAccounts({ companyId, connectionId, slug }: { companyId: string; connectionId: string; slug: string }) {
  const identities = useBrowserIdentityInventory(companyId, connectionId);
  const t = useTranslations("browsers.identities");
  const connectors = useTranslations("connectors");
  if (identities.isPending) return <li><TableSkeleton rows={1} /></li>;
  if (identities.error) return <li><ErrorState error={identities.error} onRetry={() => void identities.refetch()} /></li>;
  return identities.data.items.map(login => (
    <li key={login.id} className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
      <Link className="font-medium hover:underline" href={installedHref(slug, connectionId, { login: login.id })}>
        {login.origins.map(origin => new URL(origin).hostname).join(", ")} · {login.name}
      </Link>
      <p className="text-xs text-muted-foreground">{connectors("savedBrowser")} · {t(`status.${login.status}`)}</p>
    </li>
  ));
}
