"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Textarea } from "@hindsight-os/ui";
import { useHireAgent } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { Field, fieldControlProps } from "@/components/field";
import { ManagerSelect } from "@/components/manager-select";

/** Spec §8 Hire agent dialog: name, title, charter, manager. */
export function HireAgentDialog({ open, onOpenChange, companyId, candidates }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; candidates: Agent[] }) {
  const t = useTranslations("agents.hireDialog");
  const hire = useHireAgent(companyId);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [charter, setCharter] = useState("");
  const [managerId, setManagerId] = useState<string | null>(null);
  const errors = fieldErrors(hire.error);
  const canSubmit = name.trim().length > 0 && title.trim().length > 0 && !hire.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setTitle("");
      setCharter("");
      setManagerId(null);
      hire.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    hire.mutate(
      { name: name.trim(), title: title.trim(), charter, reportsToAgentId: managerId },
      {
        onSuccess: (hired) => {
          toast.success(t("hired", { name: hired.name }));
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
          <Field id="hire-name" label={t("name")} error={errors.name}>
            <Input id="hire-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={120} {...fieldControlProps("hire-name", { error: errors.name })} />
          </Field>
          <Field id="hire-title" label={t("title")} error={errors.title}>
            <Input id="hire-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} {...fieldControlProps("hire-title", { error: errors.title })} />
          </Field>
          <Field id="hire-manager" label={t("manager")} error={errors.reportsToAgentId}>
            <ManagerSelect id="hire-manager" value={managerId} onChange={setManagerId} candidates={candidates} {...fieldControlProps("hire-manager", { error: errors.reportsToAgentId })} />
          </Field>
          <Field id="hire-charter" label={t("charter")} hint={t("charterHint")} error={errors.charter}>
            <Textarea id="hire-charter" value={charter} onChange={(e) => setCharter(e.target.value)} rows={5} className="font-mono text-[12px]" {...fieldControlProps("hire-charter", { error: errors.charter, hint: t("charterHint") })} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {hire.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
