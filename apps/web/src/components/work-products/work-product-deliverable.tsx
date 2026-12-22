"use client";

import { documentReviewHref } from "@/lib/document-review-href";
import { useEffect, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FileText, Film, Image as ImageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ApprovePayload, interactionHoldsTask, type Artifact, type Document as DocumentRow, type TaskInteraction, type WorkProductDetail } from "@hindsightai/shared";
import { Button, IconButton, RelativeTime, Skeleton, Textarea } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { fetchDocuments, useDocument, useRevision } from "@/lib/api/documents";
import { queryKeys } from "@/lib/api/keys";
import { useAcceptInteraction, useRejectInteraction, useRequestChange, useTaskInteractions } from "@/lib/api/interactions";
import { formatDateTime } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { useAgentLabel } from "@/components/actor-chip";
import { DocumentReader } from "@/components/inbox/document-reader";
import { DocumentReviewSession, ReviewDiscoveryStatus, useDocumentReviewSession, useVisibleReview } from "@/components/review/document-review-session";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { BlockedRequest } from "@/components/tasks/blocked-request";
import { DeliverableMedia, DeliverableText } from "@/components/teams/deliverable-media";
import { isOpenTask } from "@/components/teams/work-board";

const taskHref = (slug: string, identifier: string): string => `/c/${slug}/tasks/${identifier}`;

/** The open task of the work product that waits on the person. Null when none waits. */
const waitingTask = (item: WorkProductDetail) => item.tasks.items.filter(isOpenTask).find((task) => task.waitsOnPerson) ?? null;

/** The pending request that waited longest. A task usually holds one. A question that does not stop its task is no decision on the work. */
const oldestPending = (requests: readonly TaskInteraction[]): TaskInteraction | null =>
  [...requests].filter((request) => request.status === "pending" && interactionHoldsTask(request.payload)).sort((a, b) => a.pendingSince.localeCompare(b.pendingSince))[0] ?? null;

/**
 * The decision the person owes on this work product, at the top of its page.
 *
 * It reads the pending request of the open task that waits on the person. An `approve` request shows Approve and
 * Send back here; Send back needs a note. Every other kind shows the task page's own form for it. The answer goes
 * through the same request mutations as the task page. They refresh every query of the organization, so the work
 * product reads again after a decision.
 */
export function DecisionBar({ item, companyId, slug, onScreenRevisionId = null }: { item: WorkProductDetail; companyId: string; slug: string; onScreenRevisionId?: string | null }) {
  const t = useTranslations("workProduct.decision");
  const task = waitingTask(item);
  const requests = useTaskInteractions(companyId, task?.id ?? "", { enabled: task !== null });
  const label = useAgentLabel(companyId);
  const { types } = useTeamWork(companyId);
  const request = oldestPending(requests.data ?? []);
  const discovery = useDocumentReviewSession(companyId, request);
  const ti = useTranslations("inlineReview");
  const [reviewOpen, setReviewOpen] = useState(false);
  const { session, stale } = useVisibleReview(discovery, item.id, reviewOpen);
  const reader = session && <DocumentReader title={session.target.title} body={session.target.body} version={session.target.revisionNumber}
    slug={slug} open={reviewOpen} onOpenChange={setReviewOpen} footer={null} wide>
    {discovery.status === "error" && <ReviewDiscoveryStatus discovery={discovery} />}
    <DocumentReviewSession session={session} slug={slug} disabledReason={stale ? ti("conflict", { revision: session.target.revisionNumber }) : undefined}
      onDone={() => setReviewOpen(false)} />
  </DocumentReader>;
  if (!reviewOpen && item.pendingDocumentReview && (item.pendingDocumentReview.taskId !== task?.id || item.pendingDocumentReview.threadId !== request?.requestThreadId)) {
    const review = item.pendingDocumentReview;
    return <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
      <p className="font-medium">{t("awaitingVersion", { version: review.revisionNumber })}</p>
      <Link className="font-medium text-primary hover:underline" href={documentReviewHref(slug, review)}>{t("openReview")}</Link>
    </section>;
  }
  if (!task || !request) return reviewOpen ? reader : null;

  // The asking agent, by name. The task's agent stands in when the agent list has not loaded.
  const agentName = (request.requestedByAgentId ? label({ id: request.requestedByAgentId }) : null) ?? (task.assignee?.kind === "agent" ? task.assignee.name : null);
  const act = types.get(item.type.id)?.completedBy ?? null;

  return (
    <section data-testid="decision-bar" aria-label={t("label")} className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-warning-text">{t("label")}</p>
          <p data-testid="decision-asked" className="mt-1 text-[15px] font-medium text-foreground">
            {request.title}
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {agentName ? t("asks", { name: agentName }) : t("asksNobody")} · <RelativeTime at={request.pendingSince} prefix={t("waiting")} /> ·{" "}
            <Link href={taskHref(slug, task.identifier)} className="font-medium text-primary hover:underline">
              {task.identifier}
            </Link>
          </p>
        </div>
        {reader ?? (discovery.status !== "ineligible" ? <ReviewDiscoveryStatus discovery={discovery} /> : request.kind === "approve" ? <ApproveActions request={request} companyId={companyId} act={act} newestRevisionId={item.deliverable?.revisions[0]?.id ?? null} onScreenRevisionId={onScreenRevisionId} /> : null)}
      </div>
      {request.kind === "approve" ? null : <InteractionCard interaction={request} companyId={companyId} />}
    </section>
  );
}

