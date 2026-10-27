"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { ChiefState, TaskComment, TaskThread } from "@hindsight-os/shared";
import { useSendToChief } from "@/lib/api/chief";
import { useHarnesses } from "@/lib/api/harnesses";
import { useThread } from "@/lib/api/tasks";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import styles from "./chief-home.module.css";
import { Composer } from "./composer";
import { ChiefFigure } from "./game/chief-figure";
import type { Mood } from "./game/portrait";
import { LiveReply } from "./live-reply";
import { Starters } from "./starters";
import { spokenTurns, Transcript } from "./transcript";

/** How long after a live run ends a Chief comment is taken as the one just streamed, so it is not spoken twice. */
const STREAMED_MS = 8_000;

/** The Boss's decision on a team, as the server writes it on the conversation, and her own stuck findings. */
const DECLINE = /^(declined|sent the team proposal back)\b/i;
const STUCK = /\b(stuck|needs you)\b/i;

/**
 * The Chief's face. Flat on a setback: the newest line is a decline of her team, or her own words say someone is stuck
 * or something needs the Boss. Otherwise she grins while the team is at work and for a while after an agreement or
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

export interface ChiefStageProps {
  companyId: string;
  state: ChiefState;
  /** The moment her grin after an agreement or an approval ends; 0 when nothing of the kind has happened on this page. */
  grinUntil?: number | undefined;
  /** Fires after anything that wakes her, so the page polls briskly for the run that follows. */
  onActed: () => void;
  /** The cards the Chief has put on the desk, shown inside the conversation after her newest words. */
  desk?: React.ReactNode;
}

/**
 * The stage card both views share: the Chief drawn on the left — breathing, blinking, her mood following the
 * conversation — with her name tag; her log, the Boss's box and the starter chips on the right. The onboarding
 * process puts a stepper above it and the current step's board below it; the Chief of Staff view puts the team
 * strip above it and nothing else.
 */
/** How often her conversation asks for her next line: briskly while she is running, slowly while she is not. */
export const LIVE_THREAD_MS = 3_000;
export const IDLE_THREAD_MS = 20_000;

export function ChiefStage({ companyId, state, grinUntil = 0, onActed, desk }: ChiefStageProps) {
  const t = useTranslations("chief.game");
  const harnesses = useHarnesses(companyId);
  // While she is working, her next line is the thing the Boss is waiting for, so the conversation asks for it.
  // Idle, it asks slowly: a company nobody is running has nothing new to say.
  const thread = useThread(companyId, state.conversationTaskId, { refetchInterval: state.liveRunId !== null ? LIVE_THREAD_MS : IDLE_THREAD_MS });
  const harness = state.chief.harness;
  const harnessLabel = harness ? (harnesses.data?.items.find((item) => item.kind === harness.kind)?.label ?? harness.kind) : null;
  const mood = moodFor({ stage: state.stage, turns: spokenTurns(thread.data?.items ?? []), grinUntil });

  return (
    <section className={styles.stage} data-testid="stage">
      <div className={styles.figure} data-testid="figure">
        <div className={styles.figureStick}>
          <ChiefFigure mood={mood} />
          <div className={styles.nametag}>
            <h2>{state.chief.name}</h2>
            <small>{harnessLabel ? t("nametag", { harness: harnessLabel }) : t("nametagPlain")}</small>
          </div>
        </div>
      </div>
      <div className={styles.right}>
        <Talk companyId={companyId} state={state} thread={thread.data} threadError={thread.error} retryThread={() => void thread.refetch()} onActed={onActed} desk={desk} />
      </div>
    </section>
  );
}

/**
 * The right of the stage: the log with her settled lines and the one she is saying right now, the box to answer her
 * in, and the starter chips.
 */
function Talk({ companyId, state, thread, threadError, retryThread, onActed, desk }: { companyId: string; state: ChiefState; thread: TaskThread | undefined; threadError: Error | null; retryThread: () => void; onActed: () => void; desk?: React.ReactNode }) {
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
        /*
          What she put on the desk sits in the conversation, under the words that put it there, not in a panel
          beside it and not at the end of the log. P10b: there is more than one card — the accounts she needs,
          what she found, the board — so the slot stacks them in the order the desk hands them over.
        */
        <Transcript items={thread.items} companyId={companyId} chiefName={chiefName} speakNew={speakNew} desk={desk}>
          {state.liveRunId ? <LiveReply companyId={companyId} runId={state.liveRunId} chiefName={chiefName} /> : null}
        </Transcript>
      ) : threadError ? (
        <ErrorState error={threadError} onRetry={retryThread} />
      ) : (
        <CardSkeleton className="h-40" />
      )}
      {/*
        Nothing here says "she is paused", and the box is never taken away. The server puts her back on duty when
        the Boss speaks to her, so the only state this composer has is whether she is mid-reply.

        What the box does say is when something stops her. A message the product takes and never answers reads as a
        bug in the box; the sentence says which stop it is and who clears it.
      */}
      <BlockedReasonLine reason={state.blocked} className="px-1" />
      <Composer ref={composerRef} chiefName={chiefName} disabled={live} send={sendToChief} />
      {showStarters ? <Starters onPick={pick} onSomethingElse={somethingElse} /> : null}
    </div>
  );
}
