"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTeams } from "@/lib/api/teams";
import { useCan } from "@/lib/api/me";
import { useApiErrorMessage } from "@/lib/api/errors";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { BankReadGrant } from "./bank-read-grant";
import { AccessCheckRetry } from "./access-check-retry";
import { CustomMcpSetup } from "./custom-mcp-dialog";
import { installedHref } from "./installed-accounts";
import { useQueryClient } from "@tanstack/react-query";
import { useConnectorStatus } from "@/lib/api/connectors";
import { useTranslations } from "next-intl";
import { accessRequestAttention } from "@hindsightai/shared";
import type { AccessRequestSignInResult, AccessRequest, ConnectWay, ToolWays } from "@hindsightai/shared";
import { Button } from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAccessRequests, useRecheckResource, useDeclineAccessRequest, useSignInForAccessRequest, useUseSavedLogin } from "@/lib/api/access-requests";
import { useConnectWay } from "@/components/connectors/use-connect-way";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { WaysList } from "@/components/connectors/ways-list";

/**
 * What the agents asked for: each pending access request, with the ways to answer it.
 *
 * A request that names a tool shows the tool's ways. A request that names a kind shows every tool of the kind.
 * When a saved login of the same account exists, the person is asked once whether that sign-in covers the site.
 * A request that names neither keeps the link to the connector browse. The person can say no to any request.
 */
