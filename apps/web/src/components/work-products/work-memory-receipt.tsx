"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { reviewDestination, WorkMemoryAccountStatus, WorkMemorySettings, type WorkMemoryReceipt as Receipt, type WorkProductDetail } from "@hindsightai/shared";
import { Button, Input } from "@hindsightai/ui";
import { queryKeys } from "@/lib/api/keys";
import { useMe } from "@/lib/api/me";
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
      {account.deliveryError && <p role="alert">{account.deliveryError}</p>}
      {account.reason && <p>{account.reason}</p>}
      {account.sourcePath && <a className="underline" href={account.sourcePath}>{t("accountSource")}</a>}
    </> : open && <p>{t("loading")}</p>}
  </details>;
}

function ReceiptControls({ item, onScreen }: { item: WorkProductDetail; onScreen: string | null }) {
  const { companyId, stage } = item;
  const gate = item.completionEvidence;
  const source = gate?.definition.receipt;
  const paidOn = item.fields[source?.kind === "bank_settlement" ? source.settledOnField : "paid-on"];
  const payment = !item.type.isDeliverable && typeof paidOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(paidOn);
  const version = item.deliverable?.revisions[0];
  const canConfirm = useMe().data?.memberships.some(membership => membership.companyId === companyId && membership.role === "owner") === true;
  const reviewingDelivery = canConfirm && !!version && version.id === onScreen && !item.stopReason && item.outcome?.status !== "published" && item.outcome?.delivery?.operation !== "upload_draft";
  const authorized = reviewingDelivery && item.deliveryDecision?.revisionId === version.id;
  const afterHandoff = reviewingDelivery && item.outcome?.canConfirmPublication && item.outcome.revisionId === version.id;
  const settings = useQuery({
    queryKey: ["company", companyId, "work-memory", item.function.id, item.type.id],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${item.function.id}/work-memory/${item.type.id}`, { schema: WorkMemorySettings, signal }),
    enabled: !gate && !!stage && !item.stopReason && (payment || (!!authorized && !!item.sentOutAt)),
  });
  const mapping = settings.data?.policy.terminals.find(rule => rule.stageId === stage?.id);
  const receiptConfigured = gate ? !gate.accepted && source?.kind === "publication" && !source.afterHandoff
    : !!item.sentOutAt && settings.data?.policy.mode !== "disabled" && mapping?.outcome === "published" && mapping.evidence === "approved_summary";
  if (version && (afterHandoff || (authorized && receiptConfigured))) {
    return <ReceiptForm key={item.id + version.id} item={item} publication={{ revisionId: version.id, number: version.number, afterHandoff: !!afterHandoff }} />;
  }
  if (gate) {
    if (!stage || item.stopReason || gate.accepted) return null;
    if (source?.kind === "bank_settlement" && (payment || paidOn == null)) {
      const ledger = gate.definition.boundValues?.ledger;
      if (typeof ledger !== "string" || !ledger) return null;
      return <ReceiptForm key={item.id} item={item} {...(typeof paidOn === "string" && { paidOn })} ledger={ledger} />;
    }
    return null;
  }
  const config = settings.data;
  if (!stage || item.stopReason || !config || config.policy.mode === "disabled" || !config.terminalStages.some(s => s.id === stage.id)) return null;
  const terminal = config.policy.terminals.find(rule => rule.stageId === stage.id);
  if (payment && terminal?.evidence === "bank_confirmation") {
    return <ReceiptForm key={item.id + paidOn} item={item} paidOn={paidOn} />;
  }
  return null;
}

function ReceiptForm({ item, paidOn, publication, ledger }: { item: WorkProductDetail; ledger?: string; paidOn?: string; publication?: { revisionId: string; number: number; afterHandoff: boolean } }) {
  const t = useTranslations("workProduct.receipt");
  const cache = useQueryClient();
  const [reference, setReference] = useState("");
  const [date, setDate] = useState("");
  const save = useMutation({
    mutationFn: (body: Receipt) => {
      const base = `/companies/${item.companyId}/work-products/${item.id}`;
      if (body.kind === "publication" && publication?.afterHandoff) {
        return apiFetch(base + "/confirm-publication", { method: "POST", body: {
          revisionId: body.revisionId, publishedAt: body.publishedAt, ...(reference.trim() && { externalReference: reference.trim() }),
        } });
      }
      return apiFetch(base + "/work-memory-receipt", { method: "POST", body });
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: queryKeys.company(item.companyId) }); },
  });
  const destination = publication && item.outcome?.delivery && reviewDestination(item.outcome.delivery);
  const title = item.deliverable?.title.trim() || item.title;
  const observed = new Date(date);
  const today = new Date().toISOString().slice(0, 10);
  const future = publication ? observed.getTime() > Date.now() : date > today;
  const mismatch = !!paidOn && !!date && date !== paidOn;
  const ready = !publication ? !!reference.trim() && /^\d{4}-\d{2}-\d{2}$/.test(date) && !mismatch && !future : Number.isFinite(observed.getTime()) && !future;
  return <section id={publication?.afterHandoff ? "publication" : undefined} className="scroll-mt-20 space-y-3 rounded-lg border border-border bg-card p-4">
    <h3 className="font-semibold">{t(publication ? "publication" : "payment")}</h3>
    {save.isSuccess ? <p role="status">{t("saved")}</p> :
      <form className="grid max-w-md gap-3" onSubmit={event => {
        event.preventDefault();
        if (ready && !save.isPending) save.mutate(publication
          ? { kind: "publication", revisionId: publication.revisionId, publishedAt: observed.toISOString() }
          : { kind: "bank_settlement", bankTransactionId: reference.trim(), settledOn: date });
      }}>
        <p className="break-words text-sm text-muted-foreground">
          {publication
            ? destination
              ? t("sharedAt", { title, number: publication.number, destination })
              : t("publishedVersion", { title, number: publication.number })
            : t("bankHelp")}
        </p>
        {!publication && <label className="grid gap-1 text-sm">{ledger ? t("bankReferenceAt", {ledger}) : t("bankReference")}
          <Input required maxLength={200} value={reference} onChange={event => setReference(event.target.value)} />
        </label>}
        <label className="grid gap-1 text-sm">{t(publication ? "publicationDate" : "settlementDate")}
          <Input type={publication ? "datetime-local" : "date"} max={publication ? undefined : today} required value={date} onChange={event => setDate(event.target.value)} />
        </label>
        {publication && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => {
          const now = new Date();
          setDate(new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
        }}>{t("useCurrentTime")}</Button>}
        {publication?.afterHandoff && <label className="grid gap-1 text-sm">{t("publicationReference")}
          <Input maxLength={500} value={reference} onChange={event => setReference(event.target.value)} />
        </label>}
        {mismatch && <p role="alert">{t("dateMismatch", { date: paidOn })}</p>}
        {future && <p role="alert">{t(publication ? "future" : "futurePayment")}</p>}
        {save.isError && <p role="alert">{save.error.message}</p>}
        <Button type="submit" size="sm" className="justify-self-start" disabled={!ready || save.isPending}>{t(publication?.afterHandoff ? "publication" : "save")}</Button>
      </form>}
  </section>;
}
