"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hindsight-os/ui";
import { usePatchTask } from "@/lib/api/tasks";
import type { AttachableDocuments } from "@/lib/attachable-documents";
import { DocumentChoice } from "@/components/documents/document-choice";

/**
 * The person checks the documents that the task has as attached. The list has the documents of `attachable`, and
 * each attached document of another owner. Save sends the whole list, in the order of the checks.
 */
export function AttachedDocumentsDialog({
  open,
  onOpenChange,
  companyId,
  task,
  attachable,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  task: TaskDetail;
  attachable: AttachableDocuments;
}) {
  const t = useTranslations("task");
  const patch = usePatchTask(companyId, task.id);
  // The ids the person checked. Null until the person changes a box.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const close = (next: boolean) => {
    if (!next) setChosen(null);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("attached.heading")}</DialogTitle>
          <DialogDescription>{t("attached.description")}</DialogDescription>
        </DialogHeader>
        {attachable.ready ? (
          <DocumentChoice companyId={companyId} pipelineId={attachable.pipelineId} others={task.attachedDocuments} chosen={chosen ?? task.attachedDocuments.map((doc) => doc.id)} onChange={setChosen} name="attached" />
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={chosen === null || patch.isPending}
            onClick={() =>
              chosen === null
                ? undefined
                : patch.mutate(
                    { documentIds: chosen },
                    {
                      onSuccess: () => {
                        toast.success(t("attached.saved"));
                        close(false);
                      },
                    },
                  )
            }
          >
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
