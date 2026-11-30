"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { TOOL_PERMISSIONS, WEB_TOOL_PERMISSIONS, type HindsightOsActSetting, type HindsightOsGroup, type ToolPermission, type ToolPermissionConnection, type ToolPermissionSetting, type ToolPermissionWriteResult, type WebToolSetting } from "@hindsight-os/shared";
import { Badge, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/keys";
import { useCan } from "@/lib/api/me";
import { useCreateRule, useRemoveRule, useRestoreRule } from "@/lib/api/rules";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { useResetToolPermission, useResetWebToolPermission, useSetToolPermission, useSetWebToolPermission, useToolPermissions } from "@/lib/api/tool-permissions";
import { useCompany } from "@/components/company-context";

type T = ReturnType<typeof useTranslations<"tools.permissions">>;

const CARD = "overflow-hidden rounded-lg border border-border bg-card";
const ROW = "grid gap-x-4 gap-y-2 border-t border-border px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center";

/** The first letter in upper case. A phrase is written in lower case, so it reads inside a sentence too. */
const upperFirst = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * Task C1: the table of the permission of each tool. One group per connection. Each row says what the tool does, the
 * connection's own name for it, and its permission: Allow, Ask me first or Off.
 *
 * With a `businessFunctionId`, the table is the page of that team. A choice there writes the team's row. With no
 * `businessFunctionId`, the table is for every team. A person without `tools:configure` reads the permissions and gets
 * no menu.
 *
 * Each page starts with the group of the web tools, which every agent has and no connection holds.
 *
 * Task C2: a team's page ends with the group "Hindsight OS", Hindsight OS's own acts. `rulesHref` is the team's Rules
 * page, where the outside acts stay.
 */
export function PermissionTable({ businessFunctionId, rulesHref }: { businessFunctionId: string | null; rulesHref?: string }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const list = useToolPermissions(company.id, businessFunctionId);
  const canChange = useCan(company.id, "tools:configure");
  const canChangeRules = useCan(company.id, "approvals:decide");
  const errorMessage = useApiErrorMessage();

  if (list.isPending) return <p className="text-[13px] text-muted-foreground">{t("loading")}</p>;
  if (list.error) {
    return (
      <p role="alert" className="text-[13px] text-danger-text">
        {errorMessage(list.error)}
      </p>
    );
  }
  const items = list.data.items;
  return (
    <div className="flex flex-col gap-4" data-testid="permission-table">
      <WebToolGroup tools={list.data.webTools} businessFunctionId={businessFunctionId} canChange={canChange} />
      {items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground" data-testid="permission-table-empty">
          {t(businessFunctionId ? "noneForTeam" : "none")}{" "}
          <Link href={`/c/${company.slug}/connectors`} className="text-primary hover:underline">
            {t("openConnectors")}
          </Link>
        </p>
      ) : null}
      {items.map((connection) => (
        <ConnectionGroup key={connection.connectionId} connection={connection} businessFunctionId={businessFunctionId} canChange={canChange} />
      ))}
      {businessFunctionId && list.data.hindsightOs ? <HindsightOsGroupTable group={list.data.hindsightOs} businessFunctionId={businessFunctionId} canChange={canChangeRules} rulesHref={rulesHref ?? `/c/${company.slug}/settings#rules`} /> : null}
      {!canChange ? <p className="text-[12px] text-muted-foreground">{t("readOnly")}</p> : null}
    </div>
  );
}

/**
 * The web tools: web search and web fetch. Each one is Allow or Off. A web tool runs inside the agent's own run, so
 * no call can wait for an answer, and the menu has no Ask me first.
 */
