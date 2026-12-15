"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Card, CardContent, Input, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useCompanies } from "@/lib/api/companies";
import { useSlackInboxAlerts } from "@/lib/api/slack-inbox-alerts";
import { ErrorState } from "@/components/error-state";

export function PersonalSlackAlerts() {
  const companies = useCompanies();
  if (companies.error) return <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />;
  return companies.data?.map((c) => <SlackInboxAlerts key={c.id} company={c} />);
}

export function SlackInboxAlerts({ company }: { company: { id: string; name: string; slug: string } }) {
  const t = useTranslations("slackInboxAlerts");
  const { query, change } = useSlackInboxAlerts(company.id);
  const id = useId();
  const [endpointId, setEndpoint] = useState("");
  const [memberId, setMember] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifyOverride, setVerifying] = useState<boolean | null>(null);
  const [notice, setNotice] = useState("");
  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return null;
  const { enabled, workspaces, reconnectRequired } = query.data;
  const pending = query.data.pendingLink;
  const verifying = verifyOverride ?? !!pending;
  const workspace = enabled ? workspaces.find((w) => w.endpointId === query.data.endpointId)
    : workspaces.find((w) => w.endpointId === (endpointId || pending?.endpointId)) ?? workspaces[0];
  const member = memberId ?? ((workspace && workspace.endpointId === pending?.endpointId ? pending.memberId : undefined) ?? workspace?.memberIds[0] ?? "");
  const linked = workspace?.memberIds.includes(member);
  const changeSetting = (action: "enable" | "disable" | "test" | "link" | "verify") => {
    setNotice("");
    const body = action === "verify" ? { code: code.trim() } : workspace && (action === "enable" || action === "link") ? { endpointId: workspace.endpointId, memberId: member.trim() } : undefined;
    change.mutate({ action, ...(body ? { body } : {}) }, { onSuccess: () => {
      setNotice(t(action === "disable" ? "disabled" : action === "link" ? "codeSent" : "testSent"));
      setVerifying(action === "link");
      setCode("");
    } });
  };
  return <Card><CardContent className="flex flex-col gap-3 p-[21px]">
    <h2 className="text-base font-semibold">{t("title", { company: company.name })}</h2>
    <p className="text-sm text-muted-foreground">{t("description")}</p>
    {(!workspace || reconnectRequired) && <div className="text-sm">
      {t(reconnectRequired ? "reconnect" : "unavailable")}{" "}
      <Link className="underline" href={`/c/${company.slug}/connectors`}>{t("channels")}</Link>
    </div>}
    {enabled && workspace && !reconnectRequired && <p className="text-sm">{t("destination", { workspace: workspace.label, member: query.data.memberId || "" })}</p>}
    {!enabled && workspace && <>
      {workspaces.length > 1 && <label className="flex flex-col gap-1 text-sm" htmlFor={id + "-workspace"}>{t("workspace")}
        <select className="rounded-md border bg-background p-2" id={id + "-workspace"} value={workspace.endpointId} onChange={(e) => {
          setEndpoint(e.target.value); setMember(null); setVerifying(false); setNotice(""); change.reset();
        }}>{workspaces.map((w) => <option key={w.endpointId} value={w.endpointId}>{w.label} ({w.workspaceId})</option>)}</select>
      </label>}
      {!verifying && (workspace.memberIds.length > 0 ?
        <label className="flex flex-col gap-1 text-sm" htmlFor={id + "-member"}>{t("destinationLabel")}
          <select className="rounded-md border bg-background p-2" id={id + "-member"} value={member} onChange={(e) => setMember(e.target.value)}>
            {workspace.memberIds.map((m) => <option key={m} value={m}>{workspace.label} · {m}</option>)}
          </select>
        </label> :
        <label className="flex flex-col gap-1 text-sm" htmlFor={id + "-member"}>{t("member", { workspace: workspace.label })}
          <Input id={id + "-member"} value={member} onChange={(e) => setMember(e.target.value.trim())} />
          <span className="text-muted-foreground">{t("memberHint")}</span>
        </label>)}
      {verifying && <label className="flex flex-col gap-1 text-sm" htmlFor={id + "-code"}>{t("code")}
        <Input id={id + "-code"} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.trim())} />
      </label>}
    </>}
    <div className="flex flex-wrap gap-2">
      {enabled || (linked && !verifying) ? <div className="flex w-full items-center justify-between gap-3">
        <label htmlFor={id + "-alerts"} className="text-sm font-medium">{t("turnOn")}</label>
        <Switch id={id + "-alerts"} checked={enabled} disabled={change.isPending} onCheckedChange={(next) => changeSetting(next ? "enable" : "disable")} />
      </div> : null}
      {enabled && <Button variant="secondary" disabled={change.isPending} onClick={() => changeSetting("test")}>{t("test")}</Button>}
      {!enabled && workspace && (verifying || !linked) && <>
        <Button disabled={change.isPending || (verifying ? !code : !member)} onClick={() => changeSetting(verifying ? "verify" : "link")}>
          {t(verifying ? "confirm" : "sendCode")}
        </Button>
        {verifying && <Button variant="ghost" disabled={change.isPending} onClick={() => { setVerifying(false); setCode(""); setNotice(""); }}>{t("changeAccount")}</Button>}
      </>}
    </div>
    {notice && <p className="text-sm" role="status">{notice}</p>}
    {change.error && <p className="text-sm text-destructive" role="alert">
      {change.error.message}{" "}
      {isApiError(change.error, "conflict") && <Link className="underline" href={`/c/${company.slug}/connectors`}>{t("channels")}</Link>}
    </p>}
  </CardContent></Card>;
}
