"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, type TaskDetail, type TaskOrigin, type TaskPatch } from "@hindsight-os/shared";
import { Button, Input, RelativeTime, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tabs, TabsContent, TabsList, TabsTrigger, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useUserDirectory } from "@/lib/api/auth";
import { useTaskCost } from "@/lib/api/costs";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { usePatchTask } from "@/lib/api/tasks";
import { formatDateTime, formatMoney } from "@/lib/format";
import { ActorChip, useActorLabel, useAgentLabel } from "@/components/actor-chip";
import { ActorSelect } from "@/components/actor-select";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { PRIORITY_KEYS } from "@/components/task-status-badge";
import { RelationsSection } from "@/components/tasks/relations-section";
import { TaskLabelsRow } from "@/components/tasks/task-labels-row";
import { TaskMonitorRow } from "@/components/tasks/task-monitor";
import { TaskPicker } from "@/components/tasks/task-picker";

const NONE = "none";
/** The chip-styled trigger: no border until hovered, the value right-aligned, so the rail reads as facts not a form. */
const CHIP = "h-7 w-auto max-w-full justify-end gap-1 border-transparent bg-transparent px-1.5 text-[13px] shadow-none hover:border-border hover:bg-accent/60";

/**
 * What this task and its subtasks have cost. Usage the figure does not count says so; it never reads as a zero.
 * Usage nothing could price reads "Not priced". Usage a subscription paid for reads "Included in your plan".
 */
