"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Agent, ChiefState, Company, KeyResult } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useChiefState, useSendToChief } from "@/lib/api/chief";
import { isApiError } from "@/lib/api/client";
import { useHarnesses } from "@/lib/api/harnesses";
import { useOverview } from "@/lib/api/overview";
import { useThread } from "@/lib/api/tasks";
import { formatMoney } from "@/lib/format";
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
import { formatKeyResultValue, OkrBoard } from "./okr-board";
import { Starters } from "./starters";
import { TeamBoard } from "./team-board";
import { Transcript } from "./transcript";

/** From `team_pending` on, the OKR is agreed: the board stops asking. */
const AGREED_STAGES: ReadonlySet<ChiefState["stage"]> = new Set(["team_pending", "team", "running", "complete"]);

/** The HUD always shows three meters: the draft's key results, and "not set" for the slots she has not filled. */
const METER_SLOTS = [0, 1, 2] as const;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long the Chief is polled every two seconds after the Boss acts. Her wake is pending when the send resolves and
 * the run row lands a moment later, so the invalidation that follows the send usually sees no live run yet.
 */
const BRISK_MS = 15_000;

/** True for `BRISK_MS` after `arm()` is called; re-evaluated on every render and once more when the window closes. */
function useBriskWindow(): { brisk: boolean; arm: () => void } {
  const [briskUntil, setBriskUntil] = useState(0);
  const [, rerender] = useState(0);
  const arm = useCallback(() => setBriskUntil(Date.now() + BRISK_MS), []);
  useEffect(() => {
    if (briskUntil === 0) return;
    const timer = setTimeout(() => rerender((n) => n + 1), Math.max(0, briskUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [briskUntil]);
  return { brisk: Date.now() < briskUntil, arm };
}

/** Whole weeks the company has existed, from 0: the game's clock. */
export function weeksSince(createdAt: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - Date.parse(createdAt)) / WEEK_MS));
}

/** The Chief's face for the stage (G1): she grins once the team is at work, and smiles until then. */
export function moodFor(stage: ChiefState["stage"]): Mood {
  return stage === "running" || stage === "complete" ? "grin" : "smile";
}

/**
 * P10a: the company's home is a conversation with the Chief of Staff. One read gives the Chief, the stage, the
 * drafted OKR, the open proposal, and the run whose words are streaming; the conversation task's thread is the
 * transcript. A company without a Chief keeps the dashboard as its landing.
 *
 * P10a-ui: the home is a game screen, not a page in the app — the shell steps aside for it (`AppShell bareOnRoot`)
 * and it paints its own world: a HUD with the company, the key results as meters and the Boss's pills; the team as a
 * strip of drawn faces; and the stage, with the Chief drawn on the left and her conversation and desk on the right.
 */
export function ChiefHome() {
  const company = useCompany();
  const router = useRouter();
  const t = useTranslations("nav");
  const { brisk, arm } = useBriskWindow();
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
  return <GameScreen company={company} state={state.data} onActed={arm} />;
}

