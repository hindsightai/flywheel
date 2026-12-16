"use client";

import { companyReturnPath } from "@/lib/company-return-path";

import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { AccessRequest, BusinessFunction, ToolPermissionList, ToolPermissionSetting } from "@hindsight-os/shared";
import { Badge, Button, Input, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useInstalledAccounts } from "@/lib/api/connectors";
import { useCan } from "@/lib/api/me";
import { useResetToolPermission, useSetToolPermission, useToolPermissions } from "@/lib/api/tool-permissions";
import { ActRow, RISKY_EFFECTS, TeamEditorScope, ToolRow, WebToolRow } from "./permission-table";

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

type Action = { id: string; label: string; override: boolean; row: ReactNode; tool?: ToolPermissionSetting; connectionId?: string };
type Group = { id: string; name: string; secondary?: string; accountId?: string; accountScope?: string; connectionId?: string; identity?: string; actions: Action[]; requests?: AccessRequest[]; availability?: string };

/** The settings that can delete, spend or publish and still run without asking. */
const riskyAllowed = (actions: Action[]) => actions.filter(item => item.tool && item.tool.effect && RISKY_EFFECTS.has(item.tool.effect) && item.tool.permission === "allow" && item.tool.scope !== "everyTeam");

/** One entry of the list on the left: the service, its account, and how many risky actions run without asking. */
function GroupButton({ group, selected, onSelect }: { group: Group; selected: boolean; onSelect: () => void }) {
  const t = useTranslations("tools.permissions");
  const risky = riskyAllowed(group.actions).length;
  return <li>
    <button type="button" aria-current={selected || undefined} onClick={onSelect}
      className={cn("flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/60", selected && "bg-primary/10 shadow-[inset_2px_0_0_var(--color-primary)]")}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{group.name}</span>
        {group.secondary && <span className="block truncate text-[11.5px] text-muted-foreground">{group.secondary}</span>}
        <span className="sr-only">{t("groupCounts", { count: group.actions.length, overrides: group.actions.filter(a => a.override).length })}</span>
      </span>
      {risky ? <Badge variant="warning">{t("riskyFlag", { count: risky })}</Badge> : null}
    </button>
  </li>;
}

/** The selected service: its account line, its requests, and its actions with the risky ones first. */
function GroupDetail({ group, visible, reviewHref, action, businessFunctionId, canChange }: {
  group: Group; visible: Action[]; reviewHref: (request?: AccessRequest) => string; action: string | null; businessFunctionId: string; canChange: boolean;
}) {
  const t = useTranslations("tools.permissions");
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (action) selected.current?.scrollIntoView?.({ block: "nearest" });
  }, [action]);
  const isRisky = (item: Action) => !!item.tool?.effect && RISKY_EFFECTS.has(item.tool.effect);
  const sections = [
    { key: "risky", title: t("riskySection"), items: visible.filter(isRisky) },
    { key: "other", title: t("otherSection"), items: visible.filter(item => !isRisky(item) && item.id !== "*") },
    { key: "every", title: t("everyOtherSection"), items: visible.filter(item => item.id === "*") },
  ].filter(section => section.items.length);
  const titled = sections.length > 1;
  const row = (item: Action) => <div key={item.id} ref={item.id === action ? selected : undefined} className={item.id === action ? "bg-muted/50" : undefined}>{item.row}</div>;
  return <section aria-label={group.secondary ? `${group.name} · ${group.secondary}` : group.name} className="min-w-0">
    <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-semibold">{group.name}</h3>
        <p className="text-[12.5px] text-muted-foreground">
          {[group.secondary, t("groupCounts", { count: group.actions.length, overrides: group.actions.filter(a => a.override).length })].filter(Boolean).join(" · ")}
        </p>
      </div>
      {canChange && <SetRiskyToAsk group={group} businessFunctionId={businessFunctionId} />}
    </header>
    {group.availability && <p className="px-4 pt-3 text-xs">{group.availability} · <Link href={reviewHref()} className="text-primary hover:underline">{t("reviewAccount")}</Link></p>}
    {group.requests?.map(request => <div key={request.id} className="px-4 pt-3 text-sm">
      <p>{request.target?.name ?? request.account}{request.target && request.target.resourceId !== request.target.name && <> · {request.target.resourceId}</>}</p>
      <p className="text-muted-foreground">{request.lastCheck?.evidence ?? request.seenInBrowser ?? request.purpose}</p>
      <Link href={reviewHref(request)} className="text-primary hover:underline">{t("reviewAccount")}</Link>
    </div>)}
    {group.accountScope && <p className="mx-4 mt-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{group.accountScope}</p>}
    {sections.map(section => <div key={section.key} className="pt-2">
      {titled && <h4 className="px-4 pb-1 pt-2 text-[12px] font-semibold text-muted-foreground">{section.title}</h4>}
      {section.items.map(row)}
    </div>)}
    {!group.actions.length && !group.requests?.length && <p className="px-4 py-3 text-sm text-muted-foreground">{t("noTools")}</p>}
  </section>;
}

