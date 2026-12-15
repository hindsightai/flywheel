"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { findKind, kindToolName, type ConnectionLevel, type ConnectorKindKey, type Improvement } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { ErrorState } from "@/components/error-state";
import { Link } from "@/i18n/navigation";
import { useKindTools } from "@/lib/api/connector-ways";
import { useImprovements } from "@/lib/api/improvements";
import { formatDay } from "@/lib/format";
import { distinct } from "@/lib/sentences";
import type { ConnectionState } from "@/lib/team-work";

/** One kind of tool the function can use. The slot of its entry, the team's suggestion, or both. */
export interface ToolRow {
  key: string;
  label: string;
  kind: ConnectorKindKey;
  level: ConnectionLevel;
  /** The tool the entry names first, by catalogue identity. */
  suggested: string | null;
  /** The slot's state. Null for a kind the team raised that the entry does not name. */
  state: ConnectionState | null;
  /** The open connect task: the connect flow of this kind. Null when no task is open. */
  openTask: string | null;
  /** One line: what the team does without the tool. Empty for a required slot: the team cannot start. */
  without: string;
  /** The reasons behind the Why disclosure. No sentence twice, and none that repeats `without`. */
  reasons: string[];
}

/**
 * One row per kind of tool the function can use.
 *
 * The slots of the entry come first, in entry order. A suggestion of the team for a kind the entry names joins the
 * row of that slot. A suggestion for any other kind gets its own row at the end.
 */
export function toolRows(states: readonly ConnectionState[], improvements: readonly Improvement[]): ToolRow[] {
  const connections = improvements.filter((item) => item.kind === "connection" && item.connectorKind !== null);
  const rows: ToolRow[] = states.map((state) => {
    const { slot } = state;
    const improvement = connections.find((item) => item.connectorKind === slot.kind) ?? null;
    const taskOpen = state.task !== null && state.task.status !== "done" && state.task.status !== "cancelled";
    const without = improvement?.cost ?? slot.fallback.trim();
    return {
      key: slot.key,
      label: slot.label,
      kind: slot.kind,
      level: slot.level,
      suggested: slot.suggested,
      state,
      openTask: improvement?.identifier ?? (taskOpen ? state.task!.identifier : null),
      without,
      reasons: distinct([slot.unlocks, improvement?.why], [without]),
    };
  });
  const named = new Set(states.map((state) => state.slot.kind as string));
  for (const item of connections) {
    if (named.has(item.connectorKind!)) continue;
    named.add(item.connectorKind!);
    const without = item.cost ?? item.fallback;
    rows.push({
      key: `raised-${item.connectorKind}`,
      label: item.label,
      kind: item.connectorKind!,
      level: "suggested",
      suggested: null,
      state: null,
      openTask: item.identifier,
      without,
      reasons: distinct([item.unlocks, item.why], [without]),
    });
  }
  return rows;
}

/**
 * The function's connections: one row per kind of tool it can use.
 *
 * Each row says whether a tool of the kind is connected, and which one. A row with nothing connected has a Connect
 * action and one line on what the team does without the tool. The reasons are behind a Why disclosure.
 */
export function FunctionTools({ companyId, slug, functionId, teamPath, states }: { companyId: string; slug: string; functionId: string; teamPath: string | null; states: readonly ConnectionState[] }) {
  const t = useTranslations("businessFunction.tools");
  const improvements = useImprovements(companyId, functionId);
  const rows = toolRows(states, improvements.data?.items ?? []);

  return (
    <section data-testid="function-tools" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <h3 className="text-[15px] font-semibold text-foreground">{t("heading")}</h3>
      {rows.length === 0 ? (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] font-medium text-foreground">{t("runsOnItsOwn")}</div>
            <p className="text-[12px] text-muted-foreground">{t("noConnections")}</p>
          </div>
          <Badge variant="success">
            <Check className="mr-1 size-3" aria-hidden />
            {t("ready")}
          </Badge>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map((row) => (
            <ToolRowItem key={row.key} companyId={companyId} slug={slug} functionId={functionId} teamPath={teamPath} row={row} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ToolRowItem({ companyId, slug, functionId, teamPath, row }: { companyId: string; slug: string; functionId: string; teamPath: string | null; row: ToolRow }) {
  const t = useTranslations("businessFunction.tools");
  const tools = useKindTools(companyId, row.kind, row.suggested);
  const connected = tools.data?.tools.find(tool => tool.connected && tool.identity === (row.state?.task?.setupToolIdentity ?? row.suggested)) ?? tools.data?.tools.find(tool => tool.connected);
  const tool = connected?.name ?? null;
  const way = connected?.ways.find(way => way.kind === "connected");
  const settings = new URLSearchParams({ function: functionId });
  if (way?.connectionId) settings.set("connection", way.connectionId);
  if (connected) settings.set("service", connected.identity);
  if (connected && !way?.connectionId) settings.set("q", connected.name);
  const toolsHref = teamPath && connected ? `${teamPath}/settings/tools?${settings}` : null;
  const skippedAt = tool === null ? (row.state?.skippedAt ?? null) : null;
  const searchFor = (row.suggested ? kindToolName(row.suggested) : null) ?? findKind(row.kind)?.label ?? row.label;
  const connectHref = row.openTask ? `/c/${slug}/tasks/${row.openTask}` : `/c/${slug}/connectors?section=browse&q=${encodeURIComponent(searchFor)}`;

  if (tools.error) return <li><ErrorState error={tools.error} onRetry={() => void tools.refetch()} /></li>;
  if (!tools.data) return <li aria-busy="true" className="min-h-16 py-3 text-sm">{row.label}</li>;
  return (
    <li data-testid={`tool-${row.key}`} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[13.5px] font-medium text-foreground">{row.label}</span>
            <span className="text-[11px] text-muted-foreground">{t(`level.${row.level}`)}</span>
          </div>
          <div data-testid="tool-state" className={tool ? "text-[12px] text-success-text" : "text-[12px] text-muted-foreground"}>
            {tool && toolsHref ? <Link href={toolsHref} className="text-primary hover:underline">{t("connected", { tool })}</Link> : tool ? t("connected", { tool }) : skippedAt ? t("skipped", { date: formatDay(skippedAt) }) : t("notConnected")}
          </div>
        </div>
        {tool === null ? (
          <Link href={connectHref} className="shrink-0 text-[12px] font-medium text-primary hover:underline">
            {t("connect")}
          </Link>
        ) : null}
      </div>
      {tool === null && row.without ? <p className="text-[12px] text-muted-foreground">{t("without", { without: row.without })}</p> : null}
      {tool === null && !row.without && row.level === "required" ? <p className="text-[12px] text-muted-foreground">{t("neededForWork")}</p> : null}
      {tool === null && row.reasons.length > 0 ? (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("why")}</summary>
          {row.reasons.map((reason) => (
            <p key={reason} className="mt-1 text-muted-foreground">
              {reason}
            </p>
          ))}
        </details>
      ) : null}
    </li>
  );
}
