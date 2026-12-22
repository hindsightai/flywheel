"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { RequestThreadMutationResult, type RequestThreadMessage } from "@hindsightai/shared";
import { Button, Textarea } from "@hindsightai/ui";
import type { ReviewEditorActions } from "@/components/review/inline-document-review";
import { apiFetch, isApiError } from "@/lib/api/client";

interface FeedbackDraft {
  body: string;
  attempt: string;
  revision: string | null;
  shownDocument?: string | undefined;
  version?: number | undefined;
  deliveryKey: string;
  editorSubmissionId?: string | undefined;
}

export function useReviewFeedback(scope: string, base: string, refresh: () => Promise<unknown>, onDelivered: () => void, legacyMessages?: RequestThreadMessage[]) {
  const key = "review-feedback:" + scope;
  const [draft, setDraft] = useState<FeedbackDraft | null>(() => {
    try {
      const saved = sessionStorage.getItem(key);
      return saved ? JSON.parse(saved) as FeedbackDraft : null;
    } catch { return null; }
  });
  const latest = useRef(draft);
  const save = (next: FeedbackDraft | null) => {
    latest.current = next;
    setDraft(next);
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch { /* The open conversation retains the draft when browser storage is unavailable. */ }
  };
  // Move an unsent draft from the previous review controls with its original attempt.
  useEffect(() => {
    if (!legacyMessages || latest.current) return;
    try {
      const oldKey = "request-draft:" + scope;
      const saved = sessionStorage.getItem(oldKey);
      if (!saved) return;
      const old = JSON.parse(saved);
      if (typeof old.body !== "string" || !old.body || typeof old.attempt !== "string") return;
      const message = legacyMessages.find(item => item.attempt?.id === old.attempt);
      const revision = message?.review?.revisionId ?? message?.document?.revisionId ?? null;
      const next = { body: old.body, attempt: old.attempt, revision, shownDocument: revision ? undefined : message?.document?.decisionVersion,
        version: message?.review?.revisionNumber ?? message?.document?.revisionNumber, deliveryKey: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify(next));
      sessionStorage.removeItem(oldKey);
      latest.current = next;
      setDraft(next);
    } catch { /* Keep the original draft if the migration cannot be saved. */ }
  }, [key, scope, legacyMessages]);
  const mutation = useMutation({
    mutationFn: ({ sent, editor }: { sent: FeedbackDraft; editor?: ReviewEditorActions | undefined }) =>
      apiFetch(base + "/reply", { method: "POST", schema: RequestThreadMutationResult, body: {
        intent: "feedback", expectedAttemptId: sent.attempt, shownRevisionId: sent.revision,
        ...(sent.shownDocument && { shownDocument: sent.shownDocument }), body: sent.body, deliveryKey: sent.deliveryKey, ...(editor?.documentReview ? { documentReview: editor.documentReview } : {}),
      } }),
    // The reader may have been closed and reopened before the reply landed.
    onMutate: () => onDelivered,
    onSuccess: async (_result, { sent, editor }, closeSubmittingReader) => {
      closeSubmittingReader?.();
      if (latest.current?.deliveryKey === sent.deliveryKey) {
        // Another instance of this conversation may have opened during delivery.
        try {
          const persisted = sessionStorage.getItem(key);
          if (!persisted || JSON.parse(persisted).deliveryKey === sent.deliveryKey) save(null);
        } catch { save(null); }
      }
      editor?.clearSubmittedDraft();
      await refresh();
    },
    onError: async error => { if (isApiError(error, "conflict")) await refresh(); },
  });
  return { draft, save, mutation };
}

