"use client";

import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";

/** Spec §10: a design-system error surface. Flat card, danger icon badge, the real reason, and a way forward. */
export function ErrorState({ error, onRetry, action, title }: { error: unknown; onRetry?: (() => void) | undefined; action?: React.ReactNode; title?: string | undefined }) {
  const t = useTranslations("errors");
  const message = useApiErrorMessage();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-[12px] bg-danger/10 text-danger-text">
        <TriangleAlert className="size-[18px]" />
      </span>
      <div className="text-[16px] font-semibold tracking-tight">{title ?? t("title")}</div>
      <p className="max-w-md text-[13px] leading-[19px] text-muted-foreground">{message(error)}</p>
      <div className="flex items-center gap-2">
        {onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {t("retry")}
          </Button>
        ) : null}
        {action}
      </div>
    </div>
  );
}
