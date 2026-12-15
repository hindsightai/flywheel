"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useFunctionTasks } from "@/lib/api/teams";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/** Setup tasks record an operator decision. Their completion is independent of current account health. */
export function RequestedConnections({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("connectors");
  const tasks = useFunctionTasks(companyId);
  if (tasks.isPending) return <TableSkeleton rows={1} />;
  if (tasks.error) return <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;
  const items = tasks.data.filter(task => task.setupSlotKey !== null);
  if (!items.length) return null;
  return <details className="rounded-lg border p-3">
    <summary className="cursor-pointer font-medium">{t("setupTasks")}</summary>
    <ul className="mt-2 grid gap-2">{items.map(task => (
      <li key={task.id}>
        <Link className="text-sm underline" href={`/c/${slug}/tasks/${task.identifier}`}>{task.title}</Link>
        {task.completedAt && <p className="text-xs text-muted-foreground">{t("setupCompleted", { when: new Date(task.completedAt).toLocaleString() })} {task.resolution}</p>}
      </li>
    ))}</ul>
  </details>;
}