export function AccessRequestsList({ companyId, slug, compact = false, connectionId, accountId, service, loginId, accountIssues = [] }: {
  companyId: string; slug: string; compact?: boolean; connectionId?: string; accountId?: string | null; service?: string | null; loginId?: string | null;
  accountIssues?: { href: string; label: string }[];
}) {
  const t = useTranslations("connectors.asked");
  const requests = useAccessRequests(companyId, { poll: true });
  const text = useTranslations("connectors");
  const search = useSearchParams();
  const selected = search?.get("request");
  const teams = useTeams(companyId, { enabled: compact });
  const canEdit = useCan(companyId, "tools:configure");
  const decline = useDeclineAccessRequest(companyId);
  const unavailable = requests.isPending ? <TableSkeleton rows={1} /> : requests.error ? <ErrorState error={requests.error} onRetry={() => void requests.refetch()} /> : null;
  if (unavailable && !accountIssues.length) return unavailable;
  const scoped = (requests.data?.items ?? []).filter(request => {
    if (request.status !== "pending") return false;
    if (!connectionId) return true;
    const check = request.lastCheck;
    if (request.id === selected && !check && !request.connectionId) return true;
    return (check?.connectionId ?? request.connectionId) === connectionId &&
      (!accountId || check?.accountId === accountId) && (!loginId || check?.identityId === loginId) &&
      (!service || (check?.service ?? request.identity) === service);
  });
  const pending = scoped.filter(request => accessRequestAttention(request) === "person");
  const team = scoped.filter(request => accessRequestAttention(request) === "team");
  const withTeam = team.length > 0 && <section className="grid gap-2">
    <h2 className="text-[14px] font-medium">{text("withTeam")}</h2>
    <ul className="grid gap-2">{team.map(request => <li key={request.id}>
      {request.requestThreadId ? <Link className="underline" href={`/c/${slug}/inbox?view=all&item=${request.requestThreadId}`}>{request.account}</Link> : request.account}
      <p className="text-sm text-muted-foreground">{text(request.verificationBlocked ? "teamCheckBlocked" : request.verifying ? "teamVerifying" : "teamReceivedReply")}</p>
      {request.identity === "hindsight" && <CustomRequestSetup companyId={companyId} request={request} />}
      {canEdit && request.expectedAttemptId && <Button size="sm" variant="ghost" disabled={decline.isPending}
        onClick={() => decline.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId })}>{t("decline")}</Button>}
    </li>)}</ul>
  </section>;
  if (team.length === 0 && pending.length === 0 && accountIssues.length === 0) return null;

  if (compact) {
    const groups = new Map<string, AccessRequest[]>();
    for (const request of pending) {
      const check = request.lastCheck;
      const key = !request.need && !request.retryRequired && request.target && check ? JSON.stringify([check.connectionId, check.accountId, check.identityId,
        check.service ?? request.identity, request.target.resourceId, request.target.operation ?? null]) : request.id;
      const group = groups.get(key) ?? [];
      group.push(request);
      groups.set(key, group);
    }
    const card = "flex flex-col gap-2 rounded-[10px] border border-warning/40 bg-card p-3";
    const head = (name: string, teamNames: string) => <div className="flex min-w-0 items-start gap-3">
      <ConnectorLogo slug={name} name={name} size={32} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-foreground">{name}</p>
        {teamNames && <p className="text-[12px] text-muted-foreground">{teamNames}</p>}
      </div>
    </div>;
    return <section data-testid="access-requests" className="grid gap-3">
      {(groups.size + accountIssues.length > 0) && <h2 className="text-[14px] font-medium">{text("needsAttention")} · {groups.size + accountIssues.length}</h2>}
      {unavailable}
      <ul className="grid list-none gap-2.5 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))]">
        {accountIssues.map(issue => <li key={issue.href} className={card}>
          {head(issue.label, "")}
          <div className="flex justify-end"><Button asChild size="sm"><Link href={issue.href}>{text("reviewButton")}</Link></Button></div>
        </li>)}
        {Array.from(groups.values()).map(group => {
          const first = group[0]!;
          const check = first.lastCheck;
          const resource = first.target?.name ?? first.account;
          const review = text("reviewResource", { resource });
          const params = { ...(check?.identityId ? { login: check.identityId } : {}),
            ...(check?.service ? { service: check.service } : {}), ...(check?.accountId ? { account: check.accountId } : {}), request: first.id };
          const names = [...new Set(group.map(request => teams.data?.items.find(team => team.id === request.teamId)?.name).filter(Boolean))].join(", ");
          const returnTo = search?.get("returnTo");
          if (first.retryRequired) return <li key={first.id} className={card}>
            {head(resource, names)}<AccessCheckRetry key={first.expectedAttemptId} companyId={companyId} request={first} />
          </li>;
          if (!connectionId && check?.connectionId && !group.some(request => request.id === selected)) return <li key={first.id} className={card}>
            {head(resource, names)}
            <div className="flex justify-end"><Button asChild size="sm">
              <Link href={installedHref(slug, check.connectionId, { ...params, ...(returnTo ? { returnTo } : {}) })} aria-label={`${first.account} · ${review}${names ? ` · ${names}` : ""}`}>{text("reviewButton")}</Link>
            </Button></div>
          </li>;
          return <li key={first.id} className={card}>
            <details open={group.some(request => request.id === selected) || undefined} className="group">
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                {head(resource, names)}
                <span className="sr-only">{review}{names && ` · ${names}`}</span>
                <span className="mt-2 flex justify-end"><span className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground group-open:hidden">{text("reviewButton")}</span></span>
              </summary>
              <ul className="mt-2 grid gap-2">{group.map(request => <RequestRow key={request.id} companyId={companyId} slug={slug}
                request={request} readOnly={!canEdit} team={teams.data?.items.find(team => team.id === request.teamId)} />)}</ul>
            </details>
          </li>;
        })}
      </ul>
      {withTeam}
    </section>;
  }
  return (
    <section className="flex flex-col gap-3" data-testid="access-requests">
      {pending.length > 0 && <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>}
      <ul className="flex flex-col gap-2">
        {pending.map((request) => (
          <RequestRow key={request.id} companyId={companyId} slug={slug} request={request} />
        ))}
      </ul>
      {withTeam}
    </section>
  );
}