/** The screen once the Chief is known: HUD, team strip, stage. */
function GameScreen({ company, state, onActed }: { company: Company; state: ChiefState; onActed: () => void }) {
  const t = useTranslations("chief.game");
  const agents = useAgents(company.id);
  const overview = useOverview(company.id);
  const harnesses = useHarnesses(company.id);
  // The strip is the working team: the general hires, not the Chief, and not anyone who has left.
  const team = (agents.data ?? []).filter((agent) => agent.role === "general" && agent.status !== "retired");
  const harness = state.chief.harness;
  const harnessLabel = harness ? (harnesses.data?.items.find((item) => item.kind === harness.kind)?.label ?? harness.kind) : null;
  const budget = overview.data?.budgetMonthCents ?? null;
  const keyResults = state.draftGoal?.keyResults ?? [];

  return (
    <div className={styles.game} data-testid="game-home" data-stage={state.stage}>
      <header className={styles.hud} aria-label={t("hud")}>
        <div className={styles.brand}>
          <div className={styles.logo} aria-hidden="true">
            {company.name.trim().charAt(0).toUpperCase()}
          </div>
          <div>
            <h1>{company.name}</h1>
            <small>{t("tagline")}</small>
          </div>
        </div>
        <div className={styles.meters}>
          {METER_SLOTS.map((slot) => (
            <Meter key={slot} slot={slot} keyResult={keyResults[slot] ?? null} />
          ))}
        </div>
        <div className={styles.boss}>
          <div className={styles.pill}>
            <span className={styles.eyebrow}>{t("week")}</span>
            <b data-testid="week">{weeksSince(company.createdAt)}</b>
          </div>
          <div className={styles.pill} title={budget === null ? t("noBudget") : undefined}>
            <span className={styles.eyebrow}>{t("budget")}</span>
            <b data-testid="budget">{budget === null ? "—" : formatMoney(budget)}</b>
          </div>
          <div className={cn(styles.pill, styles.rank)} aria-label={t("rank")}>
            <span className={styles.eyebrow}>{t("youTheBoss")}</span>
            <b>{t("manager")}</b>
          </div>
          <Link href={`/c/${company.slug}/overview`} className={styles.btn}>
            {t("backOffice")}
          </Link>
        </div>
      </header>

      <section className={styles.team} aria-label={t("yourTeam")}>
        <span className={styles.eyebrow}>{t("yourTeam")}</span>
        {team.length === 0 ? <span className={styles.empty}>{t("nobodyYet")}</span> : team.map((member) => <Member key={member.id} agent={member} />)}
      </section>

      <section className={styles.stage} aria-live="polite">
        <div className={styles.figure}>
          <ChiefFigure mood={moodFor(state.stage)} />
          <div className={styles.nametag}>
            <h2>{state.chief.name}</h2>
            <small>{harnessLabel ? t("nametag", { harness: harnessLabel }) : t("nametagPlain")}</small>
          </div>
        </div>
        <div className={styles.right}>
          <ChiefDesk companyId={company.id} state={state} onActed={onActed} />
        </div>
      </section>
    </div>
  );
}

/** One HUD meter: a key result's metric, where it stands against its target, and the gauge between them. */
function Meter({ slot, keyResult }: { slot: number; keyResult: KeyResult | null }) {
  const t = useTranslations("chief.game");
  const share = keyResult ? Math.min(100, (keyResult.current / keyResult.target) * 100) : 0;
  return (
    <div className={styles.meter} data-testid="meter">
      <div className={styles.eyebrow} title={keyResult?.metric}>
        {keyResult ? keyResult.metric : t("keyResultN", { n: slot + 1 })}
      </div>
      <div className={styles.val}>
        <span>{keyResult ? formatKeyResultValue(keyResult.current, keyResult.unit) : "—"}</span>
        <small>{keyResult ? `/ ${formatKeyResultValue(keyResult.target, keyResult.unit)}` : t("notSet")}</small>
      </div>
      <div className={styles.gauge} aria-hidden="true">
        <i style={{ width: `${share}%` }} />
      </div>
    </div>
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
 * The right of the stage: her transcript and what she is saying right now, the box to answer her in (`.talk`), and
 * her boards (`.desk`). `onActed` fires after anything that wakes her — a message, a nudged target, an agreement, a
 * decision on the team — so the page polls briskly for the run that follows.
 */
function ChiefDesk({ companyId, state, onActed }: { companyId: string; state: ChiefState; onActed: () => void }) {
  const thread = useThread(companyId, state.conversationTaskId);
  const send = useSendToChief(companyId);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [startersDismissed, setStartersDismissed] = useState(false);
  const chiefName = state.chief.name;
  const live = state.liveRunId !== null;
  // The chips are for a Boss who has not said anything yet; once a word is sent, or a run is replying, they are gone.
  const bossHasSpoken = (thread.data?.items ?? []).some((item) => item.type === "comment" && item.comment.author?.kind === "user");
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
    <>
      <div className={styles.talk} data-testid="talk">
        {thread.isPending ? <CardSkeleton className="h-40" /> : thread.error ? <ErrorState error={thread.error} onRetry={() => void thread.refetch()} /> : <Transcript items={thread.data.items} chiefName={chiefName} />}
        {state.liveRunId ? <LiveReply companyId={companyId} runId={state.liveRunId} chiefName={chiefName} /> : null}
        <Composer ref={composerRef} chiefName={chiefName} disabled={live} send={sendToChief} />
        {showStarters ? <Starters onPick={pick} onSomethingElse={somethingElse} /> : null}
      </div>
      <div className={styles.desk} data-testid="desk">
        {state.draftGoal ? <OkrBoard goal={state.draftGoal} agreed={AGREED_STAGES.has(state.stage)} companyId={companyId} onActed={onActed} /> : null}
        {state.proposal ? <TeamBoard key={state.proposal.id} approval={state.proposal} companyId={companyId} keyResults={state.draftGoal?.keyResults} onActed={onActed} /> : null}
      </div>
    </>
  );
}
