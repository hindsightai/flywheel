"use client";

import { CommentAttachments } from "@/components/tasks/task-attachments";
import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ChevronDown, ChevronRight, Copy, MessageSquare, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BlockedReason, isRequestWait, type Artifact, type Run, type RunElsewhere, type SortedNote, type TaskComment, type TaskDetail, type ThreadItem } from "@hindsightai/shared";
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
  Button,
  buttonVariants,
  cn,
  IconButton,
  Label,
  RelativeTime,
  RunStatusGlyph,
  Textarea,
} from "@hindsightai/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { useTaskInteractions } from "@/lib/api/interactions";
import { requestToReadFirst } from "@/lib/requested-documents";
import { useMe } from "@/lib/api/me";
import { Link } from "@/i18n/navigation";
import { isLiveStatus, useRun, useTaskRuns, useTaskRunsElsewhere } from "@/lib/api/runs";
import { useDeleteComment, usePatchComment, usePatchTask, useThread } from "@/lib/api/tasks";
import { formatMoney } from "@/lib/format";
import { ActivityLine } from "@/components/activity-line";
import { ActorMark, SystemMark, useActorLabel } from "@/components/actor-chip";
import { NoteOutcome } from "@/components/changes/note-outcome";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { Disclosure } from "@/components/disclosure";
import { CardSkeleton } from "@/components/page-skeleton";
import { LiveRunBlock, useElapsed } from "@/components/runs/live-run-block";
import { RunTranscript } from "@/components/runs/run-transcript";
import { ArtifactEntry } from "@/components/tasks/artifact-entry";
import { CommentComposer } from "@/components/tasks/comment-composer";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { TaskActionStrip } from "@/components/tasks/task-action-strip";
import { ConnectPanel } from "@/components/tasks/connect-panel";
import { TaskRequests, useRequestsInPlace } from "@/components/tasks/task-requests";
import { useReadingPosition } from "@/components/tasks/reading-position";
import { ownRequestSaysDescription } from "@/components/tasks/held-request";

type Entry = { at: string; item: ThreadItem } | { at: string; run: Run } | { at: string; elsewhere: RunElsewhere } | { at: string; artifact: Artifact };

/** A line the runtime wrote. It has no actor. */
const isRuntimeLine = (entry: Entry): boolean => "item" in entry && entry.item.type === "activity" && entry.item.activity.actor === null;

/** P27: two or more runtime lines in a row fold into one group. Every other entry stands alone. */
export function foldRuntimeLines(entries: readonly Entry[]): (Entry | { runtime: Entry[] })[] {
  const out: (Entry | { runtime: Entry[] })[] = [];
  let run: Entry[] = [];
  const flush = () => {
    if (run.length > 1) out.push({ runtime: run });
    else out.push(...run);
    run = [];
  };
  for (const entry of entries) {
    if (isRuntimeLine(entry)) run.push(entry);
    else {
      flush();
      out.push(entry);
    }
  }
  flush();
  return out;
}

/**
 * When a thread item happened. A decided request is timed by the decision: the card shows the person's answer, and it
 * goes where the person gave it. A request with no decision yet is timed by the moment the agent asked.
 */
function threadItemAt(item: ThreadItem): string {
  if (item.type === "comment") return item.comment.createdAt;
  if (item.type === "activity") return item.activity.createdAt;
  return item.interaction.resolvedAt ?? item.interaction.createdAt;
}

/**
 * True when a thread item says only that a request waits, or waits no more. The request and its answer say the same.
 *
 * A line that says the agent is in the middle of a run goes too. The run's own block shows the run, and the line
 * stays in the record after the run ends, where it reads as false.
 */
function repeatsARequest(item: ThreadItem): boolean {
  if (item.type !== "activity" || (item.activity.kind !== "blocked" && item.activity.kind !== "unblocked")) return false;
  const code = BlockedReason.shape.code.safeParse(item.activity.data.code);
  return code.success && (isRequestWait(code.data) || code.data === "deferred");
}

