"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileVideo } from "lucide-react";
import { useTranslations } from "next-intl";
import { reviewDecisionLabel, ApprovePayload, TaskIdentifier, type Actor, type Artifact, type TaskDetail, type TaskInteraction, type ThreadItem } from "@hindsight-os/shared";
import { Button, RelativeTime, SectionLabel, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useDocument, useRevisions } from "@/lib/api/documents";
import { useApiErrorMessage } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/keys";
import { useAcceptInteraction, useRequestChange, useTaskInteractions } from "@/lib/api/interactions";
import { useUserDirectory } from "@/lib/api/people";
import { useSolution } from "@/lib/api/solutions";
import { useTask, useTaskByIdentifier, useThread } from "@/lib/api/tasks";
import { useWorkProduct } from "@/lib/api/work-products";
import { formatDateTime } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { reviewsItsOutput } from "@/lib/traits";
import { useActorLabel } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentReviewSession, ReviewDiscoveryStatus, useDocumentReviewSession, useVisibleReview } from "./document-review-session";
import { DecisionBar } from "@/components/review/decision-bar";
import { BlockedRequest } from "@/components/tasks/blocked-request";
import { Deliverable, useDeliverableSource } from "@/components/work-products/work-product-deliverable";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { functionHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia, DeliverableText, useDeliverableMedia } from "@/components/teams/deliverable-media";
import { CommitmentLine } from "@/components/business-functions/commitment";
import { DecidedBar, useAfterDecision } from "@/components/teams/use-after-decision";
import { requestLine, withoutTaskKey } from "@/components/teams/waiting-card";

const CHANGES_SHOWN = 6;

/** The effect an `approve` request runs, or null when its payload names none. */
const effectOf = (request: TaskInteraction) => ApprovePayload.safeParse(request.payload).data?.effect ?? null;

/**
 * The request that holds this deliverable before it goes out: pending, or sent back for a change. The newest one wins,
 * because a deliverable sent out once and refreshed opens a new request.
 */
function heldRequest(requests: readonly TaskInteraction[], taskId: string, requestId: string | undefined): TaskInteraction | null {
  const open = requests.filter((request) => request.kind === "approve" && (request.status === "pending" || request.status === "change_requested"));
  // A link from Waiting on you names the request the person pressed.
  if (requestId) return open.find((request) => request.id === requestId) ?? null;
  const sendsThisOut = (request: TaskInteraction) => {
    const effect = effectOf(request);
    return effect?.kind === "send_out" && effect.taskId === taskId;
  };
  return open.filter(sendsThisOut).at(-1) ?? null;
}

/** One line of what changed: a version, a send-back, or a note from a person. */
interface Change {
  id: string;
  text: string;
  at: string;
}

/** One version of the deliverable, as the list of changes reads it. */
interface VersionLine {
  id: string;
  number: number;
  at: string;
}

/** The words of each kind of change. The page fills them from its messages. */
interface ChangeWords {
  version: (number: number) => string;
  sentBack: (actor: Actor | null, note: string) => string;
  note: (actor: Actor, note: string) => string;
}

/**
 * What changed on the deliverable, newest first: its versions, each time a person sent it back, and the notes a
 * person wrote on it.
 *
 * Friction item 6: an agent's comment carries task IDs, links and instructions to other agents. None of it is
 * for the person, so no agent comment shows here.
 */
function changesOf(items: readonly ThreadItem[], versions: readonly VersionLine[], words: ChangeWords): Change[] {
  const changes: Change[] = versions.map((version) => ({ id: version.id, text: words.version(version.number), at: version.at }));
  for (const item of items) {
    if (item.type === "comment" && item.comment.author?.kind === "user") changes.push({ id: item.comment.id, text: words.note(item.comment.author, item.comment.body), at: item.comment.createdAt });
    else if (item.type === "activity" && item.activity.kind === "approval_decided" && item.activity.data.status === "change_requested") {
      const note = typeof item.activity.data.note === "string" ? item.activity.data.note.trim() : "";
      changes.push({ id: item.activity.id, text: words.sentBack(item.activity.actor, note), at: item.activity.createdAt });
    }
  }
  return changes.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, CHANGES_SHOWN);
}

