"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { InstalledPackage, PackageRevisionResult, UpgradePreview } from "@hindsight-os/shared";
import { useToolConnections } from "@/lib/api/tool-access";
import { Button } from "@hindsight-os/ui";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { PackageOptionsForm, type PackageOptions } from "../catalog/package-options";

export function FunctionPackageSettings({companyId, functionId}: {companyId: string; functionId: string}) {
  const t = useTranslations("catalog.packages");
  const [open, setOpen] = useState(false);
  const scope = {companyId, functionId};
  const installed = useQuery({
    queryKey: ["installed-package", scope], enabled: open, retry: false,
    queryFn: async ({signal}) => {
      try { return await apiFetch("/solutions/installation", { method: "POST", body: scope, schema: InstalledPackage, signal }); }
      catch (err) { if (err instanceof ApiClientError && err.status === 404) return null; throw err; }
    },
  });
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="py-2 text-sm">
    <summary>{t("manage")}</summary>
    {open && (installed.data
      ? <PackageEditor key={installed.data.revisionId} installed={installed.data} scope={scope} />
      : <p role="status">{installed.error?.message ?? t(installed.isPending ? "loading" : "legacy")}</p>)}
  </details>;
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
  const change = (next: PackageOptions) => {setOptions(next); setEdited(true); action.reset();};
  return <div className="grid gap-3 pt-3">
    {installed.availableReleaseId ? <label>{t("release")} <select value={releaseId} onChange={event => {setReleaseId(event.target.value); setEdited(true);}}>
      <option value={installed.releaseId}>{installed.releaseId}</option>
      <option value={installed.availableReleaseId}>{installed.availableReleaseId}</option>
    </select></label> : <span>{installed.releaseId}</span>}
    {installed.bindings.map(binding => <PackageAccount key={[binding.slot,binding.targetId,binding.connectionId,binding.maxCostCents].join(":")}
      scope={scope} binding={binding} refresh={() => client.invalidateQueries({queryKey})} />)}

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
  scope: {companyId:string; functionId:string};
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
    <legend>{t("bind", {slot:binding.slot})}</legend>
    <label>{t("account")} <select value={account} onChange={e => setAccount(e.target.value)}>
      <option value="">{t("disconnected")}</option>
      {connections.data?.filter(c => (c.enabled && c.status === "active") || c.id === binding.connectionId).map(c =>
        <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    {binding.scopes.length > 0 && <p>{t("permission", {value:binding.scopes.join(", ")})}</p>}
    {binding.paid && account && <label>{t("costLimit")} <input type="number" min={1} step={1} value={limit} onChange={e => setLimit(e.target.value)} /></label>}
    {(mutation.error || connections.error) && <p role="alert">{(mutation.error ?? connections.error)?.message}</p>}
    <Button variant="outline" size="sm" disabled={!valid || mutation.isPending ||
      (account === (binding.connectionId ?? "") && (!binding.paid || cents === (binding.maxCostCents ?? 0)))} onClick={() => mutation.mutate()}>{t("saveAccess")}</Button>
  </fieldset>;
}
