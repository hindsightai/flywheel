"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Copy, MessageSquare, Pencil, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Artifact, Run, RunElsewhere, TaskComment, TaskDetail, ThreadItem } from "@hindsight-os/shared";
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
} from "@hindsight-os/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { useMe } from "@/lib/api/me";
import { Link } from "@/i18n/navigation";
import { isLiveStatus, useRun, useTaskRuns, useTaskRunsElsewhere } from "@/lib/api/runs";
import { useDeleteComment, usePatchComment, usePatchTask, useReactToComment, useThread } from "@/lib/api/tasks";
import { formatMoney } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { ActorMark, SystemMark, useActorLabel } from "@/components/actor-chip";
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
import { TaskRequests } from "@/components/tasks/task-requests";
import { PullRequestCard } from "@/components/work-products/pull-request-card";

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

/** When a thread item happened. An interaction is timed by the moment the agent asked. */
function threadItemAt(item: ThreadItem): string {
  if (item.type === "comment") return item.comment.createdAt;
  if (item.type === "activity") return item.activity.createdAt;
  return item.interaction.createdAt;
}

/**
 * Runs and handed-over documents slot into the thread at their creation time; the `run_started`/`run_finished` rows are
 * dropped because the block carries the same facts. A run from another task slots in at its first change to this task,
 * because that change is what it did here. A run that is also one of this task's own runs is shown once, as its own.
 */
export function mergeEntries(items: ThreadItem[], runs: Run[], artifacts: Artifact[], elsewhere: readonly RunElsewhere[] = []): Entry[] {
  const shown = new Set(runs.map((run) => run.id));
  const entries: Entry[] = items
    .filter((item) => item.type !== "activity" || !((item.activity.kind === "run_started" || item.activity.kind === "run_finished") && shown.has(String(item.activity.data.runId ?? ""))))
    .map((item) => ({ at: threadItemAt(item), item }));
  for (const run of runs) entries.push({ at: run.createdAt, run });
  for (const run of elsewhere) if (!shown.has(run.id)) entries.push({ at: run.changes[0]?.at ?? run.createdAt, elsewhere: run });
  for (const artifact of artifacts) entries.push({ at: artifact.createdAt, artifact });
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const DESCRIPTION_FOLD = 600;

/**
 * A conversation opens on the last thing said.
 *
 * One live task reached 93 thread items. The page opened at the top. The End key did nothing, because the
 * scrolling element is `main` and the key goes to the window. Sixty wheel ticks still left the newest comment
 * off screen. The agent's latest report is the one the Boss needs, and it was the hardest thing on the page to
 * reach.
 *
 * The thread keeps following new entries while he watches, and stops the moment he scrolls, so reading back
 * through the history is never yanked away.
 */
function useOpenOnLatest(count: number) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const held = useRef(false);

  useEffect(() => {
    const hold = () => {
      held.current = true;
    };
    window.addEventListener("wheel", hold, { passive: true });
    window.addEventListener("touchmove", hold, { passive: true });
    window.addEventListener("keydown", hold);
    return () => {
      window.removeEventListener("wheel", hold);
      window.removeEventListener("touchmove", hold);
      window.removeEventListener("keydown", hold);
    };
  }, []);

  useEffect(() => {
    if (count === 0 || held.current) return;
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count]);

  return endRef;
}

/**
 * P9 W4: the task as a conversation. The description opens it, as the first thing said; each comment is a turn with
 * the author's mark; a run is one line that opens into the full block; the thing waiting for an answer and the
 * composer are pinned to the bottom together, so however long the thread gets the next move is on screen.
 */
