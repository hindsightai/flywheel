"use client";

import { companyReturnPath } from "@/lib/company-return-path";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AccessRequest, BusinessFunction, ToolPermissionList, ToolPermissionSetting } from "@hindsight-os/shared";
import { Input, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useInstalledAccounts } from "@/lib/api/connectors";
import { useCan } from "@/lib/api/me";
import { useToolPermissions } from "@/lib/api/tool-permissions";
import { ActRow, TeamEditorScope, ToolRow, WebToolRow } from "./permission-table";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("team-tool-filter", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("team-tool-filter", listener);
  };
}
const search = () => location.search;
const initialSearch = () => "";

function updateQuery(values: Record<string, string | null>, push = false) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history[push ? "pushState" : "replaceState"](null, "", url);
  window.dispatchEvent(new Event("team-tool-filter"));
}

type Action = { id: string; label: string; override: boolean; row: ReactNode };
type Group = { id: string; name: string; secondary?: string; accountId?: string; accountScope?: string; connectionId?: string; identity?: string; actions: Action[]; requests?: AccessRequest[]; availability?: string };

function ServiceGroup({ group, expanded, onToggle, visible, reviewHref, action }: {
  group: Group; expanded: boolean; onToggle: () => void; visible: Action[]; reviewHref: (request?: AccessRequest) => string; action: string | null;
}) {
  const t = useTranslations("tools.permissions");
  const contentId = useId();
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (action && expanded) selected.current?.scrollIntoView?.({ block: "nearest" });
  }, [action, expanded]);
  return <section className="overflow-hidden rounded-lg border border-border bg-card">
    <h3><button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={onToggle}
      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted">
      <span className="min-w-0"><span className="block break-words text-sm font-semibold">{group.name}</span>
        {group.secondary && <span className="block break-words text-xs font-normal text-muted-foreground">{group.secondary}</span>}
        <span className="block text-xs font-normal text-muted-foreground">{t("groupCounts", { count: group.actions.length, overrides: group.actions.filter(a => a.override).length })}</span>
      </span><ChevronDown aria-hidden className={expanded ? "size-4 shrink-0 rotate-180" : "size-4 shrink-0"}/>
    </button></h3>
    {group.availability && <p className="px-4 pb-2 text-xs">{group.availability} · <Link href={reviewHref()} className="text-primary hover:underline">{t("reviewAccount")}</Link></p>}
    {group.requests?.map(request => <div key={request.id} className="px-4 pb-2 text-sm">
      <p>{request.target?.name ?? request.account}{request.target && request.target.resourceId !== request.target.name && <> · {request.target.resourceId}</>}</p>
      <p className="text-muted-foreground">{request.lastCheck?.evidence ?? request.seenInBrowser ?? request.purpose}</p>
      <Link href={reviewHref(request)} className="text-primary hover:underline">{t("reviewAccount")}</Link>
    </div>)}
    <div id={contentId} hidden={!expanded}>
      {expanded && group.accountScope && <p className="border-t px-4 py-2 text-xs text-muted-foreground">{group.accountScope}</p>}
      {expanded && visible.map(item => <div key={item.id} ref={item.id === action ? selected : undefined} className={item.id === action ? "bg-muted/50" : undefined}>{item.row}</div>)}
      {expanded && !group.actions.length && !group.requests?.length && <p className="px-4 pb-3 text-sm text-muted-foreground">{t("noTools")}</p>}
    </div>
  </section>;
}

