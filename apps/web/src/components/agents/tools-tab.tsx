"use client";

import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { can, type AccessRequest, type AgentToolAccessInspection, type ConnectorAppAccount } from "@hindsight-os/shared";
import { Badge, Switch } from "@hindsight-os/ui";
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
  const inspection = useAgentToolAccessInspection(companyId, agentId);
  const requests = useAccessRequests(companyId);
  const hasProvider = inspection.data?.groups.some(group => group.provider) ?? false;
  const accounts = useInstalledAccounts(companyId, hasProvider);
  const trust = useAgentTrust(companyId, agentId);
  const me = useMe();
  const params = useSearchParams();
  const [selected, setSelected] = useState({ connection: params?.get("connection"), service: params?.get("service") });

  function toggle(group: Group, expanded: boolean) {
    const url = new URL(window.location.href);
    if (expanded) {
      url.searchParams.set("connection", group.connectionId);
      url.searchParams.set("service", group.identity);
    } else {
      url.searchParams.delete("connection");
      url.searchParams.delete("service");
    }
    window.history.replaceState(window.history.state, "", url);
    setSelected({ connection: url.searchParams.get("connection"), service: url.searchParams.get("service") });
  }

  for (const query of [trust, inspection, me]) {
    if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!trust.data || !inspection.data || !me.data) return <TableSkeleton rows={3} />;

  const reviewed = trust.data.preset === "low_trust_review";
  const role = me.data.memberships.find((membership) => membership.companyId === companyId)?.role;
  const canChange = role !== undefined && can(role, "tools:configure");
  const { groups } = inspection.data;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {reviewed && <p className="text-muted-foreground">
        {t("agentReviewed")} <Link href={`${props.agentHref}/trust`} className="text-primary hover:underline">{t("viewAgentTrust")}</Link>
      </p>}
      {groups.map((group) => (
        <ServiceGroup key={`${group.connectionId}:${group.identity}`} {...props} group={group} reviewed={reviewed} canChange={canChange}
          expanded={selected.connection === group.connectionId && selected.service === group.identity} onToggle={(expanded) => toggle(group, expanded)}
          accounts={accounts.data?.items.flatMap(row => row.account && row.connectionId === group.connectionId && row.identity === group.identity && row.provider === group.provider ? [row.account] : []) ?? []}
          requests={requests.data?.items.filter(request => matchesResource(request, group, groups, props)) ?? []}
          distinguishAccount={groups.some((other) => other !== group && other.name === group.name)} />
      ))}
      {hasProvider && accounts.error && <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />}
      {requests.error && <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />}
      {requests.isPending && groups.length > 0 && <TableSkeleton rows={1} />}
      {groups.length === 0 && !reviewed && <p className="text-muted-foreground">{t("noServices")}</p>}
    </div>
  );
}

function ServiceGroup({ group, reviewed, canChange, distinguishAccount, companyId, agentId, agentName, agentHref, expanded, onToggle, requests, accounts }: AgentLocation & {
  group: Group; accounts: ConnectorAppAccount[]; requests: CheckedRequest[]; reviewed: boolean; canChange: boolean; distinguishAccount: boolean; expanded: boolean; onToggle: (expanded: boolean) => void;
}) {
  const t = useTranslations("tools");
  const connectors = useTranslations("connectors");
  const company = useCompany();
  const id = useId();
  const put = usePutAgentToolSwitch(companyId, agentId);
  const errorMessage = useApiErrorMessage();
  const service = distinguishAccount ? `${group.name} (${group.connectionName})` : group.name;
  const account = group.connectionName !== group.name ? group.connectionName : null;
  const returnParams = new URLSearchParams({ connection: group.connectionId, service: group.identity });
  const returnTo = `${agentHref}/tools?${returnParams}`;
  const editable = canChange && !reviewed;

  function changeSwitch(on: boolean) {
    if (editable && !put.isPending) put.mutate({ connectionId: group.connectionId, identity: group.identity, on });
  }

  return (
    <section className="min-w-0 rounded-lg border border-border bg-card">
      <header className="flex items-center gap-3 px-4">
        <button type="button" aria-expanded={expanded} aria-controls={id} className="flex min-h-14 min-w-0 flex-1 items-center gap-2 py-2 text-left" onClick={() => onToggle(!expanded)}>
          <ChevronRight aria-hidden className={`size-4 shrink-0 text-muted-foreground ${expanded ? "rotate-90" : ""}`} />
          <span className="flex min-w-0 flex-col">
            <span className="break-words font-semibold">{group.name}</span>
            {account && <span className="break-words text-xs text-muted-foreground">{account}</span>}
          </span>
        </button>
        {group.switchable !== false && (
          <Switch
            aria-label={t("useService", { service, agent: agentName })}
            aria-describedby={group.provider ? `${id}-scope` : undefined}
            checked={group.on}
            disabled={!editable}
            aria-disabled={!editable || put.isPending}
            aria-busy={put.isPending}
            onCheckedChange={changeSwitch}
          />
        )}
      </header>
      {group.provider && group.switchable !== false && <p id={`${id}-scope`} className="px-4 pb-2 text-xs text-muted-foreground">
        {t("agentServiceSwitchScope", { service: group.name, agent: agentName })}
      </p>}
      <div id={id} hidden={!expanded}>
        {accounts.length > 0 && <ul className="grid gap-1 border-t border-border px-4 py-3 text-xs">
          {accounts.map(account => <li key={account.id}>
            <Link href={`/c/${company.slug}/connectors/${group.connectionId}?${new URLSearchParams({ service: group.identity, account: account.id, returnTo })}`}
              className="break-all text-primary hover:underline">{account.alias ? `${account.alias} · ${account.id}` : account.id}</Link>
          </li>)}
        </ul>}
        {requests.map(request => {
          const check = request.lastCheck;
          const target = request.target;
          const params = new URLSearchParams({ request: request.id, returnTo });
          if (check.accountId) params.set("account", check.accountId);
          if (check.identityId) params.set("login", check.identityId);
          if (check.service) params.set("service", check.service);
          return <div key={request.id} className="grid gap-1 border-t border-border px-4 py-3 text-xs">
            <Link href={`/c/${company.slug}/connectors/${check.connectionId}?${params}`} className="w-fit text-primary hover:underline">
              {connectors("reviewResource", { resource: target.name })}
            </Link>
            <p className="break-words">{target.resourceId} · {check.accountId ?? request.account}</p>
            <p>{t("observed", { result: check.observed })}</p>
            <p>{check.evidence}</p>
            <time dateTime={check.checkedAt} className="text-muted-foreground">{connectors("checkedAt", { when: new Date(check.checkedAt).toLocaleString() })}</time>
          </div>;
        })}
        <ul className="m-0 list-none p-0">
          {group.actions.map((action) => {
            const href = reviewed ? null : sourceHref(action, company.slug, group, returnTo);
            return (
              <li key={`${action.toolName}:${action.businessFunctionId ?? ""}`} className="grid gap-1 border-t border-border px-4 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)] sm:items-center sm:gap-3">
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
        {group.actions.length === 0 && <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">{t("noActions")}</p>}
      </div>
      <p role="status" className="sr-only">{put.isSuccess && t(put.variables.on ? "switchSavedOn" : "switchSavedOff", { service, agent: agentName })}</p>
      {put.error && <p role="alert" className="px-4 pb-3 text-xs text-danger-text">{errorMessage(put.error)}</p>}
    </section>
  );
}