function WebToolGroup({ tools, businessFunctionId, canChange }: { tools: WebToolSetting[]; businessFunctionId: string | null; canChange: boolean }) {
  const t = useTranslations("tools.permissions");
  return (
    <section className={CARD} aria-labelledby="web-tools" data-testid="web-tool-group">
      <header className="flex flex-col gap-0.5 px-4 py-2.5">
        <h3 id="web-tools" className="text-[13px] font-semibold text-foreground">
          {t("web.name")}
        </h3>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("web.lead")}</p>
      </header>
      {tools.map((tool) => (
        <WebToolRow key={tool.toolName} tool={tool} businessFunctionId={businessFunctionId} canChange={canChange} />
      ))}
    </section>
  );
}

/** One web tool. The menu writes the row at the level of this table. A team's row wins over the row for every team. */
function WebToolRow({ tool, businessFunctionId, canChange }: { tool: WebToolSetting; businessFunctionId: string | null; canChange: boolean }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const errorMessage = useApiErrorMessage();
  const set = useSetWebToolPermission(company.id);
  const reset = useResetWebToolPermission(company.id);
  const name = t(`web.${tool.toolName}.name`);
  const key = { businessFunctionId, toolName: tool.toolName };
  const resettable = canChange && tool.source === "person" && (businessFunctionId === null ? tool.scope === "everyTeam" : tool.scope === "team");
  const busy = set.isPending || reset.isPending;
  const shown = set.isPending && set.variables ? set.variables.permission : tool.permission;

  const choose = (value: string) => {
    const permission = WEB_TOOL_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === tool.permission) return;
    set.mutate({ ...key, permission });
  };

  return (
    <div className={ROW} data-testid="web-tool-row" data-tool={tool.toolName}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{name}</p>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t(`web.${tool.toolName}.does`)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
        <RowSource t={t} tool={tool} resettable={resettable} busy={busy} phrase={name} onReset={() => reset.mutate(key)} />
        {canChange ? (
          <Select value={shown} onValueChange={choose} disabled={busy}>
            <SelectTrigger aria-label={t("menuLabel", { tool: name })} className="h-8 w-[172px] max-sm:order-first">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEB_TOOL_PERMISSIONS.map((permission) => (
                <SelectItem key={permission} value={permission}>
                  {t(`permission.${permission}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[13px] font-medium text-foreground max-sm:order-first" data-testid="permission-value">
            {t(`permission.${tool.permission}`)}
          </span>
        )}
      </div>
      {set.error || reset.error ? (
        <p role="alert" className="text-[12px] text-danger-text sm:col-span-2">
          {errorMessage(set.error ?? reset.error)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Task C2: Hindsight OS's own acts. The team's standard guardrail backs each row. Ask me first means the guardrail is
 * active, and Allow means the person removed it. There is no Off: an act inside Hindsight OS cannot be refused here.
 *
 * Each change goes through the rules routes. Allow drops each rule of the team that holds the act. Ask me first
 * restores the team's removed guardrail, or writes the guardrail's sentence again when the team has none. The outside
 * acts stay on the Rules page, and the group ends with one line that links there.
 */
function HindsightOsGroupTable({ group, businessFunctionId, canChange, rulesHref }: { group: HindsightOsGroup; businessFunctionId: string; canChange: boolean; rulesHref: string }) {
  const t = useTranslations("tools.permissions");
  return (
    <section className={CARD} aria-labelledby={`hindsight-os-${businessFunctionId}`} data-testid="hindsight-os-group">
      <header className="flex flex-col gap-0.5 px-4 py-2.5">
        <h3 id={`hindsight-os-${businessFunctionId}`} className="text-[13px] font-semibold text-foreground">
          {group.name}
        </h3>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("hindsightOs.lead")}</p>
      </header>
      {group.acts.map((act) => (
        <ActRow key={act.act} act={act} businessFunctionId={businessFunctionId} canChange={canChange} rulesHref={rulesHref} />
      ))}
      <p className="border-t border-border px-4 py-2.5 text-[12px] leading-[17px] text-muted-foreground" data-testid="hindsight-os-outside">
        {t("hindsightOs.outside")}{" "}
        <Link href={rulesHref} className="text-primary hover:underline">
          {t("hindsightOs.openRules")}
        </Link>
      </p>
    </section>
  );
}

/** The permissions an act of Hindsight OS offers, in the order of the tool menu. */
const ACT_PERMISSIONS = ["allow", "ask"] as const;

/** One act of Hindsight OS: what it is, the guardrail that backs it, and Ask me first or Allow. */
function ActRow({ act, businessFunctionId, canChange, rulesHref }: { act: HindsightOsActSetting; businessFunctionId: string; canChange: boolean; rulesHref: string }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const errorMessage = useApiErrorMessage();
  const remove = useRemoveRule(company.id);
  const restore = useRestoreRule(company.id);
  const create = useCreateRule(company.id);
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<"allow" | "ask" | null>(null);
  const phrase = upperFirst(act.phrase);
  const busy = chosen !== null;
  const shown = chosen ?? act.permission;
  // A rule of the person on the same act also asks. The page never drops it, so Allow cannot take effect here.
  const ownRule = act.ownRuleIds[0];

  // The menu shows the choice until the table reads the rules again, so the old value does not come back for a moment.
  const change = async (permission: "allow" | "ask") => {
    if (permission === "allow") {
      for (const ruleId of act.holdingRuleIds) await remove.mutateAsync(ruleId);
    } else if (act.restoreRuleId) {
      await restore.mutateAsync(act.restoreRuleId);
    } else {
      await create.mutateAsync({ businessFunctionId, text: act.text, act: act.act, setting: act.setting, effect: "hold" });
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.toolPermissions(company.id, businessFunctionId) });
  };
  const choose = (value: string) => {
    const permission = ACT_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === act.permission || (permission === "allow" && ownRule !== undefined)) return;
    setChosen(permission);
    change(permission)
      .catch(() => undefined)
      .finally(() => setChosen(null));
  };

  return (
    <div className={ROW} data-testid="hindsight-os-row" data-act={act.act}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{phrase}</p>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("hindsightOs.backedBy", { rule: act.text })}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
        {act.scope === "everyTeam" ? (
          <p className="text-[12px] text-muted-foreground" data-testid="asks-for-every-team">
            <span className="font-medium text-foreground">{t("hindsightOs.everyTeam")}</span>{" "}
            <Link href={`/c/${company.slug}/settings#rules`} className="text-primary hover:underline">
              {t("hindsightOs.changeForEveryTeam")}
            </Link>
          </p>
        ) : (
          <>
            {ownRule ? (
              <Link href={`${rulesHref}#rule-${ownRule}`} className="text-[12px] text-primary hover:underline">
                {t("hindsightOs.yourRule")}
              </Link>
            ) : act.permission === "ask" ? (
              <span className="text-[12px] text-muted-foreground">{t("default")}</span>
            ) : canChange ? (
              <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                <span>{t("thisTeam")}</span>
                <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={busy} onClick={() => choose("ask")} aria-label={t("resetLabel", { tool: phrase })}>
                  {t("reset")}
                </button>
              </span>
            ) : (
              <span className="text-[12px] text-muted-foreground">{t("thisTeam")}</span>
            )}
            {canChange ? (
              <Select value={shown} onValueChange={choose} disabled={busy}>
                <SelectTrigger aria-label={t("menuLabel", { tool: phrase })} className="h-8 w-[172px] max-sm:order-first">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACT_PERMISSIONS.map((permission) => (
                    <SelectItem key={permission} value={permission} disabled={permission === "allow" && ownRule !== undefined}>
                      {t(`permission.${permission}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="text-[13px] font-medium text-foreground max-sm:order-first" data-testid="permission-value">
                {t(`permission.${act.permission}`)}
              </span>
            )}
          </>
        )}
      </div>
      {ownRule ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground sm:col-span-2" data-testid="own-rule-asks">
          {t("hindsightOs.ownRuleAsks")}
        </p>
      ) : null}
      {/* A drop and a restore show their error in a toast. A create shows its error here. */}
      {create.error ? (
        <p role="alert" className="text-[12px] text-danger-text sm:col-span-2">
          {errorMessage(create.error)}
        </p>
      ) : null}
    </div>
  );
}

/** One connection and its tools. */
function ConnectionGroup({ connection, businessFunctionId, canChange }: { connection: ToolPermissionConnection; businessFunctionId: string | null; canChange: boolean }) {
  const t = useTranslations("tools.permissions");
  return (
    <section className={CARD} aria-labelledby={`connection-${connection.connectionId}`} data-testid="permission-connection">
      <header className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <h3 id={`connection-${connection.connectionId}`} className="text-[13px] font-semibold text-foreground">
          {connection.name}
        </h3>
        {connection.enabled ? null : <Badge variant="neutral">{t("connectionOff")}</Badge>}
      </header>
      {connection.tools.length === 0 ? <p className="border-t border-border px-4 py-2.5 text-[13px] text-muted-foreground">{t("noTools")}</p> : null}
      {connection.tools.map((tool) => (
        <ToolRow key={tool.toolName} connection={connection} tool={tool} businessFunctionId={businessFunctionId} canChange={canChange} />
      ))}
    </section>
  );
}

/** The words of one permission. A `*` row with no choice of the person keeps the default of each tool. */
function permissionWords(t: T, permission: ToolPermission | null): string {
  return permission === null ? t("eachTool") : t(`permission.${permission}`);
}

/**
 * One tool. The menu writes the person's row at the level of this table. On a team's page, a tool that is Off for
 * every team has no menu, because an Off for every team wins over the team's row.
 *
 * Allow on the `*` row of a Composio connection asks once. That row also holds each tool that deletes, spends or
 * publishes, and Allow lets each of them run with no request.
 */
function ToolRow({ connection, tool, businessFunctionId, canChange }: { connection: ToolPermissionConnection; tool: ToolPermissionSetting; businessFunctionId: string | null; canChange: boolean }) {
  const phrase = upperFirst(tool.phrase);
  return (
    <div className={ROW} data-testid="permission-row" data-tool={tool.toolName}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{phrase}</p>
        {tool.toolName === "*" ? null : <p className="break-all font-mono text-[11.5px] leading-[16px] text-muted-foreground">{tool.toolName}</p>}
        {tool.note ? <p className="mt-0.5 max-w-[65ch] text-[12px] leading-[17px] text-muted-foreground">{tool.note}</p> : null}
      </div>
      <PermissionControls connection={connection} tool={tool} businessFunctionId={businessFunctionId} canChange={canChange} />
    </div>
  );
}

/**
 * Task C3: the permission of one tool, its source, and its menu. The table's row and the connector page's catalog
 * show the same controls. The parts after the first are wide: in the row's grid they span both columns.
 */
export function PermissionControls({ connection, tool, businessFunctionId, canChange }: { connection: Pick<ToolPermissionConnection, "connectionId" | "name">; tool: ToolPermissionSetting; businessFunctionId: string | null; canChange: boolean }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const errorMessage = useApiErrorMessage();
  const set = useSetToolPermission(company.id);
  const reset = useResetToolPermission(company.id);
  const [chosen, setChosen] = useState<ToolPermission | null>(null);
  const [overridden, setOverridden] = useState<ToolPermissionWriteResult["overriddenBy"]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const phrase = upperFirst(tool.phrase);
  const key = { businessFunctionId, connectionId: connection.connectionId, toolName: tool.toolName };
  const lockedOff = businessFunctionId !== null && tool.scope === "everyTeam" && tool.permission === "off";
  // On a team's page a reset clears the team's row only. A row for every team is cleared on the organization's page.
  const resettable = tool.source === "person" && (businessFunctionId === null ? tool.scope === "everyTeam" : tool.scope === "team");
  const busy = set.isPending || reset.isPending;
  const shown = chosen ?? tool.permission;

  const write = (permission: ToolPermission) => {
    setChosen(permission);
    setOverridden([]);
    set.mutate(
      { ...key, permission },
      {
        onSuccess: (result) => setOverridden(result.overriddenBy),
        onSettled: () => setChosen(null),
      },
    );
  };
  const choose = (value: string) => {
    const permission = TOOL_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === tool.permission) return;
    write(permission);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
        {lockedOff ? (
          <p className="text-[12px] text-muted-foreground" data-testid="off-for-every-team">
            <span className="font-medium text-foreground">{t("offForEveryTeam")}</span>{" "}
            <Link href={`/c/${company.slug}/settings/tools`} className="text-primary hover:underline">
              {t("changeForEveryTeam")}
            </Link>
          </p>
        ) : (
          <>
            <RowSource t={t} tool={tool} resettable={resettable && canChange} busy={busy} phrase={phrase} onReset={() => reset.mutate(key, { onSuccess: () => setOverridden([]) })} />
            {canChange ? (
              <Select value={shown ?? ""} onValueChange={choose} disabled={busy}>
                <SelectTrigger ref={trigger} aria-label={t("menuLabel", { tool: phrase })} className={cn("h-8 w-[172px] max-sm:order-first", shown === null && "text-muted-foreground")}>
                  <SelectValue placeholder={t("eachTool")} />
                </SelectTrigger>
                <SelectContent>
                  {TOOL_PERMISSIONS.map((permission) => (
                    <SelectItem key={permission} value={permission}>
                      {t(`permission.${permission}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="text-[13px] font-medium text-foreground max-sm:order-first" data-testid="permission-value">
                {permissionWords(t, tool.permission)}
              </span>
            )}
          </>
        )}
      </div>
      {overridden.length > 0 ? <Overridden className="sm:col-span-2" teams={overridden} /> : null}
      {set.error || reset.error ? (
        <p role="alert" className="text-[12px] text-danger-text sm:col-span-2">
          {errorMessage(set.error ?? reset.error)}
        </p>
      ) : null}
    </>
  );
}

/** Where the permission comes from: the default, the team's row or the row for every team, and the reset. */
function RowSource({ t, tool, resettable, busy, phrase, onReset }: { t: T; tool: Pick<ToolPermissionSetting, "source" | "scope">; resettable: boolean; busy: boolean; phrase: string; onReset: () => void }) {
  if (tool.source === "default") return <span className="text-[12px] text-muted-foreground">{t("default")}</span>;
  return (
    <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
      <span>{t(tool.scope === "everyTeam" ? "everyTeam" : "thisTeam")}</span>
      {resettable ? (
        <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={busy} onClick={onReset} aria-label={t("resetLabel", { tool: phrase })}>
          {t("reset")}
        </button>
      ) : null}
    </span>
  );
}

/** After a choice for every team: the teams whose own row still decides the tool. */
function Overridden({ teams, className }: { teams: ToolPermissionWriteResult["overriddenBy"]; className?: string }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const functions = useBusinessFunctions(company.id);
  const teamList = useTeams(company.id);
  const nameOf = (functionId: string) => {
    const fn = functions.data?.items.find((one) => one.id === functionId);
    return teamList.data?.items.find((team) => team.id === fn?.teamId)?.name ?? fn?.name ?? t("aTeam");
  };
  const names = new Intl.ListFormat("en", { type: "conjunction" }).format(teams.map((team) => `${nameOf(team.businessFunctionId)} (${t(`permission.${team.permission}`)})`));
  return (
    <p className={cn("text-[12px] text-foreground", className)} data-testid="permission-overridden">
      {t("overriddenBy", { count: teams.length, teams: names })}
    </p>
  );
}
