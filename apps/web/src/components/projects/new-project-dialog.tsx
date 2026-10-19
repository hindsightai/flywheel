"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { deriveTaskKey, slugify, TaskKey, type Actor, type Company } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useCreateProject } from "@/lib/api/projects";
import { ActorSelect } from "@/components/actor-select";
import { Field, fieldControlProps } from "@/components/field";

const NONE = "none";

/** Spec §5: the key is 2–6 uppercase letters, unique, immutable, and must differ from the company task key. Derived like the company key (letters of the slug) and overridable. */
export function NewProjectDialog({ open, onOpenChange, company }: { open: boolean; onOpenChange: (open: boolean) => void; company: Company }) {
  const t = useTranslations("projects.newDialog");
  const tp = useTranslations("projects");
  const create = useCreateProject(company.id);
  const agents = useAgents(company.id);
  const me = useMe();
  const goals = useGoals(company.id);
  const [name, setName] = useState("");
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [goalId, setGoalId] = useState<string | null>(null);
  const [lead, setLead] = useState<Actor | null>(null);

  const key = keyDraft ?? deriveTaskKey(slugify(name));
  const keyValid = TaskKey.safeParse(key).success;
  const keyClash = key === company.taskKey;
  const canSubmit = name.trim().length > 0 && keyValid && !keyClash && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") && create.error.details?.field === "key" ? create.error.message : undefined;
  const keyError = serverFields.key ?? conflict ?? (keyClash ? t("keyEqualsCompany", { companyKey: company.taskKey }) : key && !keyValid ? t("keyInvalid") : undefined);
  const keyHint = t("keyHint", { companyKey: company.taskKey });

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setKeyDraft(null);
      setSummary("");
      setGoalId(null);
      setLead(null);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { key, name: name.trim(), summary, goalId, lead },
      {
        onSuccess: (created) => {
          toast.success(t("created", { name: created.name }));
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="project-name" label={t("name")} error={serverFields.name}>
            <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={120} {...fieldControlProps("project-name", { error: serverFields.name })} />
          </Field>
          <Field id="project-key" label={t("key")} hint={keyHint} error={keyError}>
            <Input
              id="project-key"
              value={key}
              onChange={(event) => {
                if (create.isError) create.reset();
                setKeyDraft(event.target.value.toUpperCase());
              }}
              className="font-mono uppercase"
              maxLength={6}
              {...fieldControlProps("project-key", { error: keyError, hint: keyHint })}
            />
          </Field>
          <Field id="project-summary" label={t("summary")} error={serverFields.summary}>
            <Textarea id="project-summary" value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} {...fieldControlProps("project-summary", { error: serverFields.summary })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="project-goal" label={t("goal")} error={serverFields.goalId}>
              <Select value={goalId ?? NONE} onValueChange={(value) => setGoalId(value === NONE ? null : value)}>
                <SelectTrigger id="project-goal" {...fieldControlProps("project-goal", { error: serverFields.goalId })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tp("noGoal")}</SelectItem>
                  {(goals.data ?? []).map((goal) => (
                    <SelectItem key={goal.id} value={goal.id}>
                      {goal.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="project-lead" label={t("lead")} error={serverFields.lead}>
              <ActorSelect id="project-lead" value={lead} onChange={setLead} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tp("noLead")} {...fieldControlProps("project-lead", { error: serverFields.lead })} />
            </Field>
          </div>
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
