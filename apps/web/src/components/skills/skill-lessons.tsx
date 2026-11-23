"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import type { Lesson, LessonAuthority, LessonBoard, LessonSource, LessonVersion, LessonWork } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  Card,
  CardContent,
  Label,
  Skeleton,
  Textarea,
} from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useEditLesson, useLessonVersion, useLessonWork, useLessons, useRemoveLesson, useRevertLessons, type LessonOwner } from "@/lib/api/lessons";
import { useCan } from "@/lib/api/me";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { companyHref } from "@/components/nav-items";
import { formatDateTime, formatDay } from "@/lib/format";

/** A badge per authority. Evidence and the person outrank an agent, so they carry a color. */
const AUTHORITY_BADGE: Record<LessonAuthority, "success" | "info" | "neutral"> = { evidence: "success", person: "info", agent: "neutral", self: "neutral" };

/**
 * Plan Task B3: the lessons of a skill, on the skill's page, or of an agent, on the agent's page.
 *
 * Each lesson shows its text, its authority and the count of its sources. The count opens the sources: the
 * person's words, the findings and the evidence, each with a link to where it came from. A person with
 * `skills:write` edits or removes a lesson, and goes back to an earlier version. Each change makes a new version.
 *
 * Plan Task G3, the demo of spec §10: an open lesson also shows the work made while it was in use, and what each
 * review said about it. Each work product shows its title and links to its page.
 */
