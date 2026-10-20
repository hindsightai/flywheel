"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Environment, EnvironmentCapabilities, EnvironmentProbeResult } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { useDeleteEnvironment, useEnvironmentDeleteImpact, useProbeEnvironment, useUpdateEnvironment } from "@/lib/api/environments";
import { useErrorToast } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/format";
import { declaredFields } from "@/components/environments/environment-create-dialog";
import { EnvironmentLeasesTable } from "@/components/environments/environment-leases-table";
import { EnvironmentProbePanel } from "@/components/environments/environment-probe-panel";

/**
 * Everything there is to say about one place: how it is configured, whether it answers, and what it is holding.
 *
 * The configuration is read-only here and a credential is its **vault key** in a badge, because that is all the
 * API can return — there is no endpoint anywhere that could hand back the value behind one, so there is nothing
 * for a reveal to reveal.
 */
export function EnvironmentDetail({ companyId, environment, capabilities }: { companyId: string; environment: Environment; capabilities: EnvironmentCapabilities | undefined }) {
  const t = useTranslations("environments");
  const td = useTranslations("environments.detail");
  const tx = useTranslations("environments.delete");
  const toastError = useErrorToast();
  const probe = useProbeEnvironment(companyId);
  const update = useUpdateEnvironment(companyId);
  const remove = useDeleteEnvironment(companyId);
  const [confirming, setConfirming] = useState(false);
  const [answer, setAnswer] = useState<EnvironmentProbeResult | null>(null);
  const impact = useEnvironmentDeleteImpact(companyId, environment.id, confirming);

  const declared = declaredFields(environment.driver, environment.provider, capabilities);
  // A provider this server no longer registers declares nothing, and the stored keys are then the only honest
  // thing to show — better than an empty panel that reads as "there was nothing here".
  const fields =
    declared.length > 0 ? declared : Object.keys(environment.config).map((key) => ({ key, label: key, kind: "text" as const, required: false }));
  // The newest thing known: this sitting's probe if there was one, else whatever the row remembers.
  const shown = answer ?? environment.lastProbe;

  const runProbe = () => {
    setAnswer(null);
    probe.mutate(environment.id, { onSuccess: (result) => setAnswer(result), onError: (err) => toastError(err) });
  };

  return (
    <section className="flex min-w-0 flex-col gap-5 rounded-[16px] border border-border bg-card p-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight">{environment.name}</h2>
        {environment.description ? <p className="text-[13px] leading-[19px] text-muted-foreground">{environment.description}</p> : null}
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={probe.isPending} onClick={runProbe}>
            {probe.isPending ? t("probe.testing") : t("probe.action")}
          </Button>
          {environment.lastProbe ? (
            <span className="text-[12px] text-muted-foreground">{t("probe.at", { when: formatDateTime(environment.lastProbe.at) })}</span>
          ) : (
            <span className="text-[12px] text-muted-foreground">{t("probe.never")}</span>
          )}
        </div>
        {shown ? <EnvironmentProbePanel result={shown} environmentName={environment.name} /> : null}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{td("configuration")}</h3>
        {fields.length === 0 ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">{environment.driver === "local" ? td("noConfiguration") : td("nothingStored")}</p>
        ) : (
          <dl className="flex flex-col gap-2">
            {fields.map((field) => {
              const value = environment.config[field.key];
              return (
                <div key={field.key} className="flex flex-wrap items-baseline gap-2">
                  <dt className="text-[12px] text-muted-foreground">{field.label}</dt>
                  <dd className="min-w-0 break-words text-[13px]">{renderValue(value, td("unset"))}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("leases.heading")}</h3>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("leases.hint")}</p>
        <EnvironmentLeasesTable companyId={companyId} environmentId={environment.id} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {environment.isDefault ? null : (
          <Button
            variant="outline"
            size="sm"
            disabled={update.isPending}
            onClick={() =>
              update.mutate(
                { id: environment.id, patch: { isDefault: true } },
                { onSuccess: () => toast.success(td("madeDefault", { name: environment.name })), onError: (err) => toastError(err) },
              )
            }
          >
            {td("makeDefault")}
          </Button>
        )}
        {/* The company default cannot be deleted; the server says so with a 409 and there is no button to find out. */}
        {environment.isDefault ? null : (
          <>
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              {td("delete")}
            </Button>
            <AlertDialog open={confirming} onOpenChange={setConfirming}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{tx("heading", { name: environment.name })}</AlertDialogTitle>
                  <AlertDialogDescription>{tx("description")}</AlertDialogDescription>
                </AlertDialogHeader>
                {/* What it would take with it, as names and a number, before the question is asked. */}
                <div className="flex flex-col gap-2 text-[13px] leading-[19px]">
                  <p>{impact.data && impact.data.agents.length > 0 ? tx("agents", { names: impact.data.agents.map((agent) => agent.name).join(", ") }) : tx("noAgents")}</p>
                  {impact.data && impact.data.activeLeases > 0 ? (
                    <>
                      <p>{t("openLeases", { count: impact.data.activeLeases })}</p>
                      <p className="text-muted-foreground">{tx("leasesHint")}</p>
                    </>
                  ) : null}
                </div>
                <AlertDialogFooter>
                  <AlertDialogCancel>{tx("cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    className={buttonVariants({ variant: "destructive" })}
                    onClick={() => remove.mutate(environment.id, { onSuccess: () => toast.success(tx("deleted", { name: environment.name })), onError: (err) => toastError(err) })}
                  >
                    {tx("confirm")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </div>
    </section>
  );
}

function renderValue(value: unknown, unset: string) {
  if (value === undefined || value === "") return <span className="text-muted-foreground">{unset}</span>;
  if (typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { secretKey?: unknown }).secretKey === "string") {
    return <Badge variant="neutral">{(value as { secretKey: string }).secretKey}</Badge>;
  }
  if (Array.isArray(value)) return <span className="font-mono text-[12px]">{value.join(", ")}</span>;
  return <span className="font-mono text-[12px]">{String(value)}</span>;
}
