"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PackageAdoption, InstalledPackage, PackageRevisionResult, UpgradePreview } from "@hindsight-os/shared";
import { usePackagePreview, useSolution } from "@/lib/api/solutions";
import { useToolConnections } from "@/lib/api/tool-access";
import { Button } from "@hindsight-os/ui";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { PackageOptionsForm, type PackageOptions } from "../catalog/package-options";

export function FunctionPackageSettings({companyId, functionId, solutionKey}: {companyId: string; functionId: string; solutionKey?: string}) {
  const t = useTranslations("catalog.packages");
  const [open, setOpen] = useState(false);
  const scope = {companyId, functionId};
  const installed = useQuery<InstalledPackage | null>({
    queryKey: ["installed-package", scope], enabled: open, retry: false,
    refetchInterval: query => query.state.data?.provisioning.some(item => item.state !== "ready") ? 10_000 : false,
    queryFn: async ({signal}) => {
      try { return await apiFetch("/solutions/installation", { method: "POST", body: scope, schema: InstalledPackage, signal }); }
      catch (err) { if (err instanceof ApiClientError && err.status === 404) return null; throw err; }
    },
  });
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="py-2 text-sm">
    <summary>{t("manage")}</summary>
    {open && (installed.data
      ? <PackageEditor key={installed.data.revisionId} installed={installed.data} scope={scope} />
      : installed.data === null && solutionKey ? <LegacyPackage scope={scope} solutionKey={solutionKey} refresh={() => installed.refetch()} />
      : <p role="status">{installed.error?.message ?? t(installed.isPending ? "loading" : "legacy")}</p>)}
  </details>;
}

function LegacyPackage({scope, solutionKey, refresh}: {
  scope: {companyId: string; functionId: string}; solutionKey: string; refresh: () => Promise<unknown>;
}) {
  const t = useTranslations("catalog.packages");
  const entry = useSolution(solutionKey);
  const releaseId = entry.data?.catalogPackageId;
  const review = useMutation({
    mutationFn: (input: {releaseId: string; apply: boolean}) => apiFetch("/solutions/adopt", {method:"POST", body:{...scope,...input}, schema:PackageAdoption}),
    onSuccess: data => { if (data.applied) void refresh(); },
  });
  const preview = usePackagePreview({companyId:scope.companyId,releaseId:review.data?.releaseId ?? "",selection:{choices:{},components:{}},targets:{}});
  return <div className="grid gap-2">
    <p>{t("legacy")}</p>
    {releaseId && !review.data && <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate({releaseId,apply:false})}>{t("reviewAdoption")}</Button>}
    {review.data && <>
      <p>{t("matched", {
        documents:Object.keys(review.data.sources.documents).length,
        skills:Object.keys(review.data.sources.skills).length,
        routines:Object.keys(review.data.sources.routines).length,
      })}</p>
      {preview.data?.downloads.map(d => <p key={d.target}>{t("download", {target:d.target, bytes:d.bytes})}</p>)}
      {preview.data?.blockingIssues.map(issue => <p role="alert" key={issue}>{issue}</p>)}
      {review.data.awaitingProbe && review.data.candidateRevisionId && review.data.candidateBindings.map(binding =>
        <PackageAccount key={JSON.stringify(binding)} scope={{...scope,revisionId:review.data.candidateRevisionId!}} binding={binding}
          refresh={() => review.mutateAsync({releaseId:review.data.releaseId,apply:false}).then(() => {})}/>)}
      {review.data.awaitingProbe && <p role="status">{t("waitingForSoftware")}</p>}
      <Button size="sm" disabled={review.isPending || !preview.data || Boolean(preview.data.blockingIssues.length)} onClick={() => review.mutate({releaseId:review.data.releaseId,apply:true})}>
        {t(review.data.awaitingProbe ? "checkReadiness" : "adopt")}
      </Button>
    </>}
    {(review.error || preview.error) && <p role="alert">{(review.error ?? preview.error)?.message}</p>}
  </div>;
}

