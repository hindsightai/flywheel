"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, BusinessFunctionPlan, DocumentRevisionSummary } from "@hindsight-os/shared";
import { Button, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { usePlan } from "@/lib/api/business-functions";
import { useRestoreRevision, useReviseDocument, useRevision, useRevisions } from "@/lib/api/documents";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCreateTask } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { LastRevision, planSections, PlanState, useAuthorLabel } from "@/components/business-functions/plan";
import { PlanChangesView } from "@/components/business-functions/plan-changes";
import { PlanRecords } from "@/components/business-functions/plan-records";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { functionHref, teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";

/** History shows this many revisions until the person asks for all of them. */
const HISTORY_SHOWN = 10;

/**
 * Task 9.5: the plan of one business function, in full.
 *
 * Every section under its heading, whether the person accepted it, and every revision with its reason, its author
 * and its time. Each revision shows what it changed against the one before it. The person restores an earlier
 * revision or writes a new one.
 */
export function PlanPage({ functionSlug }: { functionSlug: string }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const tb = useTranslations("businessFunction");
  const { work, functions, isPending, error, refetch } = useTeamWork(company.id);
  const fn = functions.find((candidate: BusinessFunction) => candidate.slug === functionSlug) ?? null;
  const plan = usePlan(company.id, fn?.id ?? null);

  if (isPending || (fn && plan.isPending)) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error || plan.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={error ?? plan.error} onRetry={error ? refetch : () => void plan.refetch()} />
      </PageContainer>
    );
  }
  if (!fn || !plan.data) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={Workflow} title={tb("notFound")} description={tb("notFoundDetail")} />
      </PageContainer>
    );
  }

  const team = work.find((candidate) => candidate.team.id === fn.teamId);
  const crumbs = [...(team && team.team.name !== fn.name ? [{ label: fn.name, href: functionHref(company.slug, fn.slug) }] : []), { label: t("title") }];

  return (
    <PageContainer>
      {team ? <PageHeader title={team.team.name} titleHref={teamHref(company.slug, team.team.slug)} crumbs={crumbs} /> : <PageHeader title={fn.name} titleHref={functionHref(company.slug, fn.slug)} crumbs={[{ label: t("title") }]} />}

      <header className="flex flex-col gap-1">
        <h2 className="text-[20px] font-semibold text-foreground">{t("pageHeading", { name: fn.name })}</h2>
        <p className="text-[13px] text-muted-foreground">{t("pageNote")}</p>
      </header>

      {plan.data.document ? (
        <PlanDocument plan={plan.data} documentId={plan.data.document.id} fn={fn} teamSlug={team?.team.slug ?? null} lead={team?.team.leadAgentId ? { id: team.team.leadAgentId, name: team.team.leadAgentName } : null} />
      ) : (
        <>
          <EmptyState icon={FileText} title={t("writing")} description={t("writingDetail")} />
          <PlanRecords functionId={fn.id} teamSlug={team?.team.slug ?? null} />
        </>
      )}
    </PageContainer>
  );
}

/** The team lead, who writes the plan. A team can be without one for a while. */
interface Lead {
  id: string;
  name: string | null;
}

function PlanDocument({ plan, documentId, fn, teamSlug, lead }: { plan: BusinessFunctionPlan; documentId: string; fn: BusinessFunction; teamSlug: string | null; lead: Lead | null }) {
  const t = useTranslations("plan");
  const company = useCompany();
  const [changing, setChanging] = useState(false);
  // The task the person sent to the lead from this page, until the person opens another change.
  const [sent, setSent] = useState<{ identifier: string; lead: string } | null>(null);
  const current = plan.document!.currentRevision;
  // Other pages link here with ?changes=accepted when the plan changed after the person accepted it.
  const accepted = plan.acceptedAt && plan.acceptedRevisionNumber !== null && plan.acceptedRevisionNumber !== current.revisionNumber ? plan.acceptedRevisionNumber : null;
  const [sinceOpen, setSinceOpen] = useState(useSearchParams().get("changes") === "accepted");
  const sections = planSections(current.body);

  return (
    <>
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
        <PlanState
          plan={plan}
          changes={
            accepted !== null ? (
              <button type="button" aria-expanded={sinceOpen} className="font-medium text-primary hover:underline" onClick={() => setSinceOpen(!sinceOpen)}>
                {sinceOpen ? t("hideChangesSince") : t("seeChanges")}
              </button>
            ) : null
          }
        />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <LastRevision plan={plan} />
          {changing ? null : (
            <button
              type="button"
              className="text-[12px] text-primary hover:underline"
              onClick={() => {
                setSent(null);
                setChanging(true);
              }}
            >
              {t("change")}
            </button>
          )}
        </div>
        {sent ? (
          <p data-testid="plan-change-sent" className="text-[12px] text-muted-foreground">
            {t.rich("changeSent", {
              lead: sent.lead,
              task: (chunks) => (
                <Link href={`/c/${company.slug}/tasks/${sent.identifier}`} className="font-medium text-primary hover:underline">
                  {chunks}
                </Link>
              ),
              identifier: sent.identifier,
            })}
          </p>
        ) : null}
      </div>

      {accepted !== null && sinceOpen ? <ChangesSinceAccepted documentId={documentId} accepted={accepted} body={current.body} /> : null}

      {changing ? (
        <ChangePlanForm
          documentId={documentId}
          body={current.body}
          fn={fn}
          lead={lead}
          onSent={(identifier, leadName) => {
            setSent({ identifier, lead: leadName });
            setChanging(false);
          }}
          onDone={() => setChanging(false)}
        />
      ) : (
        <div className="flex flex-col gap-4" data-testid="plan-sections">
          {sections.map((section, index) => (
            <section key={`${index}-${section.heading ?? ""}`} data-testid="plan-section" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
              {section.heading !== null ? <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{section.heading}</h3> : null}
              {section.text ? <Markdown>{section.text}</Markdown> : <p className="text-[13px] text-muted-foreground">{t("sectionEmpty")}</p>}
            </section>
          ))}
        </div>
      )}

      {/* Plan 2026-11-24, Task G3: under the plan, the records the plan does not copy. */}
      <PlanRecords functionId={fn.id} teamSlug={teamSlug} />

      <PlanHistory documentId={documentId} currentNumber={current.revisionNumber} />
    </>
  );
}

