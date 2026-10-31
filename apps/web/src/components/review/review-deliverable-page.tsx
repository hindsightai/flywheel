"use client";

import { useState } from "react";
import { FileVideo } from "lucide-react";
import { useTranslations } from "next-intl";
import { slugify, type Approval, type Case, type WaitingApprovalStep } from "@hindsight-os/shared";
import { Button, RelativeTime, SectionLabel, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApproval, useApprovals, useApproveApproval, useRequestRevision } from "@/lib/api/approvals";
import { useCase, useCaseEvents } from "@/lib/api/cases";
import { useSolution } from "@/lib/api/solutions";
import { useStops } from "@/lib/api/stops";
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
import { StopOffer } from "@/components/stops/stop-offer";

const EVENTS_SHOWN = 6;

/** The step the work is at: the one a person still has to answer. A step sent back for a change waits on the team. */
function pendingStep(chain: readonly WaitingApprovalStep[]): WaitingApprovalStep | null {
  return chain.find((step) => step.status === "pending") ?? null;
}

/** The step the person sent back for a change. Null while nobody has asked for one. */
function sentBackStep(chain: readonly WaitingApprovalStep[]): WaitingApprovalStep | null {
  return chain.find((step) => step.status === "revision_requested") ?? null;
}

/** An approval as one step of a chain. */
function asStep(approval: Approval): WaitingApprovalStep {
  return { approvalId: approval.id, title: approval.title, status: approval.status, decidedBy: approval.decidedBy, decidedAt: approval.decidedAt, createdAt: approval.createdAt };
}

/** Who has already said yes, named. Empty while nobody has. */
function signedOff(chain: readonly WaitingApprovalStep[]): WaitingApprovalStep[] {
  return chain.filter((step) => step.status === "approved");
}

/**
 * Review a deliverable, as UX spec section 5.5 describes it.
 *
 * The deliverable is the object on the screen. The video plays. Beside it: what it is, who signed it off,
 * what changed, which slot it takes, and the numbers it moves. The link to the work behind it sits at the
 * bottom, small. Two buttons: approve, and ask for a change.
 *
 * The screen exists only for a function that reviews its output. For every other function it names the work
 * item instead, because there is nothing on it to look at.
 */
