"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useCheckNow, useTaskMonitor } from "@/lib/api/supervision";
import { PropertyRow } from "@/components/context-pane";
import { formatDateTime } from "@/lib/format";

/**
 * One sentence in the rail: what the system last concluded about this task, when, and after how many acts. Check
 * now asks the supervisor agent to look at this one task, within the hourly bound; the button says when it cannot.
 */
export function TaskMonitorRow({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task.monitor");
  const monitor = useTaskMonitor(companyId, taskId);
  const check = useCheckNow(companyId, taskId);
  if (!monitor.data) return null;
  const m = monitor.data;
  const detail = m.verdict === "supervisor" && m.detail ? ` — "${m.detail}"` : "";
  const checked = m.lastCheckedAt ? t("checked", { when: formatDateTime(m.lastCheckedAt), by: t(`by.${m.lastCheckedBy ?? "rules"}`) }) : t("neverChecked");
  const attempt = m.attempt > 0 ? ` · ${t("afterAttempt", { count: m.attempt })}` : "";
  return (
    <PropertyRow label={t("label")}>
      <span className="flex flex-col items-end gap-0.5 text-right" data-testid="task-monitor">
        <span>
          <span className="font-medium">{t(`verdict.${m.verdict}`)}</span>
          {detail}
        </span>
        <span className="text-[11.5px] text-muted-foreground">
          {`${checked}${attempt} · `}
          <button
            type="button"
            className="text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
            disabled={check.isPending || !m.canPage}
            title={m.canPage ? undefined : t("cannotPage")}
            onClick={() => check.mutate(undefined, { onSuccess: () => toast.success(t("paged")) })}
          >
            {check.isPending ? t("checking") : t("checkNow")}
          </button>
        </span>
      </span>
    </PropertyRow>
  );
}