/** True when the artifact is a file the page plays or shows as a picture. Everything else is text to read. */
const isMedia = (artifact: Artifact) => {
  const type = artifact.asset?.contentType ?? "";
  return type.startsWith("video/") || type.startsWith("image/");
};

/** The task, read by its identifier or by its id. The route takes either. */
function useReviewedTask(companyId: string, key: string) {
  const byIdentifier = TaskIdentifier.safeParse(key).success;
  const identified = useTaskByIdentifier(companyId, key, { enabled: byIdentifier });
  const byId = useTask(companyId, key, { enabled: !byIdentifier });
  return byIdentifier ? identified : byId;
}

/**
 * Review a deliverable task, as UX spec section 5.5 describes it.
 *
 * The deliverable is the object on the screen. The video plays. A written deliverable shows in full, rendered.
 * A task of a work product shows the work product's deliverable, as the work product page shows it. An earlier task
 * often wrote it, so the review task itself carries no file. With no deliverable found, the page says so and holds
 * the approval: a person must not approve what they cannot see.
 * Beside it: what it is, who signed it off, what changed, which slot it takes, and the numbers it moves. A line
 * with nothing to say does not show. The link to the task sits at the bottom,
 * small. Two buttons in a bar at the foot of the window: approve, and ask for a change. They answer the `approve`
 * request a rule opened to hold the deliverable before it goes out. After the decision the person goes to the next
 * request, or to the team.
 *
 * With no request to decide, the screen exists only for a function that reviews its output. For every other function
 * it names the task instead, because there is nothing on it to look at.
 */
