"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Agent, ChiefState, Company } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useChiefState } from "@/lib/api/chief";
import { isApiError } from "@/lib/api/client";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";
import styles from "./chief-home.module.css";
import { ChiefStage } from "./chief-stage";
import { Portrait } from "./game/person-portrait";
import { hashSeed, mk } from "./game/portrait";
import { OnboardingProcess } from "./onboarding-process";
import { TeamAtWork } from "./team-at-work";
import { WaitingOnYou } from "./waiting-on-you";

export { moodFor } from "./chief-stage";

/**
 * How long the Chief is polled every two seconds after the Boss acts. Her wake is pending when the send resolves and
 * the run row lands a moment later, so the invalidation that follows the send usually sees no live run yet.
 */
const BRISK_MS = 15_000;

/** How long she grins after the Boss agrees the objective or approves the team. */
export const GRIN_MS = 6_000;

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

/** True once the team is approved: the orientation is over and the company is at work. */
export const isRunning = (stage: ChiefState["stage"]): boolean => stage === "running" || stage === "complete";

/**
 * P10a: the company's home is the Chief of Staff. One read gives the Chief, the stage and the run whose words are
 * streaming; the conversation task's thread is what she and the Boss have said. A company without a Chief keeps
 * the dashboard as its landing.
 *
 * P10a-ui: the home chooses by stage. Until the team is approved it is the onboarding process — a stepper, the Chief
 * speaking, and the board for the step the company is on. From `running` it is the Chief of Staff view: the team as
 * a strip of drawn faces, and the conversation with her, nothing else.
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

/**
 * Once the Chief is known: the process or the Chief of Staff view, by stage. This component stays mounted across the
 * switch, so the grin armed by an agreement or an approval carries over to whichever view follows.
 */
function ChiefScreen({ company, state, onActed }: { company: Company; state: ChiefState; onActed: () => void }) {
  const grinUntil = useGrinOnTransition(state.stage);
  if (!isRunning(state.stage)) return <OnboardingProcess company={company} state={state} grinUntil={grinUntil} onActed={onActed} />;
  return <ChiefView company={company} state={state} grinUntil={grinUntil} onActed={onActed} />;
}

/** The Chief of Staff view: the team strip when there is a team, and the stage. No boards: the key results live on the goal pages. */
function ChiefView({ company, state, grinUntil, onActed }: { company: Company; state: ChiefState; grinUntil: number; onActed: () => void }) {
  const t = useTranslations("chief.game");
  const agents = useAgents(company.id);
  // The strip is the working team: the general hires, not the Chief, and not anyone who has left.
  const team = (agents.data ?? []).filter((agent) => agent.role === "general" && agent.status !== "retired");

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
        {/*
          The company, on the page the Boss lives on. The team is hired and running by the time he reads the line
          that says so, and the only place that showed it was the Agents page: he sat on this conversation watching
          nothing while five agents worked.
        */}
        {/* Said where he is, not only in the inbox he is not looking at. */}
        <WaitingOnYou companyId={company.id} slug={company.slug} />
        <ChiefStage companyId={company.id} state={state} grinUntil={grinUntil} onActed={onActed} desk={<TeamAtWork companyId={company.id} slug={company.slug} chiefAgentId={state.chief.id} />} />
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
