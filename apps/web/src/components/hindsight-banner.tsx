"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AnnouncementBanner } from "@hindsight-os/ui";
import { isApiError } from "@/lib/api/client";
import { useCompanyBySlug } from "@/lib/api/companies";
import { useHealth, useRuntimeHealth } from "@/lib/api/health";
import { queryKeys } from "@/lib/api/keys";

/**
 * Spec §7: a dismissible banner when the memory service (Hindsight) is unreachable, from the 30-second health poll.
 * The copy names the consequence for the user and omits the technical reason; the reason still keys the dismissal,
 * so a new outage (or the API itself going away) shows again. An API outage is keyed on "api" alone: the stale
 * reason still in the query cache must not split it into two banners.
 */
export function HindsightBanner({ slug }: { slug?: string | undefined } = {}) {
  const t = useTranslations("health");
  const { data, error, errorUpdatedAt } = useHealth();
  // Part E, Task E2: the runtime problem is the organization's own, so it shows only inside the organization.
  const company = useCompanyBySlug(slug ?? "", { enabled: Boolean(slug) });
  const runtime = useRuntimeHealth(slug ? company.data?.id : undefined).data;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const apiWasDown = useRef(false);

  // Part E, Task E2: a fault in the agents' own runtime is the server's problem, so it shows here and not as a card.
  const kind = error ? "api" : data && !data.hindsight.ok ? "memory" : runtime && !runtime.ok ? "runtime" : null;
  const reason = data && !data.hindsight.ok ? data.hindsight.error : "";
  const shellUnavailable = runtime?.problem === "shell_unavailable";
  const key = kind === "runtime" ? `runtime:${runtime?.problem}` : kind === "api" ? kind : kind ? `memory:${reason}` : null;

  useEffect(() => {
    if (key === null) setDismissed(null);
  }, [key]);

  // The queries that failed while the server was gone stay failed until something asks again. When the server
  // answers again, every query on the page asks again, so the page fills in without a reload.
  useEffect(() => {
    if (kind === "api") apiWasDown.current = true;
    else if (apiWasDown.current && data) {
      apiWasDown.current = false;
      void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.health[0] });
    }
  }, [kind, data, queryClient]);

  if (key === null) return <span hidden data-testid="hindsight-banner-ok" />;
  if (dismissed === key) return null;
  let apiHint = t("apiDownHint");
  if (isApiError(error)) {
    if (error.details?.timedOut) apiHint = t("apiTimeout");
    else if (error.status === 401 || error.status === 403) apiHint = t("apiAccess", { status: error.status });
    else if (error.status >= 400) apiHint = t("apiHttp", { status: error.status });
    else if (error.code === "unexpected_response") apiHint = t("apiInvalid");
  }
  if (kind === "api") {
    const protocol = isApiError(error) ? error.details?.protocol : undefined;
    const at = new Date(errorUpdatedAt).toISOString().slice(11, 19);
    apiHint += " " + t("apiChecked", { at });
    if (typeof protocol === "string") apiHint += " (" + protocol + ")";
  }
  return (
    <AnnouncementBanner
      tone="warning"
      title={kind === "api" ? t("apiCheckFailed") : kind === "runtime" ? t(shellUnavailable ? "shellUnavailable" : "runtimeDown") : t("memoryDown")}
      description={kind === "api" ? apiHint : kind === "runtime" ? t(shellUnavailable ? "shellUnavailableHint" : "runtimeDownHint") : t("memoryDownHint")}
      onDismiss={() => setDismissed(key)}
    />
  );
}
