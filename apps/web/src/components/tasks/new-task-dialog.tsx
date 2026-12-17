"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Actor, TaskDetail } from "@hindsightai/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsightai/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { useTeams } from "@/lib/api/teams";
import { useMe } from "@/lib/api/me";
import { useCreateTask } from "@/lib/api/tasks";
import { useAttachableDocuments } from "@/lib/attachable-documents";
import { ActorSelect } from "@/components/actor-select";
import { Disclosure } from "@/components/disclosure";
import { DocumentChoice } from "@/components/documents/document-choice";
import { Field, fieldControlProps } from "@/components/field";
import { PRIORITY_KEYS } from "@/components/task-status-badge";
import { TaskPicker } from "@/components/tasks/task-picker";

export interface NewTaskDefaults {
  /** The quick composer hands its words over when the operator asks for more options. */
  title?: string | undefined;
  description?: string | undefined;
  teamId?: string | undefined;
  assignee?: Actor | null | undefined;
}

export function NewTaskDialog({ open, onOpenChange, companyId, defaults = {} }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; defaults?: NewTaskDefaults | undefined }) {
  const t = useTranslations("tasks.newDialog");
  const tp = useTranslations("tasks.priority");
  const tpick = useTranslations("tasks.picker");
  const create = useCreateTask(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const teams = useTeams(companyId, { enabled: open && !defaults.teamId });
  const [pickedTeam, setPickedTeam] = useState<string>();
  const teamId = defaults.teamId ?? pickedTeam;

  const [title, setTitle] = useState(defaults.title ?? "");
  const [description, setDescription] = useState(defaults.description ?? "");
  const [priority, setPriority] = useState(0);
  const [assignee, setAssignee] = useState<Actor | null>(defaults.assignee ?? null);
  const [parent, setParent] = useState<TaskDetail | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const { pipelineId } = useAttachableDocuments(companyId, { businessFunctionId: parent?.businessFunctionId ?? null, assignee: teamId || parent ? null : assignee, enabled: open });
  const errors = fieldErrors(create.error);
  const moreHasError = [errors.teamId, errors.priority, errors.assignee, errors.parentTaskId, errors.dueDate, errors.documentIds].some(Boolean);
  const canSubmit = title.trim().length > 0 && !create.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setPickedTeam(undefined);
      setDescription("");
      setPriority(0);
      setAssignee(defaults.assignee ?? null);
      setParent(null);
      setDueDate("");
      setDocumentIds([]);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { title: title.trim(), description, priority, assignee, ...(teamId ? { teamId } : {}), parentTaskId: parent?.id ?? null, dueDate: dueDate || null, ...(pipelineId && documentIds.length > 0 ? { documentIds } : {}) },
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
              {!defaults.teamId && (teams.data?.items.length ?? 0) > 0 && (
                <Field id="task-team" label={t("team")} error={errors.teamId}>
                  <Select value={teamId ?? "auto"} onValueChange={(value) => {
                    setPickedTeam(value === "auto" ? undefined : value);
                    setDocumentIds([]);
                  }}>
                    <SelectTrigger id="task-team" {...fieldControlProps("task-team", { error: errors.teamId })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">{t("automaticTeam")}</SelectItem>
                      {teams.data?.items.map((team) => (
                        <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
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
                <ActorSelect
                  id="task-assignee"
                  value={assignee}
                  // The documents are the documents of the function of the assignee. Another assignee starts with none.
                  onChange={(actor) => {
                    setAssignee(actor);
                    setDocumentIds([]);
                  }}
                  agents={agents.data ?? []} person={me.data?.user ?? null} {...fieldControlProps("task-assignee", { error: errors.assignee })} />
              </Field>
              <Field id="task-parent" label={t("parent")} error={errors.parentTaskId}>
                {parent ? (
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="font-mono">{parent.identifier}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => { setParent(null); setDocumentIds([]); }}>
                      {tpick("clear")}
                    </Button>
                  </div>
                ) : (
                  <TaskPicker companyId={companyId} onPick={(found) => { setParent(found); setDocumentIds([]); }} actionLabel={tpick("set")} inputLabel={t("parent")} kind="parent" />
                )}
              </Field>
              <Field id="task-due" label={t("dueDate")} error={errors.dueDate}>
                <Input id="task-due" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} {...fieldControlProps("task-due", { error: errors.dueDate })} />
              </Field>
            </div>
            {pipelineId ? (
              <fieldset className="mt-4 flex min-w-0 flex-col gap-1.5">
                <legend className="mb-1.5 text-[13px] font-medium leading-none text-foreground">{t("documents")}</legend>
                <DocumentChoice companyId={companyId} pipelineId={pipelineId} chosen={documentIds} onChange={setDocumentIds} name="task" />
                {errors.documentIds ? (
                  <p role="alert" className="text-[12px] leading-[17px] text-danger-text">
                    {errors.documentIds}
                  </p>
                ) : (
                  <p className="text-[12px] leading-[17px] text-muted-foreground">{t("documentsHint")}</p>
                )}
              </fieldset>
            ) : null}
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
