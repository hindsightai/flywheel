"use client";

import { useTranslations } from "next-intl";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { flattenTasks, useTasks } from "@/lib/api/tasks";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { TaskRows } from "@/components/tasks/task-rows";

const LIMIT = 8;

/** P9 W3: the eight tasks that moved most recently, as the same rows the list uses, beside the activity feed. */
export function RecentTasks({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("overview");
  const tasks = useTasks(companyId, {});
  const items = flattenTasks(tasks.data).slice(0, LIMIT);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="overview-tasks">
      <SectionLabel id="overview-tasks" action={<Link href={`/c/${slug}/tasks`} className="text-muted-foreground hover:text-foreground hover:underline">{t("allTasks")}</Link>}>
        {t("recentTasks")}
      </SectionLabel>
      {tasks.isPending ? (
        <TableSkeleton rows={4} />
      ) : tasks.error ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground">{t("noTasks")}</p>
      ) : (
        <div className="rounded-lg border border-border bg-card px-2 py-1">
          <TaskRows tasks={items} slug={slug} companyId={companyId} group="none" compact />
        </div>
      )}
    </section>
  );
}
