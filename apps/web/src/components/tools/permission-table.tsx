"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { TOOL_PERMISSIONS, type ToolPermission, type ToolPermissionConnection, type ToolPermissionSetting, type ToolPermissionWriteResult } from "@hindsight-os/shared";
import { Badge, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/api/me";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { useResetToolPermission, useSetToolPermission, useToolPermissions } from "@/lib/api/tool-permissions";
import { useCompany } from "@/components/company-context";
import { AskOnce } from "@/components/teams/ask-once";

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
 */
export function PermissionTable({ businessFunctionId }: { businessFunctionId: string | null }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const list = useToolPermissions(company.id, businessFunctionId);
  const canChange = useCan(company.id, "tools:configure");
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
      {!canChange && items.length > 0 ? <p className="text-[12px] text-muted-foreground">{t("readOnly")}</p> : null}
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
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const errorMessage = useApiErrorMessage();
  const set = useSetToolPermission(company.id);
  const reset = useResetToolPermission(company.id);
  const [chosen, setChosen] = useState<ToolPermission | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [overridden, setOverridden] = useState<ToolPermissionWriteResult["overriddenBy"]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const phrase = upperFirst(tool.phrase);
  const key = { businessFunctionId, connectionId: connection.connectionId, toolName: tool.toolName };
  const lockedOff = businessFunctionId !== null && tool.scope === "everyTeam" && tool.permission === "off";
  // On a team's page a reset clears the team's row only. A row for every team is cleared on the organization's page.
  const resettable = tool.source === "person" && (businessFunctionId === null ? tool.scope === "everyTeam" : tool.scope === "team");
  const busy = set.isPending || reset.isPending;
  const shown = chosen ?? tool.permission;

  const write = (permission: ToolPermission, confirmAllowsRisky = false) => {
    setChosen(permission);
    setOverridden([]);
    set.mutate(
      { ...key, permission, ...(confirmAllowsRisky ? { confirmAllowsRisky: true } : {}) },
      {
        onSuccess: (result) => setOverridden(result.overriddenBy),
        onSettled: () => setChosen(null),
      },
    );
  };
  const choose = (value: string) => {
    const permission = TOOL_PERMISSIONS.find((one) => one === value);
    if (!permission || permission === tool.permission) return;
    if (permission === "allow" && tool.effect === "includesRisky") {
      setConfirming(true);
      return;
    }
    write(permission);
  };
  const keep = () => {
    setConfirming(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };

  return (
    <div className={ROW} data-testid="permission-row" data-tool={tool.toolName}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium leading-[19px] text-foreground">{phrase}</p>
        {tool.toolName === "*" ? null : <p className="break-all font-mono text-[11.5px] leading-[16px] text-muted-foreground">{tool.toolName}</p>}
        {tool.note ? <p className="mt-0.5 max-w-[65ch] text-[12px] leading-[17px] text-muted-foreground">{tool.note}</p> : null}
      </div>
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
              <Select value={shown ?? ""} onValueChange={choose} disabled={busy || confirming}>
                <SelectTrigger ref={trigger} aria-label={t("menuLabel", { tool: phrase })} className={cn("h-8 w-[152px]", shown === null && "text-muted-foreground")}>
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
          </>
        )}
      </div>
      {confirming ? (
        <AskOnce
          className="sm:col-span-2"
          question={t("confirmEveryOther", { connection: connection.name })}
          act={t("confirmEveryOtherAct")}
          keep={t("keep")}
          danger
          pending={set.isPending}
          onAct={() => {
            setConfirming(false);
            write("allow", true);
          }}
          onKeep={keep}
        />
      ) : null}
      {overridden.length > 0 ? <Overridden className="sm:col-span-2" teams={overridden} /> : null}
      {set.error || reset.error ? (
        <p role="alert" className="text-[12px] text-danger-text sm:col-span-2">
          {errorMessage(set.error ?? reset.error)}
        </p>
      ) : null}
    </div>
  );
}

/** Where the permission comes from: the default, the team's row or the row for every team, and the reset. */
function RowSource({ t, tool, resettable, busy, phrase, onReset }: { t: T; tool: ToolPermissionSetting; resettable: boolean; busy: boolean; phrase: string; onReset: () => void }) {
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