/**
 * Approve, and Send back with a note. A held tool call or a hire runs as it was sealed, so nobody can change it:
 * the person declines it.
 *
 * A request names the version of the deliverable it shows. When a newer version exists, the bar says the video
 * changed. Approve names the version on screen. The server refuses it when that is not the newest (MYORGA-818).
 */
function ApproveActions({ request, companyId, act, newestRevisionId, onScreenRevisionId }: { request: TaskInteraction; companyId: string; act: string | null; newestRevisionId: string | null; onScreenRevisionId: string | null }) {
  const t = useTranslations("workProduct.decision");
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const decline = useRejectInteraction(companyId);
  const [note, setNote] = useState<string | null>(null);
  const parsed = ApprovePayload.safeParse(request.payload);
  const payload = parsed.data ?? null;
  const effect = payload?.effect;
  const sealed = effect?.kind === "run_tool_call" || effect?.kind === "hire_agent";
  const changed = payload?.revisionId !== undefined && newestRevisionId !== null && payload.revisionId !== newestRevisionId;
  const seen = onScreenRevisionId ?? newestRevisionId;
  const shownAttempt = payload?.requestAttemptId ? { shownAttemptId: payload.requestAttemptId } : {};
  const shown = { ...shownAttempt, ...(payload?.revisionId !== undefined && seen !== null ? { shownRevision: seen } : {}) };
  const busy = accept.isPending || change.isPending || decline.isPending;

  if (note !== null) {
    return (
      <div className="flex w-full flex-col gap-2">
        <Textarea aria-label={t("note")} autoFocus rows={3} placeholder={t("notePlaceholder")} value={note} onChange={(event) => setNote(event.target.value)} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setNote(null)}>
            {t("cancel")}
          </Button>
          <Button size="sm" disabled={busy || note.trim() === ""} onClick={() => change.mutate({ interactionId: request.id, body: { note: note.trim(), ...shownAttempt } }, { onSuccess: () => setNote(null) })}>
            {t("sendBack")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-3 sm:w-auto sm:max-w-[320px]">
      {parsed.success ? null : <BlockedRequest />}
      {changed ? (
        <p data-testid="decision-changed" role="status" className="text-[13px] text-warning-text">
          {t("workChanged")}
        </p>
      ) : null}
      <div className="flex shrink-0 flex-wrap gap-2">
        {sealed ? (
          <Button variant="outline" disabled={busy} onClick={() => decline.mutate({ interactionId: request.id, body: { reason: "", ...shownAttempt } })}>
            {t("decline")}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => setNote("")}>
            {t("sendBack")}
          </Button>
        )}
        <Button disabled={busy || !parsed.success} onClick={() => accept.mutate({ interactionId: request.id, body: { ...shown } })}>
          {act ? t("approveAnd", { act }) : t("approve")}
        </Button>
      </div>
    </div>
  );
}

