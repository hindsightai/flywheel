"use client";

import { useId } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Clock, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { PLAN_DOCUMENT, type ChangeReason, type ReasonChanges, type TeamChange } from "@hindsight-os/shared";
import { Badge, Button, Skeleton, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { EarlierAndNow } from "@/components/changes/earlier-and-now";
import { useCompany } from "@/components/company-context";
import { companyHref, planHref, teamHref } from "@/components/nav-items";
import { SkillVersionActions, usePartCountsLine } from "@/components/skills/skill-version-actions";
import { TaskStatusBadge } from "@/components/task-status-badge";
import { useApiErrorMessage } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/keys";
import { useMe } from "@/lib/api/me";
import { useReasonChanges, type ReasonQuery } from "@/lib/api/reason-changes";
import { useSkills } from "@/lib/api/skills";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { formatDay } from "@/lib/format";

type LeadTask = NonNullable<ReasonChanges["leadTask"]>;
type Change<K extends TeamChange["kind"]> = Extract<TeamChange, { kind: K }>;

const LINK = "font-medium text-primary underline-offset-4 hover:underline";
const ROW_TITLE = "break-words text-[13px] font-medium leading-[19px] text-foreground";
const ROW_LINE = "break-words text-[12px] leading-[17px] text-muted-foreground";

/**
 * What the team did with 1 note or 1 rule of the person. The card quotes the words of the person. It then says that
 * the note stayed on its task, or that the lead has the task, or what the lead wrote at the close and each change.
 *
 * `embedded` shows the card with no frame and no visible title, under a fold in a row or under a comment. `quoted`
 * is false where the words of the person are on the screen directly above the card. `leadTaskStamp` is given on the
 * page of the lead's task: the card then gives no link to that task, and reads again when the stamp changes.
 */
export function ReasonCard({ query, embedded = false, quoted = true, leadTaskStamp }: { query: ReasonQuery; embedded?: boolean; quoted?: boolean; leadTaskStamp?: string }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const te = useTranslations("errors");
  const errorMessage = useApiErrorMessage();
  const read = useReasonChanges(company.id, query, leadTaskStamp);
  const reader = useMe().data?.user.displayName;
  const titleId = useId();
  const frame = cn("flex min-w-0 flex-col", embedded ? "gap-3" : "gap-3.5 rounded-xl border border-border bg-card px-4 py-4 sm:px-[21px] sm:py-[18px]");

  if (read.isError) {
    return (
      <section data-testid="reason-card" className={frame}>
        <p role="alert" className="text-[13px] leading-[19px] text-danger-text">
          {t("failed", { reason: errorMessage(read.error) })}
        </p>
        <Button variant="outline" size="sm" className="w-fit" onClick={() => void read.refetch()}>
          {te("retry")}
        </Button>
      </section>
    );
  }
  if (read.isPending) {
    return (
      <section data-testid="reason-card" aria-busy aria-label={t("loading")} className={frame}>
        <Skeleton className="h-5 w-56 max-w-full" />
        <Skeleton className="h-14" />
        <Skeleton className="h-10" />
      </section>
    );
  }

  const { reason, leadTask, changes, stayedOnItsTask } = read.data;
  const byReader = reason.personName === null || reason.personName === reader;
  const title = reason.kind === "note" && !byReader ? t("title.noteOf", { person: reason.personName ?? "" }) : t(`title.${reason.kind}`);
  return (
    <section data-testid="reason-card" aria-labelledby={titleId} className={frame}>
      <h2 id={titleId} className={cn("font-semibold text-foreground", embedded ? "sr-only" : "text-[15px] leading-[21px]")}>
        {title}
      </h2>
      {quoted ? <Words reason={reason} byReader={byReader} /> : null}
      <ol className="flex flex-col gap-3.5">
        {stayedOnItsTask ? (
          <>
            <Step title={t("stayed.title")} detail={t("stayed.detail")} />
            <Step title={t("nothingLater.title")} detail={t("nothingLater.detail")} />
          </>
        ) : leadTask ? (
          <LeadSteps leadTask={leadTask} changes={changes} onLeadTask={leadTaskStamp !== undefined} />
        ) : null}
      </ol>
    </section>
  );
}

/** The words of the person in a quote, then who wrote them, the date, and where they are. A rule also gives its stage and its text before a change. */
function Words({ reason, byReader }: { reason: ChangeReason; byReader: boolean }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const date = formatDay(reason.at);
  const isNote = reason.kind === "note";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {reason.text ? (
        <blockquote className="whitespace-pre-wrap break-words rounded-r-lg border-l-[3px] border-primary bg-muted px-3.5 py-2.5 text-[14px] leading-[21px] text-foreground">{reason.text}</blockquote>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t(isNote ? "gone.note" : "gone.rule")}</p>
      )}
      <p className={ROW_LINE}>
        {isNote ? (byReader ? t("source.youWrote", { date }) : t("source.wrote", { person: reason.personName ?? "", date })) : t(`source.${reason.kind}`, { date })}
        {reason.writtenOn ? (
          <>
            {" "}
            {t("source.onTask")}{" "}
            <Link href={companyHref(company.slug, `tasks/${reason.writtenOn.identifier}`)} className={LINK}>
              {reason.writtenOn.title}
            </Link>
          </>
        ) : null}
        {reason.rule ? ` ${reason.rule.stageKey ? t("rule.forStage", { stage: reason.rule.stageKey }) : t("rule.forEachStage")}` : null}
      </p>
      {reason.rule?.textBefore ? <p className={ROW_LINE}>{t("rule.before", { text: reason.rule.textBefore })}</p> : null}
    </div>
  );
}

