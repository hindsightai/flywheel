"use client";

import { useTranslations } from "next-intl";
import type { Task } from "@hindsight-os/shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";

/** The list view's table, also used by the project page and the agent page's Tasks tab. */
export function TaskTable({ tasks, slug, companyId }: { tasks: Task[]; slug: string; companyId: string }) {
  const t = useTranslations("tasks.columns");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t("identifier")}</TableHead>
          <TableHead>{t("title")}</TableHead>
          <TableHead>{t("status")}</TableHead>
          <TableHead>{t("priority")}</TableHead>
          <TableHead>{t("assignee")}</TableHead>
          <TableHead className="text-right">{t("dueDate")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tasks.map((task) => {
          const href = `/c/${slug}/tasks/${task.identifier}`;
          return (
            <TableRow key={task.id}>
              <TableCell>
                <Link href={href} className="font-mono text-[12px] text-muted-foreground hover:underline">
                  {task.identifier}
                </Link>
              </TableCell>
              <TableCell>
                <Link href={href} className="text-[13px] font-medium text-foreground hover:underline">
                  {task.title}
                </Link>
                <BlockedReasonLine reason={task.blockedReason} className="mt-1" />
              </TableCell>
              <TableCell>
                <TaskStatusBadge status={task.status} />
              </TableCell>
              <TableCell>{task.priority === 0 ? <span className="text-[13px] text-muted-foreground">—</span> : <PriorityBadge priority={task.priority} />}</TableCell>
              <TableCell>
                <ActorChip actor={task.assignee} companyId={companyId} />
              </TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">{task.dueDate ? formatDate(task.dueDate) : "—"}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