export function TaskConversation({ companyId, task, slug, onOpenDocument }: { companyId: string; task: TaskDetail; slug: string; onOpenDocument?: ((documentId: string) => void) | undefined }) {
  const t = useTranslations("task");
  const thread = useThread(companyId, task.id);
  const runs = useTaskRuns(companyId, task.id);
  // A run on another task that changed this one. When the list fails to load, the thread shows without it.
  const elsewhere = useTaskRunsElsewhere(companyId, task.id);
  const artifacts = useArtifacts(companyId, { taskId: task.id });
  const me = useMe();
  const projectKeys = useProjectKeys(companyId);
  const label = useActorLabel(companyId);
  // Before the early returns: a hook runs on every render or on none.
  const endRef = useOpenOnLatest((thread.data?.items.length ?? 0) + (runs.data?.items.length ?? 0) + (elsewhere.data?.items.length ?? 0));

  if (thread.isPending) return <CardSkeleton className="h-40" />;
  if (thread.error) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const runItems = runs.data?.items ?? [];
  const entries = mergeEntries(thread.data.items, runItems, artifacts.data?.items ?? [], elsewhere.data?.items ?? []);
  const liveRun = runItems.some((run) => isLiveStatus(run.status));
  const own = (comment: TaskComment) => comment.author?.kind === "user" && comment.author.id === me.data?.user.id;
  // Who answers a comment. With no agent assigned, a person's comment wakes the agent that made the task.
  const assigneeName = task.assignee ? label(task.assignee) : task.createdBy?.kind === "agent" ? label(task.createdBy) : null;

  return (
    <div className="flex flex-col gap-4">
      {/* What the person owes on this task opens the page: a setup question or a sign-in is answered here, before the thread. */}
      {/* A connect task: the tools of its kind and the ways to connect them, above the request. */}
      {task.setupSlotKey !== null ? <ConnectPanel companyId={companyId} slug={slug} task={task} /> : null}
      <TaskRequests companyId={companyId} taskId={task.id} identifier={task.identifier} slug={slug} connectTask={task.setupSlotKey !== null} />
      <PullRequestCard companyId={companyId} workProductId={task.workProductId} />
      <DescriptionEntry task={task} companyId={companyId} />
      {entries.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t("threadEmpty")} description={t("threadEmptyHint")} />
      ) : (
        <ol aria-label={t("tabThread")} className="flex flex-col gap-3">
          {foldRuntimeLines(entries).map((entry) =>
            "runtime" in entry ? (
              <li key={`runtime-${entry.runtime.map((line) => ("item" in line && line.item.type === "activity" ? line.item.activity.id : "")).join("-")}`} className="px-3">
                <Disclosure label={t("runtimeNotes", { count: entry.runtime.length })} className="gap-2">
                  {entry.runtime.map((line) =>
                    "item" in line && line.item.type === "activity" ? <ActivityLine key={line.item.activity.id} activity={line.item.activity} companyId={companyId} projectKeys={projectKeys} /> : null,
                  )}
                </Disclosure>
              </li>
            ) : "run" in entry ? (
              <li key={`run-${entry.run.id}`}>
                <RunEntry run={entry.run} task={task} companyId={companyId} slug={slug} />
              </li>
            ) : "elsewhere" in entry ? (
              <li key={`elsewhere-${entry.elsewhere.id}`}>
                <RunEntry run={entry.elsewhere} task={task} companyId={companyId} slug={slug} note={<ElsewhereNote run={entry.elsewhere} companyId={companyId} slug={slug} />} />
              </li>
            ) : "artifact" in entry ? (
              <li key={`artifact-${entry.artifact.id}`}>
                <ArtifactEntry artifact={entry.artifact} slug={slug} onOpenDocument={onOpenDocument} />
              </li>
            ) : entry.item.type === "comment" ? (
              <li key={`comment-${entry.item.comment.id}`}>
                <CommentEntry comment={entry.item.comment} companyId={companyId} own={own(entry.item.comment)} />
              </li>
            ) : entry.item.type === "activity" ? (
              <li key={`activity-${entry.item.activity.id}`} className="px-3">
                <ActivityLine activity={entry.item.activity} companyId={companyId} projectKeys={projectKeys} />
                {entry.item.activity.kind === "created" && task.createdByRunId ? <CreatingRun runId={task.createdByRunId} companyId={companyId} /> : null}
              </li>
            ) : (
              // Read-only: the thread is the record of what was asked. The live form is at the top of the page, once.
              <li key={`interaction-${entry.item.interaction.id}`}>
                <InteractionCard interaction={entry.item.interaction} companyId={companyId} readOnly />
              </li>
            ),
          )}
        </ol>
      )}
      {/*
        What stops the task closes the thread, in the page's own scroll. It was pinned once, and three approvals
        filled more than the window, so the thread above them could not be reached.
      */}
      <TaskActionStrip task={task} companyId={companyId} taskId={task.id} />
      {/* The foot of the thread, which the page opens on. */}
      <div ref={endRef} data-testid="thread-end" aria-hidden />
      {/* Only the composer is pinned. Sticky rather than fixed so it never covers the rail. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-3 bg-background/95 px-1 pb-1 pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <CommentComposer companyId={companyId} taskId={task.id} liveRun={liveRun} assigneeName={assigneeName} />
      </div>
    </div>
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
 * the run's events. Live runs are open. A run from another task carries a `note` under the line, and its block leaves
 * out this task's reason sentence, which is about this task's own runs.
 */
function RunEntry({ run, task, companyId, slug, note }: { run: Run; task: TaskDetail; companyId: string; slug: string; note?: ReactNode }) {
  const t = useTranslations("task.run");
  const tr = useTranslations("runs.status");
  const live = isLiveStatus(run.status);
  const [open, setOpen] = useState(live);
  const elapsed = useElapsed(run.startedAt, run.status === "running");
  const duration = run.startedAt && run.finishedAt ? Math.max(0, Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000)) : null;
  const durationText = duration === null ? (run.status === "running" ? elapsed : null) : duration < 60 ? `${duration}s` : `${Math.floor(duration / 60)}m ${duration % 60}s`;
  const shown = live || open;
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

function CommentEntry({ comment, companyId, own }: { comment: TaskComment; companyId: string; own: boolean }) {
  const company = useCompany();
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const patch = usePatchComment(companyId);
  const remove = useDeleteComment(companyId);
  const react = useReactToComment(companyId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [verdict, setVerdict] = useState<"up" | "down" | null>(null);
  // B15: a comment with no author is text the product wrote, so it reads as the product.
  const author = comment.author ? (label(comment.author) ?? tt("someone")) : tt("system");
  const byAgent = comment.author?.kind === "agent";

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
  const judge = (next: "up" | "down") => {
    react.mutate(
      { commentId: comment.id, reaction: { verdict: next } },
      {
        onSuccess: () => {
          setVerdict(next);
          toast.success(t("feedbackSaved"));
        },
      },
    );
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
            {byAgent ? (
              <>
                <IconButton aria-label={t("helpful")} aria-pressed={verdict === "up"} active={verdict === "up"} disabled={react.isPending} onClick={() => judge("up")}>
                  <ThumbsUp />
                </IconButton>
                <IconButton aria-label={t("notHelpful")} aria-pressed={verdict === "down"} active={verdict === "down"} disabled={react.isPending} onClick={() => judge("down")}>
                  <ThumbsDown />
                </IconButton>
              </>
            ) : null}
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
    </article>
  );
}
