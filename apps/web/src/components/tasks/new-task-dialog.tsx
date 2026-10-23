"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Actor, TaskSummary } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { useCreateTask } from "@/lib/api/tasks";
import { ActorSelect } from "@/components/actor-select";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";
import { PRIORITY_KEYS } from "@/components/task-status-badge";
import { TaskPicker } from "@/components/tasks/task-picker";

const NONE = "none";

export interface NewTaskDefaults {
  /** The quick composer hands its words over when the operator asks for more options. */
  title?: string | undefined;
  description?: string | undefined;
  projectId?: string | null | undefined;
  goalId?: string | null | undefined;
  assignee?: Actor | null | undefined;
}

/** Roadmap P0 Create task: title and description; project, goal, priority, assignee, parent, and due date behind More. Status is the server default, todo. */
export function NewTaskDialog({ open, onOpenChange, companyId, defaults = {} }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; defaults?: NewTaskDefaults | undefined }) {
  const t = useTranslations("tasks.newDialog");
  const tp = useTranslations("tasks.priority");
  const tt = useTranslations("tasks");
  const tpick = useTranslations("tasks.picker");
  const create = useCreateTask(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const projects = useProjects(companyId);
  const goals = useGoals(companyId);

  const [title, setTitle] = useState(defaults.title ?? "");
  const [description, setDescription] = useState(defaults.description ?? "");
  const [projectId, setProjectId] = useState<string | null>(defaults.projectId ?? null);
  const [goalId, setGoalId] = useState<string | null>(defaults.goalId ?? null);
  const [priority, setPriority] = useState(0);
  const [assignee, setAssignee] = useState<Actor | null>(defaults.assignee ?? null);
  const [parent, setParent] = useState<TaskSummary | null>(null);
  const [dueDate, setDueDate] = useState("");
  const errors = fieldErrors(create.error);
  const moreHasError = [errors.projectId, errors.goalId, errors.priority, errors.assignee, errors.parentTaskId, errors.dueDate].some(Boolean);
  const canSubmit = title.trim().length > 0 && !create.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setDescription("");
      setProjectId(defaults.projectId ?? null);
      setGoalId(defaults.goalId ?? null);
      setPriority(0);
      setAssignee(defaults.assignee ?? null);
      setParent(null);
      setDueDate("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { title: title.trim(), description, priority, assignee, projectId, goalId, parentTaskId: parent?.id ?? null, dueDate: dueDate || null },
      {
        onSuccess: (created) => {
          toast.success(t("created", { identifier: created.identifier }));
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="task-title" label={t("title")} error={errors.title}>
            <Input id="task-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} {...fieldControlProps("task-title", { error: errors.title })} />
          </Field>
          <Field id="task-description" label={t("descriptionField")} hint={t("descriptionHint")} error={errors.description}>
            <Textarea id="task-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={4} className="font-mono text-[12px]" {...fieldControlProps("task-description", { error: errors.description, hint: t("descriptionHint") })} />
          </Field>
          <Disclosure label={t("more")} forceOpen={moreHasError}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="task-project" label={t("project")} error={errors.projectId}>
                <Select value={projectId ?? NONE} onValueChange={(value) => setProjectId(value === NONE ? null : value)}>
                  <SelectTrigger id="task-project" {...fieldControlProps("task-project", { error: errors.projectId })}>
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
              </Field>
              <Field id="task-goal" label={t("goal")} error={errors.goalId}>
                <Select value={goalId ?? NONE} onValueChange={(value) => setGoalId(value === NONE ? null : value)}>
                  <SelectTrigger id="task-goal" {...fieldControlProps("task-goal", { error: errors.goalId })}>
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
              </Field>
              <Field id="task-priority" label={t("priority")} error={errors.priority}>
                <Select value={String(priority)} onValueChange={(value) => setPriority(Number(value))}>
                  <SelectTrigger id="task-priority" {...fieldControlProps("task-priority", { error: errors.priority })}>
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
              </Field>
              <Field id="task-assignee" label={t("assignee")} error={errors.assignee}>
                <ActorSelect id="task-assignee" value={assignee} onChange={setAssignee} agents={agents.data ?? []} person={me.data?.user ?? null} {...fieldControlProps("task-assignee", { error: errors.assignee })} />
              </Field>
              <Field id="task-parent" label={t("parent")} error={errors.parentTaskId}>
                {parent ? (
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="font-mono">{parent.identifier}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setParent(null)}>
                      {tpick("clear")}
                    </Button>
                  </div>
                ) : (
                  <TaskPicker companyId={companyId} onPick={(found) => setParent(found)} actionLabel={tpick("set")} inputLabel={t("parent")} />
                )}
              </Field>
              <Field id="task-due" label={t("dueDate")} error={errors.dueDate}>
                <Input id="task-due" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} {...fieldControlProps("task-due", { error: errors.dueDate })} />
              </Field>
            </div>
          </Disclosure>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
