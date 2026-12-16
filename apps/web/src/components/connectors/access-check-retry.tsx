"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RequestThreadMutationResult, type AccessRequest } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useTranslations } from "next-intl";
import { apiFetch } from "@/lib/api/client";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/api/me";

export function AccessCheckRetry({ companyId, request }: { companyId: string; request: AccessRequest }) {
  const text = useTranslations("mailbox");
  const message = useApiErrorMessage();
  const cache = useQueryClient();
  const canAnswer = useCan(companyId, "decisions:answer");
  const [deliveryKey] = useState(() => crypto.randomUUID());
  const retry = useMutation({
    mutationFn: () => apiFetch(`/companies/${companyId}/mailbox/conversations/${request.requestThreadId}/reply`, {
      method: "POST", body: { deliveryKey, expectedAttemptId: request.expectedAttemptId, body: text("retryAccessReply") },
      schema: RequestThreadMutationResult,
    }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["company", companyId] }),
  });
  return <div className="grid justify-items-start gap-2">
    <p className="text-sm">{text("accessCheckFailed")}</p>
    {canAnswer && <Button size="sm" disabled={!request.requestThreadId || !request.expectedAttemptId || retry.isPending || retry.isSuccess}
      onClick={() => retry.mutate()}>{text("retryAccessCheck")}</Button>}
    {retry.error && <p role="alert">{message(retry.error)}</p>}
  </div>;
}
