"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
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

export const TeamEditorScope = createContext<{
  saved: (action: string, undo?: () => void) => void;
  organizationSetting: (connectionId: string, tool: ToolPermissionSetting) => string;
} | null>(null);

const CARD = "overflow-hidden rounded-lg border border-border bg-card";
const ROW = "grid gap-x-4 gap-y-2 border-t border-border px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center";

/** The first letter in upper case. A phrase is written in lower case, so it reads inside a sentence too. */
const upperFirst = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The effects that a team page shows first and counts as risky. */
export const RISKY_EFFECTS = new Set(["delete", "spend", "publish"]);

/**
 * The team page's control for one setting: one button for each choice, so the person sees the setting without a
 * menu. It is a radio group. The arrow keys move between the buttons, and Enter or Space chooses one.
 */
export function PermissionChoice({ label, value, options, onChoose, disabled, groupRef }: {
  label: string; value: string; disabled?: boolean; groupRef?: React.Ref<HTMLDivElement>;
  options: { value: string; label: string; disabled?: boolean }[]; onChoose: (value: string) => void;
}) {
  const move = (event: React.KeyboardEvent<HTMLButtonElement>, at: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const here = buttons.indexOf(event.currentTarget);
    buttons[(here + step + buttons.length) % buttons.length]?.focus();
    void at;
  };
  return (
    <div ref={groupRef} role="radiogroup" aria-label={label} className="inline-flex shrink-0 gap-0.5 rounded-lg border border-input bg-background p-0.5">
      {options.map((option, at) => {
        const on = option.value === value;
        return (
          <button key={option.value} type="button" role="radio" aria-checked={on} tabIndex={on || (!value && at === 0) ? 0 : -1}
            disabled={disabled || option.disabled} onClick={() => { if (!on) onChoose(option.value); }} onKeyDown={(event) => move(event, at)}
            className={cn("whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50",
              on && "bg-muted text-foreground shadow-[inset_0_0_0_1px_var(--color-border)]",
              on && option.value === "ask" && "text-warning-text", on && option.value === "off" && "text-danger-text")}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Focus the chosen button of a choice group, or its first button. */
const focusChoice = (group: HTMLDivElement | null) =>
  (group?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? group?.querySelector<HTMLButtonElement>("button"))?.focus();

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
export function WebToolRow({ tool, businessFunctionId, canChange }: { tool: WebToolSetting; businessFunctionId: string | null; canChange: boolean }) {
  const editor = useContext(TeamEditorScope);
  const trigger = useRef<HTMLButtonElement>(null);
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

  const choice = useRef<HTMLDivElement>(null);
  const refocus = () => requestAnimationFrame(() => { trigger.current?.focus(); focusChoice(choice.current); });
  // Undo puts back what the row held before: the team's own setting, or no team setting.
  const undoTo = (): (() => void) => {
    const before = tool.permission;
    return tool.source === "person" && tool.scope === (businessFunctionId === null ? "everyTeam" : "team")
      ? () => set.mutate({ ...key, permission: before })
      : () => reset.mutate(key);
  };
  const choose = (value: string) => {
    const permission = WEB_TOOL_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === tool.permission) return;
    reset.reset();
    const undo = undoTo();
    set.mutate({ ...key, permission }, { onSuccess: () => editor?.saved(name, undo), onSettled: refocus });
  };

  const resetValue = () => {
    set.reset();
    const undo = undoTo();
    reset.mutate(key, {
      onSuccess: () => editor?.saved(name, undo),
      onSettled: refocus,
    });
  };

  return (
    <div className={ROW} id={businessFunctionId === null ? `permission-web-${tool.toolName}` : undefined} data-testid="web-tool-row" data-tool={tool.toolName}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{name}</p>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t(`web.${tool.toolName}.does`)}</p>
      </div>
      <div className="flex flex-col items-start gap-x-3 gap-y-1 sm:flex-row sm:items-center sm:justify-end">
        {canChange && editor ? (
          <PermissionChoice groupRef={choice} label={t("menuLabel", { tool: name })} value={shown} disabled={busy} onChoose={choose}
            options={WEB_TOOL_PERMISSIONS.map((permission) => ({ value: permission, label: t(`permission.${permission}`) }))} />
        ) : canChange ? (
          <Select value={shown} onValueChange={choose} disabled={busy}>
            <SelectTrigger ref={trigger} aria-label={t("menuLabel", { tool: name })} className="h-8 w-[172px]">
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
          <span className="text-[13px] font-medium text-foreground" data-testid="permission-value">
            {t(`permission.${tool.permission}`)}
          </span>
        )}
        <RowSource t={t} tool={tool} resettable={resettable} busy={busy} phrase={name} onReset={resetValue} />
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
export function ActRow({ act, businessFunctionId, canChange, rulesHref }: { act: HindsightOsActSetting; businessFunctionId: string; canChange: boolean; rulesHref: string }) {
  const editor = useContext(TeamEditorScope);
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
  const trigger = useRef<HTMLButtonElement>(null);
  const choice = useRef<HTMLDivElement>(null);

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
    create.reset();
    restore.reset();
    remove.reset();
    change(permission)
      .then(() => editor?.saved(phrase))
      .catch(() => undefined)
      .finally(() => { setChosen(null); requestAnimationFrame(() => { trigger.current?.focus(); focusChoice(choice.current); }); });
  };

  return (
    <div className={ROW} data-testid="hindsight-os-row" data-act={act.act}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{phrase}</p>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("hindsightOs.backedBy", { rule: act.text })}</p>
        {editor && act.holdingRuleIds[0] && <Link className="text-xs text-primary hover:underline" href={act.scope === "everyTeam" ? `/c/${company.slug}/settings#rules` : `${rulesHref}#rule-${act.holdingRuleIds[0]}`}>{t("viewSetting")}</Link>}
      </div>
      <div className="flex flex-col items-start gap-x-3 gap-y-1 sm:flex-row sm:items-center sm:justify-end">
        {act.scope === "everyTeam" ? (
          <p className="text-[12px] text-muted-foreground" data-testid="asks-for-every-team">
            <span className="font-medium text-foreground">{t("hindsightOs.everyTeam")}</span>{" "}
            <Link href={`/c/${company.slug}/settings#rules`} className="text-primary hover:underline">
              {t("hindsightOs.changeForEveryTeam")}
            </Link>
          </p>
        ) : (
          <>
            {canChange && editor ? (
              <PermissionChoice groupRef={choice} label={t("menuLabel", { tool: phrase })} value={shown} disabled={busy} onChoose={choose}
                options={ACT_PERMISSIONS.map((permission) => ({ value: permission, label: t(`permission.${permission}`), disabled: permission === "allow" && ownRule !== undefined }))} />
            ) : canChange ? (
              <Select value={shown} onValueChange={choose} disabled={busy}>
                <SelectTrigger ref={trigger} aria-label={t("menuLabel", { tool: phrase })} className="h-8 w-[172px]">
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
              <span className="text-[13px] font-medium text-foreground" data-testid="permission-value">
                {t(`permission.${act.permission}`)}
              </span>
            )}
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
          </>
        )}
      </div>
      {ownRule ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground sm:col-span-2" data-testid="own-rule-asks">
          {t("hindsightOs.ownRuleAsks")}
        </p>
      ) : null}
      {create.error || remove.error || restore.error ? (
        <p role="alert" className="text-[12px] text-danger-text sm:col-span-2">
          {errorMessage(create.error ?? remove.error ?? restore.error)}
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

/** The value of the choice that keeps each tool's own default on a `*` row. */
const EACH_TOOL = "each";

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
export function ToolRow({ connection, tool, businessFunctionId, canChange, accountLabel }: { accountLabel?: string; connection: ToolPermissionConnection; tool: ToolPermissionSetting; businessFunctionId: string | null; canChange: boolean }) {
  const t = useTranslations("tools.permissions");
  const editor = useContext(TeamEditorScope);
  const phrase = upperFirst(tool.phrase);
  return (
    <div className={ROW} id={businessFunctionId === null ? `permission-${connection.connectionId}-${encodeURIComponent(tool.toolName)}` : undefined} data-testid="permission-row" data-tool={tool.toolName}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">
          <span>{phrase}</span>
          {editor && tool.effect && RISKY_EFFECTS.has(tool.effect) ? <Badge variant="warning" className="ml-2 align-[1px]">{t(`effect.${tool.effect}`)}</Badge> : null}
        </p>
        {tool.toolName === "*" || editor ? null : <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">{t("details")}</summary><code className="break-all">{tool.toolName}</code></details>}
        {tool.toolName === "*" && <>
          <p className="text-xs text-muted-foreground">{t("blanket", { account: connection.name })}</p>
          {connection.tools.some(action => action.toolName !== "*") && <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{t("knownActions")}</summary>
            <ul className="list-inside list-disc">{connection.tools.filter(action => action.toolName !== "*").map(action => <li key={action.toolName}>{upperFirst(action.phrase)}</li>)}</ul>
          </details>}
        </>}
        {tool.note ? <p className="mt-0.5 max-w-[65ch] text-[12px] leading-[17px] text-muted-foreground">{tool.note}</p> : null}
      </div>
      <PermissionControls connection={connection} accountLabel={accountLabel} tool={tool} businessFunctionId={businessFunctionId} canChange={canChange} />
    </div>
  );
}

/**
 * Task C3: the permission of one tool, its source, and its menu. The table's row and the connector page's catalog
 * show the same controls. The parts after the first are wide: in the row's grid they span both columns.
 */
export function PermissionControls({ connection, tool, businessFunctionId, canChange, accountLabel }: { accountLabel?: string | undefined; connection: Pick<ToolPermissionConnection, "connectionId" | "name">; tool: ToolPermissionSetting; businessFunctionId: string | null; canChange: boolean }) {
  const editor = useContext(TeamEditorScope);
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
  const resettable = !tool.governingToolName && tool.source === "person" && (businessFunctionId === null ? tool.scope === "everyTeam" : tool.scope === "team");
  const busy = set.isPending || reset.isPending;
  const shown = chosen ?? tool.permission;
  const [restoreFocus, setRestoreFocus] = useState(false);
  useEffect(() => {
    if (restoreFocus && !busy) {
      trigger.current?.focus();
      focusChoice(choice.current);
      setRestoreFocus(false);
    }
  }, [busy, restoreFocus]);

  const choice = useRef<HTMLDivElement>(null);
  // Undo puts back what the row held before: the row of this table's level, or no row at that level.
  const undoTo = (): (() => void) => {
    const before = tool.permission;
    return resettable && before ? () => set.mutate({ ...key, permission: before }) : () => reset.mutate(key);
  };
  const write = (permission: ToolPermission) => {
    reset.reset();
    setChosen(permission);
    setOverridden([]);
    const undo = undoTo();
    set.mutate(
      { ...key, permission },
      {
        onSuccess: (result) => { setOverridden(result.overriddenBy); editor?.saved(phrase, undo); },
        onSettled: () => { setChosen(null); setRestoreFocus(true); },
      },
    );
  };
  const choose = (value: string) => {
    const permission = TOOL_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === tool.permission) return;
    write(permission);
  };

  const resetValue = () => {
    set.reset();
    const undo = undoTo();
    reset.mutate(key, {
      onSuccess: () => {
        setOverridden([]);
        editor?.saved(phrase, undo);
      },
      onSettled: () => setRestoreFocus(true),
    });
  };

  return (
    <>
      <div className="flex flex-col items-start gap-x-3 gap-y-1 sm:flex-row sm:items-center sm:justify-end">
        {lockedOff ? (
          <p className="text-[12px] text-muted-foreground" data-testid="off-for-every-team">
            <span className="font-medium text-foreground">{editor ? t("permission.off") + " · " + t("locked") : t("offForEveryTeam")}</span>{" "}
            <Link href={editor?.organizationSetting(connection.connectionId, tool) ?? `/c/${company.slug}/settings/tools`} className="text-primary hover:underline">
              {t(editor ? "viewSetting" : "changeForEveryTeam")}
            </Link>
          </p>
        ) : (
          <>
            {canChange && editor ? (
              <PermissionChoice groupRef={choice} disabled={busy} value={shown ?? EACH_TOOL}
                label={t("accountMenuLabel", { tool: phrase, account: accountLabel ?? connection.name })}
                onChoose={(value) => (value === EACH_TOOL ? resetValue() : choose(value))}
                options={[
                  ...(tool.toolName === "*" ? [{ value: EACH_TOOL, label: t("eachTool"), disabled: !resettable && shown !== null }] : []),
                  ...TOOL_PERMISSIONS.map((permission) => ({ value: permission, label: t(`permission.${permission}`) })),
                ]} />
            ) : canChange ? (
              <Select value={shown ?? ""} onValueChange={choose} disabled={busy}>
                <SelectTrigger ref={trigger} aria-label={editor ? t("accountMenuLabel", { tool: phrase, account: accountLabel ?? connection.name }) : t("menuLabel", { tool: phrase })} className={cn("h-8 w-[172px]", shown === null && "text-muted-foreground")}>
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
              <span className="text-[13px] font-medium text-foreground" data-testid="permission-value">
                {permissionWords(t, tool.permission)}
              </span>
            )}
            {tool.governingToolName && <span className="text-xs text-muted-foreground">{t("connectionDefault", { account: connection.name })}</span>}
            <RowSource t={t} tool={tool} resettable={resettable && canChange} busy={busy} phrase={phrase} onReset={resetValue} />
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
  const editor = useContext(TeamEditorScope);
  if (tool.source === "default") return <span className="text-[12px] text-muted-foreground">{t(editor ? "organizationDefault" : "default")}</span>;
  return (
    <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
      <span>{t(tool.scope === "everyTeam" ? editor ? "organizationDefault" : "everyTeam" : "thisTeam")}</span>
      {resettable ? (
        <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={busy} onClick={onReset} aria-label={t("resetLabel", { tool: phrase })}>
          {t(editor ? "resetOrganization" : "reset")}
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
