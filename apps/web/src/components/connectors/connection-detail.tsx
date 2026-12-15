"use client";

import { companyReturnPath } from "@/lib/company-return-path";

import { AggregatorProvider, type ToolConnection } from "@hindsight-os/shared";
import { useSearchParams } from "next/navigation";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useInstalledAccounts } from "@/lib/api/connectors";
import { useCan } from "@/lib/api/me";
import { useBrowserIdentityInventory, useCheckBrowserIdentity, useSignInBrowserIdentity } from "@/lib/api/browser-identities";
import { AccessRequestsList } from "./access-requests-list";
import { accountState, installedHref } from "./installed-accounts";
import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Label, Switch } from "@hindsight-os/ui";
import { useToolScopes } from "@/lib/api/tool-access";
import { useTeams } from "@/lib/api/teams";
import { useAgents } from "@/lib/api/agents";
import { useErrorToast } from "@/lib/api/errors";
import { useConnectionGrants, usePatchToolConnection, useRefreshToolCatalog, useToolCatalog, useToolConnection } from "@/lib/api/tool-access";
import { Link, useRouter } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { BrowserSettingsSection, browserProviderOf } from "@/components/connectors/browser-settings-section";
import { CatalogTable } from "@/components/connectors/catalog-table";
import { ConnectionGrants } from "@/components/connectors/connection-grants";
import { ConnectionScope } from "@/components/connectors/connection-scope";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { companyHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";
import { AuditTable } from "@/components/tools/audit-table";

const HEALTH_TONE = { healthy: "success", degraded: "warning", failed: "destructive", missing_secret: "warning", unchecked: "neutral" } as const;

/**
 * One connection, and the two questions an operator has about it: what can this reach, and who is it for.
 * Refreshing says what changed in a sentence rather than leaving two lists to be compared by eye.
 */
export function ConnectionDetail({ connectionId }: { connectionId: string }) {
  const company = useCompany();
  const connection = useToolConnection(company.id, connectionId);
  if (connection.isPending) return <PageContainer>{<TableSkeleton rows={4} />}</PageContainer>;
  if (connection.error)
    return (
      <PageContainer>
        <ErrorState error={connection.error} onRetry={() => void connection.refetch()} />
      </PageContainer>
    );

  const data = connection.data;
  return <AccountDetails data={data} connectionId={connectionId} />;
}

function AccountDetails({ data, connectionId }: { data: ToolConnection; connectionId: string }) {
  const company = useCompany();
  const t = useTranslations("connectors");
  const tt = useTranslations("tools");
  const browser = useTranslations("browsers.identities");
  const toastError = useErrorToast();
  const router = useRouter();
  const search = useSearchParams();
  const service = search?.get("service");
  const accountId = search?.get("account");
  const loginId = search?.get("login");
  const tab = search?.get("tab") ?? "account";
  const providerService = Boolean(service && AggregatorProvider.safeParse(data.applicationKey).success);
  const isScoped = Boolean(providerService || accountId || loginId);
  const installed = useInstalledAccounts(company.id, Boolean(providerService || accountId));
  const logins = useBrowserIdentityInventory(company.id, connectionId, Boolean(loginId));
  const candidates = installed.data?.items.filter(row => row.connectionId === connectionId && (!service || row.identity === service)) ?? [];
  const selected = accountId ? candidates.find(row => row.account?.id === accountId) : candidates.length === 1 ? candidates[0] : undefined;
  const login = logins.data?.items.find(row => row.id === loginId);
  const check = useCheckBrowserIdentity(company.id, connectionId, login?.sourceTaskId);
  const signIn = useSignInBrowserIdentity(company.id, connectionId, login?.sourceTaskId);
  const catalog = useToolCatalog(company.id, connectionId);
  const grants = useConnectionGrants(company.id, connectionId);
  const agents = useAgents(company.id);
  const refresh = useRefreshToolCatalog(company.id, connectionId);
  const patch = usePatchToolConnection(company.id, connectionId);
  const scopes = useToolScopes(company.id, connectionId);
  const teams = useTeams(company.id, { enabled: tab === "availableTo" });
  const requests = useAccessRequests(company.id, { enabled: tab === "activity" });
  const canEdit = useCan(company.id, "tools:configure");
  const path = companyHref(company.slug, `connectors/${connectionId}`);
  const returnTo = companyReturnPath(search?.get("returnTo") ?? null, company.slug);
  const back = returnTo && [`/c/${company.slug}/teams/`, `/c/${company.slug}/agents/`].some(prefix => returnTo.startsWith(prefix)) ? returnTo : companyHref(company.slug, "connectors");
  const href = (section: string) => {
    const params = new URLSearchParams(search?.toString() ?? "");
    params.set("tab", section);
    return `${path}?${params}`;
  };
  const query = loginId ? logins : installed;
  if (isScoped && query.isPending) return <PageContainer><TableSkeleton rows={3} /></PageContainer>;
  if (isScoped && query.error) return <PageContainer><ErrorState error={query.error} onRetry={() => void query.refetch()} /></PageContainer>;
  const changed = refresh.data;
  const missingKey = data.health === "missing_secret" ? data.credentialKeys[0] : undefined;

  return (
    <PageContainer>
      <Link href={back} className="text-[13px] text-muted-foreground underline-offset-4 hover:underline">
        {back === returnTo ? t("returnFromAccount") : t("sections.connections")}
      </Link>
      <PageHeader
        title={selected?.name ?? login?.name ?? data.name}
        description={data.description}
        actions={!isScoped && canEdit && tab === "account" &&
          <Button variant="outline" size="sm" onClick={() => refresh.mutate(undefined, { onError: (err) => toastError(err) })} disabled={refresh.isPending}>
            <RefreshCw />
            {t("refresh")}
          </Button>
        }
      />
      <nav className="flex flex-wrap gap-4 border-b pb-2 text-sm" aria-label={t("account")}>
        {(["account", "availableTo", "activity"] as const).map(section =>
          <Link key={section} href={href(section)} aria-current={tab === section ? "page" : undefined} className={tab === section ? "font-semibold underline" : ""}>{t(section)}</Link>)}
      </nav>
      {isScoped && !selected && !login && candidates.length > 1 && !accountId ? <ul className="grid gap-2">{candidates.map(row =>
        <li key={row.account?.id}><Link className="underline" href={installedHref(company.slug, connectionId, {
          service: row.identity, ...(row.account ? { account: row.account.id } : {}), ...(back === returnTo ? { returnTo: back } : {}),
        })}>{row.name} · {row.account?.alias} {row.account?.id}</Link></li>)}</ul> :
      isScoped && !selected && !login ? <><p>{t("unavailableAccount")}</p>
        <AccessRequestsList companyId={company.id} slug={company.slug} compact connectionId={connectionId} accountId={accountId} service={service} loginId={loginId} /></> : <>
      {tab === "account" && <>
      <AccessRequestsList companyId={company.id} slug={company.slug} compact connectionId={connectionId} service={service} accountId={accountId} loginId={loginId} />
      {selected && <section className="grid gap-2 text-sm">
        <p>{selected.account?.alias} {selected.account?.id} · {t("via", { provider: t(`accounts.provider.${selected.provider}`) })}</p>
        <p>{accountState(selected) === "connected" ? t("health.healthy") : accountState(selected)}</p>
        {["EXPIRED", "REVOKED"].includes(accountState(selected)) && canEdit &&
          <Link className="underline" href={`/c/${company.slug}/connectors?section=browse&q=${encodeURIComponent(selected.name)}`}>{t("reconnect")}</Link>}
      </section>}
      {login && <section className="grid gap-2 text-sm">
        <p>{login.origins.join(", ")} · {browser(`status.${login.status}`)}</p>
        <p>{login.statusDetail}</p>
        {canEdit && <div className="flex gap-2">
          <Button size="sm" disabled={!login.hasState || check.isPending} onClick={() => check.mutate(login.id)}>{browser("check")}</Button>
          <Button size="sm" variant="outline" disabled={signIn.isPending} onClick={() => signIn.mutate(login.id, { onSuccess: result =>
            router.push(`/c/${company.slug}/tasks/${result.taskIdentifier}?tab=browser&browser=${result.browserId}`) })}>{browser("signIn")}</Button>
        </div>}
      </section>}
      {!isScoped && <>
      <div className="flex flex-wrap items-center gap-2">
        {/*
          A connection is created as a draft and disabled, so that nothing can call it before its catalog has been
          read and the operator has looked at what it can reach. This is where that ends — one switch, and the
          sentence beside it says what the answer means rather than leaving "enabled" to be inferred.
        */}
        <span className="flex items-center gap-2">
          <Switch
            id="connection-enabled"
            checked={data.enabled}
            disabled={!canEdit || patch.isPending}
            onCheckedChange={(next) =>
              patch.mutate(
                { enabled: next, status: next ? "active" : "disabled" },
                { onSuccess: (row) => toast.success(next ? t("turnedOn", { name: row.name }) : t("turnedOff", { name: row.name })), onError: (err) => toastError(err) },
              )
            }
          />
          <Label htmlFor="connection-enabled" className="text-[13px] text-foreground">
            {t("on")}
          </Label>
        </span>
        <Badge variant={HEALTH_TONE[data.health]}>{t(`health.${data.health}`)}</Badge>
        <span className="text-[12px] text-muted-foreground">{data.toolCount === 1 ? t("toolCountOne") : t("toolCount", { count: data.toolCount })}</span>
        {missingKey ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="text-danger-text">{t("missingSecret", { key: missingKey })}</span>
            <Link href={companyHref(company.slug, "secrets")} className="text-primary underline-offset-4 hover:underline">
              {t("addSecret")}
            </Link>
          </span>
        ) : null}
      </div>
      {changed ? (
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          {changed.added === 0 && changed.changed === 0 && changed.removed === 0 ? t("refreshedNothing") : t("refreshed", { added: changed.added, changed: changed.changed, removed: changed.removed })}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("catalog.heading")}</h2>
        {catalog.isPending ? (
          <TableSkeleton rows={3} />
        ) : catalog.error ? (
          <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
        ) : (
          <CatalogTable entries={catalog.data} connectionId={connectionId} />
        )}
      </section>

      {canEdit && browserProviderOf(data) ? <BrowserSettingsSection companyId={company.id} connectionId={connectionId} provider={browserProviderOf(data)!} /> : null}
      </>}
      </>}
      {tab === "availableTo" && <div className="grid gap-5">
        {scopes.data && grants.data && teams.data && agents.data && <section className="grid gap-2 text-sm">
          {scopes.data.filter(scope => !selected || scope.identity === selected.identity).map(scope => {
            const activeGrants = grants.data.filter(grant => grant.status === "active");
            const orgGrant = activeGrants.some(grant => grant.kind === "organization");
            const eligibleTeams = teams.data.items.filter(team => (!login?.teamId || login.teamId === team.id) &&
              (scope.scope === "organization" || scope.teamIds.includes(team.id)));
            const organizationEligible = scope.scope === "organization" && !login?.teamId;
            const teamMembers = new Set(eligibleTeams.flatMap(team => team.agentIds));
            const grantedAgents = agents.data.filter(agent => (organizationEligible || teamMembers.has(agent.id)) &&
              activeGrants.some(grant => grant.agentId === agent.id));
            return <div key={scope.identity}><strong>{scope.name}</strong>
              <p>{orgGrant ? (organizationEligible ? t("audienceOrg") : eligibleTeams.map(team =>
                <Link key={team.id} href={`/c/${company.slug}/teams/${team.slug}`} className="mr-2 underline">{team.name}</Link>)) :
                grantedAgents.length ? grantedAgents.map(agent => agent.name).join(", ") : t("noExplicitAccess")}</p>
            </div>;
          })}
        </section>}
        <details className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">{t("scope.title")}</summary>
        {isScoped && <p className="text-sm text-muted-foreground">{t("serviceEligibility")}</p>}
        <ConnectionScope companyId={company.id} connectionId={connectionId} identity={selected?.identity} readOnly={!canEdit || Boolean(login)} />
        </details>
        <details className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">{t("grants.heading")}</summary>
        {isScoped && <p className="text-sm">{t("parentGrants")}</p>}
        {grants.isPending || agents.isPending ? <TableSkeleton rows={2} /> :
          grants.error ? <ErrorState error={grants.error} onRetry={() => void grants.refetch()} /> :
          agents.error ? <ErrorState error={agents.error} onRetry={() => void agents.refetch()} /> :
          <ConnectionGrants companyId={company.id} connectionId={connectionId} grants={grants.data} agents={agents.data} readOnly={!canEdit || isScoped} />}
        </details>
      </div>}
      {tab === "activity" && <section className="grid gap-2 text-sm">
        {requests.isPending ? <TableSkeleton rows={1} /> : requests.error ?
          <ErrorState error={requests.error} onRetry={() => void requests.refetch()} /> :
          requests.data.items.filter(request => {
            const check = request.lastCheck;
            return check?.connectionId === connectionId && (!selected || (check.service === selected.identity && (check.accountId ?? null) === (selected.account?.id ?? null))) &&
              (!login || check.identityId === login.id);
          }).sort((a, b) => b.lastCheck!.checkedAt.localeCompare(a.lastCheck!.checkedAt)).map(request =>
            <p key={request.id}><strong>{request.target?.name ?? request.account}</strong> · {request.target?.resourceId}
              <br />{request.lastCheck!.operation} {request.lastCheck!.evidence} · {t("checkedAt", { when: new Date(request.lastCheck!.checkedAt).toLocaleString() })}</p>)}
        {selected || login ? <p>{(selected?.checkedAt ?? login?.lastCheckedAt) ? t("checkedAt", { when: new Date((selected?.checkedAt ?? login?.lastCheckedAt)!).toLocaleString() }) : t("health.unchecked")}</p> :
        <><h2>{tt("audit.heading")}</h2><AuditTable connectionId={connectionId} /></>}
      </section>}
      {isScoped && <Link className="text-sm underline" href={path}>{t("manageParent", { name: data.name })}</Link>}
      </>}
    </PageContainer>
  );
}