export function ReviewActions({ feedback, attempt, revision, version, shownDocument, role, label, disabled, canSend, canApprove, approvalDisabled, approve, editor, error, destination }: {
  feedback: ReturnType<typeof useReviewFeedback>; attempt: string; revision: string | null; shownDocument?: string | undefined; version?: number | undefined; role: string;
  label: string; disabled: boolean; canSend: boolean; canApprove: boolean; approvalDisabled: boolean; approve: () => void;
  editor?: ReviewEditorActions | undefined; error?: string | undefined; destination?: string | undefined;
}) {
  const t = useTranslations("mailbox");
  const id = useId();
  const { draft, save, mutation } = feedback;
  const common = useTranslations("inlineReview");
  const [replying, setReplying] = useState(false);
  const showReply = replying || !!draft || !canApprove || approvalDisabled;
  useEffect(() => {
    if (mutation.isSuccess || !canSend) setReplying(false);
  }, [mutation.isSuccess, canSend]);
  const composing = canSend && (replying || !!draft);
  const count = editor?.documentReview?.comments.length ?? 0;
  const commentsOnly = count > 0 && canApprove && !approvalDisabled && !draft;
  const busy = mutation.isPending || disabled || !!editor?.disabled;
  const stale = !!draft && (draft.attempt !== attempt || draft.revision !== revision || draft.shownDocument !== shownDocument);
  const update = (body: string, rebind = false) => {
    const binding = rebind || !draft ? { attempt, revision, version, shownDocument } : draft;
    save(body ? { ...binding, body, deliveryKey: crypto.randomUUID() } : null);
    mutation.reset();
  };
  return <div className="grid min-w-0 gap-3">
    {count > 0 && <p role="status" className="text-sm">{t(composing ? "commentsIncluded" : "commentsUnsent", { count })}</p>}
    {editor?.edited && <p className="text-sm">{t("reviewIncludesEdits")}{!composing && canApprove && !destination && <>{" "}<strong>{label}</strong></>}</p>}
    {destination && <p className="text-sm font-medium">{destination}</p>}
    {!composing && <div className="flex flex-wrap items-center gap-2">
      {canApprove && <Button type="button" variant={count ? "outline" : "default"} className="h-auto min-h-9 whitespace-normal" disabled={busy || stale || approvalDisabled || !!draft?.body.trim()} onClick={approve}>{editor?.edited ? common("approveEdited") : label}</Button>}
      {canSend && !showReply && <Button type="button" variant={count ? "default" : "outline"} disabled={busy} onClick={() => setReplying(true)}>{t("replyToRole", { role })}</Button>}
    </div>}
    {canSend && showReply && <form className="grid gap-2" onSubmit={event => {
      event.preventDefault();
      if (busy || stale) return;
      if (commentsOnly) return editor?.requestRevision();
      if (!draft?.body.trim()) return;
      const editorSubmissionId = editor?.documentReview ? editor.submissionId : undefined;
      const sent = draft.editorSubmissionId === editorSubmissionId ? draft : {
        ...draft, editorSubmissionId, deliveryKey: crypto.randomUUID(),
      };
      save(sent);
      mutation.mutate({ sent, editor });
    }}>
      <label htmlFor={id} className="text-sm font-medium">{t(count && canApprove && !approvalDisabled ? "optionalReviewFeedback" : "reviewFeedback", { role })}</label>
      <Textarea autoFocus={replying} id={id} maxLength={4000} rows={2} disabled={busy} value={draft?.body ?? ""} onChange={e => update(e.target.value)} />
      {stale && <div className="grid justify-items-start gap-2">
        <p role="status" className="text-sm">{draft.version && version && draft.version !== version ? t("reviewReplacedVersions", { previous: draft.version, current: version }) : t("reviewReplaced")}</p>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => update(draft.body, true)}>{t("useCurrentReview")}</Button>
      </div>}
      <div className="flex items-center justify-end gap-2">
        {canApprove && !approvalDisabled && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
          update("");
          setReplying(false);
        }}>{common("cancel")}</Button>}
        <Button type="submit" size="sm" disabled={busy || stale || (!commentsOnly && !draft?.body.trim())}>{commentsOnly ? common("request") : t(mutation.isPending ? "sending" : "sendFeedback")}</Button>
      </div>
    </form>}
    {(mutation.error || error) && <p role="alert" className="text-sm">{mutation.error?.message ?? error}</p>}
  </div>;
}
