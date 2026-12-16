"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { can, type AccessRequest, type AgentToolAccessInspection, type ConnectorAppAccount } from "@hindsight-os/shared";
import { Badge, Switch, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useInstalledAccounts } from "@/lib/api/connectors";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useMe } from "@/lib/api/me";
import { useAgentToolAccessInspection, usePutAgentToolSwitch } from "@/lib/api/tool-access";
import { useAgentTrust } from "@/lib/api/trust";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";

type Group = AgentToolAccessInspection["groups"][number];
type Action = Group["actions"][number];
type CheckedRequest = AccessRequest & { lastCheck: NonNullable<AccessRequest["lastCheck"]>; target: NonNullable<AccessRequest["target"]> };
type AgentLocation = { companyId: string; agentId: string; agentName: string; agentHref: string; teamId?: string | undefined };

function sourceHref(action: Action, companySlug: string, group: Group, returnTo: string) {
  if (action.source === "agent" || action.source === "policy") return null;
  if (action.source === "scope") {
    const params = new URLSearchParams({ tab: "availableTo", service: group.identity, returnTo });
    return `/c/${companySlug}/connectors/${group.connectionId}?${params}`;
  }
  const params = new URLSearchParams();
  const functionId = action.governingFunctionId ?? action.businessFunctionId;
  const teamScoped = action.teamSlug && functionId && ["team", "rule", "default"].includes(action.source);
  if (teamScoped && functionId) params.set("function", functionId);
  params.set("connection", group.connectionId);
  params.set("action", action.governingToolName ?? action.toolName);
  params.set("service", group.identity);
  params.set("returnTo", returnTo);
  const base = teamScoped && action.teamSlug ? teamHref(companySlug, action.teamSlug, "settings/tools") : `/c/${companySlug}/settings/tools`;
  return `${base}?${params}`;
}

function matchesResource(request: AccessRequest, group: Group, groups: Group[], agent: AgentLocation): request is CheckedRequest {
  const check = request.lastCheck;
  if (!request.target || !check || check.connectionId !== group.connectionId || request.status === "declined") return false;
  const service = check.service ?? (check.identityId ? null : request.identity);
  if (service && service !== group.identity) return false;
  if (!service && groups.some(other => other !== group && other.connectionId === group.connectionId)) return false;
  if (request.businessFunctionId) return group.actions.some(action => action.businessFunctionId === request.businessFunctionId);
  if (request.teamId) return request.teamId === agent.teamId;
  return request.requestedBy?.kind === "agent" && request.requestedBy.id === agent.agentId;
}

