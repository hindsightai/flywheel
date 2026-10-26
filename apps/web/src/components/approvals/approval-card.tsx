"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { Approval, ApprovalStatus } from "@hindsight-os/shared";
import { Badge, Button, Label, Textarea, type BadgeProps } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { hireAgentId, useApproveApproval, useRejectApproval, useRequestRevision } from "@/lib/api/approvals";
import { formatDateTime } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { ApprovalSubject } from "@/components/approvals/approval-subject";
import { useHireSelection } from "@/components/approvals/use-hire-selection";

export const STATUS_TONE: Record<ApprovalStatus, BadgeProps["variant"]> = {
  pending: "warning",
  revision_requested: "info",
  approved: "success",
  rejected: "destructive",
  cancelled: "neutral",
};

/**
 * One approval as a card: the thing being approved, why it is being asked, and the operator's two buttons plus the
 * way back to the requester. No gradient here — the list renders one card per approval, and the gradient Approve
 * belongs to the detail view, which shows exactly one.
 */
export function ApprovalCard({ approval, companyId, slug }: { approval: Approval; companyId: string; slug: string }) {
  const t = useTranslations("approvals");
  const [note, setNote] = useState<string | null>(null);
  const approve = useApproveApproval(companyId);
  const reject = useRejectApproval(companyId);
  const revise = useRequestRevision(companyId);
  const busy = approve.isPending || reject.isPending || revise.isPending;
  // A hire is approve or decline and nothing else: sending one back would leave the pending agent with nobody able
  // to resubmit it, and the two buttons the inbox shows are the whole question.
  const revisable = hireAgentId(approval) === null;
  // A team proposal is approved line by line: the boxes are drawn by the subject, the count goes on the button.
  const { selection, approvedHires, chosenCount } = useHireSelection(approval);
  const decidable = approval.status === "pending";

  return (
    <article aria-label={approval.title} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/c/${slug}/approvals/${approval.id}`} className="text-[14px] font-semibold leading-[20px] text-foreground hover:underline">
          {approval.title}
        </Link>
        {approval.status === "pending" ? null : <Badge variant={STATUS_TONE[approval.status]}>{t(`status.${approval.status}`)}</Badge>}
        <div className="flex-1" />
        <ActorChip actor={approval.requestedBy} companyId={companyId} />
        <span className="text-[12px] tabular-nums text-muted-foreground">{t("requestedBy", { at: formatDateTime(approval.createdAt) })}</span>
      </div>

      <ApprovalSubject approval={approval} compact {...(decidable && selection ? { selection } : {})} />

      {approval.rationale ? <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-muted-foreground">{approval.rationale}</p> : null}
      {approval.decisionNote ? (
        <p className="text-[13px] leading-[19px] text-foreground">
          <span className="text-muted-foreground">{t("decisionNote")}: </span>
          {approval.decisionNote}
        </p>
      ) : null}
      {approval.status === "revision_requested" ? <p className="text-[12px] text-muted-foreground">{t("withRequester")}</p> : null}

      {approval.status === "pending" ? (
        <>
          {note === null ? null : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`approval-note-${approval.id}`}>{t("note")}</Label>
              <Textarea id={`approval-note-${approval.id}`} rows={3} value={note} placeholder={t("notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy || (selection !== null && chosenCount === 0)} onClick={() => approve.mutate(approvedHires ? { approval, approvedHires } : approval)}>
              {/* Paperclip's button says what it starts. With everybody ticked it is still just Approve. */}
              {approvedHires ? t("approveChecked", { count: chosenCount }) : t("approve")}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => reject.mutate(approval)}>
              {t("decline")}
            </Button>
            <div className="flex-1" />
            {!revisable ? null : note === null ? (
              <Button variant="ghost" size="sm" onClick={() => setNote("")}>
                {t("requestRevision")}
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled={busy || note.trim() === ""} onClick={() => revise.mutate({ approval, decisionNote: note.trim() })}>
                {t("sendBack")}
              </Button>
            )}
          </div>
        </>
      ) : null}
    </article>
  );
}