function PackageEditor({installed, scope}: {installed: InstalledPackage; scope: {companyId: string; functionId: string}}) {
  const t = useTranslations("catalog.packages");
  const client = useQueryClient();
  const [options, setOptions] = useState<PackageOptions>({
    selection: {choices: installed.selection.choices ?? {}, components: installed.selection.components ?? {}}, targets: installed.targets,
  });
  const [releaseId, setReleaseId] = useState(installed.releaseId);
  const [edited, setEdited] = useState(false);
  const queryKey = ["installed-package", scope];
  const body = {...scope, releaseId, ...options};
  const preview = useQuery({
    queryKey: ["package-upgrade-preview", installed.revisionId, body], retry: false,
    queryFn: ({signal}) => apiFetch("/solutions/preview-upgrade", {method:"POST", body, schema:UpgradePreview, signal}),
  });
  const action = useMutation({
    mutationFn: (input: {kind:"stage"} | {kind:"activate"|"revert"; revisionId:string}) =>
      input.kind === "stage"
        ? apiFetch("/solutions/stage-upgrade", {method:"POST", body:{...body, previewDigest:preview.data?.digest}, schema:PackageRevisionResult})
        : apiFetch("/solutions/activate-upgrade", {method:"POST", body:{...scope, expectedRevisionId:installed.revisionId, revisionId:input.revisionId, revert:input.kind==="revert"}, schema:PackageRevisionResult}),
    onSuccess: async () => {setEdited(false); await client.invalidateQueries({queryKey});},
  });
  const retrySetup = useMutation({
    mutationFn: () => apiFetch("/solutions/retry-provisioning", { method: "POST", body: scope }),
    onSuccess: () => client.invalidateQueries({queryKey}),
  });
  const incomplete = installed.provisioning.filter(item => item.state !== "ready");
  const change = (next: PackageOptions) => {setOptions(next); setEdited(true); action.reset();};
  return <div className="grid gap-3 pt-3">
    {installed.availableReleaseId ? <label>{t("release")} <select value={releaseId} onChange={event => {setReleaseId(event.target.value); setEdited(true);}}>
      <option value={installed.releaseId}>{installed.releaseId}</option>
      <option value={installed.availableReleaseId}>{installed.availableReleaseId}</option>
    </select></label> : <span>{installed.releaseId}</span>}
    {installed.bindings.map(binding => <PackageAccount key={[binding.slot,binding.targetId,binding.connectionId,binding.maxCostCents].join(":")}
      scope={{...scope,revisionId:installed.revisionId}} binding={binding} refresh={() => client.invalidateQueries({queryKey})} />)}
    {installed.candidateRevisionId && installed.candidateBindings.length > 0 && <section className="grid gap-2">
      <strong>{t("preparedAccounts")}</strong>
      {installed.candidateBindings.map(binding => <PackageAccount key={JSON.stringify([installed.candidateRevisionId,binding])}
        scope={{...scope,revisionId:installed.candidateRevisionId!}} binding={binding} refresh={() => client.invalidateQueries({queryKey})}/>)}
    </section>}

    {incomplete.length > 0 && <section aria-label={t("softwareSetup")} className="grid gap-1">
      <strong>{t("softwareSetup")}</strong>
      <ul>{incomplete.map(item => <li key={[item.targetId, item.artifactId].join(":")}>
        {t(item.state === "failed" ? "installFailed" : "installPending", {artifact: item.artifactId, target: item.targetId})}
      </li>)}</ul>
      {incomplete.some(item => item.state === "failed") && <Button size="sm" variant="outline" disabled={retrySetup.isPending} onClick={() => retrySetup.mutate()}>{t("retrySoftware")}</Button>}
      {retrySetup.error && <p role="alert">{retrySetup.error.message}</p>}
    </section>}
    {preview.data && <PackageOptionsForm plan={preview.data} value={options} onChange={change} />}
    {(preview.data?.conflicts ?? []).map((c,i) => <p key={i}>{t("keepEdit", {field:c.path.join(" / ")})}</p>)}
    {preview.error && <button type="button" onClick={() => void preview.refetch()}>{preview.error.message} · {t("retry")}</button>}
    {action.error && <p role="alert">{action.error.message}</p>}
    <div className="flex flex-wrap gap-2">
      {edited && <Button size="sm" disabled={!preview.data || preview.isFetching || Boolean(preview.data.blockingIssues.length) || action.isPending} onClick={() => action.mutate({kind:"stage"})}>{t("prepare")}</Button>}
      {installed.candidateRevisionId && <Button size="sm" disabled={action.isPending || edited} onClick={() => action.mutate({kind:"activate",revisionId:installed.candidateRevisionId!})}>{t("activate")}</Button>}
      {installed.previousRevisionId && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({kind:"revert",revisionId:installed.previousRevisionId!})}>{t("revert")}</Button>}
    </div>
  </div>;
}

function PackageAccount({scope, binding, refresh}: {
  scope: {companyId:string; functionId:string; revisionId:string};
  binding: InstalledPackage["bindings"][number];
  refresh: () => Promise<void>;
}) {
  const t = useTranslations("catalog.packages");
  const connections = useToolConnections(scope.companyId);
  const [account, setAccount] = useState(binding.connectionId ?? "");
  const [limit, setLimit] = useState(binding.maxCostCents == null ? "" : String(binding.maxCostCents));
  const cents = Number(limit);
  const valid = !account || !binding.paid || (Number.isSafeInteger(cents) && cents > 0);
  const mutation = useMutation({
    mutationFn: () => apiFetch("/solutions/bind-account", {method:"POST", body:{
      ...scope, slot:binding.slot, targetId:binding.targetId, scopes:binding.scopes, connectionId:account || null,
      maxCostCents: binding.paid && account ? cents : null,
    }}),
    onSuccess: refresh,
  });
  return <fieldset className="grid gap-2">
    <legend>{t("bind", {slot:binding.slot})} · {binding.targetId}</legend>
    <label>{t("account")} <select value={account} onChange={e => setAccount(e.target.value)}>
      <option value="">{t("disconnected")}</option>
      {connections.data?.filter(c => (c.enabled && c.status === "active" && (!binding.protocol || (c.transport==="rest_api" && c.config.packageProtocol===binding.protocol))) || c.id === binding.connectionId).map(c =>
        <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    {binding.scopes.length > 0 && <p>{t("permission", {value:binding.scopes.join(", ")})}</p>}
    {binding.paid && account && <label>{t("costLimit")} <input type="number" min={1} step={1} value={limit} onChange={e => setLimit(e.target.value)} /></label>}
    {(mutation.error || connections.error) && <p role="alert">{(mutation.error ?? connections.error)?.message}</p>}
    <Button variant="outline" size="sm" disabled={!valid || mutation.isPending ||
      (account === (binding.connectionId ?? "") && (!binding.paid || cents === (binding.maxCostCents ?? 0)))} onClick={() => mutation.mutate()}>{t("saveAccess")}</Button>
  </fieldset>;
}