export function ToolsTab(props: AgentLocation) {
  const { companyId, agentId } = props;
  const t = useTranslations("tools");
  const company = useCompany();
  const inspection = useAgentToolAccessInspection(companyId, agentId);
  const requests = useAccessRequests(companyId);
  const hasProvider = inspection.data?.groups.some(group => group.provider) ?? false;
  const accounts = useInstalledAccounts(companyId, hasProvider);
  const trust = useAgentTrust(companyId, agentId);
  const me = useMe();
  const params = useSearchParams();
  const [selected, setSelected] = useState({ connection: params?.get("connection"), service: params?.get("service") });
  const [saved, setSaved] = useState<{ text: string; undo: () => void; at: number } | null>(null);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 6000);
    return () => clearTimeout(timer);
  }, [saved]);

  function select(group: Group) {
    const url = new URL(window.location.href);
    url.searchParams.set("connection", group.connectionId);
    url.searchParams.set("service", group.identity);
    window.history.replaceState(window.history.state, "", url);
    setSelected({ connection: group.connectionId, service: group.identity });
  }

  for (const query of [trust, inspection, me]) {
    if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!trust.data || !inspection.data || !me.data) return <TableSkeleton rows={3} />;

  const reviewed = trust.data.preset === "low_trust_review";
  const role = me.data.memberships.find((membership) => membership.companyId === companyId)?.role;
  const canChange = role !== undefined && can(role, "tools:configure");
  const { groups } = inspection.data;
  const chosen = groups.find(group => group.connectionId === selected.connection && group.identity === selected.service) ?? groups[0];
  const accountsOf = (group: Group) => accounts.data?.items.flatMap(row => row.account && row.connectionId === group.connectionId && row.identity === group.identity && row.provider === group.provider ? [row.account] : []) ?? [];
  const switchable = groups.filter(group => group.switchable !== false);
  const callable = groups.filter(group => group.on || group.switchable === false).reduce((count, group) => count + group.actions.length, 0);
  const unseen = groups.filter(group => group.provider && !group.actions.length).length;
  const teamSlug = groups.flatMap(group => group.actions).find(action => action.teamSlug)?.teamSlug;
  const pill = "flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px]";
  const switchProps = { ...props, reviewed, canChange, onSaved: (text: string, undo: () => void) => setSaved({ text, undo, at: Date.now() }) };
  return (
    <div className="flex flex-col gap-3 text-sm">
      {reviewed ? <p className="text-muted-foreground">
        {t("agentReviewed")} <Link href={`${props.agentHref}/trust`} className="text-primary hover:underline">{t("viewAgentTrust")}</Link>
      </p> : <p className="max-w-[72ch] text-[13px] leading-[19px] text-muted-foreground">
        {t("agentLead", { agent: props.agentName })}{" "}
        {teamSlug ? <Link href={teamHref(company.slug, teamSlug, "settings/tools")} className="text-primary hover:underline">{t("agentLeadLink")}</Link> : t("agentLeadLink")}
      </p>}
      {groups.length > 0 && <div className="flex flex-wrap gap-2" data-testid="agent-tools-summary">
        <span className={pill}>{t("agentSummaryOn", { on: switchable.filter(group => group.on).length, total: switchable.length, agent: props.agentName })}</span>
        <span className={pill}>{t("agentSummaryActions", { count: callable, agent: props.agentName })}</span>
        {unseen > 0 && <span className={pill}>{t("agentSummaryUnseen", { count: unseen })}</span>}
      </div>}
      {chosen && <div className="grid overflow-hidden rounded-xl border border-border md:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]">
        <nav aria-label={t("permissions.servicesLabel")} className="border-b border-border bg-sidebar md:border-b-0 md:border-r">
          <ul className="flex max-h-[320px] flex-col overflow-y-auto py-1 md:max-h-none">
            {groups.map(group => {
              const on = group === chosen;
              return <li key={`${group.connectionId}:${group.identity}`} className={cn("flex items-center gap-2 pr-3 hover:bg-muted/60", on && "bg-primary/10 shadow-[inset_2px_0_0_var(--color-primary)]", group.switchable !== false && !group.on && "opacity-70")}>
                <button type="button" aria-current={on || undefined} onClick={() => select(group)} className="min-w-0 flex-1 px-3 py-2 text-left">
                  <span className="block truncate text-[13px] font-medium">{group.name}</span>
                  <span className="block truncate text-[11.5px] text-muted-foreground">
                    {group.actions.length ? t("actionCount", { count: group.actions.length }) : group.provider ? t("noActionsSeenShort") : t("noActions")}
                  </span>
                </button>
                {group.switchable !== false && <ServiceSwitch {...switchProps} group={group} service={serviceName(group, groups)} />}
              </li>;
            })}
          </ul>
        </nav>
        <div className="min-w-0 bg-card">
          <ServiceDetail key={`${chosen.connectionId}:${chosen.identity}`} {...props} group={chosen} reviewed={reviewed}
            accounts={accountsOf(chosen)} requests={requests.data?.items.filter(request => matchesResource(request, chosen, groups, props)) ?? []} />
        </div>
      </div>}
      {hasProvider && accounts.error && <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />}
      {requests.error && <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />}
      {requests.isPending && groups.length > 0 && <TableSkeleton rows={1} />}
      {groups.length === 0 && !reviewed && <p className="text-muted-foreground">{t("noServices")}</p>}
      <div role="status" className={cn("fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-popover px-4 py-2.5 text-[13px] shadow-lg", !saved && "sr-only")}>
        {saved && <><span>{saved.text}</span>
          <button type="button" className="text-primary hover:underline" onClick={() => { saved.undo(); setSaved(null); }}>{t("permissions.undo")}</button></>}
      </div>
    </div>
  );
}

/** A service's name, with its connection when two services share a name. */
const serviceName = (group: Group, groups: Group[]) =>
  groups.some((other) => other !== group && other.name === group.name) ? `${group.name} (${group.connectionName})` : group.name;

/** The switch that lets one agent use one service. A change shows a saved message with Undo. */
function ServiceSwitch({ group, service, reviewed, canChange, companyId, agentId, agentName, onSaved }: AgentLocation & {
  group: Group; service: string; reviewed: boolean; canChange: boolean; onSaved: (text: string, undo: () => void) => void;
}) {
  const t = useTranslations("tools");
  const put = usePutAgentToolSwitch(companyId, agentId);
  const errorMessage = useApiErrorMessage();
  const editable = canChange && !reviewed;
  function change(on: boolean) {
    if (!editable || put.isPending) return;
    put.mutate({ connectionId: group.connectionId, identity: group.identity, on }, {
      onSuccess: () => onSaved(t(on ? "switchSavedOn" : "switchSavedOff", { service, agent: agentName }),
        () => put.mutate({ connectionId: group.connectionId, identity: group.identity, on: !on })),
    });
  }
  return <span className="flex shrink-0 flex-col items-end">
    <Switch aria-label={t("useService", { service, agent: agentName })} checked={group.on} disabled={!editable}
      aria-disabled={!editable || put.isPending} aria-busy={put.isPending} onCheckedChange={change} />
    {put.error && <span role="alert" className="max-w-[12rem] text-right text-[11px] text-danger-text">{errorMessage(put.error)}</span>}
  </span>;
}