export function RequestRow({ companyId, slug, request, readOnly = false, team }: { companyId: string; slug: string; request: AccessRequest; readOnly?: boolean; team?: { name: string; slug: string } | undefined }) {
  const text = useTranslations("connectors");
  const check = request.lastCheck;
  const recheck = useRecheckResource(companyId);
  const message = useApiErrorMessage();
  const [resourceId, setResourceId] = useState("");
  const t = useTranslations("connectors.asked");
  const mailbox = useTranslations("mailbox");
  return (
    <li id={`access-request-${request.id}`} data-testid={`access-request-${request.id}`} className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card px-4 py-3">
      <div className="min-w-0">
        <span className="text-[14px] font-medium text-foreground">{request.account}</span>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{request.purpose}</p>
        {team && <Link className="text-sm underline" href={`/c/${slug}/teams/${team.slug}`}>{team.name}</Link>}
        {request.target && <p className="break-all text-sm">{request.target.name} · {request.target.resourceId}</p>}
        {check && !request.retryRequired && !request.bankGrantRequired && <div className="grid gap-1 text-sm">
          <p>{check.accountId ?? check.identityId} · {text("checkedAt", { when: new Date(check.checkedAt).toLocaleString() })}</p>
          {check.operation && <p>{check.operation}</p>}
          <p>{check.observed} · {check.evidence}</p>
          {check.resources?.length ? <label>{text("accessibleResources")}
            <select value={resourceId} onChange={event => setResourceId(event.target.value)} disabled={readOnly || !request.expectedAttemptId}>
              <option value="">{text("requestedDestination")}</option>
              {check.resources.map(resource => <option key={resource.resourceId} value={resource.resourceId}>{resource.name} · {resource.resourceId}</option>)}
            </select>
          </label> : null}
          {!readOnly && request.expectedAttemptId && !request.verifying && <Button variant="outline" size="sm" disabled={recheck.isPending}
            onClick={() => recheck.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId!, ...(resourceId ? { resourceId } : {}) })}>{text("recheck")}</Button>}
          {recheck.error && <p role="alert">{message(recheck.error)}</p>}
        </div>}
        {!check && request.seenInBrowser ? <p className="mt-1 text-[13px] leading-[19px] text-foreground">{t("seen", { seen: request.seenInBrowser })}</p> : null}
      </div>
      {request.bankGrantRequired && !readOnly ? <BankReadGrant companyId={companyId} request={request}/> : request.retryRequired ? <AccessCheckRetry key={request.expectedAttemptId} companyId={companyId} request={request} /> : readOnly ? null : request.replyReceived ? <><p role="status">{mailbox("accessReplyReceived")}</p><CustomRequestSetup companyId={companyId} request={request} /></> : check && !request.verifying ? <CustomRequestSetup companyId={companyId} request={request} /> : request.target
        ? <AccessRequestControls companyId={companyId} slug={slug} request={request} />
        : <CatalogAccessControls companyId={companyId} slug={slug} request={request} />}
    </li>
  );
}

export function CustomRequestSetup({ companyId, request }: { companyId: string; request: AccessRequest }) {
  const canRegister = useCan(companyId, "connections:configure");
  const ways = request.ways;
  const hasWay = ways && ("tools" in ways ? ways.tools.some(tool => tool.ways.length > 0) : ways.ways.length > 0);
  const bank = request.identity === "hindsight" && request.target?.scope !== "account" ? request.target?.resourceId : undefined;
  if (!canRegister || request.status !== "pending" || !request.expectedAttemptId || request.verifying ||
    (!bank && (request.replyReceived || request.retryRequired || request.sameLogin || request.origins.length || hasWay))) return null;
  return <CustomMcpSetup companyId={companyId} initialBank={bank} requestingTeamId={request.teamId} bankSetup={request.bankSetup ?? (request.target?.serviceOrigin ? { endpoint: request.target.serviceOrigin } : undefined)} accessRequest={{ requestId: request.id, expectedAttemptId: request.expectedAttemptId }} />;
}

