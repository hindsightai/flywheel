"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DocumentAnnotationList } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useTranslations } from "next-intl";
import { apiFetch } from "@/lib/api/client";
import { useRevisions, useRevision } from "@/lib/api/documents";
import { LineDiffView } from "@/components/documents/line-diff-view";
import { queryKeys } from "@/lib/api/keys";

export function ReviewFeedback({ companyId, documentId, ids, accepted, disabled, onChange }: {
  companyId: string; documentId: string; ids: string[]; accepted: string[]; disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations("inlineReview");
  const query = useQuery({
    queryKey: [...queryKeys.document(companyId, documentId), "annotations"],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/documents/${documentId}/annotations`, { schema: DocumentAnnotationList, signal }),
  });
  const threads = query.data?.items.filter(item => ids.includes(item.id) && !item.resolvedAt);
  if (threads?.length === 0) return null;
  return <section className="space-y-3 border-t border-border pt-4" aria-label={t("openFeedback")}>
    <h3 className="font-semibold">{t("openFeedback")}</h3>
    {query.isPending && <p role="status">{t("loadingFeedback")}</p>}
    {query.error && <Button variant="outline" onClick={() => void query.refetch()}>{t("retryFeedback")}</Button>}
    {threads?.map(thread => <div key={thread.id} className="space-y-2 border-b border-border pb-3 text-sm">
      <blockquote className="whitespace-pre-wrap break-words border-l border-border pl-3 text-muted-foreground">{thread.quote}</blockquote>
      {thread.comments.map(comment => <div key={comment.id}>
        {comment.responseKind && <strong>{t(comment.responseKind === "addressed" ? "agentAddressed" : "needsDecision")} </strong>}
        <span className="whitespace-pre-wrap break-words">{comment.body}</span>
        {comment.responseRevisionId && <ResponseRevision companyId={companyId} documentId={documentId} revisionId={comment.responseRevisionId} />}
      </div>)}
      {thread.comments.some(c => c.responseKind) && <label className="inline-flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={accepted.includes(thread.id)}
        onChange={event => onChange(event.target.checked ? [...accepted, thread.id] : accepted.filter(id => id !== thread.id))} />
        {t("acceptResponse")}</label>}
      {!accepted.includes(thread.id) && <p className="text-xs text-muted-foreground">{t("carry")}</p>}
    </div>)}
  </section>;
}

/** Fetch the revision the agent named, even if a later revision is on screen. */
function ResponseRevision({ companyId, documentId, revisionId }: { companyId: string; documentId: string; revisionId: string }) {
  const t = useTranslations("inlineReview");
  const [open, setOpen] = useState(false);
  const revisions = useRevisions(companyId, documentId, { enabled: open });
  const number = revisions.data?.find(row => row.id === revisionId)?.revisionNumber ?? null;
  const after = useRevision(companyId, documentId, open ? number : null);
  const before = useRevision(companyId, documentId, open && number && number > 1 ? number - 1 : null);
  const failed = revisions.isError || after.isError || before.isError || (revisions.isSuccess && !number);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium text-primary">{t("responseChange")}</summary>
    {open && (failed ? <p role="alert">{t("changeError")}</p> : after.data && (number === 1 || before.data)
      ? <LineDiffView previous={before.data?.body ?? ""} body={after.data.body} className="mt-2" />
      : <p role="status">{t("loading")}</p>)}
  </details>;
}
