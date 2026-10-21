"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { CONNECTOR_CATEGORIES, CONNECTOR_SOURCES, type AggregatorProvider, type ConnectorCategory, type ConnectorListItem, type ConnectorSource } from "@hindsight-os/shared";
import { Badge, Button, Input } from "@hindsight-os/ui";
import { useConnectConnector, useConnectorStatus, useConnectors } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * Browse: every service this company could reach, which is around fifteen hundred of them.
 *
 * Two things about that number decide this layout. Most of the catalogue comes from Composio, whose entries are
 * a name and nothing else — no logo, no description, no category — so a card that leans on artwork is a card
 * that is empty for the majority of what it shows. And nobody scrolls fifteen hundred of anything: the search
 * box is the primary control and the filters carry counts, so an operator can see that "mail" has forty matches
 * across two sources before deciding which to narrow to.
 */
export function ConnectorBrowse({ companyId }: { companyId: string }) {
  const t = useTranslations("connectors.browse");
  const [q, setQ] = useState("");
  const [source, setSource] = useState<ConnectorSource | null>(null);
  const [category, setCategory] = useState<ConnectorCategory | null>(null);
  const filters = useMemo(() => ({ q, source, category }), [q, source, category]);
  const connectors = useConnectors(companyId, filters);

  const first = connectors.data?.pages[0];
  const items = connectors.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{first ? t("subtitle", { count: first.total }) : t("subtitleLoading")}</p>
      </div>

      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(event) => setQ(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchLabel")} className="pl-9" />
      </div>

      {/* Counts are over everything the other filters leave, not over the page: "how many Composio connectors
          match mail" is the question, and it is a different number from how many are on screen. */}
      <div className="flex flex-wrap gap-2">
        <FilterChip active={source === null} onClick={() => setSource(null)} label={t("allSources")} />
        {CONNECTOR_SOURCES.map((value) => (
          <FilterChip key={value} active={source === value} onClick={() => setSource(source === value ? null : value)} label={t(`source.${value}`)} count={first?.sourceCounts[value]} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <FilterChip active={category === null} onClick={() => setCategory(null)} label={t("allCategories")} />
        {CONNECTOR_CATEGORIES.map((value) => (
          <FilterChip key={value} active={category === value} onClick={() => setCategory(category === value ? null : value)} label={t(`category.${value}`)} count={first?.categoryCounts[value]} />
        ))}
      </div>

      {connectors.isPending ? (
        <TableSkeleton rows={4} />
      ) : connectors.error ? (
        <ErrorState error={connectors.error} onRetry={() => void connectors.refetch()} />
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-muted-foreground">{t("noMatches", { q })}</p>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((connector) => (
              <ConnectorCard key={connector.identity} connector={connector} />
            ))}
          </ul>
          {connectors.hasNextPage ? (
            <Button variant="outline" size="sm" className="self-center" disabled={connectors.isFetchingNextPage} onClick={() => void connectors.fetchNextPage()}>
              {connectors.isFetchingNextPage ? t("loadingMore") : t("loadMore", { remaining: (first?.total ?? 0) - items.length })}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

function FilterChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number | undefined }) {
  // A filter that would show nothing is not offered: a chip reading "0" is a control that only wastes a click.
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${active ? "border-primary/40 bg-primary/10 text-foreground" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
    >
      {label}
      {count === undefined ? null : <span className="ml-1.5 tabular-nums opacity-60">{count}</span>}
    </button>
  );
}

/**
 * One service, and the one control that matters on it.
 *
 * A service offered by both aggregators is two routes to the same thing, so Connect goes through whichever one
 * this company actually has an account with — and where it has both, the first that offers this service. The
 * operator is choosing a service here, not a route to it.
 */
function ConnectorCard({ connector }: { connector: ConnectorListItem }) {
  const t = useTranslations("connectors.browse");
  const tc = useTranslations("connectors.setup");
  const company = useCompany();
  const toastError = useErrorToast();
  const connect = useConnectConnector(company.id);
  const [awaiting, setAwaiting] = useState(false);

  // Only an aggregator this company has connected can authorize anything, so a service it does not offer has no
  // route and no button. `builtin` is a description, not a way in.
  const route = (connector.sources.find((source) => source === "composio" || source === "arcade") ?? null) as AggregatorProvider | null;
  const status = useConnectorStatus(company.id, connector.identity, route, awaiting);
  const live = status.data?.status ?? (connect.data?.status ?? null);

  useEffect(() => {
    // The authorization finishes in another tab, the way the aggregator sign-in does. Stop waiting when it lands.
    if (awaiting && live === "connected") setAwaiting(false);
  }, [awaiting, live]);

  const connected = connector.connected || live === "connected";

  return (
    <li className="flex items-start gap-3 rounded-[10px] border border-border/60 bg-card p-3">
      <ConnectorLogo slug={connector.slug} name={connector.name} logo={connector.branding.logo} treatment={connector.branding.treatment} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">{connector.name}</span>
          {connected ? <Badge variant="success">{t("connected")}</Badge> : null}
        </div>
        {/* Most of the catalogue has no description. An empty line is better than a filler one that says nothing. */}
        {connector.description ? <p className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">{connector.description}</p> : null}
        <p className="mt-1 text-[11px] text-muted-foreground">{connector.sources.map((value) => t(`source.${value}`)).join(" · ")}</p>
        {connect.data && !connected ? <p className="mt-1 text-[11px] text-foreground">{tc(`message.${connect.data.messageCode}`, { ...connect.data.messageParams, service: connector.name })}</p> : null}
      </div>
      {route && !connected ? (
        <Button
          variant="outline"
          size="sm"
          disabled={connect.isPending || awaiting}
          onClick={() =>
            connect.mutate(
              { identity: connector.identity, provider: route },
              {
                onSuccess: (result) => {
                  if (result.status !== "authorization_required" || !result.authorizationUrl) return;
                  // Opened in this handler so the browser treats it as the operator's own doing.
                  window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
                  setAwaiting(true);
                },
                onError: (err) => toastError(err),
              },
            )
          }
        >
          {awaiting ? tc("waiting") : connect.isPending ? tc("connecting") : tc("connect")}
        </Button>
      ) : null}
    </li>
  );
}