export function AccessRequestControls({
  companyId, slug, request, onBrowser, onResume, returnTo,
}: {
  companyId: string;
  slug: string;
  request: AccessRequest;
  onBrowser?: ((where: AccessRequestSignInResult, url?: string) => void) | undefined;
  onResume?: (() => void) | undefined;
  returnTo?: string | undefined;
}) {
  const t = useTranslations("mailbox");
  const router = useRouter();
  const cache = useQueryClient();
  const saved = useUseSavedLogin(companyId);
  const decline = useDeclineAccessRequest(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const expectedAttemptId = request.expectedAttemptId;
  const action = { id: request.id, ...(expectedAttemptId ? { expectedAttemptId } : {}) };
  const connectWay = useConnectWay(companyId, slug, returnTo ?? `/c/${slug}/connectors`, {
    directAccessRequest: expectedAttemptId ? { requestId: request.id, expectedAttemptId } : undefined,
    accessRequest: request.target && expectedAttemptId ? { requestId: request.id, expectedAttemptId } : undefined,
    onAuthorization: () => void cache.invalidateQueries({ queryKey: ["company", companyId] }),
  });
  const pending = request.connectorPending;
  const status = useConnectorStatus(companyId, pending?.identity ?? "", pending?.provider ?? null, !!pending && !request.verifying);
  useEffect(() => {
    if (status.data?.accessHandoffMatched) void cache.invalidateQueries({ queryKey: ["company", companyId] });
  }, [cache, companyId, status.data?.accessHandoffMatched]);
  const tools = request.ways ? ("tools" in request.ways ? request.ways.tools : [request.ways]) : [];
  const browserWays = tools.flatMap((tool) => tool.ways.flatMap((way) => way.kind === "browser" ? [way.signInUrl] : []));
  const browserUrls = request.origins.length ? [undefined] : [...new Set(browserWays)];
  const visibleTools = tools.map((tool) => ({ ...tool, ways: tool.ways.filter((way) => way.kind !== "browser") }))
    .filter((tool) => tool.ways.length);
  const busy = saved.isPending || decline.isPending || signIn.isPending || connectWay.busy;
  if (request.bankGrantRequired) return <BankReadGrant companyId={companyId} request={request} />;
  if (request.retryRequired) return <AccessCheckRetry key={request.expectedAttemptId} companyId={companyId} request={request} />;
  if (request.verifying || request.replyReceived) return <p role="status">{t("verifyingAccess")}</p>;
  if (request.target && !expectedAttemptId) return null;

  const openBrowser = (url?: string) => {
    if (onResume) {
      onResume();
      return;
    }
    signIn.mutate({ ...action, ...(url ? { url } : {}) }, { onSuccess: (where) => {
      if (onBrowser) onBrowser(where, url);
      else router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`);
    } });
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {(browserUrls.length || onResume ? (onResume ? [undefined] : browserUrls) : []).map((url) => (
          <Button key={url ?? "browser"} type="button" disabled={busy} onClick={() => openBrowser(url)}>
            {onResume ? t("resumeBrowser") : browserUrls.length === 1 ? t("openBuiltInBrowser") : t("openBrowserAt", { site: new URL(url!).host })}
          </Button>
        ))}
        {request.sameLogin ? (
          <Button variant="outline" disabled={busy} onClick={() => saved.mutate({ ...action, identityId: request.sameLogin!.identityId })}>
            {t("useSavedAccessLogin", { name: request.sameLogin.name })}
          </Button>
        ) : null}
        {visibleTools.flatMap((tool) => tool.ways.flatMap((way) => way.kind === "aggregator" ? [
          <Button key={`${tool.identity}:${way.provider}`} variant="outline" disabled={busy} onClick={() => connectWay.run(tool, way)}>
            {tools.length > 1 ? t("connectToolWithProvider", { tool: tool.name, provider: way.provider }) : t("connectWithProvider", { provider: way.provider })}
          </Button>,
        ] : []))}
        {!request.target && !browserUrls.length && !onResume && !visibleTools.length && !request.sameLogin ? (
          <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(request.account)}`}>{t("connectAccount")}</Link>
        ) : null}
        <CustomRequestSetup companyId={companyId} request={request} />
        <Button variant="outline" disabled={busy} onClick={() => decline.mutate(action)}>{t("decline")}</Button>
      </div>
      {pending && <p role="status" className="text-sm text-muted-foreground">{t("waitingForConnection")}</p>}
      {connectWay.authorizationUrl && <a className="text-sm text-primary underline" href={connectWay.authorizationUrl} target="_blank" rel="noopener noreferrer">
        {t("openConnectionSignIn")}
      </a>}
      {visibleTools.map((tool) => {
        const ways = tool.ways.filter((way) => way.kind !== "aggregator");
        return ways.length ? <WaysList key={tool.identity} tool={{ ...tool, ways }} onConnect={(way) => connectWay.run(tool, way)} busy={busy} /> : null;
      })}
    </div>
  );
}

function CatalogAccessControls({ companyId, slug, request }: { companyId: string; slug: string; request: AccessRequest }) {
  const t = useTranslations("connectors.asked");
  const router = useRouter();
  const useSaved = useUseSavedLogin(companyId);
  const decline = useDeclineAccessRequest(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const connectWay = useConnectWay(companyId, slug, `/c/${slug}/connectors`, { directAccessRequest: request.expectedAttemptId ? { requestId: request.id, expectedAttemptId: request.expectedAttemptId } : undefined });

  const onConnect = (tool: ToolWays) => (way: ConnectWay) => {
    // The browser way: the organization's browser opens at the sign-in page, and the person signs in there.
    if (way.kind === "browser")
      signIn.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId, url: way.signInUrl }, { onSuccess: (where) => router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) });
    else connectWay.run(tool, way);
  };
  const ways = request.ways;
  const busy = useSaved.isPending || decline.isPending;

  return (
    <>
      {request.sameLogin ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] text-foreground">{t("sameLogin", { login: request.sameLogin.name, account: request.account })}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decline.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId })}>
            {t("no")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => useSaved.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId, identityId: request.sameLogin!.identityId })}>
            {t("yes")}
          </Button>
        </div>
      ) : ways === null && request.origins.length > 0 ? (
        // The ask names its sign-in page. The person signs in there, in the organization's browser.
        <Button
          size="sm"
          className="self-start"
          disabled={busy || signIn.isPending}
          onClick={() => signIn.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId }, { onSuccess: (where) => router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) })}
        >
          {t("signIn", { site: hostOf(request.origins[0]!) })}
        </Button>
      ) : ways === null ? (
        <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(request.account)}`} className="self-start text-[13px] font-medium text-primary hover:underline">
          {t("connect", { account: request.account })}
        </Link>
      ) : "tools" in ways ? (
        <ul className="flex flex-col gap-4">
          {ways.tools.map((tool) => (
            <li key={tool.identity} className="flex flex-col gap-2">
              <ToolName tool={tool} />
              <WaysList tool={tool} onConnect={onConnect(tool)} busy={connectWay.busy || signIn.isPending} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-2">
          {ways.name !== request.account ? <ToolName tool={ways} /> : null}
          <WaysList tool={ways} onConnect={onConnect(ways)} busy={connectWay.busy || signIn.isPending} />
        </div>
      )}
      <CustomRequestSetup companyId={companyId} request={request} />
      {/* The same-login question has its own No. Every other request gets one Say no, which declines it. */}
      {request.sameLogin ? null : (
        <Button size="sm" variant="ghost" className="self-start" disabled={busy} onClick={() => decline.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId })}>
          {t("decline")}
        </Button>
      )}
    </>
  );
}

/** The host of a sign-in page, as a person reads it: "accounts.google.com". */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function ToolName({ tool }: { tool: ToolWays }) {
  return (
    <div className="flex items-center gap-2.5">
      <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={24} />
      <span className="text-[13.5px] font-medium text-foreground">{tool.name}</span>
    </div>
  );
}
