"use client";

import { useTranslations } from "next-intl";
import { CircleDashed, CircleCheck, Loader, OctagonPause } from "lucide-react";
import type { Task, TaskStatus } from "@hindsight-os/shared";
import { Card, SectionLabel, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { flattenTasks, useTasks } from "@/lib/api/tasks";

/** Running, waiting, stopped, done. Four marks, because a board nobody can read at a glance is a board nobody reads. */
const MARKS: Record<TaskStatus, { icon: typeof Loader; tone: string; key: "running" | "waiting" | "stopped" | "done" }> = {
  in_progress: { icon: Loader, tone: "text-primary", key: "running" },
  in_review: { icon: Loader, tone: "text-primary", key: "running" },
  todo: { icon: CircleDashed, tone: "text-muted-foreground", key: "waiting" },
  triage: { icon: CircleDashed, tone: "text-muted-foreground", key: "waiting" },
  backlog: { icon: CircleDashed, tone: "text-muted-foreground", key: "waiting" },
  blocked: { icon: OctagonPause, tone: "text-warning", key: "stopped" },
  done: { icon: CircleCheck, tone: "text-success", key: "done" },
  cancelled: { icon: CircleCheck, tone: "text-muted-foreground", key: "done" },
};

export interface WorkBoardProps {
  companyId: string;
  slug: string;
  /** The project she opened for the objective; null before the handoff, and then there is nothing to show. */
  projectId: string | null;
}

/**
 * What is happening right now, under the words that said it would.
 *
 * The handoff opens a project and puts the Chief on the first task in the same breath, so the work is already
 * running when the Boss reads her line. Nothing said so. The desk at this stage carried an access card and a
 * findings card, and at that moment there are no accounts to connect and nothing found yet, so the Boss handed
 * over his objective and the screen went quiet. This is the machine, made visible: every task in the objective's
 * project, what state it is in, and who has it. It polls while anything is still running.
 */
export function WorkBoard({ companyId, slug, projectId }: WorkBoardProps) {
  const t = useTranslations("chief.work");
  const query = useTasks(companyId, projectId ? { projectId } : {}, { enabled: projectId !== null });
  const tasks = flattenTasks(query.data);
  if (!projectId || tasks.length === 0) return null;
  const running = tasks.filter((task) => MARKS[task.status].key === "running").length;

  return (
    <Card aria-labelledby="work-board" data-testid="work-board" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="work-board">{t("heading")}</SectionLabel>
      <ul className="flex flex-col divide-y divide-border/40">
        {tasks.map((task) => (
          <WorkRow key={task.id} task={task} slug={slug} />
        ))}
      </ul>
      {/*
        The line says what it counts. This counts tasks in the objective's own project; the sidebar counts live
        runs across the whole company. Both were true at once and neither said so, so the page read "Nothing is
        running on this just now" beside a sidebar reading "1 running" and the Boss had no way to tell which lied.
      */}
      <p className="text-[12px] leading-[17px] text-muted-foreground" data-testid="work-board-count">
        {running > 0 ? t("running", { count: running }) : t("quiet")}
      </p>
    </Card>
  );
}

function WorkRow({ task, slug }: { task: Task; slug: string }) {
  const t = useTranslations("chief.work");
  const mark = MARKS[task.status];
  const Icon = mark.icon;
  return (
    <li data-testid="work-row" data-state={mark.key} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
      <Icon className={cn("mt-0.5 size-3.5 shrink-0", mark.tone, mark.key === "running" && "animate-spin")} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="text-[13px] leading-[18px] hover:underline">
          {task.title}
        </Link>
        <small className="text-[12px] leading-[17px] text-muted-foreground">{t(`state.${mark.key}`)}</small>
      </span>
    </li>
  );
}