/** Every revision, newest first: who wrote it, when, and why. Each one shows its changes. Each earlier one can be restored. */
function PlanHistory({ documentId, currentNumber }: { documentId: string; currentNumber: number }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const errorMessage = useApiErrorMessage();
  const revisions = useRevisions(company.id, documentId);
  const restore = useRestoreRevision(company.id, documentId);
  const [all, setAll] = useState(false);
  const items: DocumentRevisionSummary[] = [...(revisions.data ?? [])].sort((a, b) => b.revisionNumber - a.revisionNumber);
  const shown = all ? items : items.slice(0, HISTORY_SHOWN);

  return (
    <section data-testid="plan-history" className="flex flex-col gap-3">
      <SectionLabel count={items.length}>{t("history")}</SectionLabel>
      {revisions.isPending ? <p className="text-[12px] text-muted-foreground">{t("loading")}</p> : null}
      {revisions.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(revisions.error)}
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {shown.map((row) => (
            <HistoryRow key={row.id} documentId={documentId} row={row} current={row.revisionNumber === currentNumber} restoring={restore.isPending} onRestore={() => restore.mutate(row.revisionNumber)} />
          ))}
        </ul>
      ) : null}
      {!all && items.length > HISTORY_SHOWN ? (
        <button type="button" className="w-fit text-[12px] text-primary hover:underline" onClick={() => setAll(true)}>
          {t("seeAll", { count: items.length })}
        </button>
      ) : null}
    </section>
  );
}

function HistoryRow({ documentId, row, current, restoring, onRestore }: { documentId: string; row: DocumentRevisionSummary; current: boolean; restoring: boolean; onRestore: () => void }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const authorLabel = useAuthorLabel(company.id);
  const [open, setOpen] = useState(false);

  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-foreground">
            {t("revision", { n: row.revisionNumber })}
            {current ? <span className="ml-2 text-[11px] font-normal text-success-text">{t("currentMark")}</span> : null}
          </div>
          <div className="text-[12px] text-muted-foreground">{row.summary ? t("reason", { reason: row.summary }) : t("noReason")}</div>
        </div>
        <div className="shrink-0 text-right text-[11.5px] text-muted-foreground">
          <b className="block font-semibold text-foreground">{authorLabel(row.author)}</b>
          {formatDateTime(row.createdAt)}
        </div>
      </div>
      <div className="flex gap-3 text-[12px]">
        <button type="button" aria-expanded={open} className="text-primary hover:underline" onClick={() => setOpen(!open)}>
          {open ? t("hideChanges") : t("showChanges")}
        </button>
        {current ? null : (
          <button type="button" className="text-primary hover:underline" onClick={onRestore} disabled={restoring}>
            {t("restore")}
          </button>
        )}
      </div>
      {open ? <RevisionChanges documentId={documentId} n={row.revisionNumber} /> : null}
    </li>
  );
}

/** Every change since the revision the person accepted, in one view, so the person reads the plan they work to. */
function ChangesSinceAccepted({ documentId, accepted, body }: { documentId: string; accepted: number; body: string }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const errorMessage = useApiErrorMessage();
  const revision = useRevision(company.id, documentId, accepted);
  return (
    <section data-testid="plan-since-accepted" className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-card p-4">
      <h3 className="text-[13px] font-semibold text-foreground">{t("changesSinceTitle", { n: accepted })}</h3>
      {revision.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(revision.error)}
        </p>
      ) : revision.data ? (
        <PlanChangesView testId="plan-since-diff" body={body} previous={revision.data.body} />
      ) : (
        <p className="text-[12px] text-muted-foreground">{t("loading")}</p>
      )}
    </section>
  );
}

