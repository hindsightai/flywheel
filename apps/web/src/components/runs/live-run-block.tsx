"use client";

import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { useTranslations } from "next-intl";
import { describeToolCall, type Run, type TaskDetail } from "@hindsight-os/shared";
import { Avatar } from "@hindsight-os/ui";
import { isLiveStatus } from "@/lib/api/runs";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useRunStream } from "@/lib/run-stream";
import { useActorLabel } from "@/components/actor-chip";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { Markdown } from "@/components/markdown";
import { RunControls } from "@/components/runs/run-controls";
import { RunOutput } from "@/components/runs/run-output";
import { RunStatusBadge } from "@/components/runs/run-status-badge";

/** Seconds since `since`, ticking once a second while `running`. */
export function useElapsed(since: string | null, running: boolean): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!since) return "0s";
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/**
 * One run in the thread: who is working, for how long, the last few things it said or did (from the live stream),
 * the task's reason sentence when the run stalled or failed, the controls, and a collapsed "Run output" the operator
 * can open but never needs to.
 */
export function LiveRunBlock({ run, task, companyId }: { run: Run; task: TaskDetail; companyId: string }) {
  const t = useTranslations("runs");
  const label = useActorLabel(companyId);
  // Before the agents list resolves the name is unknown; "Agent is working" still reads as a sentence.
  const agentName = label({ kind: "agent", id: run.agentId }) ?? t("agent");
  const live = isLiveStatus(run.status);
  const stream = useRunStream(companyId, run.id, { active: live });
  const elapsed = useElapsed(run.startedAt, run.status === "running");
  const said = stream.events.filter((e) => e.kind === "assistant" || e.kind === "tool_use").slice(-5);

  const heading =
    run.status === "running"
      ? t("working", { agent: agentName })
      : run.status === "queued"
        ? t("queued", { agent: agentName })
        : run.status === "scheduled_retry"
          ? t("scheduledRetry", { at: run.retryAt ? formatDateTime(run.retryAt) : "" })
          : t(run.status === "completed" ? "finished" : run.status);

  return (
    <article aria-label={heading} data-run-id={run.id} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <header className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <Avatar name={agentName} size="xs" />
        {/* The run changes state under the operator, so the sentence and the badge are announced when they change. */}
        <span aria-live="polite" className="inline-flex items-center gap-2">
          <span className="font-medium text-foreground">{heading}</span>
          <RunStatusBadge status={run.status} />
        </span>
        {run.status === "running" ? <span className="tabular-nums">{t("workingFor", { elapsed })}</span> : null}
        {run.finishedAt ? (
          <time dateTime={run.finishedAt} className="tabular-nums">
            {formatDateTime(run.finishedAt)}
          </time>
        ) : null}
        {/*
          What the run did, beyond the fact that it ended. Only the parts that happened: a run that wrote no
          document should not say "0 documents", and a run that changed nothing says so once rather than listing
          four zeroes. This row used to carry the comment count alone, so a run that created a subtask and a
          document and moved the task looked identical to one that said something and stopped.
        */}
        {run.effects
          ? (() => {
              const did = [
                run.effects.comments > 0 ? t("comments", { count: run.effects.comments }) : null,
                run.effects.documents > 0 ? t("documents", { count: run.effects.documents }) : null,
                run.effects.childTasks > 0 ? t("childTasks", { count: run.effects.childTasks }) : null,
                run.effects.taskPatches > 0 ? t("taskPatches", { count: run.effects.taskPatches }) : null,
              ].filter((part): part is string => part !== null);
              return <span>· {did.length > 0 ? did.join(" · ") : t("noEffects")}</span>;
            })()
          : null}
        {run.billedCents !== null ? <span>· {formatMoney(run.billedCents)}</span> : null}
        <span className="ml-auto">
          <RunControls run={run} companyId={companyId} />
        </span>
      </header>
      {task.blockedReason && (run.status === "failed" || run.status === "scheduled_retry" || run.status === "running") ? <BlockedReasonLine reason={task.blockedReason} /> : null}
      {/*
        The agent's own account of what it did and why, which it writes at the end of every run. It was being
        stored and never shown: the block said "Finished · 1 comment · $0.00" over a fold labelled "Run output",
        so the one readable explanation of the run was the one thing not on screen. It is markdown, and it is the
        subject of this row — the raw output below stays folded, because that is the evidence, not the account.
      */}
      {run.summary ? <Markdown>{run.summary}</Markdown> : null}
      {said.length > 0 ? (
        <ul className="flex flex-col gap-1 text-[13px] leading-[19px]">
          {said.map((e) => (
            <li key={`${e.seq}-${e.id}`} className="flex gap-2">
              <Bot className="mt-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 truncate">{e.kind === "assistant" ? String(e.data.text ?? "") : describeToolCall(String(e.data.tool ?? "")).label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <RunOutput run={run} companyId={companyId} live={live} />
    </article>
  );
}