/** True when the artifact is a file the page plays or shows as a picture. */
const isMedia = (artifact: Artifact) => {
  const type = artifact.asset?.contentType ?? "";
  return type.startsWith("video/") || type.startsWith("image/");
};

/** One version of the deliverable: an artifact, or a document a task of the work product wrote. */
export interface DeliverableVersion {
  key: string;
  title: string;
  at: string;
  taskId: string | null;
  artifactId: string | null;
  documentId: string | null;
}

/**
 * The versions of the deliverable, newest first.
 *
 * An agent hands over its work as a document on its task. The documents with the key of the newest document are the
 * versions: a draft written again on a later task is version 2. A document with another key, such as an outline, is
 * a working note and is not a version. With no task document, the artifacts of the work product are the versions.
 */
export function deliverableVersions(documents: readonly DocumentRow[], artifacts: WorkProductDetail["artifacts"]): DeliverableVersion[] {
  const newest = [...documents].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const key = newest[0]?.key;
  if (key !== undefined) {
    return newest
      .filter((row) => row.key === key)
      .map((row) => ({ key: `document:${row.id}`, title: row.title, at: row.updatedAt, taskId: row.ownerKind === "task" ? row.ownerId : null, artifactId: null, documentId: row.id }));
  }
  return artifacts.map((artifact) => ({ key: `artifact:${artifact.id}`, title: artifact.title, at: artifact.createdAt, taskId: artifact.taskId, artifactId: artifact.id, documentId: null }));
}

