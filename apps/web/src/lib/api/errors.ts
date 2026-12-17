"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isApiError } from "./client";

/** Spec §10: the server's message for server errors; catalog copy for the two client-side codes and for a memory-service outage, whose server message names internals. */
export function useApiErrorMessage() {
  const t = useTranslations("errors");
  return useCallback(
    (err: unknown): string => {
      if (isApiError(err)) {
        if (err.code === "network") return t("network");
        if (err.code === "unexpected_response") return t("unexpectedResponse");
        if (err.code === "hindsight_unavailable") return t("memoryUnavailable");
        return err.message;
      }
      return err instanceof Error && err.message ? err.message : t("unknown");
    },
    [t],
  );
}

/** Every mutation hook passes this as onError; pages add nothing. */
export function useErrorToast() {
  const message = useApiErrorMessage();
  return useCallback(
    (err: unknown, description?: string) => {
      toast.error(message(err), description ? { description } : undefined);
    },
    [message],
  );
}