export function ReviewDeliverablePage({ caseId }: { caseId: string }) {
  const company = useCompany();
  const t = useTranslations("review");
  const item = useCase(company.id, caseId);
  const events = useCaseEvents(company.id, caseId);
  // The function's traits decide whether this screen exists, so the page waits for the function list too.
  const { functions, queue, types, isPending: workPending } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);

  const fn = functions.find((candidate) => candidate.id === item.data?.businessFunctionId) ?? null;
  const solution = useSolution(fn?.solutionKey ?? null);
  // A deliverable sent back for a change leaves the waiting queue. Its approval is still open, and names the
  // work item in its effect, so the open approvals hold the step the queue no longer carries.
  const open = useApprovals(company.id, "pending");
  const queued = (queue?.groups ?? []).flatMap((group) => group.items).find((waiting) => waiting.case.id === caseId)?.chain ?? [];
  const sentBack = (open.data ?? []).find((row) => row.status === "revision_requested" && row.effect?.caseId === caseId) ?? null;
  const chain = queued.length > 0 || !sentBack ? queued : [asStep(sentBack)];
  const step = pendingStep(chain);
  const asked = sentBackStep(chain);
  const approval = useApproval(company.id, step?.approvalId ?? "");
  const approve = useApproveApproval(company.id);
  const revise = useRequestRevision(company.id);
  // Deciding this approval refreshes the company, which refreshes the stops. So a clean approval that earns the
  // offer brings it onto this screen, where the person already is.
  const stops = useStops(company.id, fn?.id ?? "");

  if (item.isPending || workPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (item.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={item.error} onRetry={() => void item.refetch()} />
      </PageContainer>
    );
  }

  const work: Case = item.data;

  // The function says whether a person looks at its output. A person chases one invoice and never looks at it.
  if (!reviewsItsOutput(fn)) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} crumbs={[{ label: work.title }]} />
        <EmptyState icon={FileVideo} title={t("nothingReviewed")} description={t("nothingReviewedDetail", { title: work.title })} />
        <Link href={`/c/${company.slug}/cases/${work.id}`} className="text-[12px] text-primary hover:underline">
          {t("openTheWorkItem")}
        </Link>
      </PageContainer>
    );
  }

  const type = work.deliverableTypeId ? types.get(work.deliverableTypeId) : undefined;
  const artifact = media.of(work);
  const changed = (events.data?.items ?? []).filter((event) => event.kind === "note" || event.kind === "transitioned").slice(0, EVENTS_SHOWN);
  const decidable = approval.data ?? null;
  const busy = approve.isPending || revise.isPending;
  // The stop this deliverable's act falls under. The type names the act that finishes one, and the act key is
  // that word as a slug, which is what the server reads too (`services/stops.ts` `actKeyOf`).
  const actKey = type?.completedBy ? slugify(type.completedBy) : null;
  const offered = (stops.data?.items ?? []).find((stop) => stop.actKey === actKey && stop.offer !== null) ?? null;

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
            {signedOff(chain).length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("nobodySignedOff")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {signedOff(chain).map((done) => (
                  <li key={done.approvalId} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="min-w-0 truncate text-foreground">{done.title}</span>
                    {done.decidedAt ? <RelativeTime at={done.decidedAt} className="shrink-0 text-[12px] text-muted-foreground" /> : null}
                  </li>
                ))}
              </ul>
            )}
            <ApprovalChain chain={chain} />
          </section>

          <section className="flex flex-col gap-2">
            <SectionLabel>{t("whatChanged")}</SectionLabel>
            {changed.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("nothingChanged")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {changed.map((event) => (
                  <li key={event.id} className="flex items-start justify-between gap-3 text-[13px]">
                    <span className="min-w-0 text-foreground">{String(event.data.body ?? event.data.note ?? event.kind)}</span>
                    <RelativeTime at={event.createdAt} className="shrink-0 text-[12px] text-muted-foreground" />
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
            {/* The offer to loosen the stop this act waits at, after the approval that earned it. */}
            {offered ? <StopOffer companyId={company.id} stop={offered} /> : null}
            {step === null && asked ? (
              <p className="text-[13px] text-muted-foreground">{t("sentBack", { when: formatDateTime(asked.decidedAt ?? asked.createdAt) })}</p>
            ) : step === null ? (
              <p className="text-[13px] text-muted-foreground">{t("nothingToDecide")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy || !decidable} onClick={() => decidable && approve.mutate(decidable)}>
                    {type?.completedBy ? t("approveAnd", { act: type.completedBy }) : t("approve")}
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => setAsking((open) => !open)}>
                    {t("askForAChange")}
                  </Button>
                </div>
                {asking ? (
                  <div className="flex flex-col gap-2">
                    <Textarea aria-label={t("changeNote")} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("changeNotePlaceholder")} rows={3} />
                    <div>
                      <Button
                        size="sm"
                        disabled={busy || note.trim() === "" || !decidable}
                        onClick={() => {
                          if (!decidable) return;
                          revise.mutate({ approval: decidable, decisionNote: note.trim() });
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

          {/* Small, and at the bottom: the work behind the deliverable is not what this screen is for. */}
          <footer className="flex flex-wrap gap-3 border-t border-border pt-3 text-[11px] text-muted-foreground">
            {work.tasks.map((link) => (
              <Link key={link.taskId} href={`/c/${company.slug}/tasks/${link.taskIdentifier}`} className="hover:text-foreground hover:underline">
                {link.taskIdentifier}
              </Link>
            ))}
            <Link href={`/c/${company.slug}/cases/${work.id}`} className="hover:text-foreground hover:underline">
              {work.identifier}
            </Link>
          </footer>
        </div>
      </div>
    </PageContainer>
  );
}
