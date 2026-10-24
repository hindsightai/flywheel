"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Agent, ChiefState, Company, TaskComment, TaskThread } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useChiefState, useSendToChief } from "@/lib/api/chief";
import { isApiError } from "@/lib/api/client";
import { useHarnesses } from "@/lib/api/harnesses";
import { useThread } from "@/lib/api/tasks";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton, PageSkeleton } from "@/components/page-skeleton";
import styles from "./chief-home.module.css";
import { Composer } from "./composer";
import { ChiefFigure } from "./game/chief-figure";
import { Portrait } from "./game/person-portrait";
import { hashSeed, mk, type Mood } from "./game/portrait";
import { LiveReply } from "./live-reply";
import { Starters } from "./starters";
import { spokenTurns, Transcript } from "./transcript";

/**
 * How long the Chief is polled every two seconds after the Boss acts. Her wake is pending when the send resolves and
 * the run row lands a moment later, so the invalidation that follows the send usually sees no live run yet.
 */
const BRISK_MS = 15_000;

/** How long she grins after the Boss agrees the objective or approves the team. */
export const GRIN_MS = 6_000;

/** How long after a live run ends a Chief comment is taken as the one just streamed, so it is not spoken twice. */
const STREAMED_MS = 8_000;

/** True for `ms` after `arm()` is called; re-evaluated on every render and once more when the window closes. */
function useTimedWindow(ms: number): { open: boolean; until: number; arm: () => void } {
  const [until, setUntil] = useState(0);
  const [, rerender] = useState(0);
  const arm = useCallback(() => setUntil(Date.now() + ms), [ms]);
  useEffect(() => {
    if (until === 0) return;
    const timer = setTimeout(() => rerender((n) => n + 1), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  return { open: Date.now() < until, until, arm };
}

/** The Boss's decision on a team, as the server writes it on the conversation, and her own stuck findings. */
const DECLINE = /^(declined|sent the team proposal back)\b/i;
const STUCK = /\b(stuck|needs you)\b/i;

/**
 * The Chief's face. Flat on a setback: the newest line is a decline of her team, or her own words say someone is stuck
 * or something needs the Boss. Otherwise she grins while the team is at work and for `GRIN_MS` after an agreement or
 * an approval (`grinUntil`), and smiles the rest of the time.
 */
export function moodFor({ stage, turns, grinUntil = 0, now = Date.now() }: { stage: ChiefState["stage"]; turns: readonly TaskComment[]; grinUntil?: number; now?: number }): Mood {
  const newest = turns[turns.length - 1];
  if (newest) {
    const body = newest.body.trim();
    if (DECLINE.test(body)) return "flat";
    if (newest.author?.kind !== "user" && STUCK.test(body)) return "flat";
  }
  if (stage === "running" || stage === "complete" || now < grinUntil) return "grin";
  return "smile";
}

/** Arms the grin when the stage moves to an agreement or an approval while the page is open; the first stage seen does not count. */
function useGrinOnTransition(stage: ChiefState["stage"]): number {
  const grin = useTimedWindow(GRIN_MS);
  const previous = useRef(stage);
  useEffect(() => {
    if (previous.current === stage) return;
    previous.current = stage;
    if (stage === "team_pending" || stage === "running") grin.arm();
  }, [stage, grin]);
  return grin.until;
}

/**
 * P10a: the company's home is a conversation with the Chief of Staff. One read gives the Chief, the stage and the run
 * whose words are streaming; the conversation task's thread is the transcript. A company without a Chief keeps the
 * dashboard as its landing.
 *
 * P10a-ui: the home is that conversation and nothing that is not yet real. Inside the app shell at the page width,
 * painted from the product tokens so it follows the theme: the team as a strip of drawn faces, only once someone is
 * hired; and the stage, with the Chief drawn on the left — breathing, blinking, her mood following the conversation —
 * and her log, the Boss's box and the starter chips on the right. The boards she puts on the desk are the next view's.
 */
export function ChiefHome() {
  const company = useCompany();
  const router = useRouter();
  const t = useTranslations("nav");
  const { open: brisk, arm } = useTimedWindow(BRISK_MS);
  const state = useChiefState(company.id, { brisk });
  const noChief = isApiError(state.error) && (state.error.status === 404 || state.error.code === "not_found");

  useEffect(() => {
    if (noChief) router.replace(`/c/${company.slug}/overview`);
  }, [noChief, router, company.slug]);

  if (state.isPending || noChief) return <PageSkeleton />;
  if (state.error) {
    return (
      <PageContainer>
        <PageHeader title={t("chief")} />
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      </PageContainer>
    );
  }
  return <ChiefScreen company={company} state={state.data} onActed={arm} />;
}

/** The screen once the Chief is known: the team strip when there is a team, and the stage. */
function ChiefScreen({ company, state, onActed }: { company: Company; state: ChiefState; onActed: () => void }) {
  const t = useTranslations("chief.game");
  const agents = useAgents(company.id);
  const harnesses = useHarnesses(company.id);
  const thread = useThread(company.id, state.conversationTaskId);
  const grinUntil = useGrinOnTransition(state.stage);
  // The strip is the working team: the general hires, not the Chief, and not anyone who has left.
  const team = (agents.data ?? []).filter((agent) => agent.role === "general" && agent.status !== "retired");
  const harness = state.chief.harness;
  const harnessLabel = harness ? (harnesses.data?.items.find((item) => item.kind === harness.kind)?.label ?? harness.kind) : null;
  const mood = moodFor({ stage: state.stage, turns: spokenTurns(thread.data?.items ?? []), grinUntil });

  return (
    <PageContainer>
      <div className={styles.game} data-testid="game-home" data-stage={state.stage}>
        {team.length > 0 ? (
          <section className={styles.team} aria-label={t("yourTeam")}>
            <span className={styles.eyebrow}>{t("yourTeam")}</span>
            {team.map((member) => (
              <Member key={member.id} agent={member} />
            ))}
          </section>
        ) : null}

        <section className={styles.stage} aria-live="polite" data-testid="stage">
          <div className={styles.figure} data-testid="figure">
            <ChiefFigure mood={mood} />
            <div className={styles.nametag}>
              <h2>{state.chief.name}</h2>
              <small>{harnessLabel ? t("nametag", { harness: harnessLabel }) : t("nametagPlain")}</small>
            </div>
          </div>
          <div className={styles.right}>
            <Talk companyId={company.id} state={state} thread={thread.data} threadError={thread.error} retryThread={() => void thread.refetch()} onActed={onActed} />
          </div>
        </section>
      </div>
    </PageContainer>
  );
}

/** One face in the strip, drawn from the agent's name, with the first name under it. */
function Member({ agent }: { agent: Agent }) {
  return (
    <div className={styles.member} data-testid="member">
      <Portrait person={mk(hashSeed(agent.name))} size={54} />
      <small>{agent.name.trim().split(/\s+/)[0]}</small>
    </div>
  );
}

/**
 * The right of the stage: the log with her settled lines and the one she is saying right now, the box to answer her
 * in, and the starter chips. `onActed` fires after anything that wakes her, so the page polls briskly for the run that
 * follows.
 */
function Talk({ companyId, state, thread, threadError, retryThread, onActed }: { companyId: string; state: ChiefState; thread: TaskThread | undefined; threadError: Error | null; retryThread: () => void; onActed: () => void }) {
  const send = useSendToChief(companyId);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [startersDismissed, setStartersDismissed] = useState(false);
  const chiefName = state.chief.name;
  const live = state.liveRunId !== null;
  // A line of hers that lands while, or just after, her run streamed in the log was already heard: it is not spoken again.
  const liveSeenAt = useRef(0);
  if (live) liveSeenAt.current = Date.now();
  const speakNew = !live && Date.now() - liveSeenAt.current > STREAMED_MS;
  // The chips are for a Boss who has not said anything yet; once a word is sent, or a run is replying, they are gone.
  const bossHasSpoken = (thread?.items ?? []).some((item) => item.type === "comment" && item.comment.author?.kind === "user");
  const showStarters = state.stage === "objective" && !startersDismissed && !bossHasSpoken && !live;

  const sendToChief = async (body: string) => {
    const sent = await send.mutateAsync(body);
    onActed();
    return sent;
  };
  const pick = (text: string) => {
    setStartersDismissed(true);
    void sendToChief(text).catch(() => undefined);
  };
  const somethingElse = () => {
    setStartersDismissed(true);
    composerRef.current?.focus();
  };

  return (
    <div className={styles.talk} data-testid="talk">
      {thread ? (
        <Transcript items={thread.items} chiefName={chiefName} speakNew={speakNew}>
          {state.liveRunId ? <LiveReply companyId={companyId} runId={state.liveRunId} chiefName={chiefName} /> : null}
        </Transcript>
      ) : threadError ? (
        <ErrorState error={threadError} onRetry={retryThread} />
      ) : (
        <CardSkeleton className="h-40" />
      )}
      <Composer ref={composerRef} chiefName={chiefName} disabled={live} send={sendToChief} />
      {showStarters ? <Starters onPick={pick} onSomethingElse={somethingElse} /> : null}
    </div>
  );
}
