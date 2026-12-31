"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { CONNECTOR_CATEGORIES, CONNECTOR_SOURCES, type AccessConnectBinding, type AggregatorProvider, type ConnectorCategory, type ConnectorConnectResult, type ConnectorListItem, type ConnectorSource, type ConnectorRoute } from "@hindsightai/shared";
import { Badge, Button, Input } from "@hindsightai/ui";
import { DirectConnectDialog } from "@/components/connectors/direct-connect-dialog";
import { SERVICE_GRID } from "@/components/connectors/service-cards";
import { useConnectConnector, useConnectorAppSync, useConnectorStatus, useConnectors, useSyncConnectorApps } from "@/lib/api/connectors";
import { useAggregators } from "@/lib/api/aggregators";
import { useCan } from "@/lib/api/me";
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
export function ConnectorBrowse({ companyId, initialQuery = "", accessRequest }: { companyId: string; initialQuery?: string; accessRequest?: (AccessConnectBinding & { identity: string }) | undefined }) {
  const t = useTranslations("connectors.browse");
  // R47: the search box opens on the account the agent asked for, when a link said which one. It is the initial
  // value and not a controlled one, because the next thing the operator types must win over the URL.
  const [q, setQ] = useState(initialQuery);
  const [source, setSource] = useState<ConnectorSource | null>(null);
  const [category, setCategory] = useState<ConnectorCategory | null>(null);
  const filters = useMemo(() => ({ q, source, category }), [q, source, category]);
  const connectors = useConnectors(companyId, filters);

  const canConfigure = useCan(companyId, "connections:configure");
  const accounts = useAggregators(companyId);
  const held = accounts.data?.filter((account) => account.status === "connected").map((account) => account.provider) ?? [];
  const first = connectors.data?.pages[0];
  const items = connectors.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{first ? t("subtitle", { count: first.total }) : t("subtitleLoading")}</p>
      </div>

      {canConfigure && <AlreadyConnected companyId={companyId} />}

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
          <ul className={SERVICE_GRID}>
            {items.map((connector) => (
              <ConnectorCard key={`${source ?? "all"}-${connector.identity}`} connector={connector} accessRequest={accessRequest?.identity === connector.identity ? accessRequest : undefined} source={source} held={held} canConfigure={canConfigure && accounts.isSuccess} />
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

function ConnectorCard({ connector, accessRequest, source, held, canConfigure }: { accessRequest?: AccessConnectBinding | undefined; canConfigure: boolean; connector: ConnectorListItem; source: ConnectorSource | null; held: AggregatorProvider[] }) {
  const t = useTranslations("connectors.browse");
  const tc = useTranslations("connectors.setup");
  const company = useCompany();
  const toastError = useErrorToast();
  const connect = useConnectConnector(company.id);
  const [awaiting, setAwaiting] = useState(false);
  const [authorizationUrl, setAuthorizationUrl] = useState<string | null>(null);
  const [alias, setAlias] = useState<string | null>(null);
  const cache = useQueryClient();

  const providers = connector.sources.filter((value) => value === "composio" || value === "arcade");
  const direct = connector.methods.length > 0;
  const route: ConnectorRoute | null = source === "composio" || source === "arcade"
    ? source
    : direct ? "direct" : source ? null : providers.find((provider) => held.includes(provider)) ?? providers[0] ?? null;
  const [directResult, setDirectResult] = useState<ConnectorConnectResult | null>(null);
  const [dialogOpen, setDialogOpen] = useState(!!accessRequest);
  const elevenLabs = route === "direct" && connector.identity === "elevenlabs";
  const status = useConnectorStatus(company.id, connector.identity, route, awaiting, { read: elevenLabs && connector.connected });
  const result = route === "direct" ? directResult ?? status.data : connect.data;
  const live = status.data?.status ?? result?.status;

  useEffect(() => {
    // The authorization finishes in another tab, the way the aggregator sign-in does. Stop waiting when it lands.
    if (awaiting && live === "connected" && (!alias || status.data?.accounts.some(row => row.alias === alias && row.status === "ACTIVE"))) {
      setAwaiting(false);
      setAuthorizationUrl(null);
      void cache.invalidateQueries({ queryKey: ["company", company.id, "connectors"] });
    }
  }, [awaiting, live, alias, status.data, cache, company.id]);

  const connected = elevenLabs && (status.data || directResult?.status === "configured_unverified")
    ? (status.data?.status === "connected" && directResult?.status !== "configured_unverified")
    : connector.connected || live === "connected";

  const openAuthorization = (url: string) => {
    setDirectResult(null);
    setAuthorizationUrl(url);
    setAwaiting(true);
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const stopWaiting = () => {
    setAwaiting(false);
    setAuthorizationUrl(null);
    connect.reset();
  };
  const startAggregatorSignIn = (accountAlias: string | null) => {
    if (!route || route === "direct") return;
    connect.mutate(
      { identity: connector.identity, provider: route, ...(accountAlias ? { another: true, alias: accountAlias } : {}) },
      {
        onSuccess: result => {
          if (result.status === "authorization_required" && result.authorizationUrl) openAuthorization(result.authorizationUrl);
        },
        onError: err => toastError(err),
      },
    );
  };

  return (
    <li className="flex flex-col rounded-[10px] border border-border/60 bg-card">
      <div className="flex flex-1 items-start gap-3 p-3">
      <ConnectorLogo slug={connector.slug} name={connector.name} logo={connector.branding.logo} treatment={connector.branding.treatment} size={32} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{connector.name}</p>
        {/* Most of the catalogue has no description. An empty line is better than a filler one that says nothing. */}
        {connector.description ? <p className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">{connector.description}</p> : null}
        {result && result.status !== "connected" ? <p className="mt-1 text-[11px] text-foreground">{tc(`message.${result.messageCode}`, { ...result.messageParams, service: connector.name })}</p> : null}
      </div>
      </div>
      <div className="flex min-h-[46px] items-center justify-between gap-2 border-t border-border/60 px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {connected ? <Badge variant="success">{t("connected")}</Badge> : null}
        <span className="text-[11px] text-muted-foreground">{connector.sources.map((value) => t(`source.${value}`)).join(" · ")}</span>
      </div>
      {canConfigure && route === "direct" && (!connected || elevenLabs) ? (
        <>
          <Button variant="outline" size="sm" disabled={awaiting} onClick={() => setDialogOpen(true)}>
            {awaiting ? tc("waiting") : connected ? tc("reconnect") : tc("connect")}
          </Button>
          <DirectConnectDialog
            companyId={company.id}
            connector={connector}
            accessRequest={accessRequest}
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            onAuthorizationUrl={openAuthorization}
            onConnected={setDirectResult}
          />
        </>
      ) : null}
      {canConfigure && route && route !== "direct" && (!connected || route === "composio") ? (
        <Button
          variant="outline"
          size="sm"
          disabled={connect.isPending || awaiting}
          onClick={() => {
            const newAlias = connected ? `account-${crypto.randomUUID()}` : null;
            setAlias(newAlias);
            startAggregatorSignIn(newAlias);
          }}
        >
          {awaiting ? tc("waiting") : connect.isPending ? tc("connecting") : connected ? tc("another") : tc("connect")}
        </Button>
      ) : null}
      </div>
      {canConfigure && awaiting && <div className="flex flex-wrap items-center gap-3 border-t border-border/60 px-3 py-2 text-sm">
        {authorizationUrl && <a href={authorizationUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{tc("openSignIn")}</a>}
        <Button variant="ghost" size="sm" onClick={() => {
          stopWaiting();
          if (route === "direct") setDialogOpen(true);
          else startAggregatorSignIn(alias);
        }}>{tc("restartSignIn")}</Button>
        <Button variant="ghost" size="sm" onClick={stopWaiting}>{tc("stopWaiting")}</Button>
      </div>}
    </li>
  );
}

/**
 * What the company has already authorized upstream, and the one control that finds out.
 *
 * This exists because a catalogue of fifteen hundred cards cannot each ask Composio whether it is connected —
 * that would be fifteen hundred round trips per page — so the answer is swept in the background and the cards
 * read what the sweep recorded. Which means the page has to say when the sweep last ran, or a card saying
 * nothing is indistinguishable from the product being broken.
 *
 * It starts the first sweep itself rather than asking the operator to. The server makes that safe: a sweep that
 * finished inside its freshness window is a no-op, so this is one extra request on a page that has nothing to
 * show yet, and the operator is spared a button whose only answer is yes.
 */
function AlreadyConnected({ companyId }: { companyId: string }) {
  const t = useTranslations("connectors.apps");
  const aggregators = useAggregators(companyId);
  // One sweep per page, and Composio is the one with a sweep: Arcade lists accounts on a REST API that needs a
  // project key an OAuth sign-in never issues, which the server says in so many words rather than guessing at.
  const connected = aggregators.data?.find((account) => account.provider === "composio" && account.status === "connected") ?? null;
  const provider = connected ? ("composio" as const) : null;
  const sync = useConnectorAppSync(companyId, provider);
  const start = useSyncConnectorApps(companyId);
  const client = useQueryClient();
  const asked = useRef(false);
  const wasSyncing = useRef(false);

  const state = sync.data ?? null;

  useEffect(() => {
    // Once, and only when there is nothing current to show. `asked` rather than a query flag because a refetch
    // landing mid-sweep must not start a second one.
    if (!provider || asked.current || !state || state.availability !== "available" || state.status === "syncing" || !state.stale) return;
    asked.current = true;
    start.mutate({ provider });
  }, [provider, state, start]);

  useEffect(() => {
    // The cards are a different query, and they only change when the sweep writes rows. Invalidating on each
    // poll while it runs is what makes them turn green while the operator watches; invalidating once at the end
    // would leave a finished sweep looking like it did nothing for forty seconds.
    if (state?.status === "syncing") {
      wasSyncing.current = true;
      void client.invalidateQueries({ queryKey: ["company", companyId, "connectors"] });
    } else if (wasSyncing.current) {
      wasSyncing.current = false;
      void client.invalidateQueries({ queryKey: ["company", companyId, "connectors"] });
    }
  }, [state?.status, state?.checked, client, companyId]);

  if (!provider || !state || state.availability === "not_configured") return null;

  if (state.availability !== "available") {
    return <p className="text-[12px] leading-[17px] text-muted-foreground">{state.messageCode ? t(`unavailable.${state.messageCode}`) : null}</p>;
  }

  if (state.status === "syncing") {
    return (
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 aria-hidden className="size-3.5 animate-spin" />
        {t("checking", { checked: state.checked, total: state.total })}
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
      <span>{state.lastCompletedAt ? t("connectedCount", { count: state.connectedCount }) : t("neverChecked")}</span>
      {/* A sweep that could not read some of the catalogue says so as a count. Naming fourteen hundred toolkits
          would be a wall of text about a provider's own gaps. */}
      {state.failed > 0 ? <span>{t("someFailed", { count: state.failed })}</span> : null}
      <button
        type="button"
        className="inline-flex items-center gap-1.5 text-foreground underline-offset-2 hover:underline disabled:opacity-60"
        disabled={start.isPending}
        onClick={() => start.mutate({ provider, force: true })}
      >
        <RefreshCw aria-hidden className="size-3.5" />
        {t("checkAgain")}
      </button>
    </div>
  );
}