export function TeamPermissionEditor({ functions, teamPath }: { functions: readonly BusinessFunction[]; teamPath: string }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const params = new URLSearchParams(useSyncExternalStore(subscribe, search, initialSearch));
  const fn = functions.find(f => f.id === params.get("function")) ?? functions[0];
  const selectedId = fn?.id;
  const requestedId = params.get("function");
  useEffect(() => {
    if (functions.length > 1 && selectedId && requestedId !== selectedId) updateQuery({ function: selectedId });
  }, [functions.length, selectedId, requestedId]);
  const query = params.get("q") ?? "";
  const onlyOverrides = params.get("overrides") === "1";
  const returnTo = companyReturnPath(params.get("returnTo") ?? null, company.slug);
  return <section id="tools" className="flex min-w-0 flex-col gap-3" data-testid="team-tools">
    <SectionLabel>{t("title")}</SectionLabel>
    <div className="flex flex-wrap items-center gap-3">
      <Input type="search" aria-label={t("searchActions")} placeholder={t("searchActions")} value={query}
        onChange={e => updateQuery({ q: e.target.value, group: null, connection: null, action: null })} className="min-w-0 flex-1 basis-56" />
      <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyOverrides}
        onChange={e => updateQuery({ overrides: e.target.checked ? "1" : null })} />{t("overridesOnly")}</label>
    </div>
    {functions.length > 1 && <label className="flex flex-wrap items-center gap-2 text-sm">{t("functionLabel")}
      <select className="max-w-full rounded-md border border-border bg-background px-2 py-1.5" value={fn?.id ?? ""}
        onChange={e => updateQuery({ function: e.target.value, group: null, connection: null, action: null }, true)}>
        {functions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
    {fn ? <FunctionPermissions key={fn.id} fn={fn} teamPath={teamPath} params={params}/> : <p>{t("noneForTeam")}</p>}
    {returnTo && <Link href={returnTo} className="w-fit text-sm text-primary">{t("returnToAgent")}</Link>}
  </section>;
}

function FunctionPermissions({ fn, teamPath, params }: { fn: BusinessFunction; teamPath: string; params: URLSearchParams }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const list = useToolPermissions(company.id, fn.id);
  const canChange = useCan(company.id, "tools:configure");
  const canChangeRules = useCan(company.id, "approvals:decide");
  const hasServiceAccounts = list.data?.items.some(c => c.tools.some(tool => tool.serviceIdentity));
  const accounts = useInstalledAccounts(company.id, !!hasServiceAccounts);
  const requests = useAccessRequests(company.id);
  const scopedRequests = requests.data?.items.filter(request =>
    request.businessFunctionId === fn.id && request.status === "pending"
  ) ?? [];
  const [announcement, setAnnouncement] = useState("");
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (hasServiceAccounts && accounts.isPending) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  const groups: Group[] = [];
  const data: ToolPermissionList = list.data;
  const rulesHref = `${teamPath}/settings/rules`;
  for (const connection of data.items) {
    const partitions = new Map<string, ToolPermissionSetting[]>();
    for (const tool of connection.tools) {
      const identity = tool.serviceIdentity ?? "";
      const actions = partitions.get(identity) ?? [];
      actions.push(tool);
      partitions.set(identity, actions);
    }
    if (!partitions.size) partitions.set("", []);
    for (const [identity, tools] of partitions) {
      const name = tools[0]?.serviceName ?? connection.name;
      const observed = accounts.data?.items.filter(a => a.identity === identity && a.connectionId === connection.connectionId && a.account) ?? [];
      for (const record of observed.length ? observed : [null]) {
        const account = record?.account;
        const secondary = [account?.alias, account?.id, connection.name, connection.applicationKey]
          .filter((value): value is string => !!value && value.toLowerCase() !== name.toLowerCase());
        const accountLabel = account ? [account.alias, account.id].filter(Boolean).join(" · ") : connection.name;
        groups.push({
          id: [connection.connectionId, identity, ...(account ? [account.id] : [])].join("/"),
          name, identity, connectionId: connection.connectionId, secondary: [...new Set(secondary)].join(" · "),
          ...(account ? { accountId: account.id } : {}),
          ...(observed.length > 1 ? { accountScope: t("sharedAccounts", { count: observed.length, connection: connection.name }) } : {}),
          ...(!connection.enabled ? { availability: t("connectionOff") }
            : account && account.status !== "ACTIVE" && account.status !== "CONNECTED" ? { availability: account.status } : {}),
          actions: tools.map(tool => ({
            id: tool.toolName, label: tool.phrase, override: tool.scope === "team" && !tool.governingToolName,
            row: <ToolRow connection={connection} tool={tool} businessFunctionId={fn.id} canChange={canChange} accountLabel={accountLabel} />
          }))
        });
      }
    }
  }
  for (const request of scopedRequests) {
    const connectionId = request.lastCheck?.connectionId ?? request.connectionId;
    const identity = request.lastCheck?.service ?? request.identity;
    const matching = groups.filter(g => g.connectionId && g.connectionId === connectionId &&
      (!identity || !g.identity || g.identity === identity) &&
      (!request.lastCheck?.accountId || !g.accountId || g.accountId === request.lastCheck.accountId));
    const group = matching.length === 1 ? matching[0] : undefined;
    if (group) (group.requests ??= []).push(request);
    else groups.push({ id: request.id, name: request.account, actions: [], requests: [request] });
  }
  groups.push({ id: "web", name: t("web.name"), actions: data.webTools.map(tool => ({
    id: tool.toolName, label: t(`web.${tool.toolName}.name`), override: tool.scope === "team",
    row: <WebToolRow tool={tool} businessFunctionId={fn.id} canChange={canChange} />
  })) });
  if (data.hindsightOs) groups.push({ id: "hindsight-os", name: data.hindsightOs.name, actions: data.hindsightOs.acts.map(act => ({
    id: act.act, label: act.phrase, override: act.scope !== "everyTeam" && (act.permission === "allow" || !!act.ownRuleIds.length),
    row: <ActRow act={act} businessFunctionId={fn.id} canChange={canChangeRules} rulesHref={rulesHref} />
  })) });
  const query = params.get("q")?.trim().toLowerCase() ?? "";
  const onlyOverrides = params.get("overrides") === "1";
  const action = params.get("action");
  const shown = groups.flatMap(group => {
    const serviceMatch = [group.name, group.secondary, group.identity].some(s => s?.toLowerCase().includes(query));
    const visible = group.actions.filter(a => (!onlyOverrides || a.override) && (serviceMatch || [a.label, a.id].some(s => s.toLowerCase().includes(query))));
    if (!visible.length && (onlyOverrides || !serviceMatch)) return [];
    const linked = (group.connectionId ?? group.id) === params.get("connection") && (!params.get("account") || group.accountId === params.get("account")) && (!params.get("service") || !group.identity || group.identity === params.get("service")) && (!action || group.actions.some(a => a.id === action));
    const expanded = params.has("group") ? params.get("group") === group.id : !!query || onlyOverrides || linked;
    const reviewHref = (request?: AccessRequest) => {
      const back = new URLSearchParams(params);
      back.set("function", fn.id);
      back.set("group", group.id);
      if (group.accountId) back.set("account", group.accountId);
      const target = new URLSearchParams({ returnTo: `${teamPath}/settings/tools?${back}` });
      const identity = request?.lastCheck?.service ?? group.identity;
      if (identity) target.set("service", identity);
      if (request?.lastCheck?.identityId) target.set("login", request.lastCheck.identityId);
      const accountId = request?.lastCheck?.accountId ?? group.accountId;
      if (accountId) target.set("account", accountId);
      if (request) target.set("request", request.id);
      const connectionId = request?.lastCheck?.connectionId ?? request?.connectionId ?? group.connectionId;
      return `/c/${company.slug}/connectors${connectionId ? "/" + connectionId : ""}?${target}`;
    };
    return [<ServiceGroup key={group.id} group={group} visible={visible} action={linked ? action : null} expanded={expanded} reviewHref={reviewHref}
      onToggle={() => updateQuery({ group: expanded ? "-" : group.id, connection: group.connectionId ?? group.id, action: null })} />];
  });
  const organizationSetting = (connectionId: string, tool: ToolPermissionSetting) => {
    const back = new URLSearchParams(params);
    back.set("function", fn.id);
    back.set("connection", connectionId);
    back.set("action", tool.toolName);
    const source = new URLSearchParams({
      connection: connectionId, action: tool.governingToolName ?? tool.toolName,
      returnTo: `${teamPath}/settings/tools?${back}`,
    });
    return `/c/${company.slug}/settings/tools?${source}`;
  };
  return <TeamEditorScope.Provider value={{ organizationSetting, saved: actionName => setAnnouncement(t("savedFor", { action: actionName, scope: fn.name })) }}>
    <div className="flex flex-col gap-2">{shown.length ? shown : <p className="text-sm text-muted-foreground">{t("noMatches")}</p>}</div>
    {hasServiceAccounts && accounts.error && <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()}/>}
    {requests.error && <ErrorState error={requests.error} onRetry={() => void requests.refetch()}/>}
    <span role="status" className="sr-only">{announcement}</span>
  </TeamEditorScope.Provider>;
}