/** The documents that the tasks of the work product wrote. With `enabled` false, the hook reads nothing. */
function useTaskDocuments(companyId: string, item: WorkProductDetail | undefined, enabled = true) {
  const results = useQueries({
    queries: (enabled ? (item?.tasks.items ?? []) : []).map((task) => ({
      queryKey: queryKeys.documents(companyId, "task", task.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchDocuments(companyId, { ownerKind: "task", ownerId: task.id }, signal),
    })),
  });
  return { isPending: results.some((result) => result.isPending), rows: results.flatMap((result) => result.data ?? []) };
}

/** Where the deliverable of a work product is. `found` is false when the work product has none yet. */
export interface DeliverableSource {
  isPending: boolean;
  found: boolean;
  /** The document that holds the newest version. Null for a file with no document. */
  documentId: string | null;
  /** True when the newest version is a video or a picture with no text beside it. */
  media: boolean;
}

// The absence of a draft is also normal while an agent is working. A task
// document may be research for someone else. Keep it on its source task.
// Preserve the historical fallback for items without an outcome and prior handoffs.
function canInferVersions(item: WorkProductDetail) {
  const outcome = item.outcome;
  return !item.deliverable && !item.type.deliverableMedia &&
    !(outcome?.open && outcome.status === "unverified" && !outcome.handedOverAt &&
      !outcome.delivery && !outcome.revisionId && !item.approved && !item.sentOutAt && !item.closedAt);
}

/**
 * The deliverable of a work product, found the same way `Deliverable` finds it. The review page uses it to know if
 * there is a deliverable to show, and which document holds its versions.
 *
 * The work product's own document comes first. Then the newest document a task of the work product wrote. Then the
 * work product's artifacts, which include the artifacts of its tasks.
 */
export function useDeliverableSource(companyId: string, item: WorkProductDetail | undefined): DeliverableSource {
  const guessed = item !== undefined && canInferVersions(item);
  const documents = useTaskDocuments(companyId, item, guessed);
  // A type that declares its media shows only the file a version names, so nothing is guessed for it (MYORGA-818).
  const newest = item && guessed ? (deliverableVersions(documents.rows, item.artifacts)[0] ?? null) : null;
  const artifact = useArtifact(companyId, newest?.artifactId ?? null);
  if (!item) return { isPending: true, found: false, documentId: null, media: false };
  if (item.deliverable) return { isPending: false, found: true, documentId: item.deliverable.documentId, media: false };
  if (!newest) return { isPending: documents.isPending, found: false, documentId: null, media: false };
  const documentId = newest.documentId ?? artifact.data?.documentId ?? null;
  return { isPending: newest.artifactId !== null && artifact.isPending, found: true, documentId, media: artifact.data ? isMedia(artifact.data) : false };
}

/**
 * The deliverable itself, as the main content of the page: the newest version, in full. A document renders as
 * Markdown. A video plays and an image shows. A switch steps through the older versions.
 *
 * The work product's own document holds the deliverable, and its revisions are the versions. A work product made
 * before that document existed has none (`deliverable` is null). Only then does the page guess the versions from the
 * documents its tasks wrote and from its artifacts.
 */
export function Deliverable({ item, companyId, slug, onShown, initialRevisionId, useDocumentHeading }: { item: WorkProductDetail; useDocumentHeading?: boolean | undefined; companyId: string; slug: string; initialRevisionId?: string | undefined; onShown?: ((revisionId: string | null) => void) | undefined }) {
  const t = useTranslations("workProduct.deliverable");
  if (initialRevisionId && !item.deliverable?.revisions.some((revision) => revision.id === initialRevisionId)) {
    return <p className="text-sm text-muted-foreground">{t("versionUnavailable")}</p>;
  }
  if (item.deliverable) return <DeliverableDocument useDocumentHeading={useDocumentHeading} item={item} deliverable={item.deliverable} companyId={companyId} slug={slug} onShown={onShown} initialRevisionId={initialRevisionId} />;
  return <GuessedDeliverable item={item} companyId={companyId} slug={slug} />;
}

/**
 * The work product's deliverable document. The switch walks its revisions, newest first. Each version names who
 * wrote it, when, for which task, and its note. The picture or video of the version on screen shows above the text.
 *
 * A version plays the one file it names (`mediaArtifactId`), and nothing else. Only the server sets it, from a
 * hand-over with `deliverable: true`. A version that names none says so where the player would be. On 2026-11-22 the
 * page of Short 6 played the newest video, a 10 s working clip, for approval (MYORGA-818).
 */
function DeliverableDocument({ item, deliverable, companyId, slug, onShown, initialRevisionId, useDocumentHeading }: { item: WorkProductDetail; useDocumentHeading?: boolean | undefined; deliverable: NonNullable<WorkProductDetail["deliverable"]>; companyId: string; slug: string; initialRevisionId?: string | undefined; onShown?: ((revisionId: string | null) => void) | undefined }) {
  const t = useTranslations("workProduct.deliverable");
  const revisions = deliverable.revisions;
  const [selected, setSelected] = useState(initialRevisionId);
  const at = Math.max(0, revisions.findIndex((revision) => revision.id === selected));
  const shown = revisions[at] ?? null;
  // The page tells the decision which version is on screen, so a yes approves what the person sees.
  const shownId = shown?.id ?? null;
  useEffect(() => onShown?.(shownId), [onShown, shownId]);
  // The detail carries the current body. An older version reads its body by its number.
  const older = useRevision(companyId, deliverable.documentId, at > 0 && shown ? shown.number : null);
  // Only a type that declares its media says so when a version names no file. Nothing infers it from the files.
  const mediaKind = item.type.deliverableMedia;
  const mediaId = shown?.mediaArtifactId ?? null;
  const media = useArtifact(companyId, mediaId);
  const loading = (at > 0 && older.isPending) || (mediaId !== null && media.isPending);
  const body = at === 0 ? deliverable.body : (older.data?.body ?? "");
  // Promote only a plain Markdown title. Keep rich headings, review sources
  // and edit offsets intact. Use the selected revision, including older drafts.
  const heading = useDocumentHeading && deliverable.format === "markdown"
    ? /^# +([^\r\n*_\x60<>[\]\\#]+?) *\r?\n/.exec(body) : null;
  const text = heading ? body.slice(heading[0].length) : body;
  const task = shown?.taskId ? item.tasks.items.find((candidate) => candidate.id === shown.taskId) : undefined;
  const by = shown?.author?.name ?? null;
  const total = revisions.length;

  return (
    <section data-testid="deliverable" className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {useDocumentHeading ? (
            <h2 data-testid="deliverable-title" className="break-words text-2xl font-semibold">{heading?.[1] ?? deliverable.title}</h2>
          ) : (
            <h3 data-testid="deliverable-title" className="text-base font-semibold">{deliverable.title}</h3>
          )}
          {total === 1 && shown && <span className="text-sm font-medium">{t("singleVersion", { number: shown.number })}</span>}
          {shown ? (
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">
              {by ? t("writtenBy", { name: by, date: formatDateTime(shown.createdAt) }) : t("written", { date: formatDateTime(shown.createdAt) })}
              {task ? (
                <>
                  {" "}
                  <Link href={taskHref(slug, task.identifier)} className="font-mono text-[12px] text-primary hover:underline">
                    {task.identifier}
                  </Link>
                </>
              ) : null}
            </p>
          ) : null}
          {shown?.note ? (
            <p data-testid="deliverable-note" className="mt-0.5 text-[12.5px] text-foreground">
              {shown.note}
            </p>
          ) : null}
        </div>
        {total > 1 ? (
          <div className="flex items-center gap-1 text-[12.5px] text-muted-foreground">
            <IconButton aria-label={t("older")} variant="outline" disabled={at >= total - 1} onClick={() => setSelected(revisions[at + 1]?.id)}>
              <ChevronLeft aria-hidden />
            </IconButton>
            <span data-testid="deliverable-version" className="tabular-nums">
              {t("version", { number: total - at, total })}
            </span>
            <IconButton aria-label={t("newer")} variant="outline" disabled={at === 0} onClick={() => setSelected(revisions[at - 1]?.id)}>
              <ChevronRight aria-hidden />
            </IconButton>
          </div>
        ) : null}
      </header>
      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          {mediaId !== null && media.data?.asset ? (
            <DeliverableMedia artifact={media.data} className={media.data.asset?.contentType.startsWith("video/") ? "aspect-[9/16] max-h-[70vh]" : "h-auto"} />
          ) : mediaId === null && mediaKind !== null ? (
            <p data-testid="deliverable-no-media" className="flex items-center gap-3 rounded-lg border border-dashed border-border bg-card p-4 text-[13px] text-muted-foreground">
              {mediaKind === "video" ? <Film className="size-4 shrink-0" aria-hidden /> : mediaKind === "image" ? <ImageIcon className="size-4 shrink-0" aria-hidden /> : <FileText className="size-4 shrink-0" aria-hidden />}
              {mediaKind === "video" ? t("noVideo") : mediaKind === "image" ? t("noPicture") : t("noFile")}
            </p>
          ) : null}
          {shown?.sameFileAs && mediaKind ? (
            <p data-testid="deliverable-same-file" className="text-[12.5px] text-muted-foreground">
              {mediaKind === "video" ? t("sameVideo", { number: shown.sameFileAs }) : t(mediaKind === "image" ? "samePicture" : "sameFile", { number: shown.sameFileAs })}
            </p>
          ) : null}
          {text.trim() ? <DeliverableText text={text} slug={slug} /> : null}
        </>
      )}
    </section>
  );
}

