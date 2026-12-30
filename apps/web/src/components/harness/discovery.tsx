"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { DetectedHarness } from "@hindsightai/shared";
import { Button } from "@hindsightai/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useRefreshHarness } from "@/lib/api/harnesses";
import { useCan } from "@/lib/api/me";
import { formatDateTime } from "@/lib/format";

export function ModelSource({ harness, multipleWorkers = false }: { harness: DetectedHarness; multipleWorkers?: boolean }) {
  const t = useTranslations("agents.harness");
  const check = harness.modelCheck;
  if (!check) return null;
  return <div role="status" className="text-sm text-muted-foreground">
    <p>{check.source === "builtin" ? t("builtin") : check.source === "cache"
      ? (check.succeededAt ? t("cachedAt", { when: formatDateTime(check.succeededAt) }) : t("cached"))
      : t("advertised", { harness: harness.label })}</p>
    {multipleWorkers && <p>{t("sharedChoices")}</p>}
    {!multipleWorkers && check.source === "cli" && !harness.models.length && check.succeededAt && <p>{t("noModels")}</p>}
    {check.error && <p>{t("modelFailure")} {check.error === t("modelFailure") ? null : check.error}</p>}
  </div>;
}

export function RefreshHarness({ harness, companyId, agentId, retry = false }: { harness: DetectedHarness; companyId: string; agentId?: string; retry?: boolean }) {
  const t = useTranslations("agents.harness");
  const canRefresh = useCan(companyId, "agents:configure");
  const refresh = useRefreshHarness(companyId);
  const message = useApiErrorMessage();
  if (!canRefresh) return null;
  const checking = refresh.isPending || harness.releaseCheck?.checking || harness.modelCheck?.checking;
  return <><Button type="button" variant="outline" size="sm" className="self-start" disabled={checking}
    onClick={() => refresh.mutate({ kind: harness.kind, ...(harness.runtimeId && { runtimeId: harness.runtimeId }), ...(agentId && { agentId }) })}>
    {t(checking ? "checking" : retry ? "retry" : "checkNow")}
  </Button>
    {refresh.error && refresh.variables?.runtimeId === harness.runtimeId && refresh.variables?.kind === harness.kind &&
      <p role="alert" className="text-sm text-danger-text">{message(refresh.error)}</p>}
  </>;
}

export function ReleaseStatus({ harness }: { harness: DetectedHarness }) {
  const t = useTranslations("agents.harness");
  const release = harness.releaseCheck;
  const id = useId();
  return <section aria-labelledby={id} className="flex flex-col gap-1 rounded-lg border border-border p-3 text-sm">
    <h3 id={id} className="font-medium">{harness.runtimeLabel ?? harness.runtimeId ?? harness.label}</h3>
    <p>{harness.version ? t("installedVersion", { version: harness.version }) : t("versionUnknown")}</p>
    {release?.installedImageVersion && <p>{t("installedImage", { version: release.installedImageVersion })}</p>}
    {release?.error ? <p>{t("releaseFailure")} {release.error === t("releaseFailure") ? null : release.error}</p> : release && <p className={release.state === "available" ? "font-medium" : undefined}>{t(release.state)}</p>}
    {release?.availableVersion && <p>{t("availableVersion", { version: release.availableVersion })}</p>}
    {release?.imageVersion && <p>{t("targetImage", { version: release.imageVersion })}</p>}
    {release && <p className="text-muted-foreground">{t("releaseSource", { source: release.source })}</p>}
    {release?.succeededAt && <p className="text-muted-foreground">{t("releaseChecked", { when: formatDateTime(release.succeededAt) })}</p>}
    {release?.instructions && <details>
      <summary className="cursor-pointer text-primary">{t("viewInstructions")}</summary>
      <p className="whitespace-pre-wrap break-words">
        {release.instructions.split(/(https:\/\/[^\s]+)/).map((part, index) => part.startsWith("https://")
          ? <a key={index} className="break-all underline" href={part} target="_blank" rel="noreferrer">{part}</a> : part)}
      </p>
    </details>}
  </section>;
}