/** What one revision changed against the revision before it. The first revision has nothing before it. */
function RevisionChanges({ documentId, n }: { documentId: string; n: number }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const errorMessage = useApiErrorMessage();
  const revision = useRevision(company.id, documentId, n);
  const previous = useRevision(company.id, documentId, n > 1 ? n - 1 : null);
  const failed = revision.error ?? previous.error;
  if (failed) {
    return (
      <p role="alert" className="text-[12px] text-danger-text">
        {errorMessage(failed)}
      </p>
    );
  }
  if (!revision.data || (n > 1 && !previous.data)) return <p className="text-[12px] text-muted-foreground">{t("loading")}</p>;
  if (n === 1) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-border p-3">
        <p className="text-[12px] text-muted-foreground">{t("firstRevision")}</p>
        <Markdown>{revision.data.body}</Markdown>
      </div>
    );
  }
  return (
    <div className="rounded-md border border-border p-3">
      <PlanChangesView testId="plan-revision-diff" body={revision.data.body} previous={previous.data!.body} />
    </div>
  );
}

const fieldClass = "w-full rounded-md border border-border bg-background px-2 py-1 text-[13px]";

/**
 * The person changes the plan. By default the person says what should change, and the lead rewrites the plan: the lead
 * has the numbers and the strategy behind each section. The person can also edit the text, with an optional reason.
 */
function ChangePlanForm({
  documentId,
  body,
  fn,
  lead,
  onSent,
  onDone,
}: {
  documentId: string;
  body: string;
  fn: BusinessFunction;
  lead: Lead | null;
  onSent: (identifier: string, leadName: string) => void;
  onDone: () => void;
}) {
  const company = useCompany();
  const t = useTranslations("plan");
  const [editing, setEditing] = useState(lead === null);
  const leadName = lead?.name ?? t("theLead");
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      {editing ? (
        <EditPlanText documentId={documentId} body={body} onDone={onDone} />
      ) : (
        <AskLead companyId={company.id} fn={fn} lead={lead!} leadName={leadName} onSent={onSent} onDone={onDone} />
      )}
      {lead ? (
        <button type="button" className="self-start text-[12px] text-primary hover:underline" onClick={() => setEditing(!editing)}>
          {editing ? t("askInstead", { lead: leadName }) : t("editInstead")}
        </button>
      ) : null}
    </div>
  );
}

/** The person says what should change. A task for the lead carries it, under the function. */
function AskLead({ companyId, fn, lead, leadName, onSent, onDone }: { companyId: string; fn: BusinessFunction; lead: Lead; leadName: string; onSent: (identifier: string, leadName: string) => void; onDone: () => void }) {
  const t = useTranslations("plan");
  const create = useCreateTask(companyId);
  const [request, setRequest] = useState("");
  const requestId = `plan-request-${fn.id}`;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(
          { title: t("changeTaskTitle", { name: fn.name }), description: request.trim(), assignee: { kind: "agent", id: lead.id }, businessFunctionId: fn.id },
          { onSuccess: (task) => onSent(task.identifier, leadName) },
        );
      }}
    >
      <Label htmlFor={requestId}>{t("askLabel")}</Label>
      <Textarea id={requestId} value={request} onChange={(event) => setRequest(event.target.value)} rows={6} />
      <p className="text-[12px] text-muted-foreground">{t("askHint", { lead: leadName })}</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={create.isPending || request.trim() === ""}>
          {t("askSend", { lead: leadName })}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The person rewrites the text of the plan. The reason is optional for the person. */
function EditPlanText({ documentId, body, onDone }: { documentId: string; body: string; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("plan");
  const revise = useReviseDocument(company.id, documentId);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState(body);
  const [reason, setReason] = useState("");
  const textId = `plan-text-${documentId}`;
  const reasonId = `plan-reason-${documentId}`;
  const unchanged = text === body;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        revise.mutate({ body: text, ...(reason.trim() === "" ? {} : { summary: reason.trim() }) }, { onSuccess: onDone });
      }}
    >
      <Label htmlFor={textId}>{t("planText")}</Label>
      <Textarea id={textId} value={text} onChange={(event) => setText(event.target.value)} rows={20} className="font-mono text-[12.5px]" />
      <Label htmlFor={reasonId}>{t("why")}</Label>
      <input id={reasonId} className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} />
      {revise.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(revise.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={revise.isPending || unchanged}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
        {unchanged ? <span className="text-[12px] text-muted-foreground">{t("saveWhenChanged")}</span> : null}
      </div>
    </form>
  );
}