function TaskCostRow({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const cost = useTaskCost(companyId, taskId);
  if (!cost.data) return null;
  const { costCents, unpricedEventCount, includedEventCount } = cost.data;
  if (costCents === 0 && unpricedEventCount > 0) return <PropertyRow label={t("cost")}>{t("costNotPriced")}</PropertyRow>;
  if (costCents === 0 && includedEventCount > 0) return <PropertyRow label={t("cost")}>{t("costIncluded")}</PropertyRow>;
  return <PropertyRow label={t("cost")}>{formatMoney(costCents)}</PropertyRow>;
}

/**
 * Who asked for the task, and through which agents. The viewer reads "You". Another person reads by name.
 * A routine links to its page. A catalog entry reads as the entry.
 */
function TaskOriginRow({ origin, companyId, slug }: { origin: TaskOrigin; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const tr = useTranslations("task.rail");
  const tt = useTranslations("tasks");
  const me = useMe();
  const agentLabel = useAgentLabel(companyId);
  const otherPerson = origin.kind === "person" && me.data !== undefined && origin.by.id !== me.data.user.id;
  const directory = useUserDirectory(companyId, { enabled: otherPerson });
  const locale = useLocale();
  const agents = new Intl.ListFormat(locale, { type: "conjunction" }).format(origin.via.map((actor) => agentLabel({ id: actor.id }) ?? tt("unknownAgent")));
  // `wrap` draws the name: plain text, or the routine's link.
  const line = (name: string, wrap: (text: string) => React.ReactNode = (text) => text) => (
    <>
      {wrap(name)}
      {origin.via.length === 0 ? null : ` ${tr("originVia", { agents })}`}
    </>
  );

  let shown: React.ReactNode;
  if (origin.kind === "person") {
    shown = line(otherPerson ? (directory.data?.items.find((entry) => entry.userId === origin.by.id)?.displayName ?? tt("someone")) : tr("originYou"));
  } else if (origin.kind === "routine") {
    const href = `/c/${slug}/routines/${origin.routine.id}`;
    shown = line(tr("originRoutine", { name: origin.routine.name }), (text) => (
      <Link href={href} className="text-primary hover:underline">
        {text}
      </Link>
    ));
  } else {
    shown = line(t("fromSolution", { name: origin.solution.name }));
  }
  return (
    <PropertyRow label={tr("origin")}>
      <span data-testid="task-origin" className="text-right">
        {shown}
      </span>
    </PropertyRow>
  );
}

/**
 * P9 W4: the rail, in four groups — the work, its relationships, what watches it, and when. Every value is a chip
 * that opens the same control it always did; nothing is a bare form field. A second tab lists the subtasks.
 */
export function TaskRail({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const tr = useTranslations("task.rail");
  const tt = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const tp = useTranslations("tasks.priority");
  const tpick = useTranslations("tasks.picker");
  const patch = usePatchTask(companyId, task.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const projects = useProjects(companyId);
  const label = useActorLabel(companyId);
  const busy = patch.isPending;
  const update = (changes: TaskPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const disabled = busy ? { disabled: true } : {};
  const creator = task.createdBy ? label(task.createdBy) : null;

  return (
    <ContextPane label={t("properties")} className="border-0 bg-transparent lg:sticky lg:top-14">
      <Tabs defaultValue="properties">
        <TabsList className="mb-2 h-8 w-full justify-start rounded-md">
          <TabsTrigger value="properties" className="h-6 text-[12px]">
            {t("properties")}
          </TabsTrigger>
          <TabsTrigger value="subtasks" className="h-6 text-[12px]">
            {t("subtasks")}
            <span className="ml-1 tabular-nums text-muted-foreground">{task.children.length}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="properties" className="mt-0 flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          <ContextPaneSection title={tr("work")}>
            <PropertyRow label={t("status")}>
              <Select
                value={task.status}
                onValueChange={(value) => {
                  const parsed = TaskStatus.safeParse(value);
                  if (parsed.success) update({ status: parsed.data });
                }}
                {...disabled}
              >
                <SelectTrigger aria-label={t("status")} className={CHIP}>
                  <TaskStatusGlyph status={task.status} label="" aria-hidden size="sm" />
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
            <PropertyRow label={t("assignee")}>
              <ActorSelect ariaLabel={t("assignee")} value={task.assignee} onChange={(actor) => update({ assignee: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} disabled={busy} className={CHIP} />
            </PropertyRow>
            <PropertyRow label={t("priority")}>
              <Select value={String(task.priority)} onValueChange={(value) => update({ priority: Number(value) })} {...disabled}>
                <SelectTrigger aria-label={t("priority")} className={CHIP}>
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
            <PropertyRow label={t("project")}>
              <Select value={task.projectId ?? NONE} onValueChange={(value) => update({ projectId: value === NONE ? null : value })} {...disabled}>
                <SelectTrigger aria-label={t("project")} className={CHIP}>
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
            <PropertyRow label={t("dueDate")}>
              <DueDate value={task.dueDate} onChange={(dueDate) => update({ dueDate })} disabled={busy} />
            </PropertyRow>
            <PropertyRow label={tr("labels")} stacked>
              <TaskLabelsRow companyId={companyId} taskId={task.id} />
            </PropertyRow>
          </ContextPaneSection>

          <ContextPaneSection title={tr("relationships")}>
            <PropertyRow label={t("parent")}>
              {task.parent ? (
                <span className="flex items-center gap-1">
                  <Link href={`/c/${slug}/tasks/${task.parent.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                    {task.parent.identifier}
                  </Link>
                  <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" disabled={busy} onClick={() => update({ parentTaskId: null })}>
                    {tpick("clear")}
                  </Button>
                </span>
              ) : (
                <TaskPicker companyId={companyId} excludeId={task.id} actionLabel={tpick("set")} inputLabel={t("parent")} kind="parent" onPick={(found) => update({ parentTaskId: found.id })} />
              )}
            </PropertyRow>
            <RelationsSection task={task} companyId={companyId} slug={slug} bare />
          </ContextPaneSection>

          <ContextPaneSection title={tr("monitor")}>
            <TaskMonitorRow companyId={companyId} taskId={task.id} />
            <TaskCostRow companyId={companyId} taskId={task.id} />
          </ContextPaneSection>

          <ContextPaneSection title={tr("about")}>
            {task.origin ? <TaskOriginRow origin={task.origin} companyId={companyId} slug={slug} /> : null}
            {task.createdBy && creator ? (
              <PropertyRow label={tr("createdBy")}>
                <ActorChip actor={task.createdBy} companyId={companyId} />
              </PropertyRow>
            ) : null}
            <PropertyRow label={tr("created")}>
              <RelativeTime at={task.createdAt} ago title={formatDateTime(task.createdAt)} />
            </PropertyRow>
            <PropertyRow label={tr("updated")}>
              <RelativeTime at={task.updatedAt} ago />
            </PropertyRow>
            {task.completedAt ? (
              <PropertyRow label={tr("completed")}>
                <RelativeTime at={task.completedAt} ago />
              </PropertyRow>
            ) : null}
          </ContextPaneSection>
        </TabsContent>
        <TabsContent value="subtasks" className="mt-0 rounded-lg border border-border bg-card p-3">
          {task.children.length === 0 ? (
            <span className="text-[13px] text-muted-foreground">{t("noSubtasks")}</span>
          ) : (
            <ul className="flex flex-col gap-1">
              {task.children.map((child) => (
                <li key={child.id}>
                  <Link href={`/c/${slug}/tasks/${child.identifier}`} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-accent/60">
                    <TaskStatusGlyph status={child.status} label={ts(child.status)} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{child.title}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{child.identifier}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </ContextPane>
  );
}

/**
 * P24: an empty date input shows "mm/dd/yyyy", which reads as a value. With no date, the row says "No date",
 * and a click opens the date input.
 */
function DueDate({ value, onChange, disabled }: { value: string | null; onChange: (dueDate: string | null) => void; disabled: boolean }) {
  const t = useTranslations("task");
  const [editing, setEditing] = useState(false);
  if (value === null && !editing) {
    return (
      <Button variant="ghost" size="sm" aria-label={`${t("dueDate")}: ${t("noDate")}`} className="h-7 px-1.5 text-[13px] font-normal text-muted-foreground" disabled={disabled} onClick={() => setEditing(true)}>
        {t("noDate")}
      </Button>
    );
  }
  return (
    <Input
      type="date"
      aria-label={t("dueDate")}
      value={value ?? ""}
      autoFocus={editing}
      onChange={(event) => onChange(event.target.value || null)}
      onBlur={() => setEditing(false)}
      disabled={disabled}
      className="h-7 w-auto border-transparent bg-transparent px-1.5 text-[13px] shadow-none hover:border-border"
    />
  );
}
