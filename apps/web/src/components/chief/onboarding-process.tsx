"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ChiefState, Company, OrientationStage } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { PageContainer } from "@/components/app-shell";
import { AccessCard } from "./access-card";
import styles from "./chief-home.module.css";
import { ChiefStage } from "./chief-stage";
import { FindingsCard } from "./findings-card";
import { OkrTreeBoard, useObjectiveTree } from "./okr-tree-board";
import { TeamBoard } from "./team-board";
import { WorkBoard } from "./work-board";

/** The five steps of getting a company started, in order; each is a message key under `chief.process.steps`. */
export const PROCESS_STEPS = ["objective", "research", "keyResults", "team", "go"] as const;
export type ProcessStep = (typeof PROCESS_STEPS)[number];

/**
 * Which step the orientation stage is on. `details` is still the objective: the Chief is asking what she needs
 * before she can start. `research` is its own step (P10b D10) — she is finding out what the objective takes, and
 * the findings land in the conversation before any number does. `team_pending` is already the team step: the key
 * results are agreed and she is composing the proposal. `running` and `complete` map to Go, though the home shows
 * the Chief of Staff view by then, not this process.
 */
export function stepForStage(stage: OrientationStage): ProcessStep {
  switch (stage) {
    case "objective":
    case "details":
      return "objective";
    case "research":
      return "research";
    case "okr":
      return "keyResults";
    case "team_pending":
    case "team":
      return "team";
    case "running":
    case "complete":
      return "go";
  }
}

/** The stages at which the evidence is something the Boss has: from the moment she starts looking, and after. */
const SHOWS_EVIDENCE: readonly OrientationStage[] = ["research", "okr", "team_pending", "team"];
/** The stages at which there is work of hers to watch: from the handoff that starts it until the team takes over. */
const SHOWS_WORK: readonly OrientationStage[] = ["research", "okr", "team_pending", "team"];

export interface OnboardingProcessProps {
  company: Company;
  state: ChiefState;
  /** The moment the Chief's grin after an agreement ends; the home arms it when the stage moves while the page is open. */
  grinUntil?: number | undefined;
  /** Fires after anything that wakes her, so the home polls briskly for the run that follows. */
  onActed: () => void;
}

/**
 * P10a-ui: getting the company started is a process, not a chat page. A stepper names the five steps; the Chief
 * carries every one of them from the stage card, speaking; and inside the conversation sit only the cards for where
 * the company is — the accounts she is waiting on, what she found, and the board. Before a card has anything to
 * say, nothing stands in for it. When the team is approved the stage moves to `running`, the process is over, and
 * the home shows the Chief of Staff view instead.
 */
export function OnboardingProcess({ company, state, grinUntil, onActed }: OnboardingProcessProps) {
  return (
    <PageContainer>
      <div className={cn(styles.game, styles.process)} data-testid="onboarding-process" data-stage={state.stage}>
        <ProcessStepper stage={state.stage} />
        <ChiefStage companyId={company.id} state={state} grinUntil={grinUntil} onActed={onActed} desk={<StepBoard company={company} state={state} onActed={onActed} />} />
      </div>
    </PageContainer>
  );
}

/** Objective · Research · Key results · Team · Go: done steps ticked, the current one marked, the rest dimmed. */
export function ProcessStepper({ stage }: { stage: OrientationStage }) {
  const t = useTranslations("chief.process");
  const current = PROCESS_STEPS.indexOf(stepForStage(stage));
  return (
    <nav className={styles.stepper} aria-label={t("eyebrow")} data-testid="process-stepper">
      <div className={styles.stepperHead}>
        <span className={styles.eyebrow}>{t("eyebrow")}</span>
        <span className={styles.stepOf}>{t("stepOf", { current: current + 1, total: PROCESS_STEPS.length })}</span>
      </div>
      <ol className={styles.steps}>
        {PROCESS_STEPS.map((step, index) => {
          const status = index < current ? "done" : index === current ? "current" : "todo";
          return (
            <li key={step} className={cn(styles.step, styles[status])} data-step={step} data-state={status} aria-current={status === "current" ? "step" : undefined}>
              <span className={styles.stepMark} aria-hidden="true">
                {status === "done" ? <Check /> : index + 1}
              </span>
              <span className={styles.stepName}>{t(`steps.${step}`)}</span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * What the Chief has put on the desk, under the words that put it there.
 *
 * The thing the Boss has to decide comes first, because her newest line is about it. The desk used to stack the
 * accounts, then the work, then what she found, and put the step's own board last: she wrote "I put four hires on
 * your desk" and three unrelated cards stood between that sentence and the team. Her commentary read as out of
 * order with everything under it.
 *
 * So: the step's board, then the accounts she is waiting on, then the work, then what she found. The decision is
 * the point of the page and the rest is what it rests on. A step with no decision of its own keeps the old order,
 * where the accounts are the only thing only the Boss can do. Each card appears only when it has something in it.
 */
function StepBoard({ company, state, onActed }: { company: Company; state: ChiefState; onActed: () => void }) {
  const t = useTranslations("chief.process");
  const goal = state.draftGoal;
  const evidence = SHOWS_EVIDENCE.includes(state.stage) && (state.findings.length > 0 || state.assumptions.some((assumption) => assumption.status === "open"));
  // The numbers live on the tree's leaves, so the hire that owns one is named from there and not from the root.
  const numbers = useObjectiveTree(company.id, goal?.id ?? null).all;

  const decision =
    state.stage === "okr" && goal ? (
      <OkrTreeBoard goal={goal} agreed={false} companyId={company.id} findings={state.findings} assumptions={state.assumptions} onActed={onActed} />
    ) : state.stage === "team_pending" && goal ? (
      <OkrTreeBoard goal={goal} agreed compact companyId={company.id} findings={state.findings} assumptions={state.assumptions} />
    ) : state.stage === "team" && state.proposal ? (
      <>
        {goal ? (
          <p className={styles.okrSummary} data-testid="okr-summary">
            <span className={styles.eyebrow}>{t("agreedObjective")}</span>
            <span className={styles.okrSummaryTitle}>{goal.title}</span>
          </p>
        ) : null}
        <TeamBoard approval={state.proposal} companyId={company.id} keyResults={numbers} onActed={onActed} />
      </>
    ) : null;

  return (
    <>
      {decision}
      {state.accessRequests.length > 0 ? <AccessCard requests={state.accessRequests} companyId={company.id} slug={company.slug} /> : null}
      {/*
        The work, while she is doing it. The handoff opens the project and puts her on the first task in the same
        breath, so by the time the Boss reads her line it is already running — and until this card the desk showed
        nothing at that moment, because there is nothing found yet and no account to connect. The one card that
        turns "give me a few hours" into something the Boss can watch.
      */}
      {SHOWS_WORK.includes(state.stage) ? <WorkBoard companyId={company.id} slug={company.slug} projectId={state.objectiveProjectId} /> : null}
      {evidence ? <FindingsCard findings={state.findings} assumptions={state.assumptions} companyId={company.id} slug={company.slug} /> : null}
    </>
  );
}
