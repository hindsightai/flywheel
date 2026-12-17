"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { WorkMemorySettings, type BusinessFunction, type WorkMemoryPolicy } from "@hindsightai/shared";
import { Button } from "@hindsightai/ui";
import { useMe } from "@/lib/api/me";
import { apiFetch } from "@/lib/api/client";
import { WorkMemoryPreset } from "./work-memory-preset";
import { ErrorState } from "@/components/error-state";

const control = "rounded-md border border-input bg-background px-2 py-1.5 text-sm";
type WorkType = BusinessFunction["deliverableTypes"][number];
type Mapping = WorkMemoryPolicy["terminals"][number];

function TypeSettings({ companyId, slug, functionId, type }: { companyId: string; slug: string; functionId: string; type: WorkType }) {
  const t = useTranslations("workMemory");
  const cache = useQueryClient();
  const canReconnect = useMe().data?.memberships.some(m => m.companyId === companyId && m.role === "owner");
  const path = `/companies/${companyId}/business-functions/${functionId}/work-memory/${type.id}`;
  const queryKey = ["company", companyId, "work-memory", functionId, type.id];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => apiFetch(path, { schema: WorkMemorySettings, signal }) });
  const [draft, setDraft] = useState<WorkMemoryPolicy | null>(null);
  const [recoveryMode, setRecoveryMode] = useState<"" | "same_bank" | "replacement">("");
  const reconnect = useMutation({
    mutationFn: (body: { mode: "same_bank" | "replacement"; confirmation: string }) =>
      apiFetch(path + "/reconnect", { method: "POST", schema: WorkMemorySettings, body }),
    onSuccess: (data) => {
      setRecoveryMode("");
      cache.setQueryData(queryKey, data);
      void cache.invalidateQueries({ queryKey: ["company", companyId, "work-memory"] });
    },
  });
  const save = useMutation({
    mutationFn: (policy: WorkMemoryPolicy) => apiFetch(path, { method: "PUT", schema: WorkMemorySettings, body: policy }),
    onSuccess: (data) => {
      cache.setQueryData(queryKey, data);
      setDraft(null);
    },
  });
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <p role="status">{t("loading")}</p>;
  const { policy, suggested, terminalStages, missingStageIds, coverage } = query.data;
  const change = query.data.connectionChange;
  const form = draft ?? policy;
  const patch = (next: Partial<WorkMemoryPolicy>) => setDraft({ ...form, ...next });
  const setMapping = (stageId: string, value: Mapping | null) =>
    patch({ terminals: [...form.terminals.filter((m) => m.stageId !== stageId), ...(value ? [value] : [])] });
  return (
    <fieldset disabled={save.isPending || reconnect.isPending} className="space-y-3 rounded-md border border-border p-4 text-sm">
      <legend className="px-1 font-medium">{type.label}</legend>
      <p className="text-muted-foreground">
        {t("coverage", { eligible: coverage.eligible, pending: coverage.pending })}
        {coverage.lastUpdatedAt && <> · {t("updated", { date: new Date(coverage.lastUpdatedAt).toLocaleString() })}</>}
      </p>
      {change && <section className="space-y-2">
        <p role="alert">{t("destinationChanged", { bank: change.bankId, host: change.origin ?? t("configuredService") })}</p>
        {canReconnect ? <>
          <label className="grid gap-1">{t("chooseConnection")}
            <select className={control} value={recoveryMode} onChange={e => setRecoveryMode(e.target.value as typeof recoveryMode)}>
              <option value="">{t("chooseDestination")}</option>
              <option value="same_bank">{t("sameBank")}</option>
              <option value="replacement">{t("replacementBank")}</option>
            </select>
          </label>
          {recoveryMode && <p>{t(recoveryMode === "same_bank" ? "sameBankHelp" : "replacementBankHelp")}</p>}
          <Button size="sm" disabled={!recoveryMode} onClick={() => recoveryMode && reconnect.mutate({ mode: recoveryMode, confirmation: change.confirmation })}>
            {t("confirmConnection")}
          </Button>
          {reconnect.isError && <p role="alert">{reconnect.error.message}</p>}
        </> : <p>{t("chooseConnection")}</p>}
      </section>}
      {query.data.formerBanks?.map(bank => <p role="status" key={bank.bankId}>
        {t("formerDeletions", { bank: bank.bankId, count: bank.pendingDeletions })}
      </p>)}
      {!!query.data.recentAccounts?.length && <details>
        <summary>{t("inspect")}</summary>
        <ul>{query.data.recentAccounts.map(account => <li key={account.workProductId} className="my-2">
          <a className="underline" href={`/c/${slug}/work/${account.workProductId}`}>{account.title || t("openWork")}</a>
          <p>{t("accountState", { quality: account.quality, review: account.review.replaceAll("_", " "), delivery: account.delivery })}</p>
          {account.desiredRevision !== null && <p>{t("accountRevisions", { remote: account.acknowledgedRevision ?? 0, local: account.desiredRevision })}</p>}
          {account.deliveryError && <p role="alert">{account.deliveryError}</p>}
          {account.reason && <p>{account.reason}</p>}
          {account.sourcePath && <a href={account.sourcePath}>{t("accountSource")}</a>}
        </li>)}</ul>
      </details>}
      {missingStageIds.length > 0 && <p role="alert">{t("missing")}</p>}
      <label className="flex flex-wrap items-center gap-2">
        {t("mode")}
        <select className={control} value={form.mode} onChange={(e) => patch({ mode: e.target.value as WorkMemoryPolicy["mode"] })}>
          <option value="disabled">{t("disabled")}</option>
          <option value="all">{t("all")}</option>
          <option value="exceptions">{t("exceptions")}</option>
        </select>
      </label>
      {suggested && (
        <Button variant="outline" size="sm" onClick={() => setDraft(suggested)}>
          {t("suggest")}
        </Button>
      )}
      {form.mode !== "disabled" && (
        <>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!form.captureStopped} onChange={(e) => patch({ captureStopped: e.target.checked })} />
            {t("stops")}
          </label>
          <label className="grid gap-1">
            {t("commitment")}
            <input
              className={control}
              value={form.commitmentDecisionKey ?? ""}
              onChange={(e) => patch({ commitmentDecisionKey: e.target.value || undefined })}
            />
          </label>
          {terminalStages.map((stage) => {
            const mapping = form.terminals.find((m) => m.stageId === stage.id);
            return (
              <div key={stage.id} className="space-y-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!!mapping}
                    onChange={(e) =>
                      setMapping(
                        stage.id,
                        e.target.checked ? { stageId: stage.id, outcome: stage.key, evidence: "approved_summary" } : null,
                      )
                    }
                  />
                  {t("whenStage", { stage: stage.name })}
                </label>
                {mapping && (
                  <div className="flex flex-wrap gap-3">
                    <label className="grid gap-1">
                      {t("outcome")}
                      <input
                        className={control}
                        value={mapping.outcome}
                        onChange={(e) => setMapping(stage.id, { ...mapping, outcome: e.target.value })}
                      />
                    </label>
                    <label className="grid gap-1">
                      {t("evidence")}
                      <select
                        className={control}
                        value={mapping.evidence}
                        onChange={(e) => setMapping(stage.id, { ...mapping, evidence: e.target.value as Mapping["evidence"] })}
                      >
                        <option value="approved_summary">{t("summary")}</option>
                        <option value="accepted_observation">{t("acceptedObservation")}</option>
                        {mapping.evidence === "public_youtube" && <option value="public_youtube">{t("youtube")}</option>}
                        <option value="bank_confirmation">{t("bank")}</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
      <WorkMemoryPreset
        type={type}
        stages={terminalStages}
        policy={form}
        commitmentKeys={[form.commitmentDecisionKey, suggested?.commitmentDecisionKey].filter((key): key is string => !!key)}
        onImport={setDraft}
      />
      <Button
        size="sm"
        disabled={!draft}
        onClick={() =>
          draft && save.mutate({ ...draft, terminals: draft.terminals.filter((m) => terminalStages.some((s) => s.id === m.stageId)) })
        }
      >
        {t("save")}
      </Button>
      {save.isError && <p role="alert">{save.error.message}</p>}
      {save.isSuccess && !draft && <p role="status">{t("saved")}</p>}
    </fieldset>
  );
}

export function WorkMemorySection({ companyId, slug, fn }: { companyId: string; slug: string; fn: BusinessFunction }) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("workMemory");
  return (
    <details className="rounded-md border border-border p-4" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{t("title")}</summary>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-muted-foreground">{fn.deliverableTypes.length ? t("help") : t("noTypes")}</p>
          {fn.deliverableTypes.map((type) => (
            <TypeSettings key={type.id} slug={slug} companyId={companyId} functionId={fn.id} type={type} />
          ))}
        </div>
      )}
    </details>
  );
}
