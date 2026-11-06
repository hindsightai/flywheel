"use client";

import { useState } from "react";
import { FileVideo } from "lucide-react";
import { useTranslations } from "next-intl";
import { ApprovePayload, TaskIdentifier, type Actor, type Artifact, type DocumentRevisionSummary, type TaskDetail, type TaskInteraction, type ThreadItem } from "@hindsight-os/shared";
import { Button, RelativeTime, SectionLabel, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useDocument, useRevisions } from "@/lib/api/documents";
import { useApiErrorMessage } from "@/lib/api/errors";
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
import { BlockedRequest, PreviewLead, usePreviewGate } from "@/components/work-products/pull-request-card";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { functionHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia, DeliverableText, useDeliverableMedia } from "@/components/teams/deliverable-media";
import { CommitmentLine } from "@/components/teams/function-card";

const CHANGES_SHOWN = 6;

/** The effect an `approve` request runs, or null when its payload names none. */
const effectOf = (request: TaskInteraction) => ApprovePayload.safeParse(request.payload).data?.effect ?? null;

/**
 * The request that holds this deliverable before it goes out: pending, or sent back for a change. The newest one wins,
 * because a deliverable sent out once and refreshed opens a new request.
 */
function heldRequest(requests: readonly TaskInteraction[], taskId: string): TaskInteraction | null {
  const sendsThisOut = (request: TaskInteraction) => {
    const effect = effectOf(request);
    return effect?.kind === "send_out" && effect.taskId === taskId;
  };
  return requests.filter((request) => request.kind === "approve" && (request.status === "pending" || request.status === "change_requested") && sendsThisOut(request)).at(-1) ?? null;
}

