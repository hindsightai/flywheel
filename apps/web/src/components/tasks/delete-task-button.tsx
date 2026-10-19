"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useDeleteTask } from "@/lib/api/tasks";

/** Spec §5: deleting a task cascades comments, activity, relations, and documents, so it is always behind a confirm. */
export function DeleteTaskButton({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const router = useRouter();
  const remove = useDeleteTask(companyId, task.id, task.identifier);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={remove.isPending}>
          <Trash2 />
          {t("delete")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("deleteHeading", { identifier: task.identifier })}</AlertDialogTitle>
          <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  toast.success(t("deleted", { identifier: task.identifier }));
                  router.push(`/c/${slug}/tasks`);
                },
              })
            }
          >
            {t("confirmDelete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
