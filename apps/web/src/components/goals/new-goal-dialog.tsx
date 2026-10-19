"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { SLUG_MAX_LENGTH, Slug, slugify, type Actor } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateGoal, useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { ActorSelect } from "@/components/actor-select";
import { Field, fieldControlProps } from "@/components/field";

const NONE = "none";

/** Spec §5: the slug is derived from the title and immutable (it names documents and the `goal:` memory tag). */
export function NewGoalDialog({ open, onOpenChange, companyId }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string }) {
  const t = useTranslations("goals.newDialog");
  const tg = useTranslations("goals.page");
  const create = useCreateGoal(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const [title, setTitle] = useState("");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [parentGoalId, setParentGoalId] = useState<string | null>(null);
  const [owner, setOwner] = useState<Actor | null>(null);
  const [targetDate, setTargetDate] = useState("");

  const slug = slugDraft ?? slugify(title);
  const slugValid = Slug.safeParse(slug).success;
  const canSubmit = title.trim().length > 0 && slugValid && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") && create.error.details?.field === "slug" ? create.error.message : undefined;
  const slugError = serverFields.slug ?? conflict ?? (slug && !slugValid ? t("slugInvalid") : undefined);

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setSlugDraft(null);
      setDescription("");
      setParentGoalId(null);
      setOwner(null);
      setTargetDate("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { title: title.trim(), slug, description, parentGoalId, owner, targetDate: targetDate || null },
      {
        onSuccess: (created) => {
          toast.success(t("created", { title: created.title }));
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
          <Field id="goal-title" label={t("title")} error={serverFields.title}>
            <Input id="goal-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} {...fieldControlProps("goal-title", { error: serverFields.title })} />
          </Field>
          <Field id="goal-slug" label={t("slug")} error={slugError}>
            <Input
              id="goal-slug"
              value={slug}
              onChange={(event) => {
                if (create.isError) create.reset();
                setSlugDraft(event.target.value);
              }}
              className="font-mono"
              maxLength={SLUG_MAX_LENGTH}
              {...fieldControlProps("goal-slug", { error: slugError })}
            />
          </Field>
          <Field id="goal-description" label={t("descriptionField")} error={serverFields.description}>
            <Textarea id="goal-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} {...fieldControlProps("goal-description", { error: serverFields.description })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="goal-parent" label={t("parent")} error={serverFields.parentGoalId}>
              <Select value={parentGoalId ?? NONE} onValueChange={(value) => setParentGoalId(value === NONE ? null : value)}>
                <SelectTrigger id="goal-parent" {...fieldControlProps("goal-parent", { error: serverFields.parentGoalId })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("noParent")}</SelectItem>
                  {(goals.data ?? []).map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="goal-owner" label={t("owner")} error={serverFields.owner}>
              <ActorSelect id="goal-owner" value={owner} onChange={setOwner} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tg("noOwner")} {...fieldControlProps("goal-owner", { error: serverFields.owner })} />
            </Field>
            <Field id="goal-target" label={t("targetDate")} error={serverFields.targetDate}>
              <Input id="goal-target" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} {...fieldControlProps("goal-target", { error: serverFields.targetDate })} />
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
