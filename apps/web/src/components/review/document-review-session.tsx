"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApprovePayload, TaskInteraction, DocumentReviewTargetResponse, type DocumentReviewSubmit } from "@hindsight-os/shared";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/keys";
import { useCan, useMe } from "@/lib/api/me";
import { InlineDocumentReview, type ReviewActionOptions } from "./inline-document-review";

/** All review surfaces resolve the same sealed approval and share the reviewer's draft. */
export function useDocumentReviewSession(companyId: string, request: TaskInteraction | null) {
  const canAnswer = useCan(companyId, "decisions:answer");
  const me = useMe();
  const userId = me.data?.user.id;
  const path = `/companies/${companyId}/interactions/${request?.id}/document-review`;
  const payload = request?.kind === "approve" ? ApprovePayload.safeParse(request.payload).data : null;
  const eligible = !!request && request.kind === "approve" && request.status === "pending" &&
    !!(payload?.reviewedDocument || payload?.revisionId || payload?.subject?.kind === "document");
  const query = useQuery({
    queryKey: [...queryKeys.company(companyId), "document-review", userId, request?.id, request?.updatedAt],
    queryFn: ({ signal }) => apiFetch(path, { signal, schema: DocumentReviewTargetResponse }),
    enabled: eligible && !!userId && canAnswer,
  });
  const target = query.data?.target;
  const interactionId = request?.id;
  const session = useMemo(() => target && userId && interactionId && canAnswer && eligible
    ? { companyId, userId, interactionId, target, path } : null,
    [target, userId, interactionId, canAnswer, eligible, companyId, path]);
  const status = !eligible ? "ineligible" : me.isError ? "error" : !userId ? "loading"
    : !canAnswer ? "forbidden" : query.isError ? "error" : query.isPending ? "loading" : session ? "ready" : "ineligible";
  return { status, session: status === "ready" ? session : null, userId, canAnswer,
    retry: () => { void (me.isError ? me.refetch() : query.refetch()); } };
}

type Discovery = ReturnType<typeof useDocumentReviewSession>;
type Session = NonNullable<Discovery["session"]>;

export function ReviewDiscoveryStatus({ discovery }: { discovery: Discovery }) {
  const t = useTranslations("inlineReview");
  if (discovery.status === "error") return <div role="alert" className="grid justify-items-start gap-2">
    <p>{t("discoveryError")}</p><Button size="sm" variant="outline" onClick={discovery.retry}>{t("retry")}</Button>
  </div>;
  if (discovery.status === "forbidden") return null;
  return <p role="status">{t("loading")}</p>;
}

/** Keep a visible draft readable if a refetch closes or replaces its approval. */
export function useVisibleReview(discovery: Discovery, scope: string, open: boolean) {
  const [saved, setSaved] = useState<{ scope: string; session: Session } | null>(null);
  const live = discovery.session;
  const previous = open && discovery.canAnswer && saved?.scope === scope && saved.session.userId === discovery.userId ? saved.session : null;
  const sameDocument = previous?.interactionId === live?.interactionId && previous?.target.documentId === live?.target.documentId;
  useEffect(() => {
    if (!open || !discovery.canAnswer) setSaved(null);
    else if (live && (!previous || sameDocument)) setSaved({ scope, session: live });
  }, [scope, open, discovery.canAnswer, live, previous, sameDocument]);
  const session = previous && !sameDocument ? previous : live;
  return { session, stale: !!session && session !== live, dismiss: () => setSaved(null) };
}

export function DocumentReviewSession({ session, slug, approvalLabel, disabledReason, onDone, renderActions, actionsOnly }: ReviewActionOptions & {
  session: Session;
  slug: string;
  approvalLabel?: string | undefined;
  disabledReason?: string | undefined;
  onDone?: (outcome: DocumentReviewSubmit["outcome"]) => void;
}) {
  const cache = useQueryClient();
  const { companyId, userId, interactionId, target, path } = session;
  const storageKey = `document-review:${companyId}:${userId}:${interactionId}:${target.documentId}`;
  return <InlineDocumentReview key={storageKey} storageKey={storageKey} companyId={companyId} documentId={target.documentId}
    snapshotKey={`${target.revisionId}:${target.attemptId ?? ""}`} slug={slug} revision={target.revisionNumber} body={target.body} previousBody={target.previousBody}
    renderActions={renderActions} actionsOnly={actionsOnly} priorAnnotationIds={target.priorAnnotationIds} disabledReason={disabledReason} approvalAction={approvalLabel ?? target.authorizationLabel}
    onSubmit={async (submission) => {
      try {
        await apiFetch(path, { method: "POST", schema: TaskInteraction,
          body: { ...submission, revisionId: target.revisionId, attemptId: target.attemptId } satisfies DocumentReviewSubmit });
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 409) void cache.invalidateQueries({ queryKey: queryKeys.company(companyId) });
        throw error;
      }
      onDone?.(submission.outcome);
      void cache.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    }} />;
}
