"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { InstalledServiceAccount } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { ConnectorLogo } from "./connector-logo";
import { accountState, installedHref } from "./installed-accounts";

/** The grid the Connected accounts view and Browse share, so a connected service looks the same on both. */
export const SERVICE_GRID = "grid list-none gap-2.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(280px,100%),1fr))]";

/** One card: the logo, the name and its state on top, then the lines and links the caller passes. */
export function ServiceCard({ logoSlug, name, logo, badge, children, testId }: {
  logoSlug: string; name: ReactNode; logo?: string | null; badge?: ReactNode; children?: ReactNode; testId?: string;
}) {
  return (
    <li data-testid={testId} className="flex items-start gap-3 rounded-[10px] border border-border/60 bg-card p-3">
      <ConnectorLogo slug={logoSlug} name={typeof name === "string" ? name : logoSlug} logo={logo ?? null} size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">{name}</span>
          {badge}
        </div>
        {children}
      </div>
    </li>
  );
}

/**
 * The aggregator accounts, one card for each service the aggregator lists. A card shows every account of its
 * service as a link to the account page, the same link each row had before.
 */
export function InstalledServiceCards({ items, slug }: { items: InstalledServiceAccount[]; slug: string }) {
  const t = useTranslations("connectors");
  const groups = new Map<string, InstalledServiceAccount[]>();
  for (const row of items) {
    const key = `${row.provider}\u0000${row.identity}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Array.from(groups.values()).map((rows) => {
    const first = rows[0]!;
    const states = rows.map(accountState);
    const other = states.find((state) => state !== "connected");
    return (
      <ServiceCard key={`${first.provider}-${first.identity}`} testId={`service-${first.identity}`} logoSlug={first.identity}
        logo={`/brands/${first.identity}.svg`} name={first.name}
        badge={<Badge variant={other ? "outline" : "success"}>{other ?? t("health.healthy")}</Badge>}>
        <p className="text-[11.5px] text-muted-foreground">
          {t("accountCount", { count: rows.length })} · {t("via", { provider: t(`accounts.provider.${first.provider}`) })}
        </p>
        <ul className="mt-1 flex flex-col gap-0.5">
          {rows.map((row) => {
            const params: Record<string, string> = { service: row.identity };
            if (row.account) params.account = row.account.id;
            const label = row.account ? (row.account.alias ? `${row.account.alias} · ${row.account.id}` : row.account.id) : row.name;
            return (
              <li key={row.account?.id ?? row.identity}>
                <Link href={installedHref(slug, row.connectionId, params)} aria-label={`${row.name} ${label}`}
                  className="block truncate text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ServiceCard>
    );
  });
}
