"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { CustomMcpDraftResult, CustomMcpProbeResult, CustomMcpOAuthResult, CustomMcpSaveResult, type AccessConnectBinding } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, Input } from "@hindsight-os/ui";
import { apiFetch } from "@/lib/api/client";
import { useSecrets } from "@/lib/api/secrets-vault";
import { useCan, useMe } from "@/lib/api/me";
import { useApiErrorMessage } from "@/lib/api/errors";

type SetupProps = { companyId: string; accessRequest?: AccessConnectBinding; initialBank?: string | undefined; requestingTeamId?: string | undefined; bankSetup?: { endpoint: string; secretKey?: string | undefined } | undefined; reconnect?: { id: string; name: string } };
export function CustomMcpSetup(props: SetupProps) {
  const t = useTranslations("connectors.customMcp");
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return <div>
    <Button variant="outline" size="sm" onClick={() => { setSaved(false); setOpen(true); }}>{t(props.reconnect ? "reconnect" : "add")}</Button>
    {open && <SetupDialog {...props} close={success => { setOpen(false); setSaved(success); }} />}
    {saved && <p role="status">{t("saved")}</p>}
  </div>;
}

function SetupDialog({ companyId, accessRequest, initialBank, requestingTeamId, bankSetup, reconnect, close }: SetupProps & { close: (saved: boolean) => void }) {
  const t = useTranslations("connectors.customMcp");
  const cache = useQueryClient();
  const operator = useMe().data?.user.displayName;
  const message = useApiErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [protocol, setProtocol] = useState<"generic" | "mcp" | "rest">(initialBank ? "mcp" : "generic");
  const [bankId, setBankId] = useState(initialBank ?? "");
  const canBindKey = useCan(companyId, "secrets:write");
  const [url, setUrl] = useState(bankSetup?.endpoint ?? "");
  const [draft, setDraft] = useState<ReturnType<typeof CustomMcpDraftResult.parse>>();
  const [result, setResult] = useState<ReturnType<typeof CustomMcpProbeResult.parse>>();
  const [mode, setMode] = useState<"none" | "bearer" | "header" | "saved_bearer">(bankSetup?.secretKey ? "saved_bearer" : "none");
  const secrets = useSecrets(companyId, { enabled: canBindKey && mode === "saved_bearer" });
  const [clearCredential, setClearCredential] = useState(false);
  const [value, setValue] = useState(bankSetup?.secretKey ?? "");
  const [headerName, setHeaderName] = useState("");
  const [name, setName] = useState("");
  const [researchQuestion, setResearchQuestion] = useState("");
  const [share, setShare] = useState(false);
  const [operations, setOperations] = useState<string[]>([]);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [publicResource, setPublicResource] = useState(false);
  const [consent, setConsent] = useState("");
  const base = `/companies/${companyId}/connectors/custom-mcp/drafts`;
  async function submit(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }
  async function check() {
    let current = draft;
    if (!current) {
      current = reconnect
        ? await apiFetch(`/companies/${companyId}/connectors/custom-mcp/connections/${reconnect.id}/reconnect`, { method: "POST", schema: CustomMcpDraftResult })
        : await apiFetch(base, { method: "POST", body: { url, accessRequest, ...(protocol !== "generic" && { bank: { id: bankId.trim(), protocol } }) }, schema: CustomMcpDraftResult });
      setDraft(current);
      setUrl("");
      setName(protocol === "generic" ? "" : bankId.trim());
    }
    const credential = mode === "none" ? (clearCredential ? { kind: "none" } : undefined)
      : mode === "saved_bearer" ? { kind: mode, key: value }
      : { kind: mode, value, ...(mode === "header" ? { headerName } : {}) };
    const response = await apiFetch(base + "/" + current.draftId + "/probe", { method: "POST", body: { credential }, schema: CustomMcpProbeResult });
    setPublicResource(false);
    setClearCredential(false);
    setConsent("");
    setResult(response);
    setOperations(response.tools.map(tool => tool.name));
    setShare(false);
    if (mode !== "saved_bearer") setValue("");
  }
  const abandon = () => {
    if (busy) return;
    if (draft) void apiFetch(base + "/" + draft.draftId, { method: "DELETE" }).catch(() => undefined);
    close(false);
  };
  const validCredential = mode === "none" || Boolean(value && (mode !== "header" || headerName.trim()) && (mode !== "saved_bearer" || canBindKey));
  return <Dialog open onOpenChange={next => { if (!next) abandon(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{t(reconnect ? "reconnect" : "add")}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(check); }}>
        {draft || reconnect ? <p className="break-all font-medium">{draft?.origin ?? reconnect?.name}{protocol !== "generic" && " · " + bankId}</p> :
          <><label>{t("connectionType")}<select value={protocol} onChange={e => setProtocol(e.target.value as typeof protocol)}><option value="generic">{t("mcpServer")}</option><option value="mcp">{t("bankMcp")}</option><option value="rest">{t("bankApi")}</option></select></label>
          {protocol !== "generic" && <label>{t("bankId")}<Input value={bankId} onChange={e => setBankId(e.target.value)} required /></label>}
          <label>{t(protocol === "generic" ? "url" : "apiBase")}<Input autoFocus type="url" spellCheck={false} autoCapitalize="none" autoComplete="off" value={url} onChange={event => setUrl(event.target.value)} required /></label></>}
        {(draft || protocol !== "generic") && <label>{t("credentials")}<select className="block w-full rounded border bg-background p-2" value={mode}
          onChange={event => { setMode(event.target.value as typeof mode); setClearCredential(event.target.value === "none"); setConsent(""); setValue(""); setResult(undefined); setShare(false); }}>
          <option value="none">{t("serverAuth")}</option><option value="bearer">{t("bearer")}</option><option value="header">{t("header")}</option>{canBindKey && <option value="saved_bearer">{t("savedBearer")}</option>}
        </select></label>}
        {mode === "header" && <label>{t("headerName")}<Input value={headerName} onChange={event => { setHeaderName(event.target.value); setResult(undefined); }} /></label>}
        {mode === "saved_bearer" && <label>{t("savedKey")}<select required value={value} onChange={e => { setValue(e.target.value); setResult(undefined); }}>
          <option value="">{t("selectKey")}</option>{value && !secrets.data?.some(s => s.key === value) && <option value={value}>{value}</option>}{secrets.data?.filter(s => s.scope === "company").map(s => <option key={s.key} value={s.key}>{s.key}</option>)}</select></label>}
        {(mode === "bearer" || mode === "header") && <label>{t("secret")}<Input type="password" autoComplete="off" value={value} onChange={event => { setValue(event.target.value); setResult(undefined); }} /></label>}
        <Button variant={result?.status === "discovered" ? "outline" : "default"} disabled={busy || (!draft && !reconnect && !url.trim()) || !validCredential}>{t("check")}</Button>
      </form>
      {result && result.status !== "discovered" && <p role="status">{t(result.status)}</p>}
      {result?.status === "oauth_offered" && draft && <div className="grid gap-3">
        {Boolean(result.scopes?.length) && <p>{t("scopes", { scopes: result.scopes!.join(", ") })}</p>}
        <details><summary>{t("registeredClient")}</summary><p className="break-all">{t("callback", { url: draft.callbackUrl })}</p>
          <label>{t("clientId")}<Input value={clientId} onChange={event => setClientId(event.target.value)} /></label>
          <label>{t("clientSecret")}<Input type="password" autoComplete="off" value={clientSecret} onChange={event => setClientSecret(event.target.value)} /></label>
        </details>
        {result.requiresPublicResourceConfirmation && <label><input type="checkbox" checked={publicResource} onChange={event => setPublicResource(event.target.checked)} /> {t("publicResource")}</label>}
        {consent ? <a className="underline" href={consent} target="_blank" rel="noopener noreferrer">{t("continueSignIn")}</a> :
          <Button disabled={busy || (result.requiresPublicResourceConfirmation && !publicResource)} onClick={() => void submit(async () => {
            const response = await apiFetch(base + "/" + draft.draftId + "/oauth", { method: "POST", body: {
              confirmPublicResource: publicResource, clientId: clientId || undefined, clientSecret: clientSecret || undefined }, schema: CustomMcpOAuthResult });
            setConsent(response.authorizationUrl); setClientSecret("");
          })}>{result.issuerOrigin ? t("signInWith", { provider: new URL(result.issuerOrigin).host }) : t("signIn")}</Button>}
      </div>}
      {result?.status === "discovered" && draft && <div className="grid gap-3">
        <label>{t("accountName")}<Input value={name} placeholder={reconnect?.name} aria-describedby="custom-account-name-hint" onChange={event => { setName(event.target.value); setShare(false); }} /></label>
        <p id="custom-account-name-hint" className="text-sm text-muted-foreground">{t("accountNameHint")}</p>
        <fieldset><legend>{t("tools")}</legend>{result.tools.map(tool => <label key={tool.name} className="block break-words">
          <input type="checkbox" checked={operations.includes(tool.name)} onChange={event => setOperations(current =>
            event.target.checked ? [...current, tool.name] : current.filter(op => op !== tool.name))} /> {tool.name}
          {tool.description && <span className="ml-2 text-sm text-muted-foreground">{tool.description}</span>}
        </label>)}</fieldset>
        {result.accountLabel && <p>{t("externalAccount", { account: result.accountLabel })}</p>}
        <p>{t("owner", { operator: operator ?? t("you") })}</p>
        {accessRequest && <label>{t("researchQuestion")}<Input value={researchQuestion} maxLength={1500} onChange={event => setResearchQuestion(event.target.value)} /></label>}
        <label><input type="checkbox" checked={share} onChange={event => setShare(event.target.checked)} /> {t(requestingTeamId && protocol !== "generic" ? "shareTeam" : "share")}</label>
        <Button disabled={busy || !share || !name.trim() || !operations.length} onClick={() => void submit(async () => {
          await apiFetch(base + "/" + draft.draftId + "/save", { method: "POST", body: { name: name.trim(), operations, confirmShared: true, ...(researchQuestion.trim() && { researchQuestion: researchQuestion.trim() }), ...(requestingTeamId && protocol !== "generic" && { requestingTeamId }) }, schema: CustomMcpSaveResult });
          void cache.invalidateQueries({ queryKey: ["company", companyId] });
          close(true);
        })}>{t("save")}</Button>
      </div>}
      {error && <p role="alert">{error}</p>}
      <Button variant="ghost" disabled={busy} onClick={abandon}>{t("cancel")}</Button>
    </DialogContent>
  </Dialog>;
}
