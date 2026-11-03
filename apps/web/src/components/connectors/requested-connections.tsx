"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useSolutionsByKey } from "@/lib/api/solutions";
import { useBusinessFunctions, useFunctionTasks } from "@/lib/api/teams";
import { findKind } from "@hindsight-os/shared";
import { connectionStates, toolOfSlot, type ConnectionState } from "@/lib/team-work";

/**
 * P20: the connections the organization's functions asked for, before any aggregator.
 *
 * Each function came from a solution, and the solution names its connection slots. Each slot made a task at
 * install, and that task says whether the person connected the tool or skipped it. Nothing renders while no
 * function asks for a connection.
 */
export function RequestedConnections({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("connectors.requested");
  const functions = useBusinessFunctions(companyId);
  const tasks = useFunctionTasks(companyId);
  const fns = functions.data?.items ?? [];
  const keys = [...new Set(fns.map((fn) => fn.solutionKey).filter((key): key is string => typeof key === "string" && key !== ""))];
  const solutions = useSolutionsByKey(keys);
  const items = tasks.data ?? [];
  const rows = fns.flatMap((fn) => {
    const solution = solutions[keys.indexOf(fn.solutionKey ?? "")]?.data;
    return connectionStates(solution, fn.id, items).map((state) => ({ fn, state }));
  });
  if (rows.length === 0) return null;

  const stateOf = (state: ConnectionState) => (state.connected ? t("connected") : state.skippedAt !== null ? t("skipped") : t("notConnected"));
  return (
    <section className="flex flex-col gap-3" data-testid="requested-connections">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map(({ fn, state }) => {
          const tool = toolOfSlot(state) ?? findKind(state.slot.kind)?.label ?? state.slot.label;
          const open = !state.connected && state.skippedAt === null;
          return (
            <li key={`${fn.id}-${state.slot.key}`} data-testid={`requested-${state.slot.key}`} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-border/60 bg-card px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-medium text-foreground">{state.slot.label}</span>
                  <Badge variant={state.connected ? "success" : "outline"}>{stateOf(state)}</Badge>
                </div>
                <p className="text-[13px] leading-[19px] text-muted-foreground">
                  {fn.name} · {state.slot.purpose}
                </p>
              </div>
              {open ? (
                <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(tool)}`} className="text-[13px] font-medium text-primary hover:underline">
                  {t("connect", { tool })}
                </Link>
              ) : null}
              {/* The task holds the sign-in request. The person confirms the connection there, or skips it. */}
              {open && state.task ? (
                <Link href={`/c/${slug}/tasks/${state.task.identifier}`} className="text-[13px] font-medium text-primary hover:underline">
                  {t("openTask")}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
