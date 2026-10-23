"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, type TaskDetail, type TaskPatch } from "@hindsight-os/shared";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useTaskCost } from "@/lib/api/costs";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { usePatchTask } from "@/lib/api/tasks";
import { formatMoney } from "@/lib/format";
import { ActorSelect } from "@/components/actor-select";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { PRIORITY_KEYS, TaskStatusBadge } from "@/components/task-status-badge";
import { RelationsSection } from "@/components/tasks/relations-section";
import { TaskMonitorRow } from "@/components/tasks/task-monitor";
import { TaskPicker } from "@/components/tasks/task-picker";

const NONE = "none";

/** What this task and its subtasks have cost. Usage that could not be priced says so; it never reads as a zero. */
function TaskCostRow({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const cost = useTaskCost(companyId, taskId);
  if (!cost.data) return null;
  const priced = cost.data.costCents > 0 || cost.data.unpricedEventCount === 0;
  return <PropertyRow label={t("cost")}>{priced ? formatMoney(cost.data.costCents) : t("costNotPriced")}</PropertyRow>;
}

/** Spec §8 task context pane: status, priority, assignee, project, goal, parent, due date, relations, and the subtasks summary. Every change is one PATCH. */
export function TaskPropertiesPane({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const tp = useTranslations("tasks.priority");
  const tpick = useTranslations("tasks.picker");
  const patch = usePatchTask(companyId, task.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const projects = useProjects(companyId);
  const goals = useGoals(companyId);
  const busy = patch.isPending;
  const update = (changes: TaskPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const disabled = busy ? { disabled: true } : {};

  return (
    <ContextPane label={t("properties")}>
      <ContextPaneSection title={t("properties")}>
        <PropertyRow label={t("status")}>
          <Select
            value={task.status}
            onValueChange={(value) => {
              const parsed = TaskStatus.safeParse(value);
              if (parsed.success) update({ status: parsed.data });
            }}
            {...disabled}
          >
            <SelectTrigger aria-label={t("status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TaskStatus.options.map((status) => (
                <SelectItem key={status} value={status}>
                  {ts(status)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("priority")}>
          <Select value={String(task.priority)} onValueChange={(value) => update({ priority: Number(value) })} {...disabled}>
            <SelectTrigger aria-label={t("priority")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITY_KEYS.map((key, index) => (
                <SelectItem key={key} value={String(index)}>
                  {tp(key)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("assignee")}>
          <ActorSelect ariaLabel={t("assignee")} value={task.assignee} onChange={(actor) => update({ assignee: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} disabled={busy} />
        </PropertyRow>
        <PropertyRow label={t("project")}>
          <Select value={task.projectId ?? NONE} onValueChange={(value) => update({ projectId: value === NONE ? null : value })} {...disabled}>
            <SelectTrigger aria-label={t("project")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tt("noProject")}</SelectItem>
              {(projects.data ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id} description={project.name}>
                  {project.key}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("goal")}>
          <Select value={task.goalId ?? NONE} onValueChange={(value) => update({ goalId: value === NONE ? null : value })} {...disabled}>
            <SelectTrigger aria-label={t("goal")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tt("noGoal")}</SelectItem>
              {(goals.data ?? []).map((goal) => (
                <SelectItem key={goal.id} value={goal.id}>
                  {goal.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("parent")}>
          {task.parent ? (
            <div className="flex items-center justify-between gap-2">
              <Link href={`/c/${slug}/tasks/${task.parent.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                {task.parent.identifier}
              </Link>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => update({ parentTaskId: null })}>
                {tpick("clear")}
              </Button>
            </div>
          ) : (
            <TaskPicker companyId={companyId} excludeId={task.id} actionLabel={tpick("set")} inputLabel={t("parent")} onPick={(found) => update({ parentTaskId: found.id })} />
          )}
        </PropertyRow>
        <PropertyRow label={t("dueDate")}>
          <Input type="date" aria-label={t("dueDate")} value={task.dueDate ?? ""} onChange={(event) => update({ dueDate: event.target.value || null })} disabled={busy} />
        </PropertyRow>
        <TaskCostRow companyId={companyId} taskId={task.id} />
        <TaskMonitorRow companyId={companyId} taskId={task.id} />
      </ContextPaneSection>

      <RelationsSection task={task} companyId={companyId} slug={slug} />

      <ContextPaneSection title={`${t("subtasks")} · ${task.children.length}`}>
        <div className="text-[13px] leading-[19px]">
          {task.children.length === 0 ? (
            <span className="text-muted-foreground">{t("noSubtasks")}</span>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {task.children.map((child) => (
                <li key={child.id} className="flex items-center gap-2">
                  <Link href={`/c/${slug}/tasks/${child.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                    {child.identifier}
                  </Link>
                  <span className="min-w-0 flex-1 truncate">{child.title}</span>
                  <TaskStatusBadge status={child.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </ContextPaneSection>
    </ContextPane>
  );
}