/** The selected service: its accounts, its checked requests and the decision on each known action. */
function ServiceDetail({ group, reviewed, agentName, agentHref, requests, accounts }: AgentLocation & {
  group: Group; accounts: ConnectorAppAccount[]; requests: CheckedRequest[]; reviewed: boolean;
}) {
  const t = useTranslations("tools");
  const connectors = useTranslations("connectors");
  const company = useCompany();
  const returnParams = new URLSearchParams({ connection: group.connectionId, service: group.identity });
  const returnTo = `${agentHref}/tools?${returnParams}`;
  const via = group.connectionName !== group.name ? group.connectionName : null;
  const state = group.switchable === false ? null : t(group.on ? "agentServiceOn" : "agentServiceOff", { agent: agentName });
  return (
    <section aria-label={group.name} className="min-w-0">
      <header className="border-b border-border px-4 py-3">
        <h3 className="text-[15px] font-semibold">{group.name}</h3>
        <p className="text-[12.5px] text-muted-foreground">{[via && t("via", { connection: via }), state].filter(Boolean).join(" · ")}</p>
      </header>
      {accounts.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5 text-xs">
        <span className="text-muted-foreground">{t("accountsLabel", { count: accounts.length })}</span>
        {accounts.map(account => <Link key={account.id} href={`/c/${company.slug}/connectors/${group.connectionId}?${new URLSearchParams({ service: group.identity, account: account.id, returnTo })}`}
          title={account.id} className="rounded-md border border-border px-2 py-0.5 text-primary hover:underline">{account.alias ?? account.id.split("_").pop() ?? account.id}</Link>)}
      </div>}
      {group.provider && group.switchable !== false && <p className="mx-4 mt-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        {t("agentServiceSwitchScope", { service: group.name, agent: agentName })}
      </p>}
      {!group.on && group.switchable !== false && <p className="mx-4 mt-3 rounded-md bg-danger/10 px-3 py-2 text-xs text-muted-foreground">{t("agentServiceOffNote", { agent: agentName, service: group.name })}</p>}
      {requests.map(request => {
        const check = request.lastCheck;
        const target = request.target;
        const params = new URLSearchParams({ request: request.id, returnTo });
        if (check.accountId) params.set("account", check.accountId);
        if (check.identityId) params.set("login", check.identityId);
        if (check.service) params.set("service", check.service);
        return <div key={request.id} className="grid gap-1 border-b border-border px-4 py-3 text-xs">
          <Link href={`/c/${company.slug}/connectors/${check.connectionId}?${params}`} className="w-fit text-primary hover:underline">
            {connectors("reviewResource", { resource: target.name })}
          </Link>
          <p className="break-words">{target.resourceId} · {check.accountId ?? request.account}</p>
          <p>{t("observed", { result: check.observed })}</p>
          <p>{check.evidence}</p>
          <time dateTime={check.checkedAt} className="text-muted-foreground">{connectors("checkedAt", { when: new Date(check.checkedAt).toLocaleString() })}</time>
        </div>;
      })}
      {group.actions.length > 0 && <h4 className="px-4 pb-1 pt-3 text-[12px] font-semibold text-muted-foreground">{t("agentActionsHeading")}</h4>}
      <ul className="m-0 list-none p-0">
        {group.actions.map((action) => {
          const href = reviewed ? null : sourceHref(action, company.slug, group, returnTo);
          return (
            <li key={`${action.toolName}:${action.businessFunctionId ?? ""}`} className="grid gap-1 border-t border-border px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,auto)] sm:items-center sm:gap-3">
              <div className="flex min-w-0 flex-col">
                <span className="break-words font-medium">{action.label}</span>
                {action.businessFunctionName && <span className="break-words text-xs text-muted-foreground">{action.businessFunctionName}</span>}
              </div>
              <Badge className="justify-self-start" variant="neutral">{t(`permissions.permission.${action.permission}`)}</Badge>
              {!reviewed && (href
                ? <Link href={href} className="break-words text-xs text-primary hover:underline">{action.reason}</Link>
                : <span className="break-words text-xs text-muted-foreground">{action.reason}</span>)}
            </li>
          );
        })}
      </ul>
      {group.actions.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{group.provider ? t("noActionsSeen") : t("noActions")}</p>}
    </section>
  );
}
