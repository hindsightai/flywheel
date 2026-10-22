"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { InstanceExperimentalSettings } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { isApiError } from "@/lib/api/client";
import { useBackups, useCloudStacks, useExperimentalSettings, useGeneralSettings, useLifecycle, usePatchExperimentalSettings, usePatchGeneralSettings, useSetDrain, useTakeBackup } from "@/lib/api/instance-settings";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Field } from "@/components/field";
import { CardSkeleton } from "@/components/page-skeleton";

const FLAGS: readonly (keyof InstanceExperimentalSettings)[] = [
  "enableAgentChat",
  "enableBoardChat",
  "enableStatusCards",
  "enableDecisions",
  "enableRoutines",
  "enablePipelines",
  "enableSkills",
  "enablePlugins",
];

/** Everything about the instance rather than a company: how it runs, what is in flight, and its backups. */
export function InstanceSettingsPage() {
  const t = useTranslations("instance");
  const general = useGeneralSettings();
  // Only an administrator may read the general settings, so this is where a non-admin is turned away — once,
  // with a sentence, rather than on each of the four panels below.
  if (general.error) {
    return (
      <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        {isApiError(general.error, "missing_capability") || isApiError(general.error, "forbidden") ? (
          <EmptyState icon={Database} title={t("adminOnly")} description={t("adminOnlyHint")} />
        ) : (
          <ErrorState error={general.error} onRetry={() => void general.refetch()} />
        )}
      </PageContainer>
    );
  }
  return (
    <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/instance/plugins">{t("plugins")}</Link>
          </Button>
        }
      />
      <GeneralPanel />
      <LifecyclePanel />
      <ExperimentalPanel />
      <BackupsPanel />
      <StacksPanel />
    </PageContainer>
  );
}

function GeneralPanel() {
  const t = useTranslations("instance");
  const general = useGeneralSettings();
  const patch = usePatchGeneralSettings();
  if (general.isPending) return <CardSkeleton />;
  if (general.error) return null;
  const settings = general.data;
  return (
    <Card>
      <CardContent className="flex flex-col gap-5 p-[21px]">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("general")}</h2>
        <label className="flex items-start justify-between gap-4">
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-medium text-foreground">{t("censorUsernames")}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{t("censorUsernamesHint")}</span>
          </span>
          <Switch checked={settings.censorUsernameInLogs} onCheckedChange={(value) => patch.mutate({ censorUsernameInLogs: value })} aria-label={t("censorUsernames")} />
        </label>
        <Field id="backup-retention" label={t("backupRetention")} hint={t("backupRetentionHint")}>
          <Input
            id="backup-retention"
            type="number"
            min={0}
            max={365}
            defaultValue={settings.backupRetention}
            onBlur={(e) => {
              const value = Number(e.target.value);
              if (Number.isInteger(value) && value >= 0 && value <= 365 && value !== settings.backupRetention) patch.mutate({ backupRetention: value });
            }}
          />
        </Field>
        <Field id="execution-mode" label={t("executionMode")} hint={t("executionModeHint")}>
          <Select value={settings.executionMode} onValueChange={(value) => patch.mutate({ executionMode: value as "any" | "sandboxed" })}>
            <SelectTrigger id="execution-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">{t("executionAny")}</SelectItem>
              <SelectItem value="sandboxed">{t("executionSandboxed")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </CardContent>
    </Card>
  );
}

/**
 * What is in flight, and the one control that stops more arriving.
 *
 * The sentence matters more than the switch: an operator about to restart the box wants to know whether
 * anything would be lost, and "3 runs, 2 wakes queued" answers that where a green dot does not.
 */
