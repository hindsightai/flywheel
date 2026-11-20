"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, WorkProductDetail, type TaskDetail, type TaskOrigin, type TaskPatch } from "@hindsight-os/shared";
import { Button, Input, RelativeTime, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { apiFetch } from "@/lib/api/client";
import { useTaskLabels } from "@/lib/api/attachments";
import { useUserDirectory } from "@/lib/api/people";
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
import { TaskLabels } from "@/components/tasks/task-labels";
import { TaskMonitorRow } from "@/components/tasks/task-monitor";
import { TaskPicker } from "@/components/tasks/task-picker";
import { PartOfSection } from "@/components/tasks/task-part-of";
import { StopDialog } from "@/components/work-products/work-product-page";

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
 * The rail, in three groups: the work, its relationships, and about it.
 *
 * A row with nothing in it and nothing that uses it is left out. No organization has a project, a label or a due
 * date today, so Project shows only when the organization has a project, and Due date and Labels only when the task
 * has one. The tasks under this one are on the page itself, so the rail has no tab for them. Adding a parent or a
 * relation is one press away; the input is not on screen until then.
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
  const labels = useTaskLabels(companyId, task.id);
  const label = useActorLabel(companyId);
  const [settingParent, setSettingParent] = useState(false);
  const busy = patch.isPending;
  const update = (changes: TaskPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const [stopAsked, setStopAsked] = useState(false);
  /*
   * A cancel ends the task, and the work product stays in its stage. On 2026-11-20 a person cancelled the last task of
   * a page the Editor had decided against. The page stayed open with no task, shown as in progress. So a cancel that
   * leaves the work product open with no open task asks whether to stop it too.
   */
  const cancel = () =>
    patch.mutate(
      { status: "cancelled" },
      {
        onSuccess: async () => {
          toast.success(t("updated"));
          if (!task.workProduct) return;
          const workProduct = await apiFetch(`/companies/${companyId}/work-products/${task.workProduct.id}`, { schema: WorkProductDetail }).catch(() => null);
          if (workProduct && workProduct.sentOutAt === null && workProduct.closedAt === null && workProduct.tasks.open === 0) setStopAsked(true);
        },
      },
    );
  const disabled = busy ? { disabled: true } : {};
  const creator = task.createdBy ? label(task.createdBy) : null;
  const showProject = task.projectId !== null || (projects.data ?? []).length > 0;
  const showLabels = (labels.data?.items ?? []).length > 0;

  return (
    <ContextPane label={t("properties")} className="border-0 bg-transparent">
      {task.workProduct ? <StopDialog companyId={companyId} item={task.workProduct} open={stopAsked} onOpenChange={setStopAsked} afterCancel /> : null}
      <div className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        <ContextPaneSection title={tr("work")}>
          <PropertyRow label={t("status")}>
            <Select
              value={task.status}
              onValueChange={(value) => {
                const parsed = TaskStatus.safeParse(value);
                if (parsed.success && parsed.data === "cancelled") cancel();
                else if (parsed.success) update({ status: parsed.data });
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
          {showProject ? (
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
          ) : null}
          {task.status === "scheduled" && task.startsAt ? (
            <PropertyRow label={t("startsAt")}>
              <StartsAt value={task.startsAt} onChange={(startsAt) => update({ startsAt })} disabled={busy} />
            </PropertyRow>
          ) : null}
          {task.dueDate !== null ? (
            <PropertyRow label={t("dueDate")}>
              <DueDate value={task.dueDate} onChange={(dueDate) => update({ dueDate })} disabled={busy} />
            </PropertyRow>
          ) : null}
          {showLabels ? (
            <PropertyRow label={tr("labels")} stacked>
              <TaskLabels companyId={companyId} taskId={task.id} labels={labels.data!.items} />
            </PropertyRow>
          ) : null}
        </ContextPaneSection>

        <PartOfSection task={task} companyId={companyId} slug={slug} />

        <ContextPaneSection title={tr("relationships")}>
          <PropertyRow label={t("parent")} stacked={settingParent}>
            {task.parent ? (
              <span className="flex items-center gap-1">
                <Link href={`/c/${slug}/tasks/${task.parent.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                  {task.parent.identifier}
                </Link>
                <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px] text-muted-foreground" disabled={busy} onClick={() => update({ parentTaskId: null })}>
                  {tpick("clear")}
                </Button>
              </span>
            ) : settingParent ? (
              <TaskPicker
                companyId={companyId}
                excludeId={task.id}
                actionLabel={tpick("set")}
                inputLabel={t("parent")}
                kind="parent"
                onPick={(found) => {
                  setSettingParent(false);
                  update({ parentTaskId: found.id });
                }}
              />
            ) : (
              <Button variant="ghost" size="sm" className="h-7 px-1.5 text-[13px] font-normal text-muted-foreground" onClick={() => setSettingParent(true)}>
                {tr("setParent")}
              </Button>
            )}
          </PropertyRow>
          <RelationsSection task={task} companyId={companyId} slug={slug} bare />
        </ContextPaneSection>

        <ContextPaneSection title={tr("about")}>
          {task.origin ? <TaskOriginRow origin={task.origin} companyId={companyId} slug={slug} /> : null}
          {task.moves ? (
            <PropertyRow label={tr("moves")}>
              <span data-testid="task-moves">{task.moves.name}</span>
            </PropertyRow>
          ) : null}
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
          <TaskCostRow companyId={companyId} taskId={task.id} />
          <TaskMonitorRow companyId={companyId} taskId={task.id} />
        </ContextPaneSection>
      </div>
    </ContextPane>
  );
}

/** An instant as the value of a `datetime-local` input, in the reader's clock: "2026-11-21T09:00". */
function localInputValue(iso: string): string {
  const at = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * PRD 4.4: when a scheduled task starts, in the reader's clock. The field keeps each part the person types. It sends the
 * new start time once, when the field loses focus or the person presses Enter. The server refuses a time that has
 * passed, and the toast says why.
 */
function StartsAt({ value, onChange, disabled }: { value: string; onChange: (startsAt: string) => void; disabled: boolean }) {
  const t = useTranslations("task");
  const [draft, setDraft] = useState<string | null>(null);
  const send = () => {
    if (draft === null) return;
    setDraft(null);
    const at = new Date(draft);
    if (draft !== "" && !Number.isNaN(at.getTime()) && at.toISOString() !== new Date(value).toISOString()) onChange(at.toISOString());
  };
  return (
    <Input
      type="datetime-local"
      aria-label={t("startsAt")}
      value={draft ?? localInputValue(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={send}
      onKeyDown={(event) => {
        if (event.key === "Enter") send();
      }}
      disabled={disabled}
      className="h-7 w-auto border-transparent bg-transparent px-1.5 text-[13px] shadow-none hover:border-border"
    />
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