/**
 * Runs and handed-over documents slot into the thread at their creation time; the `run_started`/`run_finished` rows are
 * dropped because the block carries the same facts. A run from another task slots in at its first change to this task,
 * because that change is what it did here. A run that is also one of this task's own runs is shown once, as its own.
 *
 * A pending request is not in the thread. Its live form closes the thread, and the answered request stays as the record.
 */
export function mergeEntries(items: ThreadItem[], runs: Run[], artifacts: Artifact[], elsewhere: readonly RunElsewhere[] = []): Entry[] {
  const shown = new Set(runs.map((run) => run.id));
  const entries: Entry[] = items
    .filter((item) => item.type !== "activity" || !((item.activity.kind === "run_started" || item.activity.kind === "run_finished") && shown.has(String(item.activity.data.runId ?? ""))))
    .filter((item) => !(item.type === "interaction" && item.interaction.status === "pending") && !repeatsARequest(item))
    .map((item) => ({ at: threadItemAt(item), item }));
  for (const run of runs) entries.push({ at: run.createdAt, run });
  for (const run of elsewhere) if (!shown.has(run.id)) entries.push({ at: run.changes[0]?.at ?? run.createdAt, elsewhere: run });
  for (const artifact of artifacts) entries.push({ at: artifact.createdAt, artifact });
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const DESCRIPTION_FOLD = 600;

/** The key of an entry in the thread. It keys the entry's element, and the reading position finds new entries by it. */
function entryKey(entry: Entry | { runtime: Entry[] }): string {
  if ("runtime" in entry) return `runtime-${entry.runtime.map((line) => ("item" in line && line.item.type === "activity" ? line.item.activity.id : "")).join("-")}`;
  if ("run" in entry) return `run-${entry.run.id}`;
  if ("elsewhere" in entry) return `elsewhere-${entry.elsewhere.id}`;
  if ("artifact" in entry) return `artifact-${entry.artifact.id}`;
  if (entry.item.type === "comment") return `comment-${entry.item.comment.id}`;
  if (entry.item.type === "activity") return `activity-${entry.item.activity.id}`;
  return `interaction-${entry.item.interaction.id}`;
}

/**
 * P9 W4: the task as a conversation. The description opens it, as the first thing said; each comment is a turn with
 * the author's mark; a run is one line that opens into the full block. The thing waiting for an answer closes the
 * thread, above the composer, and the page opens on it, so however long the thread gets the next move is on screen.
 */
export function TaskConversation({
  companyId,
  task,
  slug,
  onOpenDocument,
  requestInBar = null,
}: {
  companyId: string;
  task: TaskDetail;
  slug: string;
  onOpenDocument?: ((documentId: string) => void) | undefined;
  /** The request the page's decision bar answers, while the person reads its document. The thread draws no form for it. */
  requestInBar?: string | null | undefined;
}) {
  const t = useTranslations("task");
  const thread = useThread(companyId, task.id);
  const runs = useTaskRuns(companyId, task.id);
  // A run on another task that changed this one. When the list fails to load, the thread shows without it.
  const elsewhere = useTaskRunsElsewhere(companyId, task.id);
  const artifacts = useArtifacts(companyId, { taskId: task.id });
  const me = useMe();
  const label = useActorLabel(companyId);
  const requests = useTaskInteractions(companyId, task.id);
  const inPlace = useRequestsInPlace(companyId, requests.data, requestInBar);
  // A form the person had open that stopped waiting stays below, so its record in the thread waits until he dismisses it.
  const keptInPlace = new Set(inPlace.shown.filter((request) => request.gone !== null).map((request) => request.id));
  // This reads the query, and the prop follows a render later. The scroll needs the answer on the first render.
  // A request that the person decided in the bar stays in the bar, and the page stays where the person reads.
  const readsDocument = requestToReadFirst(requests.data ?? []) !== null || requestInBar !== null;
  const formWaits = inPlace.shown.some((request) => request.gone === null);
  const formShown = inPlace.shown.length > 0;
  const runItems = runs.data?.items ?? [];
  const entries = thread.data
    ? mergeEntries(
        thread.data.items.filter((item) => !(item.type === "interaction" && keptInPlace.has(item.interaction.id))),
        runItems,
        artifacts.data?.items ?? [],
        elsewhere.data?.items ?? [],
      )
    : [];
  const folded = foldRuntimeLines(entries);
  // Before the early returns: a hook runs on every render or on none.
  const reading = useReadingPosition(folded.map(entryKey), {
    requestWaits: formWaits,
    stayAtTop: readsDocument,
    ready: thread.isFetched && runs.isFetched && elsewhere.isFetched && artifacts.isFetched && requests.isFetched,
  });

  if (thread.isPending) return <CardSkeleton className="h-40" />;
  if (thread.error) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const liveRun = runItems.some((run) => isLiveStatus(run.status));
  // The thread says which comments are notes that the server sorted. No comment asks the server on its own.
  const notes = new Map(thread.data.notes.map((note) => [note.commentId, note]));
  const own = (comment: TaskComment) => comment.author?.kind === "user" && comment.author.id === me.data?.user.id;
  // Who answers a comment. With no agent assigned, a person's comment wakes the agent that made the task.
  const assigneeName = task.assignee ? label(task.assignee) : task.createdBy?.kind === "agent" ? label(task.createdBy) : null;

  return (
    <div ref={reading.rootRef} className="flex flex-col gap-4">
      {/* A task that exists only for a held tool call or a held hire holds the request's rule sentence, and so does the task of a north star. The card says it in full. */}
      {ownRequestSaysDescription(requests.data ?? [], task.description) ? null : <DescriptionEntry task={task} companyId={companyId} />}
      {entries.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t("threadEmpty")} description={t("threadEmptyHint")} />
      ) : (
        <ol aria-label={t("tabThread")} className="flex flex-col gap-3">
          {folded.map((entry) =>
            "runtime" in entry ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16 px-3">
                <Disclosure label={t("runtimeNotes", { count: entry.runtime.length })} className="gap-2">
                  {entry.runtime.map((line) =>
                    "item" in line && line.item.type === "activity" ? <ActivityLine key={line.item.activity.id} activity={line.item.activity} companyId={companyId} requests={requests.data} /> : null,
                  )}
                </Disclosure>
              </li>
            ) : "run" in entry ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16">
                <RunEntry run={entry.run} task={task} companyId={companyId} slug={slug} />
              </li>
            ) : "elsewhere" in entry ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16">
                <RunEntry run={entry.elsewhere} task={task} companyId={companyId} slug={slug} note={<ElsewhereNote run={entry.elsewhere} companyId={companyId} slug={slug} />} />
              </li>
            ) : "artifact" in entry ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16">
                <ArtifactEntry artifact={entry.artifact} slug={slug} onOpenDocument={onOpenDocument} />
              </li>
            ) : entry.item.type === "comment" ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16">
                <CommentEntry comment={entry.item.comment} companyId={companyId} own={own(entry.item.comment)} note={notes.get(entry.item.comment.id)} />
              </li>
            ) : entry.item.type === "activity" ? (
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16 px-3">
                <ActivityLine activity={entry.item.activity} companyId={companyId} requests={requests.data} />
                {entry.item.activity.kind === "created" && task.createdByRunId ? <CreatingRun runId={task.createdByRunId} companyId={companyId} /> : null}
              </li>
            ) : (
              // The record of what was answered. The live form closes the thread, once.
              <li key={entryKey(entry)} data-entry={entryKey(entry)} className="scroll-mt-16">
                <InteractionCard interaction={entry.item.interaction} companyId={companyId} slug={slug} />
              </li>
            ),
          )}
        </ol>
      )}
      {/*
        What stops the task closes the thread, in the page's own scroll. It was pinned once, and three approvals
        filled more than the window, so the thread above them could not be reached.
      */}
      <TaskActionStrip task={task} companyId={companyId} liveRun={liveRun} />
      {/*
        What the person owes closes the thread, and the page opens on its top when a request waits. The scroll margin
        keeps the top clear of the 48 px page header. A connect task shows the tools of its kind and the ways to connect
        them, above the request.
      */}
      <div ref={reading.requestsRef} data-testid="task-next-move" className="flex scroll-mt-16 flex-col gap-4 empty:hidden">
        {task.setupSlotKey !== null ? <ConnectPanel companyId={companyId} slug={slug} task={task} /> : null}
        <TaskRequests companyId={companyId} requests={inPlace.shown} onDismiss={inPlace.dismiss} identifier={task.identifier} slug={slug} connectTask={task.setupSlotKey !== null} pageTitle={task.title} />
      </div>
      {/* The foot of the thread, which the page opens on when no request waits. */}
      <div ref={reading.endRef} data-testid="thread-end" aria-hidden />
      {/*
        The composer is pinned when no form shows. Sticky rather than fixed so it never covers the rail. While a form
        shows it stays in the flow, because the buttons of the form or the bar hold the foot of the window. A form kept
        in place after it stopped waiting still shows, so the composer does not cover the text the person reads.
      */}
      <div className={cn("relative z-10 -mx-1 flex flex-col gap-3 bg-background/95 px-1 pb-1 pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/80", !formShown && "sticky bottom-0")}>
        {/* Something new arrived out of view. The page says so above the pinned composer, and moves only on a click. */}
        {reading.fresh && !formShown ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center pb-2">
            <NewActivity onClick={reading.showFresh} />
          </div>
        ) : null}
        <CommentComposer companyId={companyId} taskId={task.id} liveRun={liveRun} assigneeName={assigneeName} />
      </div>
      {/* With a form on screen the composer is in the flow, so the notice holds the foot of the window on its own. */}
      {reading.fresh && formShown ? (
        <div className="pointer-events-none sticky bottom-4 z-20 -mt-4 flex h-0 justify-center">
          <div className="-translate-y-full">
            <NewActivity onClick={reading.showFresh} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The notice that something new arrived out of view. A click scrolls to it. */
function NewActivity({ onClick }: { onClick: () => void }) {
  const t = useTranslations("task");
  return (
    <Button type="button" size="sm" variant="outline" onClick={onClick} className="pointer-events-auto gap-1.5 rounded-full bg-card shadow-md">
      <ArrowDown className="size-3.5" aria-hidden />
      {t("newActivity")}
    </Button>
  );
}

/** The run that created the task, under a "How" fold on the created line. The run loads when the fold opens. */
function CreatingRun({ runId, companyId }: { runId: string; companyId: string }) {
  const t = useTranslations("task");
  return (
    <Disclosure label={t("how")} className="mt-1 gap-2">
      <CreatingRunTranscript runId={runId} companyId={companyId} />
    </Disclosure>
  );
}

function CreatingRunTranscript({ runId, companyId }: { runId: string; companyId: string }) {
  const run = useRun(companyId, runId);
  if (run.isPending) return <CardSkeleton className="h-24" />;
  if (run.error) return <ErrorState error={run.error} onRetry={() => void run.refetch()} />;
  return <RunTranscript run={run.data} companyId={companyId} blockedReason={null} />;
}

/** The description as the opening turn: the creator's mark, when, the markdown; long ones fold at six-ish lines. */
function DescriptionEntry({ task, companyId }: { task: TaskDetail; companyId: string }) {
  const t = useTranslations("task");
  const company = useCompany();
  const label = useActorLabel(companyId);
  const patch = usePatchTask(companyId, task.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.description);
  const [expanded, setExpanded] = useState(false);
  // B16: a task the system wrote names the catalog entry it came from, so it never reads as the person's words.
  const author = task.createdBy?.kind === "system" && task.fromSolution ? t("fromSolution", { name: task.fromSolution.name }) : task.createdBy ? label(task.createdBy) : null;
  const brief = task.fromSolution?.brief;
  const long = task.description.length > DESCRIPTION_FOLD;

  const save = (event: FormEvent) => {
    event.preventDefault();
    patch.mutate(
      { description: draft },
      {
        onSuccess: () => {
          toast.success(t("descriptionSaved"));
          setEditing(false);
        },
      },
    );
  };

  return (
    <article aria-label={t("description")} data-testid="task-description" className="group flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <header className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {task.createdBy && author ? <ActorMark actor={task.createdBy} name={author} size="xs" /> : null}
        {author ? <span className="font-medium text-foreground">{author}</span> : <span className="font-medium text-foreground">{t("description")}</span>}
        <RelativeTime at={task.createdAt} ago />
        {!editing ? (
          <span className="ml-auto flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <IconButton
              aria-label={t("edit")}
              onClick={() => {
                setDraft(task.description);
                setEditing(true);
              }}
            >
              <Pencil />
            </IconButton>
          </span>
        ) : null}
      </header>
      {editing ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <Label htmlFor="task-description" className="sr-only">
            {t("description")}
          </Label>
          <Textarea id="task-description" value={draft} onChange={(event) => setDraft(event.target.value)} rows={10} autoFocus className="font-mono text-[12px]" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={patch.isPending || draft === task.description}>
              {patch.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      ) : brief ? (
        <>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{brief}</p>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
            className="min-h-9 self-start text-sm font-medium text-info-text hover:underline">
            {t("agentInstructions")}
          </button>
          {expanded && <Markdown slug={company.slug}>{task.description}</Markdown>}
        </>
      ) : task.description ? (
        <>
          <div className={cn("relative", long && !expanded && "max-h-40 overflow-hidden")}>
            <Markdown slug={company.slug}>{task.description}</Markdown>
            {long && !expanded ? <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-card to-transparent" /> : null}
          </div>
          {long ? (
            <button type="button" onClick={() => setExpanded((v) => !v)} className="self-start text-[12px] font-medium text-primary hover:underline">
              {expanded ? t("showLess") : t("showMore")}
            </button>
          ) : null}
        </>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("descriptionEmpty")}</p>
      )}
    </article>
  );
}

/** Stands in for the other task in the note, so the identifier can become a link. */
const TASK_MARK = "\u0000";

/**
 * Where a run from another task ran, and what it changed here: "Writer, on BATTLE-7: updated this task". A run with no
 * task of its own is a timer run, and the note says it ran on a schedule. Each kind of change is named once.
 */
function ElsewhereNote({ run, companyId, slug }: { run: RunElsewhere; companyId: string; slug: string }) {
  const t = useTranslations("task.run");
  const ta = useTranslations("tasks.activity");
  const tr = useTranslations("runs");
  const label = useActorLabel(companyId);
  const agent = label({ kind: "agent", id: run.agentId }) ?? tr("agent");
  const kinds = [...new Set(run.changes.map((change) => change.kind))];
  const changes = kinds.map((kind) => (kind === "updated" || kind === "document_revised" ? t(`change.${kind}`) : ta(kind))).join(", ");
  const task = run.task;
  if (!task) return <p data-testid="elsewhere-note" className="-mt-1 px-2 text-[12px] leading-[17px] text-muted-foreground">{t(changes ? "elsewhereSchedule" : "elsewhereScheduleOnly", { agent, changes })}</p>;
  // The identifier becomes a link where the sentence puts it, as the audit's sentences do.
  const [before, after] = t(changes ? "elsewhere" : "elsewhereOnly", { agent, changes, task: TASK_MARK }).split(TASK_MARK);
  return (
    <p data-testid="elsewhere-note" className="-mt-1 px-2 text-[12px] leading-[17px] text-muted-foreground">
      {before}
      <Link href={`/c/${slug}/tasks/${task.identifier}`} className="font-mono text-primary hover:underline">
        {task.identifier}
      </Link>
      {after}
    </p>
  );
}

/**
 * One run as one line: the glyph, "Worked", how long, what it cost. It opens into the full block, and only then loads
 * the run's events. Live runs start open unless the assignment is the primary content. A run from another task carries a `note` under the line, and its block leaves
 * out this task's reason sentence, which is about this task's own runs.
 */
function RunEntry({ run, task, companyId, slug, note }: { run: Run; task: TaskDetail; companyId: string; slug: string; note?: ReactNode }) {
  const t = useTranslations("task.run");
  const tr = useTranslations("runs.status");
  const live = isLiveStatus(run.status);
  const [open, setOpen] = useState(live && !task.fromSolution?.brief);
  const elapsed = useElapsed(run.startedAt, run.status === "running");
  const duration = run.startedAt && run.finishedAt ? Math.max(0, Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000)) : null;
  const durationText = duration === null ? (run.status === "running" ? elapsed : null) : duration < 60 ? `${duration}s` : `${Math.floor(duration / 60)}m ${duration % 60}s`;
  const shown = open;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={shown} className="flex h-8 items-center gap-2 self-start rounded-md px-2 text-[12px] text-muted-foreground hover:bg-accent/60 hover:text-foreground">
        {shown ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <RunStatusGlyph status={run.status} label={tr(run.status)} size="sm" />
        <span className="font-medium text-foreground">{run.status === "completed" ? t("worked") : tr(run.status)}</span>
        {durationText ? <span className="tabular-nums">· {durationText}</span> : null}
        {run.billedCents !== null ? <span className="tabular-nums">· {formatMoney(run.billedCents)}</span> : null}
        <RelativeTime at={run.finishedAt ?? run.createdAt} ago className="ml-1" />
      </button>
      {note}
      {shown ? <LiveRunBlock run={run} task={task} companyId={companyId} slug={slug} showTaskReason={note === undefined} /> : null}
    </div>
  );
}

function CommentEntry({ comment, companyId, own, note }: { comment: TaskComment; companyId: string; own: boolean; note: SortedNote | undefined }) {
  const company = useCompany();
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const patch = usePatchComment(companyId);
  const remove = useDeleteComment(companyId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  // B15: a comment with no author is text the product wrote, so it reads as the product.
  const author = comment.author ? (label(comment.author) ?? tt("someone")) : tt("system");

  const save = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || patch.isPending) return;
    patch.mutate({ commentId: comment.id, patch: { body } }, { onSuccess: () => setEditing(false) });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(comment.body);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return (
    <article aria-label={author} className="group flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <header className="flex items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        {comment.author ? <ActorMark actor={comment.author} name={author} size="xs" /> : <SystemMark size="xs" />}
        <span className="font-medium text-foreground">{author}</span>
        <RelativeTime at={comment.createdAt} ago />
        {comment.editedAt ? <span>· {t("edited")}</span> : null}
        {!editing ? (
          <span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <IconButton aria-label={t("copyComment")} onClick={() => void copy()}>
              <Copy />
            </IconButton>
            {own ? (
              <>
                <IconButton
                  aria-label={t("editComment")}
                  onClick={() => {
                    setDraft(comment.body);
                    setEditing(true);
                  }}
                >
                  <Pencil />
                </IconButton>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <IconButton aria-label={t("deleteComment")} disabled={remove.isPending}>
                      <Trash2 />
                    </IconButton>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t("deleteCommentHeading")}</AlertDialogTitle>
                      <AlertDialogDescription>{t("deleteCommentDescription")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                      <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate(comment.id)}>
                        {t("confirmDeleteComment")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            ) : null}
          </span>
        ) : null}
      </header>
      {editing ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <Label htmlFor={`comment-${comment.id}`} className="sr-only">
            {t("editComment")}
          </Label>
          <Textarea id={`comment-${comment.id}`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={4} autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={patch.isPending || !draft.trim()}>
              {t("saveComment")}
            </Button>
          </div>
        </form>
      ) : (
        <Markdown slug={company.slug}>{comment.body}</Markdown>
      )}
      <CommentAttachments companyId={companyId} taskId={comment.taskId} commentId={comment.id} />
      {note ? <NoteOutcome note={note} /> : null}
    </article>
  );
}