export function ReviewDeliverablePage({ taskId, requestId }: { taskId: string; requestId?: string | undefined }) {
  const company = useCompany();
  const t = useTranslations("review");
  const item = useReviewedTask(company.id, taskId);
  const work: TaskDetail | undefined = item.data;
  const thread = useThread(company.id, work?.id ?? "", { enabled: work !== undefined });
  // The function's traits decide whether this screen exists, so the page waits for the function list too.
  const { functions, types, isPending: workPending } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const tt = useTranslations("tasks");
  const label = useActorLabel(company.id);
  const directory = useUserDirectory(company.id);
  // The work product carries the type. Its approve word, such as "publish", comes from the type.
  // It also owns the deliverable. The page finds it as the work product page does.
  const workProduct = useWorkProduct(company.id, work?.workProductId ?? "");
  const inWorkProduct = Boolean(work?.workProductId);
  const source = useDeliverableSource(company.id, workProduct.data);
  // A task outside a work product has only the file it produced itself.
  const artifact = work && !inWorkProduct ? media.of(work) : null;
  // A written deliverable keeps its words in a document. The page reads the whole of it and its versions.
  const documentId = inWorkProduct ? source.documentId : (artifact?.documentId ?? null);
  const ownDocument = workProduct.data?.deliverable ?? null;
  const document = useDocument(company.id, inWorkProduct ? null : documentId);
  // The work product's own document lists its versions. Any other document reads them from its revisions.
  const revisions = useRevisions(company.id, documentId ?? "", { enabled: documentId !== null && ownDocument === null });
  const fn = functions.find((candidate) => candidate.id === work?.businessFunctionId) ?? null;
  const solution = useSolution(fn?.solutionKey ?? null);
  // The rule's hold opens one `approve` request on this task. It is pending, or sent back for a change.
  const requests = useTaskInteractions(company.id, work?.id ?? "", { enabled: work !== undefined });
  const held = work ? heldRequest(requests.data ?? [], work.id, requestId) : null;
  const step = held?.status === "pending" ? held : null;
  const discovery = useDocumentReviewSession(company.id, step);
  const { session, stale, dismiss } = useVisibleReview(discovery, work?.id ?? taskId, true);
  const ti = useTranslations("inlineReview");
  const asked = held?.status === "change_requested" ? held : null;
  // Who signed it off: the requests on this task a person or an agent already approved.
  const signedOff = (requests.data ?? []).filter((request) => request.kind === "approve" && request.status === "accepted" && request.id !== held?.id);
  const nameOf = (actor: Actor | null): string => {
    const person = actor?.kind === "user" ? directory.data?.items.find((entry) => entry.userId === actor.id)?.displayName : undefined;
    return person ?? label(actor) ?? tt("someone");
  };
  const approve = useAcceptInteraction(company.id);
  const revise = useRequestChange(company.id);
  const parsedHold = ApprovePayload.safeParse(held?.payload);
  // A person cannot approve a request the page cannot read.
  const unreadable = held !== null && !parsedHold.success;
  const errorMessage = useApiErrorMessage();
  const { decided, after } = useAfterDecision(company.id, company.slug, work?.businessFunctionId ?? null);
  const td = useTranslations("workProduct.decision");
  const [onScreen, setOnScreen] = useState<string | null>(null);
  const client = useQueryClient();
  /*
   * MYORGA-818: the request names the version it shows. When a newer version exists, the bar says the work changed,
   * and a version-bound attempt stays closed until the agent asks for approval of the new version.
   */
  const newestRevisionId = workProduct.data?.deliverable?.revisions[0]?.id ?? null;
  const askedRevisionId = parsedHold.data?.revisionId;
  const workChanged = askedRevisionId !== undefined && newestRevisionId !== null && askedRevisionId !== newestRevisionId;
  const outdatedAttempt = workChanged && Boolean(parsedHold.data?.requestAttemptId);
  // A yes approves the version on screen. The server refuses it when that is not the newest.
  const seenRevisionId = onScreen ?? newestRevisionId;
  const shownAttempt = parsedHold.data?.requestAttemptId ? { shownAttemptId: parsedHold.data.requestAttemptId } : {};
  const shownRevision = askedRevisionId !== undefined && seenRevisionId !== null ? { shownRevision: seenRevisionId } : {};

  if (item.isPending || workPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (item.error || !work) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={item.error} onRetry={() => void item.refetch()} />
      </PageContainer>
    );
  }

  const taskHref = `/c/${company.slug}/tasks/${work.identifier}`;
  // A request title can end with a task key. The person reads the name of the work there.
  const stepTitle = step ? withoutTaskKey(requestLine(step.title), work.identifier, workProduct.data?.title ?? work.title) : null;

  // The function says whether a person looks at its output. A person chases one invoice and never looks at it.
  if (requests.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} crumbs={[{ label: work.title }]} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (!reviewsItsOutput(fn) && !step && !session) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} crumbs={[{ label: work.title }]} />
        <EmptyState icon={FileVideo} title={t("nothingReviewed")} description={t("nothingReviewedDetail", { title: work.title })} />
        <Link href={taskHref} className="text-[12px] text-primary hover:underline">
          {t("openTheTask")}
        </Link>
      </PageContainer>
    );
  }

  const type = workProduct.data ? types.get(workProduct.data.type.id) : undefined;
  const sendOutLabel = parsedHold.data?.effect?.kind === "send_out"
    ? parsedHold.data.effect.scope ? reviewDecisionLabel(parsedHold.data) ?? undefined : type?.completedBy ? t("approveAnd", { act: type.completedBy }) : undefined
    : undefined;
  const versions: VersionLine[] = ownDocument
    ? ownDocument.revisions.map((revision) => ({ id: revision.id, number: revision.number, at: revision.createdAt }))
    : (revisions.data ?? []).map((revision) => ({ id: revision.id, number: revision.revisionNumber, at: revision.createdAt }));
  const changed = changesOf(thread.data?.items ?? [], versions, {
    version: (number) => t("version", { number }),
    sentBack: (actor, note) => (note ? t("sentBackWith", { name: nameOf(actor), note }) : t("sentBackBy", { name: nameOf(actor) })),
    note: (actor, note) => t("noteFrom", { name: nameOf(actor), note }),
  });
  const decisionStep = discovery.canAnswer && !session ? step : null;
  const busy = approve.isPending || revise.isPending;
  const played = artifact && isMedia(artifact) ? artifact : null;
  // The whole text: the document's current version, else the artifact's own words. The task's description is the
  // instruction to the agent. It is never the deliverable.
  const fullText = document.data?.currentRevision.body ?? artifact?.body ?? artifact?.preview ?? "";
  const loading = inWorkProduct ? workProduct.isPending || source.isPending : media.isPending || (documentId !== null && document.isPending);
  // Nothing to show: the page says so and the person cannot approve.
  const missing = !loading && (inWorkProduct ? workProduct.data === undefined || !source.found : artifact === null);
  const narrow = inWorkProduct ? source.media : played !== null;
  const reports = (solution.data?.reports ?? []).map((report) => report.name).join(", ");
  const promises = fn?.commitment ? fn : null;

  return (
    <PageContainer className={step ? "min-h-full" : undefined}>
      <PageHeader title={t("title")} crumbs={fn ? [{ label: fn.name, href: functionHref(company.slug, fn.slug) }, { label: work.title }] : [{ label: work.title }]} />

      {/* What the person must do comes first. The task's name is secondary. */}
      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{stepTitle ?? work.title}</h2>
        {step ? <p className="mt-1 text-[13px] text-foreground">{work.title}</p> : null}
        <p className="mt-1 text-[13px] text-muted-foreground">{type ? t("whatItIs", { type: type.label, fn: fn?.name ?? "" }) : t("whatItIsUntyped", { fn: fn?.name ?? "" })}</p>
      </header>

      {unreadable ? <BlockedRequest /> : null}

      {/* A video keeps its narrow player. A written deliverable takes the wide column: it is what the person reads. */}
      <div className={narrow ? "grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]" : "grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]"}>
        {/* The deliverable itself, first and largest. Everything else on this screen is about it. */}
        <div className="flex min-w-0 flex-col gap-3">
          {session && !decided ? (
            <>
              <DocumentReviewSession session={session} slug={company.slug} approvalLabel={sendOutLabel} disabledReason={stale ? ti("conflict", { revision: session.target.revisionNumber }) : undefined} onDone={outcome =>
                after(session.interactionId, t(outcome === "approve" ? "approvedToast" : "changeToast", { title: stepTitle ?? session.target.title }))} />
              {stale && discovery.status === "error" && <ReviewDiscoveryStatus discovery={discovery} />}
              {stale && <Button variant="outline" onClick={dismiss}>{ti("closeDraft")}</Button>}
            </>
          ) : loading ? (
            <Skeleton data-testid="deliverable-loading" className="h-64 w-full" />
          ) : missing ? (
            <EmptyState icon={FileVideo} title={t("noDeliverable")} description={t("noDeliverableDetail", { title: work.title })} />
          ) : inWorkProduct && workProduct.data ? (
            // The same deliverable, versions and all, that the work product page shows.
            <Deliverable item={workProduct.data} companyId={company.id} slug={company.slug} onShown={setOnScreen} />
          ) : played ? (
            <DeliverableMedia artifact={played} className="aspect-[9/16] max-h-[70vh]" />
          ) : fullText.trim() ? (
            // A text deliverable, read in full: this is what the person approves.
            <DeliverableText text={fullText} slug={company.slug} />
          ) : (
            <DeliverableMedia artifact={artifact} className="aspect-[9/16] max-h-[70vh]" />
          )}
        </div>

        {/* Beside a long document the decision stays in view while the person reads. */}
        <div className={narrow ? "flex min-w-0 flex-col gap-5" : "flex min-w-0 flex-col gap-5 lg:sticky lg:top-6 lg:self-start"}>
          <section className="flex flex-col gap-2">
            <SectionLabel>{t("signedOff")}</SectionLabel>
            {signedOff.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("nobodySignedOff")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {signedOff.map((done) => (
                  <li key={done.id} className="text-[13px] text-foreground">
                    {t("signedOffBy", { name: nameOf(done.resolvedBy), when: formatDateTime(done.resolvedAt ?? done.updatedAt) })}
                  </li>
                ))}
              </ul>
            )}
            {held ? <ApprovalChain request={held} /> : null}
          </section>

          {changed.length > 0 ? (
            <section className="flex flex-col gap-2">
              <SectionLabel>{t("whatChanged")}</SectionLabel>
              <ul className="flex flex-col gap-1">
                {changed.map((change) => (
                  <li key={change.id} className="flex items-start justify-between gap-3 text-[13px]">
                    <span className="min-w-0 break-words text-foreground">{change.text}</span>
                    <RelativeTime at={change.at} className="shrink-0 text-[12px] text-muted-foreground" />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {promises || reports ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
              {promises ? (
                <>
                  <dt className="text-muted-foreground">{t("slot")}</dt>
                  <dd className="min-w-0 text-foreground">
                    <CommitmentLine fn={promises} />
                  </dd>
                </>
              ) : null}
              {reports ? (
                <>
                  <dt className="text-muted-foreground">{t("metric")}</dt>
                  <dd className="min-w-0 text-foreground">{reports}</dd>
                </>
              ) : null}
            </dl>
          ) : null}

          {step === null ? (
            <p className="text-[13px] text-muted-foreground">{asked ? t("sentBack", { when: formatDateTime(asked.resolvedAt ?? asked.updatedAt) }) : t("nothingToDecide")}</p>
          ) : null}

          {/* Small, and at the bottom: the task behind the deliverable is not what this screen is for. */}
          <footer className="flex flex-wrap gap-3 border-t border-border pt-3 text-[11px] text-muted-foreground">
            <Link href={taskHref} className="hover:text-foreground hover:underline">
              {work.identifier}
            </Link>
          </footer>
        </div>
      </div>

      {decided ? (
        <DecidedBar decided={decided} />
      ) : decisionStep && discovery.status !== "ineligible" ? <ReviewDiscoveryStatus discovery={discovery} /> : decisionStep ? (
        <DecisionBar
          key={decisionStep.id}
          title={stepTitle ?? decisionStep.title}
          approveLabel={sendOutLabel ?? t("approve")}
          approveDisabled={unreadable || loading || missing}
          busy={busy}
          closed={outdatedAttempt ? <span role="status" className="rounded-md border border-border bg-background px-3 py-2 text-[13px] text-warning-text">{td("newReviewNeeded")}</span> : undefined}
          onApprove={() =>
            approve.mutate(
              { interactionId: decisionStep.id, body: { ...shownRevision, ...shownAttempt } },
              {
                onSuccess: () => after(decisionStep.id, t("approvedToast", { title: stepTitle ?? decisionStep.title })),
                // A refusal, such as a newer version, reads the work product and the request again, so the page shows the newest.
                onError: () => void client.invalidateQueries({ queryKey: queryKeys.company(company.id) }),
              },
            )
          }
          onAskForAChange={(note) => revise.mutate({ interactionId: decisionStep.id, body: { note, ...shownAttempt } }, {
            onSuccess: () => after(decisionStep.id, t("changeToast", { title: stepTitle ?? decisionStep.title })),
            onError: () => void client.invalidateQueries({ queryKey: queryKeys.company(company.id) }),
          })}
        >
          {missing ? (
            <p role="status" className="text-[12px] text-danger-text">
              {t("cannotApproveUnseen")}
            </p>
          ) : null}
          {workChanged && !outdatedAttempt ? (
            <p data-testid="decision-changed" role="status" className="text-[12px] text-warning-text">
              {td("workChanged")}
            </p>
          ) : null}
          {approve.error || revise.error ? (
            <p role="alert" className="text-[12px] text-danger-text">
              {errorMessage(approve.error ?? revise.error)}
            </p>
          ) : null}
        </DecisionBar>
      ) : null}
    </PageContainer>
  );
}
