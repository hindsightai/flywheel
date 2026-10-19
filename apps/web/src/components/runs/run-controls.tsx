"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Run } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useCancelRun, useRetryRun } from "@/lib/api/runs";

/** Cancel while the run is live or waiting to retry; Retry now once it failed. The task page's one gradient button stays the composer's. */
export function RunControls({ run, companyId }: { run: Run; companyId: string }) {
  const t = useTranslations("runs");
  const cancel = useCancelRun(companyId);
  const retry = useRetryRun(companyId);
  const cancellable = run.status === "queued" || run.status === "running" || run.status === "scheduled_retry";
  const retryable = run.status === "failed" || run.status === "scheduled_retry";
  return (
    <span className="inline-flex items-center gap-1">
      {cancellable ? (
        <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(run.id, { onSuccess: () => toast.success(t("cancelled_toast")) })}>
          {t("cancel")}
        </Button>
      ) : null}
      {retryable ? (
        <Button variant="outline" size="sm" disabled={retry.isPending} onClick={() => retry.mutate(run.id, { onSuccess: () => toast.success(t("retried")) })}>
          {t("retryNow")}
        </Button>
      ) : null}
    </span>
  );
}
