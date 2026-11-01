"use client";

import { useState } from "react";
import { FileVideo } from "lucide-react";
import { useTranslations } from "next-intl";
import { ApprovePayload, TaskIdentifier, type TaskDetail, type TaskInteraction, type ThreadItem } from "@hindsight-os/shared";
import { Button, RelativeTime, SectionLabel, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAcceptInteraction, useRequestChange, useTaskInteractions } from "@/lib/api/interactions";
import { useSolution } from "@/lib/api/solutions";
import { useTask, useTaskByIdentifier, useThread } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { reviewsItsOutput } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { functionHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia, useDeliverableMedia } from "@/components/teams/deliverable-media";
import { Markdown } from "@/components/markdown";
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

/** One line of what changed: a comment, or a move with its note. */
interface Change {
  id: string;
  text: string;
  at: string;
}

/** The comments on the task and the notes of its moves, newest first. */
function changesOf(items: readonly ThreadItem[]): Change[] {
  const changes: Change[] = [];
  for (const item of items) {
    if (item.type === "comment") changes.push({ id: item.comment.id, text: item.comment.body, at: item.comment.createdAt });
    else if (item.type === "activity" && item.activity.kind === "transitioned" && typeof item.activity.data.note === "string" && item.activity.data.note.trim() !== "") {
      changes.push({ id: item.activity.id, text: item.activity.data.note, at: item.activity.createdAt });
    }
  }
  return changes.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, CHANGES_SHOWN);
}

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
 * The deliverable is the object on the screen. The video plays. Beside it: what it is, who signed it off,
 * what changed, which slot it takes, and the numbers it moves. The link to the task sits at the bottom,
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
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);

  const fn = functions.find((candidate) => candidate.id === work?.businessFunctionId) ?? null;
  const solution = useSolution(fn?.solutionKey ?? null);
  // The rule's hold opens one `approve` request on this task. It is pending, or sent back for a change.
  const requests = useTaskInteractions(company.id, work?.id ?? "", { enabled: work !== undefined });
  const held = work ? heldRequest(requests.data ?? [], work.id) : null;
  const step = held?.status === "pending" ? held : null;
  const asked = held?.status === "change_requested" ? held : null;
  // Who signed it off: the requests on this task a person or an agent already approved.
  const signedOff = (requests.data ?? []).filter((request) => request.kind === "approve" && request.status === "accepted" && request.id !== held?.id);
  const approve = useAcceptInteraction(company.id);
  const revise = useRequestChange(company.id);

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

  const type = work.deliverableTypeId ? types.get(work.deliverableTypeId) : undefined;
  const artifact = media.of(work);
  const changed = changesOf(thread.data?.items ?? []);
  const busy = approve.isPending || revise.isPending;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={fn ? [{ label: fn.name, href: functionHref(company.slug, fn.slug) }, { label: work.title }] : [{ label: work.title }]} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* The deliverable itself, first and largest. Everything else on this screen is about it. */}
        <div className="flex flex-col gap-3">
          {artifact ? (
            <DeliverableMedia artifact={artifact} className="aspect-[9/16] max-h-[70vh]" />
          ) : work.description.trim() ? (
            // A text deliverable, read in full: this is what the person approves.
            <div data-testid="deliverable-text" className="max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-card p-4">
              <Markdown slug={company.slug}>{work.description}</Markdown>
            </div>
          ) : (
            <EmptyState icon={FileVideo} title={t("nothingToPlay")} description={t("nothingToPlayDetail", { title: work.title })} />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-5">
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
                  <li key={done.id} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-foreground">{done.title}</span>
                    {done.resolvedAt ? <RelativeTime at={done.resolvedAt} className="shrink-0 text-[12px] text-muted-foreground" /> : null}
                  </li>
                ))}
              </ul>
            )}
            {held ? <ApprovalChain request={held} /> : null}
          </section>

          <section className="flex flex-col gap-2">
            <SectionLabel>{t("whatChanged")}</SectionLabel>
            {changed.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("nothingChanged")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {changed.map((change) => (
                  <li key={change.id} className="flex items-start justify-between gap-3 text-[13px]">
                    <span className="min-w-0 text-foreground">{change.text}</span>
                    <RelativeTime at={change.at} className="shrink-0 text-[12px] text-muted-foreground" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
            <dt className="text-muted-foreground">{t("slot")}</dt>
            <dd className="min-w-0 text-foreground">{fn ? <CommitmentLine fn={fn} /> : t("noSlot")}</dd>
            <dt className="text-muted-foreground">{t("metric")}</dt>
            <dd className="min-w-0 text-foreground">{(solution.data?.reports ?? []).map((report) => report.name).join(", ") || t("noMetric")}</dd>
          </dl>

          <section className="flex flex-col gap-2">
            {step === null && asked ? (
              <p className="text-[13px] text-muted-foreground">{t("sentBack", { when: formatDateTime(asked.resolvedAt ?? asked.updatedAt) })}</p>
            ) : step === null ? (
              <p className="text-[13px] text-muted-foreground">{t("nothingToDecide")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => approve.mutate({ interactionId: step.id, body: {} })}>
                    {type?.completedBy ? t("approveAnd", { act: type.completedBy }) : t("approve")}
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
