"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { WorkMemoryAccountStatus, WorkMemorySettings, type WorkMemoryReceipt as Receipt, type WorkProductDetail } from "@hindsight-os/shared";
import { Button, Input } from "@hindsight-os/ui";
import { apiFetch } from "@/lib/api/client";

export function WorkMemoryReceipt(props: { item: WorkProductDetail; onScreen: string | null }) {
  const { item } = props;
  return <><ReceiptControls {...props} />{(item.closedAt || item.sentOutAt) && <AccountStatus item={item} />}</>;
}

function AccountStatus({ item }: { item: WorkProductDetail }) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("workMemory");
  const query = useQuery({
    queryKey: ["company", item.companyId, "work-memory-receipt", item.id],
    queryFn: ({ signal }) => apiFetch(`/companies/${item.companyId}/work-products/${item.id}/work-memory-receipt`, { schema: WorkMemoryAccountStatus, signal }),
    enabled: open,
  });
  const account = query.data;
  return <details className="text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("inspectAccount")}</summary>
    {query.isError ? <p role="alert">{query.error.message}</p> : account ? <>
      <p>{t("accountState", { quality: account.quality, review: account.review.replaceAll("_", " "), delivery: account.delivery })}</p>
      <p>{t("accountRevisions", { remote: account.acknowledgedRevision ?? 0, local: account.desiredRevision ?? 0 })}</p>
      {account.reason && <p>{account.reason}</p>}
      {account.sourcePath && <a className="underline" href={account.sourcePath}>{t("accountSource")}</a>}
    </> : open && <p>{t("loading")}</p>}
  </details>;
}

function ReceiptControls({ item, onScreen }: { item: WorkProductDetail; onScreen: string | null }) {
  const { companyId, stage, approved } = item;
  const gate = item.completionEvidence;
  const source = gate?.definition.receipt;
  const paidOn = item.fields[source?.kind === "bank_settlement" ? source.settledOnField : "paid-on"];
  const payment = !item.type.isDeliverable && typeof paidOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(paidOn);
  const publish = item.type.isDeliverable && approved && approved.revisionId === onScreen && approved.revisionId === item.deliverable?.revisions[0]?.id;
  const settings = useQuery({
    queryKey: ["company", companyId, "work-memory", item.function.id, item.type.id],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${item.function.id}/work-memory/${item.type.id}`, { schema: WorkMemorySettings, signal }),
    enabled: !gate && !!stage && !item.stopReason && !!(payment || publish),
  });
  if (gate) {
    if (!stage || item.stopReason || gate.accepted) return null;
    if (source?.kind === "bank_settlement" && (payment || paidOn == null)) {
      const ledger = gate.definition.boundValues?.ledger;
      if (typeof ledger !== "string" || !ledger) return null;
      return <ReceiptForm key={item.id} item={item} {...(typeof paidOn === "string" && { paidOn })} ledger={ledger} />;
    }
    if (source?.kind === "publication" && publish) return <ReceiptForm key={item.id + approved.revisionId} item={item} approval={approved} />;
    return null;
  }
  const config = settings.data;
  if (!stage || item.stopReason || !config || config.policy.mode === "disabled" || !config.terminalStages.some(s => s.id === stage.id)) return null;
  const terminal = config.policy.terminals.find(rule => rule.stageId === stage.id);
  if (payment && terminal?.evidence === "bank_confirmation") {
    return <ReceiptForm key={item.id + paidOn} item={item} paidOn={paidOn} />;
  }
  if (publish && terminal?.evidence === "approved_summary" && terminal.outcome === "published") {
    return <ReceiptForm key={item.id + approved.revisionId} item={item} approval={approved} />;
  }
  return null;
}

function ReceiptForm({ item, paidOn, approval, ledger }: { item: WorkProductDetail; ledger?: string; paidOn?: string; approval?: NonNullable<WorkProductDetail["approved"]> }) {
  const t = useTranslations("workProduct.receipt");
  const cache = useQueryClient();
  const [reference, setReference] = useState("");
  const [date, setDate] = useState("");
  const save = useMutation({
    mutationFn: (body: Receipt) => apiFetch(`/companies/${item.companyId}/work-products/${item.id}/work-memory-receipt`, { method: "POST", body }),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ["company", item.companyId, "work-products"] }); void cache.invalidateQueries({ queryKey: ["company", item.companyId, "work-memory", item.function.id, item.type.id] }); },
  });
  const observed = new Date(date);
  const today = new Date().toISOString().slice(0, 10);
  const future = approval ? observed.getTime() > Date.now() : date > today;
  const mismatch = !!paidOn && !!date && date !== paidOn;
  const ready = !approval ? !!reference.trim() && /^\d{4}-\d{2}-\d{2}$/.test(date) && !mismatch && !future : Number.isFinite(observed.getTime()) && !future;
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4">
    <h3 className="font-semibold">{t(approval ? "publication" : "payment")}</h3>
    {save.isSuccess ? <p role="status">{t("saved")}</p> :
      <form className="grid max-w-md gap-3" onSubmit={event => {
        event.preventDefault();
        if (ready && !save.isPending) save.mutate(approval
          ? { kind: "publication", revisionId: approval.revisionId, publishedAt: observed.toISOString() }
          : { kind: "bank_settlement", bankTransactionId: reference.trim(), settledOn: date });
      }}>
        <p className="text-sm text-muted-foreground">{approval ? t("publishedVersion", { number: approval.number }) : t("bankHelp")}</p>
        {!approval && <label className="grid gap-1 text-sm">{ledger ? t("bankReferenceAt", {ledger}) : t("bankReference")}
          <Input required maxLength={200} value={reference} onChange={event => setReference(event.target.value)} />
        </label>}
        <label className="grid gap-1 text-sm">{t(approval ? "publicationDate" : "settlementDate")}
          <Input type={approval ? "datetime-local" : "date"} max={approval ? undefined : today} required value={date} onChange={event => setDate(event.target.value)} />
        </label>
        {mismatch && <p role="alert">{t("dateMismatch", { date: paidOn })}</p>}
        {future && <p role="alert">{t(approval ? "future" : "futurePayment")}</p>}
        {save.isError && <p role="alert">{save.error.message}</p>}
        <Button type="submit" size="sm" className="justify-self-start" disabled={!ready || save.isPending}>{t("save")}</Button>
      </form>}
  </section>;
}
