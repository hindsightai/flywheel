"use client";

import { Markdown } from "@/components/markdown";
import { useQuery } from "@tanstack/react-query";
import { progressQuery } from "@/lib/api/business-functions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { MeasureView } from "@/components/teams/team-progress";
import { useMemo, useState } from "react";
import { Check, ChevronDown, LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { PROGRESS_MAX_DAYS, reviewDestination } from "@hindsightai/shared";
import type { WorkProductActivity, WorkProductDetail, WorkProductStage, WorkProductTask } from "@hindsightai/shared";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  
  RelativeTime,
  TaskStatusGlyph,
  Textarea,
} from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { ApiClientError } from "@/lib/api/client";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { identifierRuns } from "@/lib/linkify-identifiers";
import { useMoveWorkProduct, useStopWorkProduct, useWorkProduct } from "@/lib/api/work-products";
import { formatCalendarDay, formatDateTime, formatDay, formatMeasureValue } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { functionHref, teamHref } from "@/components/nav-items";
import { PulseDot } from "@/components/teams/work-board-page";
import { DeliveryStatus } from "./delivery-status";
import { WorkMemoryReceipt } from "./work-memory-receipt";
import { ReadingMark } from "@/components/work-products/reading-mark";
import { Deliverable, DecisionBar, useDeliverableSource } from "@/components/work-products/work-product-deliverable";
import { fieldRows, isOpenTask, nextStep, shownFacts, tasksByStage, type NextStep } from "@/components/teams/work-board";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

const taskHref = (slug: string, identifier: string): string => `/c/${slug}/tasks/${identifier}`;

/**
 * One work product's page. Spec 2026-11-03, section 4.
 *
 * The stage bar says where it is. A decision bar follows when it waits on the person. Then the deliverable itself:
 * the newest artifact, in full. Under it: the Now box, the tasks under the stage each one served, and what happened,
 * newest first. The panel on
 * the right holds its stage, the type's fields, its newest facts and where it came from. A person can move it to
 * any stage; a move back asks why.
 */