function LifecyclePanel() {
  const t = useTranslations("instance");
  const lifecycle = useLifecycle();
  const setDrain = useSetDrain();
  const [reason, setReason] = useState("");
  if (lifecycle.isPending || lifecycle.error) return null;
  const state = lifecycle.data;
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("lifecycle")}</h2>
        <p className="text-[13px] leading-[19px] text-foreground">
          {state.quiet ? t("quiet") : t("busy", { runs: state.runningRuns, wakes: state.queuedWakes })}
        </p>
        {state.drain.draining ? (
          <div className="flex items-center justify-between gap-4 rounded-[12px] border border-warning/40 bg-warning/10 p-3">
            <span className="flex flex-col gap-0.5">
              <span className="text-[13px] font-medium text-foreground">{t("draining")}</span>
              <span className="text-[12px] text-muted-foreground">{state.drain.reason || t("noReason")}</span>
            </span>
            <Button variant="outline" size="sm" disabled={setDrain.isPending} onClick={() => setDrain.mutate({ draining: false }, { onSuccess: () => toast.success(t("drainStopped")) })}>
              {t("stopDrain")}
            </Button>
          </div>
        ) : (
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Field id="drain-reason" label={t("drainReason")} hint={t("drainHint")}>
                <Input id="drain-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={t("drainPlaceholder")} />
              </Field>
            </div>
            <Button variant="outline" disabled={setDrain.isPending} onClick={() => setDrain.mutate({ draining: true, reason }, { onSuccess: () => toast.success(t("drainStarted")) })}>
              {t("startDrain")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ExperimentalPanel() {
  const t = useTranslations("instance");
  const experimental = useExperimentalSettings();
  const patch = usePatchExperimentalSettings();
  if (experimental.isPending || experimental.error) return null;
  const settings = experimental.data;
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <div className="flex flex-col gap-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("experimental")}</h2>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("experimentalHint")}</p>
        </div>
        {FLAGS.map((flag) => (
          <label key={flag} className="flex items-center justify-between gap-4">
            <span className="text-[13px] text-foreground">{t(`flag.${flag}`)}</span>
            <Switch checked={settings[flag]} onCheckedChange={(value) => patch.mutate({ [flag]: value })} aria-label={t(`flag.${flag}`)} />
          </label>
        ))}
      </CardContent>
    </Card>
  );
}

function BackupsPanel() {
  const t = useTranslations("instance");
  const backups = useBackups();
  const take = useTakeBackup();
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("backups")}</h2>
        <Button variant="outline" size="sm" disabled={take.isPending} onClick={() => take.mutate(undefined, { onSuccess: (backup) => toast[backup.status === "failed" ? "warning" : "success"](t(`backup.${backup.status}`)) })}>
          {take.isPending ? t("backingUp") : t("takeBackup")}
        </Button>
      </div>
      {backups.isPending || backups.error ? null : backups.data.items.length === 0 ? (
        <EmptyState icon={Database} title={t("noBackups")} description={t("noBackupsHint")} />
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {backups.data.items.map((backup) => (
              <div key={backup.id} className="flex items-center gap-3 px-[21px] py-3">
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground">{backup.path}</span>
                {backup.sizeBytes !== null ? <span className="text-[12px] tabular-nums text-muted-foreground">{Math.round(backup.sizeBytes / 1024)} KB</span> : null}
                <Badge variant={backup.status === "succeeded" ? "success" : backup.status === "failed" ? "destructive" : "neutral"}>{t(`backup.${backup.status}`)}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}

/** Empty on a local install, and saying so is the point: an absent panel reads as a missing feature. */
function StacksPanel() {
  const t = useTranslations("instance");
  const stacks = useCloudStacks();
  if (stacks.isPending || stacks.error) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("stacks")}</h2>
      {stacks.data.items.length === 0 ? (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("noStacks")}</p>
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {stacks.data.items.map((stack) => (
              <div key={stack.id} className="flex items-center gap-3 px-[21px] py-3">
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{stack.name}</span>
                <span className="text-[12px] text-muted-foreground">{stack.region}</span>
                <Badge variant={stack.status === "available" ? "success" : "neutral"}>{stack.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