/** One line of what happened: an icon, 1 sentence, and the detail under it. An open step has a clock and a muted tone. */
function Step({ title, detail, open = false, children }: { title: string; detail?: string | undefined; open?: boolean; children?: React.ReactNode }) {
  const Icon: LucideIcon = open ? Clock : Check;
  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-2.5">
      <Icon className={cn("mt-0.5 size-4", open ? "text-muted-foreground" : "text-success-text")} aria-hidden />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="break-words text-[14px] leading-[21px] text-foreground">{title}</p>
        {detail ? <p className={ROW_LINE}>{detail}</p> : null}
        {children}
      </div>
    </li>
  );
}

/** The steps of a note or a rule that went to the lead: the open task, or the closing words of the lead and then each change. */
function LeadSteps({ leadTask, changes, onLeadTask }: { leadTask: LeadTask; changes: readonly TeamChange[]; onLeadTask: boolean }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const lead = leadTask.assignee?.name ?? t("theLead");
  const taskLink = onLeadTask ? null : (
    <Link href={companyHref(company.slug, `tasks/${leadTask.identifier}`)} className={cn(LINK, "text-[12px] leading-[17px]")}>
      {t("openTask", { identifier: leadTask.identifier })}
    </Link>
  );
  if (leadTask.status !== "done") {
    return (
      <Step open title={leadTask.assignee ? t("open.title", { lead }) : t("open.titleNobody")} detail={t("open.detail")}>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <TaskStatusBadge status={leadTask.status} />
          {taskLink}
        </div>
      </Step>
    );
  }
  const hasSkill = changes.some((change) => change.kind === "skill_version" && change.versionBefore !== null);
  return (
    <>
      <Step title={leadTask.resolution ? t("closing.title", { lead }) : t("closing.none", { lead })}>
        {leadTask.resolution ? <p className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-[21px] text-foreground">{leadTask.resolution}</p> : null}
        {taskLink ? <div className="mt-1">{taskLink}</div> : null}
      </Step>
      {changes.length === 0 ? (
        <Step title={t("none.title")} detail={leadTask.resolution ? t("none.detail", { lead }) : undefined} />
      ) : (
        <Step title={t("changes.title", { count: changes.length })} detail={hasSkill ? t("changes.detail") : undefined}>
          <ul className="mt-2 flex flex-col divide-y divide-border/60 rounded-[10px] border border-border bg-card">
            {changes.map((change, at) => (
              <li key={at} className="flex min-w-0 flex-col gap-1 px-3 py-2.5" data-kind={change.kind}>
                {change.kind === "skill_version" ? (
                  <SkillVersionRow change={change} />
                ) : change.kind === "stage_change" ? (
                  <StageChangeRow change={change} />
                ) : change.kind === "document_revision" ? (
                  <DocumentRow change={change} />
                ) : change.kind === "proposed_rule" ? (
                  <ProposedRuleRow change={change} businessFunctionId={leadTask.businessFunctionId} />
                ) : (
                  <SubtaskRow change={change} />
                )}
              </li>
            ))}
          </ul>
        </Step>
      )}
    </>
  );
}

/** The page of the stages of a pipeline, open on 1 stage. */
const stageHref = (slug: string, stage: { id: string; pipelineId: string }): string => companyHref(slug, `pipelines/${stage.pipelineId}/settings?stage=${stage.id}`);

/**
 * A version of a skill: each stage that uses the skill, the version, and how many parts it changed. The person
 * compares it with the version before. Only the current version of the skill offers the way back.
 */
function SkillVersionRow({ change }: { change: Change<"skill_version"> }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const countsLine = usePartCountsLine();
  const queryClient = useQueryClient();
  const current = useSkills(company.id).data?.items.find((skill) => skill.id === change.skill.id)?.currentVersion;
  return (
    <>
      {change.stages.length === 0 ? (
        <p className={ROW_TITLE}>{t("skill.noStage")}</p>
      ) : (
        change.stages.map((stage) => (
          <p key={stage.id} className={ROW_TITLE}>
            <Link href={stageHref(company.slug, stage)} className="underline-offset-4 hover:underline">
              {stage.businessFunction ? t("skill.stageOf", { function: stage.businessFunction.name, stage: stage.name }) : t("skill.stage", { stage: stage.name })}
            </Link>
          </p>
        ))
      )}
      <p className={ROW_LINE}>
        {t("skill.line", { skill: change.skill.name, n: change.versionNumber })} {change.versionBefore === null ? t("skill.first") : countsLine(change.parts)}
      </p>
      {change.versionBefore !== null ? (
        <div className="mt-1">
          <SkillVersionActions
            skill={change.skill}
            versionNumber={change.versionNumber}
            versionBefore={change.versionBefore}
            newest={current === change.versionNumber}
            onWentBack={() => void queryClient.invalidateQueries({ queryKey: queryKeys.reasonChangesRoot(company.id) })}
          />
        </div>
      ) : null}
    </>
  );
}

function StageChangeRow({ change }: { change: Change<"stage_change"> }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  return (
    <>
      <p className={ROW_TITLE}>
        <Link href={stageHref(company.slug, change.stage)} className="underline-offset-4 hover:underline">
          {t("skill.stage", { stage: change.stage.name })}
        </Link>
      </p>
      <p className={ROW_LINE}>{t(`stage.${change.field}`)}</p>
      <EarlierAndNow earlier={change.earlier} now={change.now} />
    </>
  );
}

/** A revision of a document. The plan of a function links to the plan page, and the document of a work product links to the work product. */
function DocumentRow({ change }: { change: Change<"document_revision"> }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const functions = useBusinessFunctions(company.id).data?.items ?? [];
  const { document } = change;
  const isPlan = document.ownerKind === "pipeline" && document.key === PLAN_DOCUMENT.key;
  const fn = isPlan ? functions.find((item) => item.pipelineId === document.ownerId) : undefined;
  const href = fn ? planHref(company.slug, fn.slug) : document.ownerKind === "work_product" ? companyHref(company.slug, `work/${document.ownerId}`) : null;
  const title = isPlan ? (fn ? t("document.planOf", { function: fn.name }) : t("document.plan")) : document.title;
  return (
    <>
      <p className={ROW_TITLE}>
        {href ? (
          <Link href={href} className="underline-offset-4 hover:underline">
            {title}
          </Link>
        ) : (
          title
        )}
      </p>
      <p className={ROW_LINE}>
        {t("document.version", { n: change.revisionNumber })} {change.note}
      </p>
    </>
  );
}

const RULE_BADGE = { proposed: "warning", accepted: "success", dropped: "neutral" } as const;

/** A rule that an agent proposed on the lead's task, with its status. The link opens the rules of the team of the lead's task. */
function ProposedRuleRow({ change, businessFunctionId }: { change: Change<"proposed_rule">; businessFunctionId: string | null }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const fn = useBusinessFunctions(company.id).data?.items.find((item) => item.id === businessFunctionId);
  const team = useTeams(company.id).data?.items.find((item) => item.id === fn?.teamId);
  return (
    <>
      <p className={cn(ROW_TITLE, "flex flex-wrap items-center gap-x-2 gap-y-1")}>
        {t("rule.title")}
        <Badge variant={RULE_BADGE[change.status]}>{t(`rule.status.${change.status}`)}</Badge>
      </p>
      <p className={cn(ROW_LINE, "text-foreground")}>{change.text}</p>
      {team ? (
        <Link href={teamHref(company.slug, team.slug, "settings/rules")} className={cn(LINK, "w-fit text-[12px] leading-[17px]")}>
          {t("rule.open")}
        </Link>
      ) : null}
    </>
  );
}

function SubtaskRow({ change }: { change: Change<"subtask"> }) {
  const company = useCompany();
  const t = useTranslations("reasonCard");
  const { task, assignee } = change;
  return (
    <>
      <p className={ROW_TITLE}>
        <Link href={companyHref(company.slug, `tasks/${task.identifier}`)} className="underline-offset-4 hover:underline">
          <span className="font-mono text-[12px] text-primary">{task.identifier}</span> {task.title}
        </Link>
      </p>
      <p className={cn(ROW_LINE, "flex flex-wrap items-center gap-x-2 gap-y-1")}>
        {assignee ? t("subtask.has", { assignee: assignee.name ?? t("subtask.someone") }) : t("subtask.nobody")}
        <TaskStatusBadge status={task.status} />
      </p>
    </>
  );
}