export function WorkProductPage({ workProductId, initialRevisionId, readDocument }: { readDocument?: boolean; workProductId: string; initialRevisionId?: string | undefined }) {
  const company = useCompany();
  const delivery = useTranslations("assignmentDelivery");
  const t = useTranslations("workProduct");
  const query = useWorkProduct(company.id, workProductId);
  const candidate = query.data;
  const preparing = candidate?.workingNow && !candidate.deliverable && !candidate.approved &&
    !candidate.pendingDocumentReview && !candidate.flags.waitingOnYou && !candidate.flags.blocked &&
    (!candidate.outcome || (candidate.outcome.open && candidate.outcome.status === "unverified" &&
      !candidate.outcome.delivery && !candidate.outcome.revisionId && !candidate.outcome.canConfirmPublication)) &&
    !candidate.closedAt && !candidate.sentOutAt && !candidate.stage?.isTerminal && !initialRevisionId;
  // Legacy items can have material in task documents even without a deliverable record.
  const source = useDeliverableSource(company.id, preparing ? candidate : undefined);
  const { work } = useTeamWork(company.id);
  // The version of the deliverable on screen. A yes approves that version (MYORGA-818).
  const [onScreen, setOnScreen] = useState<string | null>(null);

  if (query.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("work")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (query.error) {
    return (
      <PageContainer>
        <PageHeader title={t("work")} />
        {query.error instanceof ApiClientError && query.error.status === 404 ? <EmptyState icon={LayoutGrid} title={t("notFound")} description={t("notFoundDetail")} /> : <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
      </PageContainer>
    );
  }

  const item = query.data;
  const origin = item.assignment;
  const provenance = origin && (
    <div className="flex flex-wrap gap-4 text-sm text-info-text">
      <Link className="hover:underline" href={taskHref(company.slug, origin.identifier)}>{delivery("task")} · {origin.identifier}</Link>
      {!initialRevisionId && origin.sources.map(source => (
        <Link key={source.id} className="hover:underline" href={taskHref(company.slug, origin.identifier) + "?document=" + source.id}>{source.title}</Link>
      ))}
    </div>
  );
  const team = work.find((candidate) => candidate.functions.some((fn) => fn.id === item.function.id));
  const declared = team?.functions.find((fn) => fn.id === item.function.id)?.deliverableTypes.find((type) => type.id === item.type.id)?.fields ?? [];
  const workHref = team ? teamHref(company.slug, team.team.slug, "work") : undefined;

  const current = item.deliverable?.revisions[0];
  const exact = !!current && current.id === onScreen && (!initialRevisionId || initialRevisionId === onScreen);
  const ready = exact && !item.stopReason && item.outcome?.canConfirmPublication && item.outcome.revisionId === current.id;
  const preparingHandoff = exact && !item.stopReason && item.outcome?.status === "authorized"
    && item.outcome.delivery?.operation === "manual_handoff" && item.outcome.delivery.actor === "owner";
  const destination = item.outcome?.delivery && reviewDestination(item.outcome.delivery);
  if (initialRevisionId && !item.deliverable?.revisions.some(version => version.id === initialRevisionId)) {
    return <PageContainer>
      <PageHeader title={t("work")} titleHref={workHref} />
      {provenance}
      <p role="status">{t("receipt.unavailable")}</p>
      <Link className="text-primary underline" href={`/c/${company.slug}/work/${item.id}`}>{t("receipt.latest")}</Link>
    </PageContainer>;
  }

  const publishedEdition = initialRevisionId && item.outcome?.status === "published" &&
    item.outcome.revisionId === initialRevisionId && current?.id === initialRevisionId;
  const completedDocument = !initialRevisionId && item.outcome?.status === "completed" &&
    item.outcome.revisionId && !item.pendingDocumentReview && !item.stopReason;
  if (readDocument && (publishedEdition || completedDocument) && current &&
      !current.mediaArtifactId && item.deliverable?.format === "markdown") {
    const { title, body } = item.deliverable;
    return <PageContainer>
      <PageHeader title={t("work")} titleHref={workHref} actions={
        <Link className="text-sm text-muted-foreground hover:text-foreground hover:underline" href={`/c/${company.slug}/work/${item.id}` + (initialRevisionId ? `?revision=${initialRevisionId}` : "")}>{t("receipt.history")}</Link>
      } />
      {publishedEdition && provenance}
      <article className="mx-auto w-full max-w-[72ch] space-y-6 break-words pb-12">
        {!/^#\s+/.test(body.trimStart()) && <h1 className="text-3xl font-semibold">{title}</h1>}
        <Markdown slug={company.slug} topHeading={2} className="gap-4 text-base leading-7 [&_h2]:mt-5 [&_h2]:text-xl">{body}</Markdown>
      </article>
    </PageContainer>;
  }

  if (preparing && !source.found) {
    return (
      <PageContainer>
        <PageHeader title={t("work")} titleHref={workHref} crumbs={[{ label: item.type.label }]} />
      {provenance}
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
          {item.workingNow?.task.title.trim() !== item.title.trim() && (
            <h2 className="break-words text-2xl font-semibold">{item.title}</h2>
          )}
          <DecisionBar item={item} companyId={company.id} slug={company.slug} onScreenRevisionId={null} />
          <NowBox item={item} slug={company.slug} taskHeading={item.workingNow?.task.title.trim() === item.title.trim()} />
          <EvidenceHistory item={item} />
          <details className="border-t border-border pt-4">
            <summary className="cursor-pointer text-sm font-medium">{t("taskActivity")}</summary>
            <div className="mt-4 grid gap-4">
              <div className="justify-self-end">{!initialRevisionId && <MoveMenu companyId={company.id} item={item} />}</div>
              <StageBar item={item} />
              <Tasks item={item} slug={company.slug} />
              <WhatHappened item={item} slug={company.slug} />
              <Properties item={item} slug={company.slug} declared={declared} />
            </div>
          </details>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader title={t("work")} titleHref={workHref} crumbs={[{ label: item.type.label, ...(workHref ? { href: workHref } : {}) }]} />
      {provenance}
      <div className={cn("flex w-full flex-col gap-4", item.deliverable && "mx-auto max-w-4xl")}>
        {item.deliverable ? (
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1"><StageBar item={item} /></div>
            {!initialRevisionId && <MoveMenu companyId={company.id} item={item} />}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("eyebrow", { type: item.type.label, fn: item.function.name })}</p>
                <h2 className="mt-1 text-[22px] font-semibold leading-tight text-foreground">{item.title}</h2>
              </div>
              {!initialRevisionId && <MoveMenu companyId={company.id} item={item} />}
            </div>
            <StageBar item={item} />
          </>
        )}

        {!initialRevisionId && <DecisionBar item={item} companyId={company.id} slug={company.slug} onScreenRevisionId={onScreen} />}

        <div className={cn("grid gap-4", !item.deliverable && "lg:grid-cols-[minmax(0,1fr)_280px]")}>
          <div className="group/work flex min-w-0 flex-col gap-4">
            {preparingHandoff && <p className="text-sm" role="status">{t("receipt.preparing")}</p>}
            {initialRevisionId && initialRevisionId !== current?.id && item.outcome?.canConfirmPublication &&
              <Link className="text-sm text-primary underline" href={`/c/${company.slug}/work/${item.id}`}>{t("receipt.latest")}</Link>}
            <div className="hidden flex-wrap items-center gap-x-5 gap-y-2 text-sm group-has-[#publication]/work:flex">
              {ready && <p className="w-full" role="status">{destination ? t("receipt.shareAt", { destination }) : t("receipt.share")}</p>}
              {ready && item.deliverable?.format === "markdown" && !current.mediaArtifactId && item.deliverable.body && (
                <a className="font-medium text-primary underline" download={`${item.deliverable.title}.md`}
                  href={`data:text/markdown;charset=utf-8,${encodeURIComponent(item.deliverable.body)}`}>
                  {t("receipt.download", { number: current.number })}
                </a>
              )}
              <a className="text-primary underline" href="#publication">{t("receipt.publication")}</a>
            </div>
            <Deliverable useDocumentHeading key={`${item.id}:${initialRevisionId ?? ""}`} initialRevisionId={initialRevisionId} item={item} companyId={company.id} slug={company.slug} onShown={setOnScreen} />
            {(!initialRevisionId || ready) && <WorkMemoryReceipt item={item} onScreen={onScreen} />}
            <NowBox item={item} slug={company.slug} />
            <Tasks item={item} slug={company.slug} />
            <WhatHappened item={item} slug={company.slug} />
            <EvidenceHistory item={item} />
          </div>
          <Properties item={item} slug={company.slug} declared={declared} />
        </div>
      </div>
    </PageContainer>
  );
}

/** Summarize visits by stage. Activity keeps the individual transitions and their reasons. */
function StageBar({ item }: { item: WorkProductDetail }) {
  const t = useTranslations("workProduct");
  if (item.stageVisits.length === 0) return null;
  const finished = item.closedAt !== null || (item.outcome?.publicationExpected ? item.outcome.status === "published" : item.sentOutAt !== null);
  const byId = new Map(item.stages.map(stage => [stage.id, stage]));
  const visits = new Map<string, (typeof item.stageVisits)[number]>();
  for (const visit of item.stageVisits) visits.set(visit.stageId, visit);
  const outgoing = new Set(item.transitions.filter(edge => edge.fromStageId === item.stage?.id).map(edge => edge.toStageId));
  const options = finished || item.stage?.isTerminal ? [] : item.stages.filter(stage => outgoing.has(stage.id));

  return (
    <div>
      <ol data-testid="stage-bar" className="flex overflow-x-auto rounded-lg border border-border bg-card">
        {Array.from(visits.values()).map(visit => {
          const stage = byId.get(visit.stageId);
          const atCurrentStage = visit.stageId === item.stage?.id;
          const stopped = atCurrentStage && item.stopReason !== null;
          const current = atCurrentStage && (!finished || stopped);
          const caption = [stage?.ownerAgentName, visit.enteredAt && formatDay(visit.enteredAt), current && (stopped ? t("stoppedHere") : t("rightNow"))].filter(Boolean).join(" · ");
          return (
            <li key={visit.stageId} data-step={current ? "current" : "done"} aria-current={current ? "step" : undefined}
              className={cn(item.deliverable && item.stage && visits.has(item.stage.id) && !atCurrentStage && "hidden sm:block", "min-w-[120px] flex-1 border-r border-border px-3 py-2.5 last:border-r-0", current && !stopped && "bg-primary/10", stopped && "opacity-60")}>
              <div className={cn("flex items-center gap-1 text-[12.5px] font-medium", current && !stopped ? "text-primary" : "text-foreground")}>
                {!current && <Check className="size-3.5 shrink-0 text-success-text" aria-hidden />}
                <span className="truncate">{atCurrentStage && stage?.isTerminal ? <DeliveryStatus item={item} fallback={stage.name} /> : stage?.name ?? visit.stageName ?? t("formerStage")}</span>
              </div>
              {caption && <div className="mt-0.5 break-words text-[11px] text-muted-foreground sm:truncate">{caption}</div>}
            </li>
          );
        })}
      </ol>
      {options.length > 1 && (
        <div className="mt-2 flex flex-wrap items-baseline gap-2 text-xs text-muted-foreground">
          <span>{t("possibleNextStages")}</span>
          <ul aria-label={t("possibleNextStages")} className="flex flex-wrap gap-2">
            {options.map(stage => <li key={stage.id} className="rounded border border-border px-2 py-0.5">{stage.name}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Who works on it now. With no one on it, what it waits on: the person, a block, the stage owner's open task, or nothing, because it is out. */
function NowBox({ item, slug, taskHeading = false }: { item: WorkProductDetail; slug: string; taskHeading?: boolean }) {

  const t = useTranslations("workProduct");
  const open = item.tasks.items.filter(isOpenTask);
  const waiting = open.find((task) => task.waitsOnPerson) ?? null;
  const blocked = open.find((task) => task.status === "blocked") ?? null;
  const stageTask = open.find((task) => task.stageId === item.stage?.id) ?? open[0] ?? null;

  let line: React.ReactNode;
  let detail: React.ReactNode = null;
  if (item.pendingDocumentReview) {
    const review = item.pendingDocumentReview;
    line = t("decision.awaitingVersion", { version: review.revisionNumber });

  } else if (item.outcome?.status === "published" && item.outcome.confirmedAt && item.outcome.delivery?.operation === "manual_handoff") {
    const outcome = item.outcome;
    const version = item.deliverable?.revisions.find(entry => entry.id === outcome.revisionId);
    const when = outcome.completedAt ?? outcome.confirmedAt!;
    const date = outcome.publicationTimePrecision === "day" ? formatCalendarDay(when.slice(0, 10))
      : outcome.publicationTimePrecision === "observed_by" || !outcome.completedAt ? t("confirmedByDate", { date: formatDateTime(when) }) : formatDateTime(when);
    line = <DeliveryStatus item={item} fallback={item.stage?.name} />;
    detail = <span role="status">{[item.deliverable?.title || item.title, version && t("receipt.version", { number: version.number }),
      date, reviewDestination(item.outcome.delivery), outcome.externalReference].filter(Boolean).join(" · ")}</span>;
  } else if (item.outcome?.delivery && !item.stopReason) {
    const scope = item.outcome.delivery;
    const destination = reviewDestination(scope);
    const stageOwner = item.stages.find(stage => stage.id === item.stage?.id)?.ownerAgentName;
    line = <DeliveryStatus item={item} fallback={item.stage?.name} />;
    detail = (
      <>
        {[destination, item.outcome.open && (scope.actor === "owner" ? t("now.ownerResponsible") : stageOwner ?? t("now.stageResponsible")), scope.blocker].filter(Boolean).join(" · ")}
      </>
    );
  } else if (item.workingNow) {
    const { agent, task, since } = item.workingNow;
    line = <Link href={taskHref(slug, task.identifier)} className="break-words text-base font-semibold text-info-text hover:underline">
      {task.title}
    </Link>;
    detail = <>{t("now.working", { name: agent.name })} · <RelativeTime at={since} prefix={t("now.since")} /></>;
  } else if (waiting && (item.sentOutAt || item.stage?.isTerminal)) {
    line = t("now.waiting", { task: waiting.title });
    detail = <TaskLink task={waiting} slug={slug} />;
  } else if (item.outcome && (item.outcome.status === "published" || item.outcome.status === "scheduled" || item.outcome.status === "handed_over" || (item.sentOutAt && item.outcome.status === "unverified"))) {
    const outcome = item.outcome;
    line = <DeliveryStatus item={item} fallback={item.stage?.name} />;
    const at = outcome.completedAt ?? outcome.scheduledFor ?? outcome.handedOverAt;
    if (at && outcome.publicationTimePrecision === "day") detail = formatCalendarDay(at.slice(0, 10));
    else if (at && outcome.publicationTimePrecision === "observed_by") detail = t("confirmedByDate", { date: formatDateTime(at) });
    else detail = at && formatDateTime(at);
  } else if (item.sentOutAt) {
    line = t("now.out", { date: formatDay(item.sentOutAt) });
  } else if (item.closedAt && item.stopReason !== null) {
    line = t("now.stopped", { date: formatDay(item.closedAt) });
    detail = <span data-testid="now-stop-reason" className="whitespace-pre-wrap">{item.stopReason}</span>;
  } else if (item.closedAt) {
    line = t("now.closed", { date: formatDay(item.closedAt) });
  } else if (waiting) {
    line = t("now.waiting", { task: waiting.title });
    detail = <TaskLink task={waiting} slug={slug} />;
  } else if (blocked) {
    line = blocked.assignee?.name ? t("now.blocked", { name: blocked.assignee.name, task: blocked.title }) : t("now.blockedNobody", { task: blocked.title });
    detail = blocked.blockedReason ? (
      <>
        <span data-testid="now-blocked-reason">
          <LinkedSentence text={renderBlockedSentence(blocked.blockedReason)} slug={slug} />
        </span>{" "}
        · <TaskLink task={blocked} slug={slug} />
      </>
    ) : (
      <TaskLink task={blocked} slug={slug} />
    );
  } else if (stageTask) {
    line = stageTask.assignee?.name ? t("now.open", { name: stageTask.assignee.name, task: stageTask.title }) : t("now.openNobody", { task: stageTask.title });
    detail = <TaskLink task={stageTask} slug={slug} />;
  } else {
    line = t("now.nothing");
  }
  // What happens when the open tasks of the stage are done. Nothing follows a work product that is out.
  const next = item.sentOutAt || item.closedAt || item.outcome?.delivery ? null : nextSentence(t, nextStep(item.stages, item.transitions, item.stage?.id ?? null, item.type.isDeliverable), item.stages.find((stage) => stage.id === item.stage?.id)?.ownerAgentName ?? null);

  return (
    <section data-testid="now-box" className={cn("flex items-start gap-3 rounded-lg border bg-card p-4", waiting && !item.workingNow ? "border-warning/40" : "border-border")}>
      {item.workingNow ? (
        <span className="mt-1.5">
          <PulseDot />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("now.label")}</p>
        {taskHeading ? <h2 className="mt-1">{line}</h2> : (
          <p className="mt-1 text-[14px] font-medium text-foreground">{typeof line === "string" ? oneStop(line) : line}</p>
        )}
        {detail ? <p className="mt-1 text-[12.5px] text-muted-foreground">{detail}</p> : null}
        {next ? (
          <p data-testid="now-next" className="mt-1 text-[12.5px] text-muted-foreground">
            {next}
          </p>
        ) : null}
      </div>
      {item.workingNow ? <AgentAvatar id={item.workingNow.agent.id} name={item.workingNow.agent.name} size="sm" /> : null}
    </section>
  );
}

/** The "Next:" sentence of the Now box. Null when nothing follows the stage. */
function nextSentence(t: ReturnType<typeof useTranslations<"workProduct">>, next: NextStep, owner: string | null): string | null {
  if (next.kind === "moves") return t("now.nextMoves", { stage: next.stage.name });
  if (next.kind === "sendsOut") return t("now.nextSendsOut");
  if (next.kind === "closes") return t("now.nextCloses");
  if (next.kind === "ownerChooses") return owner ? t("now.nextOwnerChooses", { name: owner }) : t("now.nextOwnerChoosesNobody");
  return null;
}

/** A sentence ends in one mark. A task titled "Memory?" gives "…Memory?." in a sentence that adds its own full stop. */
const oneStop = (sentence: string): string => sentence.replace(/([?!.])\.(?=\s|$)/g, "$1");

/** A sentence with each task identifier in it linked to its task. */
function LinkedSentence({ text, slug }: { text: string; slug: string }) {
  return (
    <>
      {identifierRuns(text).map((run, index) =>
        run.identifier ? (
          <Link key={index} href={taskHref(slug, run.identifier)} className="font-medium text-primary hover:underline">
            {run.text}
          </Link>
        ) : (
          <span key={index}>{run.text}</span>
        ),
      )}
    </>
  );
}

function TaskLink({ task, slug }: { task: WorkProductTask; slug: string }) {
  return (
    <Link href={taskHref(slug, task.identifier)} className="font-medium text-primary hover:underline">
      {task.identifier}
    </Link>
  );
}

function Tasks({ item, slug }: { item: WorkProductDetail; slug: string }) {
  const t = useTranslations("workProduct");
  const ts = useTranslations("tasks.status");
  const groups = useMemo(() => tasksByStage(item.stages, item.tasks.items), [item.stages, item.tasks.items]);
  const entered = useMemo(() => new Map(item.stageVisits.map(visit => [visit.stageId, visit.enteredAt])), [item.stageVisits]);
  const workingTaskId = item.workingNow?.task.id ?? null;

  return (
    <section className="rounded-lg border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
        <h3 className="text-[14px] font-semibold text-foreground">{t(item.outcome?.canConfirmPublication ? "receipt.teamTasks" : "tasks")}</h3>
        <span className="text-[12px] text-muted-foreground">{t("tasksDone", { done: item.tasks.done, total: item.tasks.total })}</span>
      </header>
      {groups.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-muted-foreground">{t("noTasks")}</p>
      ) : (
        <div data-testid="task-groups" className="flex flex-col py-1">
          {groups.map((group) => {
            const at = group.stage ? entered.get(group.stage.id) : null;
            return (
              <div key={group.stage?.id ?? "none"} data-stage-group={group.stage?.id ?? "none"}>
                <div className="flex items-center gap-2 px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.stage?.id === item.stage?.id && item.stage?.isTerminal ? <DeliveryStatus item={item} fallback={group.stage?.name} /> : group.stage?.name ?? t("noStage")}
                  {at ? <span className="font-normal normal-case tracking-normal">{formatDay(at)}</span> : null}
                </div>
                <ul>
                  {group.tasks.map((task) => (
                    <li key={task.id}>
                      <Link href={taskHref(slug, task.identifier)} data-testid="work-task-row" className="flex items-center gap-3 px-4 py-2 text-[13px] hover:bg-muted/60">
                        <TaskStatusGlyph status={task.status} label={ts(task.status)} />
                        <span className="w-[72px] shrink-0 font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
                        <span className={cn("min-w-0 flex-1 truncate text-foreground", task.id === workingTaskId && "font-medium")}>{task.title}</span>
                        {task.assignee?.name ? (
                          <span className="hidden min-w-0 max-w-[160px] items-center gap-1.5 text-[12px] text-muted-foreground sm:flex">
                            <AgentAvatar id={task.assignee.id} name={task.assignee.name} size="xs" />
                            <span className="truncate">{task.assignee.name}</span>
                          </span>
                        ) : null}
                        <span className="flex w-[84px] shrink-0 items-center justify-end gap-1.5 text-right text-[12px] text-muted-foreground">
                          {task.id === workingTaskId ? (
                            <>
                              <PulseDot />
                              {t("rightNow")}
                            </>
                          ) : (
                            formatDay(task.completedAt ?? task.createdAt)
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function EvidenceHistory({ item }: { item: WorkProductDetail }) {
  const t = useTranslations("workProduct");
  if (!item.evidenceHistory?.length) return null;
  return <section className="space-y-2 rounded-lg border border-border bg-card p-4">
    <h3 className="text-sm font-semibold">{t("deliveryEvidence")}</h3>
    {item.evidenceHistory.map(row => {
      const precision = item.completionEvidence?.observationId === row.id ? item.outcome?.publicationTimePrecision : null;
      const date = precision === "day" ? formatCalendarDay(row.observedAt.slice(0, 10))
        : precision === "observed_by" ? t("confirmedByDate", { date: formatDateTime(row.observedAt) }) : formatDateTime(row.observedAt);
      return <details className="text-sm" id={`evidence-${row.id}`} key={row.id}>
      <summary>{date} · {Object.values(row.target).map(String).join(" / ")}</summary>
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3">
        {Object.entries(row.values).map(([name, value]) => <div key={name} className="contents"><dt>{name}</dt><dd>{String(value)}</dd></div>)}
      </dl>
      {row.note && <p>{row.note}</p>}
    </details>; })}
  </section>;
}

/** What happened, newest first: each move, send-back, send-out and close, and where the work product came from. */
function WhatHappened({ item, slug }: { item: WorkProductDetail; slug: string }) {
  const t = useTranslations("workProduct");
  return (
    <section className="rounded-lg border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
        <h3 className="text-[14px] font-semibold text-foreground">{t("whatHappened")}</h3>
        <span className="text-[12px] text-muted-foreground">{t("events", { count: item.activity.length })}</span>
      </header>
      {item.activity.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-muted-foreground">{t("nothingHappened")}</p>
      ) : (
        <ol data-testid="work-history" className="flex flex-col gap-3 px-4 py-3">
          {item.activity.map((event) => (
            <li key={event.id} className="grid grid-cols-[112px_minmax(0,1fr)] gap-3 text-[13px]">
              <span className="text-[12px] tabular-nums text-muted-foreground">{formatDateTime(event.createdAt)}</span>
              <div className="min-w-0">
                <p className="text-foreground">
                  <EventLine event={event} item={item} />
                  {event.task && event.kind !== "created" ? (
                    <>
                      {" "}
                      <Link href={taskHref(slug, event.task.identifier)} className="font-mono text-[12px] text-primary hover:underline">
                        {event.task.identifier}
                      </Link>
                    </>
                  ) : null}
                </p>
                {event.observationId && <a className="text-primary underline" href={`#evidence-${event.observationId}`}>{t("deliveryEvidence")}</a>}
                {event.note ? <p className="mt-0.5 whitespace-pre-wrap text-[12.5px] text-muted-foreground">{event.note}</p> : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function EventLine({ event, item }: { event: WorkProductActivity; item: WorkProductDetail }) {
  const t = useTranslations("workProduct.event");
  const who = event.actor?.name ?? null;
  const { source } = item;
  const deliveryStage = item.outcome?.publicationExpected && item.stages.some(stage => stage.id === event.toStage?.id && stage.isTerminal);
  const stage = deliveryStage ? t("deliveryStage") : event.toStage?.name ?? "";
  switch (event.kind) {
    case "created":
      if (event.task) return <>{t("createdByTask", { task: event.task.identifier })}</>;
      if (source === "external") return <>{t("createdOutside")}</>;
      if (source === "routine") return <>{t("createdByRoutine")}</>;
      return <>{who ? t("createdBy", { name: who }) : t("created")}</>;
    case "moved":
      return <>{who ? t("movedBy", { name: who, stage }) : t("moved", { stage })}</>;
    case "sent_back":
      return <>{who ? t("sentBackBy", { name: who, stage }) : t("sentBack", { stage })}</>;
    case "sent_out":
      return <>{item.outcome?.publicationExpected ? t("handoffRecorded") : t("sentOut")}</>;
    case "closed":
      // A stop closes it in the stage it was in, and it enters no stage. A close in a last stage enters that stage.
      if (event.toStage === null && event.fromStage !== null) return <>{who ? t("stoppedBy", { name: who, stage: event.fromStage.name }) : t("stopped", { stage: event.fromStage.name })}</>;
      return <>{t("closed")}</>;
    case "outcome_confirmed":
      return <>{who ? t("publicationConfirmedBy", { name: who }) : t("publicationConfirmed")}</>;
    case "outcome_corrected":
      return <>{t("outcomeCorrected")}</>;
    case "fields_changed":
      return <>{who ? t("changedBy", { name: who }) : t("changed")}</>;
  }
}

/** Where the work product came from, for the About block. */
function createdBy(item: WorkProductDetail, words: { outside: string; routine: string; unknown: string }): { text: string; task: string | null } {
  const created = item.activity.find((event) => event.kind === "created");
  if (created?.task) return { text: created.task.identifier, task: created.task.identifier };
  if (item.source === "external") return { text: words.outside, task: null };
  if (item.source === "routine") return { text: words.routine, task: null };
  return { text: created?.actor?.name ?? words.unknown, task: null };
}

/** Opens the same scoped series as the team dashboard, including for older work. */
function WorkProductHistory({ item }: { item: WorkProductDetail }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  // Center history on this product's observations even when its last activity was years ago.
  const latest = item.facts[0]?.readAt ?? item.latestFacts[0]?.readAt;
  const end = latest ? Date.parse(latest.slice(0, 10)) + 86400000 : null;
  const period = end === null ? {} : {
    from: new Date(end - (PROGRESS_MAX_DAYS - 1) * 86400000).toISOString().slice(0, 10),
    to: new Date(end).toISOString().slice(0, 10),
  };
  const { data, error, isPending } = useQuery(progressQuery(company.id, open ? item.function.id : null, { workProductId: item.id, ...period }));
  const measures = data?.measures.filter(row => row.metric?.subject === "work_product" && row.metric.calculation === "latest") ?? [];
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-primary">{t("readingHistory")}</summary>
      {open && (error ? <p role="alert">{errorMessage(error)}</p> : isPending ? <CardSkeleton /> : measures.length === 0 ? <p>{t("noMeasure")}</p> : measures.map(measure => (
        <section className="mt-3" key={measure.key}>
          <h4>{measure.name}</h4>
          {measure.metric?.headline ? <p>{formatMeasureValue(measure.metric.headline.value, measure.unit, measure.metric.currency)} · {formatCalendarDay(measure.metric.headline.day)}</p> : null}
          <MeasureView item={{ measure, better: "higher" }} />
        </section>
      )))}
    </details>
  );
}

function Properties({ item, slug, declared }: { item: WorkProductDetail; slug: string; declared: Parameters<typeof fieldRows>[1] }) {
  const t = useTranslations("workProduct");
  const fields = fieldRows(item.fields, declared, t("yes"), t("no"));
  const facts = shownFacts(item.facts.length > 0 ? item.facts : item.latestFacts);
  const origin = createdBy(item, { outside: t("fromOutside"), routine: t("aRoutine"), unknown: t("unknown") });
  return (
    <aside data-testid="work-properties" className="flex h-fit flex-col gap-3 rounded-lg border border-border bg-card p-4 text-[13px]">
      <PropertyBlock title={t("props.workProduct")}>
        {item.deliverable && item.title !== item.deliverable.title && <Row label={t("props.name")}>{item.title}</Row>}
        <Row label={t("props.stage")}><DeliveryStatus item={item} fallback={item.stage?.name ?? t("noStage")} /></Row>
        {item.deliveryDecision && <Row label={t("props.releaseDecision")}>
          {item.deliveryDecision.kind === "review"
            ? t("props.approvedBy", { version: item.deliveryDecision.number, name: item.deliveryDecision.reviewerName ?? t("props.reviewer") })
            : t("props.allowedByPolicy", { version: item.deliveryDecision.number })}
          {item.deliveryDecision.decidedAt && <> · {formatDateTime(item.deliveryDecision.decidedAt)}</>}
        </Row>}
        {item.outcome?.externalReference && <Row label={t(item.outcome.status === "draft_uploaded" ? "props.draftReference" : "props.publicationReference")}><span className="break-all">{item.outcome.externalReference}</span></Row>}
        <Row label={t("props.beingWorked")}>
          {item.workingNow ? (
            <span className="flex items-center gap-1.5">
              <AgentAvatar id={item.workingNow.agent.id} name={item.workingNow.agent.name} size="xs" />
              {item.workingNow.agent.name}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("props.noOne")}</span>
          )}
        </Row>
        <Row label={t("props.waitingOnYou")}>{item.flags.waitingOnYou ? t("yes") : t("no")}</Row>
      </PropertyBlock>
      {fields.length > 0 ? (
        <PropertyBlock title={item.type.label}>
          {fields.map((row) => (
            <Row key={row.name} label={row.label}>
              <span className="break-words">{row.text}</span>
            </Row>
          ))}
        </PropertyBlock>
      ) : null}
      {(item.sentOutAt || facts.length > 0) && <PropertyBlock title={t("props.afterOut")}>
        {facts.length === 0 ? (
          <p className="text-muted-foreground">{t("props.noFacts")}</p>
        ) : (
          facts.map((fact) => (
            <Row key={fact.id} label={fact.measureName}>
              <span className="flex flex-col">
                <span className="tabular-nums">{formatMeasureValue(fact.value, fact.unit, fact.currency)}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  <ReadingMark fact={fact} />
                </span>
              </span>
            </Row>
          ))
        )}
      </PropertyBlock>}
      {item.sentOutAt || facts.length > 0 ? <WorkProductHistory item={item} /> : null}
      <PropertyBlock title={t("props.about")}>
        <Row label={t("props.function")}>
          <Link href={functionHref(slug, item.function.slug)} className="text-primary hover:underline">
            {item.function.name}
          </Link>
        </Row>
        <Row label={t("props.createdBy")}>
          {origin.task ? (
            <Link href={taskHref(slug, origin.task)} className="font-mono text-[12px] text-primary hover:underline">
              {origin.text}
            </Link>
          ) : (
            origin.text
          )}
        </Row>
        <Row label={t("props.created")}>{formatDay(item.createdAt)}</Row>
      </PropertyBlock>
    </aside>
  );
}

function PropertyBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-b border-border/60 pb-3 last:border-b-0 last:pb-0">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right text-foreground">{children}</span>
    </div>
  );
}

/**
 * Move to a stage. A later stage moves at once; the server refuses one with no edge from the current stage. An
 * earlier stage is a send-back, so it asks for a note first. Stop ends the work in the stage it is in, and asks why.
 */
function MoveMenu({ companyId, item }: { companyId: string; item: WorkProductDetail }) {
  const t = useTranslations("workProduct.move");
  const move = useMoveWorkProduct(companyId);
  const [back, setBack] = useState<WorkProductStage | null>(null);
  const [note, setNote] = useState("");
  const [stopping, setStopping] = useState(false);
  const finished = item.sentOutAt !== null || item.closedAt !== null;
  if (item.stages.length === 0 || finished) return null;
  const current = item.stage?.position ?? -1;
  const others = item.stages.filter((stage) => stage.id !== item.stage?.id);

  const send = (stage: WorkProductStage, withNote?: string) =>
    move.mutate(
      { workProductId: item.id, move: { stageId: stage.id, ...(withNote ? { note: withNote } : {}) } },
      {
        onSuccess: () => {
          setBack(null);
          setNote("");
        },
      },
    );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={move.isPending}>
            {t("button")}
            <ChevronDown className="size-3.5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {others.map((stage) => (
            <DropdownMenuItem key={stage.id} onSelect={() => (stage.position < current ? setBack(stage) : send(stage))}>
              <span className="flex-1">{stage.name}</span>
              {stage.position < current ? <span className="text-[11px] text-muted-foreground">{t("back")}</span> : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setStopping(true)}>{t("stop")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <StopDialog companyId={companyId} item={item} open={stopping} onOpenChange={setStopping} />
      <Dialog open={back !== null} onOpenChange={(open) => (open ? null : setBack(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("backTitle", { stage: back?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("backDetail")}</DialogDescription>
          </DialogHeader>
          <Textarea aria-label={t("note")} value={note} onChange={(event) => setNote(event.target.value)} rows={4} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setBack(null)}>
              {t("cancel")}
            </Button>
            <Button disabled={note.trim() === "" || move.isPending} onClick={() => back && send(back, note.trim())}>
              {t("sendBack")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Stop the work product in the stage it is in. Its open tasks are cancelled, it does not go out, and its history keeps
 * the reason. The task page opens this too, when a person cancels the last open task of a work product.
 */
export function StopDialog({ companyId, item, open, onOpenChange, afterCancel = false }: { companyId: string; item: Pick<WorkProductDetail, "id" | "title">; open: boolean; onOpenChange: (open: boolean) => void; afterCancel?: boolean }) {
  const t = useTranslations("workProduct.stop");
  const stop = useStopWorkProduct(companyId);
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title", { title: item.title })}</DialogTitle>
          <DialogDescription>{afterCancel ? t("afterCancel") : t("detail")}</DialogDescription>
        </DialogHeader>
        <Textarea aria-label={t("reason")} placeholder={t("reason")} value={reason} onChange={(event) => setReason(event.target.value)} rows={4} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("keep")}
          </Button>
          <Button
            variant="destructive"
            disabled={reason.trim() === "" || stop.isPending}
            onClick={() =>
              stop.mutate(
                { workProductId: item.id, stop: { reason: reason.trim() } },
                {
                  onSuccess: () => {
                    setReason("");
                    onOpenChange(false);
                  },
                },
              )
            }
          >
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