/** Sets every risky action of one service that still runs without asking to Ask me first, for this team. */
function SetRiskyToAsk({ group, businessFunctionId }: { group: Group; businessFunctionId: string }) {
  const t = useTranslations("tools.permissions");
  const company = useCompany();
  const editor = useContext(TeamEditorScope);
  const set = useSetToolPermission(company.id);
  const reset = useResetToolPermission(company.id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const targets = riskyAllowed(group.actions);
  if (!targets.length) return null;
  const run = async () => {
    setBusy(true);
    setFailed(false);
    const done: Action[] = [];
    try {
      for (const item of targets) {
        await set.mutateAsync({ businessFunctionId, connectionId: item.connectionId!, toolName: item.id, permission: "ask" });
        done.push(item);
      }
    } catch {
      setFailed(true);
    }
    setBusy(false);
    if (!done.length) return;
    // Undo puts back the team's own setting, or removes the team's setting where the team had none.
    const undo = () => void Promise.all(done.map(item => item.tool!.scope === "team" && item.tool!.source === "person"
      ? set.mutateAsync({ businessFunctionId, connectionId: item.connectionId!, toolName: item.id, permission: item.tool!.permission! })
      : reset.mutateAsync({ businessFunctionId, connectionId: item.connectionId!, toolName: item.id })));
    editor?.saved(t("riskySaved", { count: done.length, service: group.name }), undo);
  };
  return <div className="flex flex-col items-end gap-1">
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>{t("setRiskyAsk", { count: targets.length })}</Button>
    {failed && <p role="alert" className="text-[12px] text-danger-text">{t("riskyFailed")}</p>}
  </div>;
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
    <p className="max-w-[72ch] text-[13px] leading-[19px] text-muted-foreground">{t("teamLead")}</p>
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
  const [announcement, setAnnouncement] = useState<{ text: string; undo?: (() => void) | undefined; at: number } | null>(null);
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(null), 6000);
    return () => clearTimeout(timer);
  }, [announcement]);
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
        // The account as a person tells it apart: its name, or the end of the aggregator's generated id.
        const accountName = (one: NonNullable<typeof account>) => one.alias ?? one.id.split("_").pop() ?? one.id;
        const secondary = account ? accountName(account) : connection.name.toLowerCase() !== name.toLowerCase() ? connection.name : undefined;
        const accountLabel = account ? accountName(account) : connection.name;
        const others = observed.filter(other => other !== record).map(other => accountName(other.account!));
        groups.push({
          id: [connection.connectionId, identity, ...(account ? [account.id] : [])].join("/"),
          name, identity, connectionId: connection.connectionId, ...(secondary ? { secondary } : {}),
          ...(account ? { accountId: account.id } : {}),
          ...(others.length ? { accountScope: t("sharedWith", { count: others.length, service: name, accounts: new Intl.ListFormat("en", { type: "conjunction" }).format(others) }) } : {}),
          ...(!connection.enabled ? { availability: t("connectionOff") }
            : account && account.status !== "ACTIVE" && account.status !== "CONNECTED" ? { availability: account.status } : {}),
          actions: tools.map(tool => ({
            id: tool.toolName, label: tool.phrase, override: tool.scope === "team" && !tool.governingToolName, tool, connectionId: connection.connectionId,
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
  const reviewHrefFor = (group: Group) => (request?: AccessRequest) => {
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
  const shown = groups.flatMap(group => {
    const serviceMatch = [group.name, group.secondary, group.identity].some(s => s?.toLowerCase().includes(query));
    const visible = group.actions.filter(a => (!onlyOverrides || a.override) && (serviceMatch || [a.label, a.id].some(s => s.toLowerCase().includes(query))));
    if (!visible.length && (onlyOverrides || !serviceMatch)) return [];
    const linked = (group.connectionId ?? group.id) === params.get("connection") && (!params.get("account") || group.accountId === params.get("account")) && (!params.get("service") || !group.identity || group.identity === params.get("service")) && (!action || group.actions.some(a => a.id === action));
    return [{ group, visible, linked }];
  });
  const chosen = shown.find(item => item.group.id === params.get("group")) ?? shown.find(item => item.linked) ?? shown[0];
  // Each setting once: two accounts of one service show the same settings.
  const unique = new Map(groups.flatMap(group => group.actions.map(item => [`${group.connectionId ?? group.id}/${item.id}`, { group, item }] as const)));
  const risky = [...unique.values()].filter(({ item }) => riskyAllowed([item]).length);
  const changed = [...unique.values()].filter(({ item }) => item.override).length;
  const select = (group: Group) => updateQuery({ group: group.id, connection: group.connectionId ?? group.id, action: null });
  const pill = "flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px]";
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
  return <TeamEditorScope.Provider value={{ organizationSetting, saved: (actionName, undo) => setAnnouncement({ text: t("savedFor", { action: actionName, scope: fn.name }), undo, at: Date.now() }) }}>
    <div className="flex flex-wrap gap-2" data-testid="tools-summary">
      <span className={pill}><strong className="tabular-nums">{unique.size}</strong> {t("summaryActions", { count: unique.size })}</span>
      <span className={cn(pill, risky.length && "border-warning/40")}>
        <strong className={cn("tabular-nums", risky.length && "text-warning-text")}>{risky.length}</strong> {t("summaryRisky", { count: risky.length })}
        {risky.length > 0 && <button type="button" className="text-primary hover:underline" onClick={() => select(risky[0]!.group)}>{t("showThem")}</button>}
      </span>
      <span className={pill}><strong className="tabular-nums">{changed}</strong> {t("summaryChanged", { count: changed })}</span>
    </div>
    {shown.length && chosen ? <div className="grid overflow-hidden rounded-xl border border-border md:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
      <nav aria-label={t("servicesLabel")} className="border-b border-border bg-sidebar md:border-b-0 md:border-r">
        <ul className="flex max-h-[320px] flex-col overflow-y-auto py-1 md:max-h-none">
          {shown.map(({ group }) => <GroupButton key={group.id} group={group} selected={group.id === chosen.group.id} onSelect={() => select(group)} />)}
        </ul>
      </nav>
      <div className="bg-card">
        <GroupDetail key={chosen.group.id} group={chosen.group} visible={chosen.visible} action={chosen.linked ? action : null}
          reviewHref={reviewHrefFor(chosen.group)} businessFunctionId={fn.id} canChange={canChange} />
      </div>
    </div> : <p className="text-sm text-muted-foreground">{onlyOverrides && !query ? t("noOverrides") : t("noMatches")}</p>}
    {hasServiceAccounts && accounts.error && <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()}/>}
    {requests.error && <ErrorState error={requests.error} onRetry={() => void requests.refetch()}/>}
    <div role="status" className={cn("fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-popover px-4 py-2.5 text-[13px] shadow-lg", !announcement && "sr-only")}>
      {announcement && <><span>{announcement.text}</span>
        {announcement.undo && <button type="button" className="text-primary hover:underline" onClick={() => { announcement.undo?.(); setAnnouncement(null); }}>{t("undo")}</button>}</>}
    </div>
  </TeamEditorScope.Provider>;
}