/** One line of what changed: a version, a send-back, or a note from a person. */
interface Change {
  id: string;
  text: string;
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
function changesOf(items: readonly ThreadItem[], revisions: readonly DocumentRevisionSummary[], words: ChangeWords): Change[] {
  const changes: Change[] = revisions.map((revision) => ({ id: revision.id, text: words.version(revision.revisionNumber), at: revision.createdAt }));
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
 * Beside it: what it is, who signed it off, what changed, which slot it takes, and the numbers it moves. A line
 * with nothing to say does not show. The link to the task sits at the bottom,
 * small. Two buttons: approve, and ask for a change. They answer the `approve` request a rule opened to hold the
 * deliverable before it goes out.
 *
 * The screen exists only for a function that reviews its output. For every other function it names the task
 * instead, because there is nothing on it to look at.
 */
export function ReviewDeliverablePage({ taskId }: { taskId: string }) {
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
  const artifact = work ? media.of(work) : null;
  // A written deliverable keeps its words in a document. The page reads the whole of it and its versions.
  const documentId = artifact?.documentId ?? null;
  const document = useDocument(company.id, documentId);
  const revisions = useRevisions(company.id, documentId ?? "", { enabled: documentId !== null });
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);

  // The work product carries the type. Its approve word, such as "publish", comes from the type.
  const workProduct = useWorkProduct(company.id, work?.workProductId ?? "");
  const fn = functions.find((candidate) => candidate.id === work?.businessFunctionId) ?? null;
  const solution = useSolution(fn?.solutionKey ?? null);
  // The rule's hold opens one `approve` request on this task. It is pending, or sent back for a change.
  const requests = useTaskInteractions(company.id, work?.id ?? "", { enabled: work !== undefined });
  const held = work ? heldRequest(requests.data ?? [], work.id) : null;
  const step = held?.status === "pending" ? held : null;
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
  const errorMessage = useApiErrorMessage();
  const gate = usePreviewGate(company.id, parsedHold.data ?? null, { unreadable: held !== null && !parsedHold.success });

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

  // The function says whether a person looks at its output. A person chases one invoice and never looks at it.
  if (!reviewsItsOutput(fn)) {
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
  const changed = changesOf(thread.data?.items ?? [], revisions.data ?? [], {
    version: (number) => t("version", { number }),
    sentBack: (actor, note) => (note ? t("sentBackWith", { name: nameOf(actor), note }) : t("sentBackBy", { name: nameOf(actor) })),
    note: (actor, note) => t("noteFrom", { name: nameOf(actor), note }),
  });
  const busy = approve.isPending || revise.isPending;
  const played = artifact && isMedia(artifact) ? artifact : null;
  // The whole text: the document's current version, else the artifact's own words, else the task's.
  const fullText = document.data?.currentRevision.body ?? (artifact ? (artifact.body ?? artifact.preview ?? work.description) : work.description);
  const reports = (solution.data?.reports ?? []).map((report) => report.name).join(", ");
  const promises = fn?.commitment ? fn : null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={fn ? [{ label: fn.name, href: functionHref(company.slug, fn.slug) }, { label: work.title }] : [{ label: work.title }]} />

      {/* A person approves work on a preview by looking at the finished page, so that comes first. */}
      {gate.applies && step ? (
        <section className="rounded-lg border border-border bg-card p-4">
          <PreviewLead pull={gate.pull} block={gate.block} />
        </section>
      ) : null}
      {step && !parsedHold.success ? <BlockedRequest /> : null}
      {gate.applies && approve.error ? (
        <p role="alert" className="text-[13px] text-danger">
          {errorMessage(approve.error)}
        </p>
      ) : null}

      {/* A video keeps its narrow player. A written deliverable takes the wide column: it is what the person reads. */}
      <div className={played ? "grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]" : "grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]"}>
        {/* The deliverable itself, first and largest. Everything else on this screen is about it. */}
        <div className="flex min-w-0 flex-col gap-3">
          {played ? (
            <DeliverableMedia artifact={played} className="aspect-[9/16] max-h-[70vh]" />
          ) : fullText.trim() ? (
            // A text deliverable, read in full: this is what the person approves.
            <DeliverableText text={fullText} slug={company.slug} />
          ) : artifact ? (
            <DeliverableMedia artifact={artifact} className="aspect-[9/16] max-h-[70vh]" />
          ) : (
            <EmptyState icon={FileVideo} title={t("nothingToPlay")} description={t("nothingToPlayDetail", { title: work.title })} />
          )}
        </div>

        {/* Beside a long document the decision stays in view while the person reads. */}
        <div className={played ? "flex min-w-0 flex-col gap-5" : "flex min-w-0 flex-col gap-5 lg:sticky lg:top-6 lg:self-start"}>
          <header>
            <h2 className="text-[20px] font-semibold text-foreground">{work.title}</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">{type ? t("whatItIs", { type: type.label, fn: fn?.name ?? "" }) : t("whatItIsUntyped", { fn: fn?.name ?? "" })}</p>
          </header>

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

          <section className="flex flex-col gap-2">
            {step === null && asked ? (
              <p className="text-[13px] text-muted-foreground">{t("sentBack", { when: formatDateTime(asked.resolvedAt ?? asked.updatedAt) })}</p>
            ) : step === null ? (
              <p className="text-[13px] text-muted-foreground">{t("nothingToDecide")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy || gate.block !== null} onClick={() => approve.mutate({ interactionId: step.id, body: gate.accept })}>
                    {type?.completedBy && !gate.applies ? t("approveAnd", { act: type.completedBy }) : t("approve")}
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => setAsking((shown) => !shown)}>
                    {t("askForAChange")}
                  </Button>
                </div>
                {asking ? (
                  <div className="flex flex-col gap-2">
                    <Textarea aria-label={t("changeNote")} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("changeNotePlaceholder")} rows={3} />
                    <div>
                      <Button
                        size="sm"
                        disabled={busy || note.trim() === ""}
                        onClick={() => {
                          revise.mutate({ interactionId: step.id, body: { note: note.trim() } });
                          setNote("");
                          setAsking(false);
                        }}
                      >
                        {t("sendTheChange")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </section>

          {/* Small, and at the bottom: the task behind the deliverable is not what this screen is for. */}
          <footer className="flex flex-wrap gap-3 border-t border-border pt-3 text-[11px] text-muted-foreground">
            <Link href={taskHref} className="hover:text-foreground hover:underline">
              {work.identifier}
            </Link>
          </footer>
        </div>
      </div>
    </PageContainer>
  );
}
