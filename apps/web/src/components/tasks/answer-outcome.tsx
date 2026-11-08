"use client";

import { useTranslations } from "next-intl";
import type { AnswerOutcome, AnswerOutcomeWait, LiveRuns } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAnswerOutcome } from "@/lib/api/interactions";
import { useLiveRuns } from "@/lib/api/runs";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

type Started = NonNullable<AnswerOutcome["started"]>;
type Tone = "working" | "queued" | "waits" | "done" | "failed" | "quiet";

/**
 * The started work's state in a few words. The live runs come first, because the rail reads the same list, so the
 * page and the rail agree. The outcome's own run and request fill in when no run is live.
 */
export function stateOf(started: Started, live: LiveRuns | undefined): { tone: Tone; key: "working" | "queued" | "waitsForYou" | "lastRunFailed" | null } {
  const run = live?.items.find((item) => item.task?.id === started.taskId)?.run ?? null;
  if (run?.status === "running") return { tone: "working", key: "working" };
  if (run?.status === "queued") return { tone: "queued", key: "queued" };
  if (started.waitsOn) return { tone: "waits", key: "waitsForYou" };
  if (started.status === "done" || started.status === "cancelled") return { tone: "done", key: null };
  if (started.run?.status === "running") return { tone: "working", key: "working" };
  if (!started.run || started.run.status === "queued" || started.run.status === "scheduled_retry") return { tone: "queued", key: "queued" };
  if (started.run.status === "failed") return { tone: "failed", key: "lastRunFailed" };
  return { tone: "quiet", key: null };
}

const DOT: Record<Tone, string> = {
  working: "bg-success",
  queued: "bg-muted-foreground",
  waits: "bg-warning",
  done: "bg-status-done",
  failed: "bg-destructive",
  quiet: "bg-muted-foreground",
};

function StartedWork({ started, companyId, slug }: { started: Started; companyId: string; slug: string }) {
  const t = useTranslations("interactions.outcome");
  const ts = useTranslations("tasks.status");
  const live = useLiveRuns(companyId);
  const state = stateOf(started, live.data);
  const words = state.key === "waitsForYou" ? t("waitsForYou", { title: started.waitsOn?.title ?? "" }) : state.key ? t(state.key) : ts(started.status);
  const href = `/c/${slug}/tasks/${started.identifier}`;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("started")}</p>
      <Link href={href} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[13px] font-medium leading-[19px] text-foreground hover:underline">
        <span className="min-w-0 break-words">{started.title}</span>
        <span className="font-mono text-[12px] font-normal text-muted-foreground">{started.identifier}</span>
      </Link>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
        {started.agent ? (
          <span className="inline-flex items-center gap-1.5">
            <AgentAvatar id={started.agent.id} name={started.agent.name} size="xs" />
            <span className="text-foreground">{started.agent.name}</span>
          </span>
        ) : null}
        <span data-testid="started-state" data-tone={state.tone} className="inline-flex min-w-0 items-start gap-1.5">
          {/* The dot holds the first line's height, so it stays beside the first line when the words wrap. */}
          <span className="flex h-[17px] shrink-0 items-center">
            <span className="relative flex size-2">
              {state.tone === "working" ? <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-success opacity-75 motion-reduce:hidden" /> : null}
              <span aria-hidden className={cn("relative inline-flex size-2 rounded-full", DOT[state.tone])} />
            </span>
          </span>
          {state.tone === "waits" ? (
            <Link href={href} className="text-warning-text hover:underline">
              {words}
            </Link>
          ) : (
            <span className={cn(state.tone === "working" || state.tone === "done" ? "text-foreground" : undefined)}>{words}</span>
          )}
        </span>
      </div>
    </div>
  );
}

function WaitLink({ wait, slug }: { wait: AnswerOutcomeWait; slug: string }) {
  return (
    <Link href={`/c/${slug}/tasks/${wait.identifier}`} className="text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground">
      {wait.title}
    </Link>
  );
}

/** The other requests of the business function that wait on the person. One fits on a line; more make a list. */
function MoreWaiting({ waiting, slug }: { waiting: readonly AnswerOutcomeWait[]; slug: string }) {
  const t = useTranslations("interactions.outcome");
  if (waiting.length === 0) return null;
  const lead = waiting.every((wait) => wait.kind === "question") ? t("moreQuestions", { count: waiting.length }) : t("moreRequests", { count: waiting.length });
  if (waiting.length === 1) {
    return (
      <p data-testid="more-waiting" className="text-[12px] leading-[17px] text-muted-foreground">
        {lead}: <WaitLink wait={waiting[0]!} slug={slug} />
      </p>
    );
  }
  return (
    <div data-testid="more-waiting" className="flex flex-col gap-1 text-[12px] leading-[17px] text-muted-foreground">
      <p>{lead}:</p>
      <ul className="flex flex-col gap-1 pl-3">
        {waiting.map((wait) => (
          <li key={wait.taskId} className="flex items-baseline gap-2">
            <span aria-hidden className="inline-block size-1 shrink-0 translate-y-[-2px] rounded-full bg-warning" />
            <WaitLink wait={wait} slug={slug} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What the person's answer did, under the answer. On 2026-11-07 the owner answered a setup question, and the page
 * said "You accepted" and nothing more. The answer had started the plan task, and an agent was at work on it.
 *
 * The block names the started work, its agent and its live state. Or it names the question the team waits for.
 * Then it lists what else waits on the person. The page is never silent about what happens next.
 */
export function AnswerOutcomeBlock({ companyId, taskId, interactionId, slug }: { companyId: string; taskId: string; interactionId: string; slug: string }) {
  const t = useTranslations("interactions.outcome");
  const outcome = useAnswerOutcome(companyId, taskId);
  const data = outcome.data;
  if (!data || data.interactionId !== interactionId) return null;
  return (
    <section aria-label={t("started")} data-testid="answer-outcome" className="flex flex-col gap-3 border-t border-border pt-3">
      {data.started ? (
        <StartedWork started={data.started} companyId={companyId} slug={slug} />
      ) : data.startsWhen ? (
        <p className="text-[13px] leading-[19px] text-foreground">
          {t("startsWhen")}: <WaitLink wait={data.startsWhen} slug={slug} />
        </p>
      ) : (
        <p className="text-[13px] leading-[19px] text-foreground">{t("noted")}</p>
      )}
      <MoreWaiting waiting={data.waiting} slug={slug} />
    </section>
  );
}
