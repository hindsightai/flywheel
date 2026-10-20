"use client";

import { useState, type FormEvent } from "react";
import { Gavel } from "lucide-react";
import { useTranslations } from "next-intl";
import { Avatar, Badge, Button, Label, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { hireAgentId, useApproval, useApproveApproval, useCommentOnApproval, useRejectApproval, useRequestRevision } from "@/lib/api/approvals";
import { isApiError } from "@/lib/api/client";
import { formatDateTime } from "@/lib/format";
import { ActorChip, useActorLabel } from "@/components/actor-chip";
import { PageContainer } from "@/components/app-shell";
import { STATUS_TONE } from "@/components/approvals/approval-card";
import { ApprovalSubject } from "@/components/approvals/approval-subject";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { PageSkeleton } from "@/components/page-skeleton";

/** Spec §8 /approvals/[approvalId]: one approval, the thing it is about at full size, and the conversation on it. */
export function ApprovalDetailPage({ approvalId }: { approvalId: string }) {
  const company = useCompany();
  const t = useTranslations("approvals");
  const approval = useApproval(company.id, approvalId);
  const label = useActorLabel(company.id);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const approve = useApproveApproval(company.id);
  const reject = useRejectApproval(company.id);
  const revise = useRequestRevision(company.id);
  const comment = useCommentOnApproval(company.id);

  if (approval.isPending) return <PageSkeleton />;
  if (isApiError(approval.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={Gavel}
          title={t("notFound")}
          description={t("notFoundHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/approvals`}>{t("backToApprovals")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (approval.error) {
    return (
      <PageContainer>
        <ErrorState error={approval.error} onRetry={() => void approval.refetch()} />
      </PageContainer>
    );
  }

  const row = approval.data;
  const busy = approve.isPending || reject.isPending || revise.isPending;
  const post = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || comment.isPending) return;
    comment.mutate({ approvalId, body }, { onSuccess: () => setDraft("") });
  };

  return (
    <PageContainer>
      <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <Link href={`/c/${company.slug}/approvals`} className="hover:underline">
          {t("backToApprovals")}
        </Link>
        <span aria-hidden>/</span>
        <Badge variant={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
        <div className="flex-1" />
        <ActorChip actor={row.requestedBy} companyId={company.id} />
        <span className="tabular-nums">{t("requestedBy", { at: formatDateTime(row.createdAt) })}</span>
      </div>

      <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{row.title}</h1>

      <ApprovalSubject approval={row} />

      {row.rationale ? (
        <section className="flex flex-col gap-1.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("rationale")}</h2>
          <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-foreground">{row.rationale}</p>
        </section>
      ) : null}

      {row.tasks.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("linkedTasks")}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {row.tasks.map((task) => (
              <Link key={task.id} href={`/c/${company.slug}/tasks/${task.identifier}`} className="flex items-baseline gap-2 text-[13px] hover:underline">
                <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
                <span className="text-foreground">{task.title}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {row.decisionNote ? (
        <p className="text-[13px] leading-[19px] text-foreground">
          <span className="text-muted-foreground">{t("decisionNote")}: </span>
          {row.decisionNote}
        </p>
      ) : null}
      {row.status === "revision_requested" ? <p className="text-[12px] text-muted-foreground">{t("withRequester")}</p> : null}

      {row.status === "pending" ? (
        <div className="flex flex-col gap-3">
          {note === null ? null : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="approval-note">{t("note")}</Label>
              <Textarea id="approval-note" rows={3} value={note} placeholder={t("notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {/* The one gradient on this view: it shows exactly one approval, so there is exactly one primary action. */}
            <Button variant="gradient" disabled={busy} onClick={() => approve.mutate(row)}>
              {t("approve")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => reject.mutate(row)}>
              {t("decline")}
            </Button>
            <div className="flex-1" />
            {hireAgentId(row) !== null ? null : note === null ? (
              <Button variant="ghost" onClick={() => setNote("")}>
                {t("requestRevision")}
              </Button>
            ) : (
              <Button variant="outline" disabled={busy || note.trim() === ""} onClick={() => revise.mutate({ approval: row, decisionNote: note.trim() })}>
                {t("sendBack")}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("conversation")}</h2>
        {row.comments.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("noComments")}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {row.comments.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
                <div className="flex items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
                  <Avatar name={label(entry.author) ?? ""} size="xs" />
                  <span className="font-medium text-foreground">{label(entry.author)}</span>
                  <time dateTime={entry.createdAt} className="tabular-nums">
                    {formatDateTime(entry.createdAt)}
                  </time>
                </div>
                <Markdown>{entry.body}</Markdown>
              </li>
            ))}
          </ol>
        )}
        <form onSubmit={post} className="flex flex-col gap-2">
          <Label htmlFor="approval-comment">{t("commentLabel")}</Label>
          <Textarea id="approval-comment" rows={3} value={draft} placeholder={t("commentPlaceholder")} onChange={(event) => setDraft(event.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" variant="outline" size="sm" disabled={comment.isPending || draft.trim() === ""}>
              {comment.isPending ? t("commenting") : t("comment")}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
