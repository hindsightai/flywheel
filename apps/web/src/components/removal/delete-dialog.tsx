"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { RemovalPreview } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useDeleteRemoval, useRemovalPreview, type RemovalKind } from "@/lib/api/removal";
import { useCompany } from "@/components/company-context";
import { Field, fieldControlProps } from "@/components/field";

/** The counts the dialog names when they are more than zero, in the order the person reads them. */
const COUNTED = ["agents", "openTasks", "routines", "measures", "rules", "documents"] as const;

/**
 * The delete of one business function or one team.
 *
 * The dialog reads the counts first and names each one that is more than zero. It always says how many memory
 * documents go, and what stays. The person types the name to turn on the button. A failed delete shows the
 * server's sentence and the dialog stays open, so the person can press Delete again. On success the page goes to
 * `next`.
 */
export function DeleteDialog({ kind, id, name, next, open, onOpenChange }: { kind: RemovalKind; id: string; name: string; next: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const company = useCompany();
  const t = useTranslations("removal");
  const router = useRouter();
  const errorMessage = useApiErrorMessage();
  const preview = useRemovalPreview(company.id, kind, id, { enabled: open });
  const remove = useDeleteRemoval(company.id, kind);
  const [typed, setTyped] = useState("");
  const target = preview.data?.name ?? name;
  const canDelete = preview.isSuccess && typed.trim() === target && !remove.isPending;

  const close = (nextOpen: boolean) => {
    if (!nextOpen) {
      setTyped("");
      remove.reset();
    }
    onOpenChange(nextOpen);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canDelete) return;
    remove.mutate(id, {
      onSuccess: () => {
        toast.success(t("deleted", { name: target }));
        onOpenChange(false);
        router.push(next);
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent data-testid="delete-dialog">
        <DialogHeader>
          <DialogTitle>{t("title", { name: target })}</DialogTitle>
          <DialogDescription>{t(kind === "function" ? "functionLead" : "teamLead")}</DialogDescription>
        </DialogHeader>
        {preview.isPending ? <p className="text-[13px] text-muted-foreground">{t("counting")}</p> : null}
        {preview.error ? (
          <p role="alert" className="text-[13px] text-danger-text">
            {errorMessage(preview.error)}
          </p>
        ) : null}
        {preview.data ? <Counts kind={kind} preview={preview.data} /> : null}
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <Field id="delete-name" label={t("typeName", { name: target })}>
            <Input id="delete-name" {...fieldControlProps("delete-name", {})} autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />
          </Field>
          {remove.error ? (
            <p role="alert" className="text-[13px] text-danger-text">
              {errorMessage(remove.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!canDelete}>
              {remove.isPending ? t("deleting") : t("confirm", { name: target })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One sentence for each count above zero, then the memory, the tools and what stays. */
function Counts({ kind, preview }: { kind: RemovalKind; preview: RemovalPreview }) {
  const t = useTranslations("removal");
  const counted = COUNTED.filter((key) => preview[key] > 0);
  return (
    <div className="flex flex-col gap-3 text-[13px]" data-testid="delete-counts">
      <ul className="flex list-disc flex-col gap-1 pl-5 text-foreground">
        {counted.map((key) => (
          <li key={key}>{t(`goes.${key}`, { count: preview[key] })}</li>
        ))}
        <li>{t(kind === "function" ? "goes.memoryFunction" : "goes.memoryTeam", { count: preview.memoryDocuments })}</li>
        {preview.toolsToOrganization.length > 0 ? <li>{t("goes.tools", { count: preview.toolsToOrganization.length, tools: preview.toolsToOrganization.join(", ") })}</li> : null}
      </ul>
      <p className="text-muted-foreground">{t("stays", { count: preview.closedTasks })}</p>
    </div>
  );
}