/**
 * A work product from before the deliverable document: the versions are guessed from the documents its tasks wrote,
 * else from its artifacts. Kept for old rows only. A new work product always has its own document once written.
 */
function GuessedDeliverable({ item, companyId, slug }: { item: WorkProductDetail; companyId: string; slug: string }) {
  const t = useTranslations("workProduct.deliverable");
  // Index 0 is the newest version.
  const [index, setIndex] = useState(0);
  const guessed = canInferVersions(item);
  const documents = useTaskDocuments(companyId, item, guessed);
  // A type that declares its media shows only the file a version names, so nothing is guessed for it (MYORGA-818).
  const versions = guessed ? deliverableVersions(documents.rows, item.artifacts) : [];
  const shown = versions[Math.min(index, Math.max(versions.length - 1, 0))] ?? null;
  const artifact = useArtifact(companyId, shown?.artifactId ?? null);
  const document = useDocument(companyId, shown?.documentId ?? artifact.data?.documentId ?? null);

  if (!shown && documents.isPending) return <Skeleton data-testid="deliverable-loading" className="h-64 w-full" />;
  if (!shown && !item.type.isDeliverable) return null;
  if (!shown) {
    const stage = item.stages.find((candidate) => candidate.id === item.stage?.id);
    const name = stage?.ownerAgentName ?? item.tasks.items.filter(isOpenTask).find((task) => task.assignee?.kind === "agent")?.assignee?.name ?? null;
    return (
      <section data-testid="deliverable" className="flex items-center gap-3 rounded-lg border border-dashed border-border bg-card p-4 text-[13px] text-muted-foreground">
        <FileText className="size-4 shrink-0" aria-hidden />
        {name ? t("notYet", { name }) : t("notYetNobody")}
      </section>
    );
  }

  const number = versions.length - index;
  const full = artifact.data ?? null;
  const documentId = shown.documentId ?? full?.documentId ?? null;
  const loading = (shown.artifactId !== null && artifact.isPending) || (documentId !== null && document.isPending);
  const text = document.data?.currentRevision.body ?? full?.body ?? full?.preview ?? "";
  const task = shown.taskId ? item.tasks.items.find((candidate) => candidate.id === shown.taskId) : undefined;
  // Who handed it over: the agent that made the artifact, else the agent of the task that wrote the document.
  const by = full?.producedByAgentName ?? (task?.assignee?.kind === "agent" ? task.assignee.name : null);

  return (
    <section data-testid="deliverable" className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 data-testid="deliverable-title" className="text-[16px] font-semibold text-foreground">
            {shown.title}
          </h3>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {by ? t("handedOverBy", { name: by, date: formatDateTime(shown.at) }) : t("handedOver", { date: formatDateTime(shown.at) })}
            {task ? (
              <>
                {" "}
                <Link href={taskHref(slug, task.identifier)} className="font-mono text-[12px] text-primary hover:underline">
                  {task.identifier}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        {versions.length > 1 ? (
          <div className="flex items-center gap-1 text-[12.5px] text-muted-foreground">
            <IconButton aria-label={t("older")} variant="outline" disabled={index >= versions.length - 1} onClick={() => setIndex(index + 1)}>
              <ChevronLeft aria-hidden />
            </IconButton>
            <span data-testid="deliverable-version" className="tabular-nums">
              {t("version", { number, total: versions.length })}
            </span>
            <IconButton aria-label={t("newer")} variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>
              <ChevronRight aria-hidden />
            </IconButton>
          </div>
        ) : null}
      </header>
      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : full && isMedia(full) ? (
        <DeliverableMedia artifact={full} className={full.asset?.contentType.startsWith("video/") ? "aspect-[9/16] max-h-[70vh]" : "h-auto"} />
      ) : text.trim() ? (
        <DeliverableText text={text} slug={slug} />
      ) : (
        <DeliverableMedia artifact={full} className="h-24" />
      )}
    </section>
  );
}