export function SkillLessons({ owner, id, name }: { owner: LessonOwner; id: string; name: string }) {
  const company = useCompany();
  const t = useTranslations("lessons");
  const errorMessage = useApiErrorMessage();
  const board = useLessons(company.id, owner, id);
  const canWrite = useCan(company.id, "skills:write");
  const titleId = useId();
  const data = board.data;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]" data-testid="lessons">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id={titleId} className="text-[15px] font-medium text-foreground">
              {t("title")}
            </h2>
            {data?.active ? <span className="text-[12px] tabular-nums text-muted-foreground">{t("version", { n: data.active.versionNumber })}</span> : null}
          </div>
          <p className="text-[13px] text-muted-foreground">{owner === "skills" ? t("skillNote") : t("agentNote", { name })}</p>
        </div>
        {board.error ? (
          <p role="alert" className="text-[13px] text-danger-text">
            {t("loadFailed", { reason: errorMessage(board.error) })}
          </p>
        ) : !data ? (
          <Skeleton className="h-16 w-full rounded-xl" aria-hidden />
        ) : (
          <>
            {data.active && data.active.items.length > 0 ? (
              <ul aria-labelledby={titleId} className="flex flex-col divide-y divide-border rounded-xl border border-border">
                {data.active.items.map((lesson) => (
                  <LessonRow key={lesson.id} lesson={lesson} owner={owner} ownerId={id} name={name} canWrite={canWrite} />
                ))}
              </ul>
            ) : (
              <div className="flex flex-col gap-1 rounded-xl border border-dashed border-border px-5 py-4">
                <p className="text-[13px] font-medium text-foreground">{t("empty")}</p>
                <p className="text-[13px] text-muted-foreground">{owner === "skills" ? t("emptySkill") : t("emptyAgent", { name })}</p>
              </div>
            )}
            {data.versions.length > 0 ? <Versions board={data} owner={owner} ownerId={id} canWrite={canWrite} /> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function LessonRow({ lesson, owner, ownerId, name, canWrite }: { lesson: Lesson; owner: LessonOwner; ownerId: string; name: string; canWrite: boolean }) {
  const company = useCompany();
  const t = useTranslations("lessons");
  const remove = useRemoveLesson(company.id, owner, ownerId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const sourcesId = useId();
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <li className="flex flex-col gap-2 px-4 py-4 sm:px-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <p className="min-w-0 flex-1 text-[15px] leading-6 text-foreground break-words">{lesson.text}</p>
        {canWrite && !editing ? (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)} aria-label={t("editLabel", { lesson: lesson.text })}>
              {t("edit")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={remove.isPending}
              aria-label={t("removeLabel", { lesson: lesson.text })}
              onClick={() => remove.mutate(lesson.id, { onSuccess: (board) => toast.success(t("removed", { n: board.active?.versionNumber ?? 0 })) })}
            >
              {t("remove")}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
        <Badge variant={AUTHORITY_BADGE[lesson.authority]}>{t(`authority.${lesson.authority}`)}</Badge>
        <span className="tabular-nums">{t("sources", { count: lesson.sources.length })}</span>
        {lesson.timesRepeated > 0 ? <span className="tabular-nums">{t("repeated", { count: lesson.timesRepeated })}</span> : null}
        {lesson.timesMissed > 0 ? <span className="tabular-nums text-warning-text">{t("missed", { count: lesson.timesMissed })}</span> : null}
      </div>
      {/* Review of Part F: the run prompt reads lessons until its cap is full. The server says which lessons fit. */}
      {lesson.read ? null : <p className="text-[12px] text-muted-foreground">{owner === "skills" ? t("notReadSkill") : t("notReadAgent", { name })}</p>}
      <div>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={open ? sourcesId : undefined}
          aria-label={t("detailsLabel", { lesson: lesson.text })}
          className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Chevron className="size-3.5 shrink-0" aria-hidden />
          {t("details")}
        </button>
      </div>
      {open ? (
        <div id={sourcesId} className="flex flex-col gap-5 border-t border-border pt-4">
          <section className="flex flex-col gap-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("sourcesHeading")}</h3>
            {lesson.sources.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("noSources")}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {lesson.sources.map((source) => (
                  <SourceRow key={source.id} source={source} slug={company.slug} />
                ))}
              </ul>
            )}
          </section>
          <LessonUse lesson={lesson} owner={owner} ownerId={ownerId} name={name} />
        </div>
      ) : null}
      {editing ? <EditForm lesson={lesson} owner={owner} ownerId={ownerId} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

/**
 * Plan Task G3: the work made while the lesson was in use, and what each review said about it. Each work product
 * shows its title and links to its page.
 */
function LessonUse({ lesson, owner, ownerId, name }: { lesson: Lesson; owner: LessonOwner; ownerId: string; name: string }) {
  const company = useCompany();
  const t = useTranslations("lessons");
  const errorMessage = useApiErrorMessage();
  const work = useLessonWork(company.id, owner, ownerId, lesson.id, true);
  if (work.isPending) return <Skeleton className="h-16 w-full rounded-xl" aria-hidden />;
  if (work.isError) {
    return (
      <p role="alert" className="text-[13px] text-danger-text">
        {t("workFailed", { reason: errorMessage(work.error) })}
      </p>
    );
  }
  return (
    <>
      <MadeWith work={work.data} owner={owner} name={name} slug={company.slug} />
      <Checks work={work.data} slug={company.slug} />
    </>
  );
}

function MadeWith({ work, owner, name, slug }: { work: LessonWork; owner: LessonOwner; name: string; slug: string }) {
  const t = useTranslations("lessons");
  return (
    <section className="flex flex-col gap-3" data-testid="lesson-work">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("workHeading")}</h3>
        <p className="text-[12px] text-muted-foreground">{t("addedOn", { date: formatDay(work.since) })}</p>
      </div>
      {work.workProducts.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{owner === "skills" ? t("noWorkSkill") : t("noWorkAgent", { name })}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {work.workProducts.map((item) => (
            <li key={item.id} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
              <Link href={companyHref(slug, `work/${item.id}`)} className="min-w-0 text-[13px] font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                {item.title}
              </Link>
              <time dateTime={item.startedAt} className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                {t("startedOn", { date: formatDay(item.startedAt) })}
              </time>
            </li>
          ))}
        </ul>
      )}
      {work.moreWorkProducts > 0 ? <p className="text-[12px] text-muted-foreground">{t("more", { count: work.moreWorkProducts })}</p> : null}
    </section>
  );
}

function Checks({ work, slug }: { work: LessonWork; slug: string }) {
  const t = useTranslations("lessons");
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("checksHeading")}</h3>
      {work.checks.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noChecks")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {work.checks.map((check) => (
            <li key={check.id} className="flex flex-col gap-1" data-testid="lesson-check">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant={check.passed ? "success" : "warning"}>{check.passed ? t("followed") : t("missedOne")}</Badge>
                <Link href={companyHref(slug, `work/${check.workProduct.id}`)} className="min-w-0 text-[13px] font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                  {check.workProduct.title}
                </Link>
              </div>
              <p className="text-[12px] text-muted-foreground">
                {check.reviewer ? t("checkedBy", { name: check.reviewer.name, date: formatDay(check.createdAt) }) : t("checkedOn", { date: formatDay(check.createdAt) })}
              </p>
              {check.note ? <p className="text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]">{check.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
      {work.moreChecks > 0 ? <p className="text-[12px] text-muted-foreground">{t("more", { count: work.moreChecks })}</p> : null}
    </section>
  );
}

/** One input of a lesson. The person's words show as a quote. */
function SourceRow({ source, slug }: { source: LessonSource; slug: string }) {
  const t = useTranslations("lessons");
  const link = source.link;
  const href = link ? (link.kind === "task" ? companyHref(slug, `tasks/${link.identifier}`) : companyHref(slug, `agents/${link.agentId}/runs/${link.runId}`)) : null;
  return (
    <li className="flex flex-col gap-1" data-testid="lesson-source">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
        <span className="font-medium text-foreground">{t(`kind.${source.kind}`)}</span>
        <span aria-hidden>·</span>
        <time dateTime={source.createdAt} className="tabular-nums">
          {formatDateTime(source.createdAt)}
        </time>
        {href && link ? (
          <>
            <span aria-hidden>·</span>
            <Link href={href} className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
              {link.kind === "task" ? t("openTask", { identifier: link.identifier }) : t("openRun")}
              <ExternalLink className="size-3" aria-hidden />
            </Link>
          </>
        ) : null}
      </div>
      <p className={source.kind === "note" ? "text-[13px] italic leading-5 text-foreground [overflow-wrap:anywhere]" : "text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]"}>
        {source.kind === "note" ? `“${source.text}”` : source.text}
      </p>
    </li>
  );
}

function EditForm({ lesson, owner, ownerId, onDone }: { lesson: Lesson; owner: LessonOwner; ownerId: string; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("lessons");
  const edit = useEditLesson(company.id, owner, ownerId);
  const id = useId();
  const [text, setText] = useState(lesson.text);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === lesson.text) return onDone();
    edit.mutate({ lessonId: lesson.id, text: text.trim() }, { onSuccess: (board) => (toast.success(t("saved", { n: board.active?.versionNumber ?? 0 })), onDone()) });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 pt-1">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-text`}>{t("lessonLabel")}</Label>
        <Textarea id={`${id}-text`} value={text} onChange={(event) => setText(event.target.value)} rows={2} maxLength={500} autoFocus />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={edit.isPending || text.trim() === ""}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Every version, newest first. A person with `skills:write` goes back to any version that is not in use. */
function Versions({ board, owner, ownerId, canWrite }: { board: LessonBoard; owner: LessonOwner; ownerId: string; canWrite: boolean }) {
  const t = useTranslations("lessons");
  return (
    <Disclosure label={t("versions", { count: board.versions.length })}>
      <ul className="flex flex-col divide-y divide-border">
        {board.versions.map((version) => (
          <VersionRow key={version.setId} version={version} owner={owner} ownerId={ownerId} canWrite={canWrite} />
        ))}
      </ul>
    </Disclosure>
  );
}

function VersionRow({ version, owner, ownerId, canWrite }: { version: LessonVersion; owner: LessonOwner; ownerId: string; canWrite: boolean }) {
  const t = useTranslations("lessons");
  const why =
    version.revertedTo !== null
      ? version.byPerson
        ? t("wentBackBy", { name: version.byPerson.name, n: version.revertedTo })
        : t("wentBackTo", { n: version.revertedTo })
      : version.byPerson
        ? t("byPerson", { name: version.byPerson.name })
        : version.reason;
  const status = version.status === "reverted" && version.replacedBy !== null ? t("replacedBy", { n: version.replacedBy }) : t(`versionStatus.${version.status}`);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[12px]" data-testid={`lesson-version-${version.versionNumber}`}>
      <span className="font-medium tabular-nums text-foreground">{t("version", { n: version.versionNumber })}</span>
      <Badge variant={version.status === "active" ? "success" : "neutral"}>{status}</Badge>
      <span className="tabular-nums text-muted-foreground">{t("lessonCount", { count: version.lessonCount })}</span>
      {why ? <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{why}</span> : null}
      <time dateTime={version.createdAt} className="tabular-nums text-muted-foreground">
        {formatDateTime(version.createdAt)}
      </time>
      <div className="flex-1" />
      {canWrite && version.status !== "active" && version.status !== "proposed" ? (
        <GoBack versionNumber={version.versionNumber} owner={owner} ownerId={ownerId} />
      ) : null}
    </li>
  );
}

/**
 * Going back asks first. The dialog lists the lessons that come back, and marks each one a person removed since,
 * so the person does not bring back a lesson without knowing it.
 */
function GoBack({ versionNumber, owner, ownerId }: { versionNumber: number; owner: LessonOwner; ownerId: string }) {
  const company = useCompany();
  const t = useTranslations("lessons");
  const [open, setOpen] = useState(false);
  const preview = useLessonVersion(company.id, owner, ownerId, versionNumber, open);
  const revert = useRevertLessons(company.id, owner, ownerId);
  const errorMessage = useApiErrorMessage();
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={revert.isPending}>
          {t("goBack", { n: versionNumber })}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("goBackHeading", { n: versionNumber })}</AlertDialogTitle>
          <AlertDialogDescription>{t("goBackDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        {preview.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : preview.isError ? (
          <p className="text-[13px] text-destructive">{t("previewFailed", { reason: errorMessage(preview.error) })}</p>
        ) : preview.data.items.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("lessonCount", { count: 0 })}</p>
        ) : (
          <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto text-[13px]" data-testid="lesson-preview">
            {preview.data.items.map((item) => (
              <li key={item.key} className="flex flex-col gap-1 py-2">
                <span className="text-foreground [overflow-wrap:anywhere]">{item.text}</span>
                {item.removedBy ? <span className="text-[12px] text-warning-text">{t("removedBy", { name: item.removedBy.name })}</span> : null}
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!preview.isSuccess || revert.isPending}
            onClick={() => revert.mutate(versionNumber, { onSuccess: () => toast.success(t("wentBack", { n: versionNumber })) })}
          >
            {t("useVersion", { n: versionNumber })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
