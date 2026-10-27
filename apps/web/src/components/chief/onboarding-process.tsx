"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ChiefState, Company, OrientationShape, OrientationStage } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { PageContainer } from "@/components/app-shell";
import { AccessCard } from "./access-card";
import styles from "./chief-home.module.css";
import { ChiefStage } from "./chief-stage";
import { FindingsCard } from "./findings-card";
import { OkrTreeBoard, useObjectiveTree } from "./okr-tree-board";
import { TeamBoard } from "./team-board";
import { WorkBoard } from "./work-board";

/** The five steps of getting an initiative started, in order; each is a message key under `chief.process.steps`. */
export const PROCESS_STEPS = ["objective", "research", "keyResults", "team", "go"] as const;
/**
 * P11b D2: a project has no key results, so it has no key-results step. Its third step is the plan, which is the
 * one thing the Boss approves.
 */
export const PROJECT_STEPS = ["objective", "research", "plan", "go"] as const;
export type ProcessStep = (typeof PROCESS_STEPS)[number] | (typeof PROJECT_STEPS)[number];

/** Which steps this company has. A shape nobody has picked yet is on step one either way, so it reads as an initiative. */
export const stepsFor = (shape: OrientationShape | null): readonly ProcessStep[] => (shape === "project" ? PROJECT_STEPS : PROCESS_STEPS);

/**
 * Which step the orientation stage is on. `details` is still the objective: the Chief is asking what she needs
 * before she can start. `research` is its own step (P10b D10) — she is finding out what the objective takes, and
 * the findings land in the conversation before any number does. `team_pending` is already the team step: the key
 * results are agreed and she is composing the proposal. `running` and `complete` map to Go, though the home shows
 * the Chief of Staff view by then, not this process.
 */
export function stepForStage(stage: OrientationStage, shape: OrientationShape | null): ProcessStep {
  if (shape === "project") {
    switch (stage) {
      case "objective":
      case "details":
        return "objective";
      case "research":
        return "research";
      // A project never enters `okr` or `team_pending`. It can hold a draft she wrote before the Boss overruled
      // her, and from either stage the next thing on the desk is the plan.
      case "okr":
      case "team_pending":
      case "team":
        return "plan";
      case "running":
      case "complete":
        return "go";
    }
  }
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
 * P10a-ui: getting the company started is a process, not a chat page. A stepper names the steps; the Chief
 * carries every one of them from the stage card, speaking; and inside the conversation sit only the cards for where
 * the company is — the accounts she is waiting on, what she found, and the board. Before a card has anything to
 * say, nothing stands in for it. When the team is approved the stage moves to `running`, the process is over, and
 * the home shows the Chief of Staff view instead.
 */
export function OnboardingProcess({ company, state, grinUntil, onActed }: OnboardingProcessProps) {
  return (
    <PageContainer>
      <div className={cn(styles.game, styles.process)} data-testid="onboarding-process" data-stage={state.stage}>
        <ProcessStepper stage={state.stage} shape={state.shape} because={state.shapeBecause} />
        <ChiefStage companyId={company.id} state={state} grinUntil={grinUntil} onActed={onActed} desk={<StepBoard company={company} state={state} onActed={onActed} />} />
      </div>
    </PageContainer>
  );
}

/**
 * Objective · Research · Key results · Team · Go: done steps ticked, the current one marked, the rest dimmed. A
 * project reads Objective · Research · Plan · Go.
 *
 * D1: under the steps the stepper says what kind of company this is and why she said so. Her reason reached the
 * Boss once, in a conversation he scrolls, and the page is where it stays.
 */
export function ProcessStepper({ stage, shape, because }: { stage: OrientationStage; shape: OrientationShape | null; because: string | null }) {
  const t = useTranslations("chief.process");
  const steps = stepsFor(shape);
  const current = steps.indexOf(stepForStage(stage, shape));
  return (
    <nav className={styles.stepper} aria-label={t("eyebrow")} data-testid="process-stepper">
      <div className={styles.stepperHead}>
        <span className={styles.eyebrow}>{t("eyebrow")}</span>
        <span className={styles.stepOf}>{t("stepOf", { current: current + 1, total: steps.length })}</span>
      </div>
      <ol className={styles.steps}>
        {steps.map((step, index) => {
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
      {shape ? (
        <p className={styles.shapeLine} data-testid="process-shape">
          {t(`shape.${shape}`)}
          {because ? ` ${because}` : ""}
        </p>
      ) : null}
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

  // A project never enters `okr` or `team_pending`, so the two tree arms keep their conditions and only the
  // `team` arm splits. All four arms stay: dropping `team_pending` would take the agreed, compact tree off the
  // initiative path at the one stage it exists for.
  const project = state.shape === "project";
  const decision =
    state.stage === "okr" && goal ? (
      <OkrTreeBoard goal={goal} agreed={false} companyId={company.id} findings={state.findings} assumptions={state.assumptions} onActed={onActed} />
    ) : state.stage === "team_pending" && goal ? (
      <OkrTreeBoard goal={goal} agreed compact companyId={company.id} findings={state.findings} assumptions={state.assumptions} />
    ) : state.stage === "team" && state.proposal && project ? (
      <TeamBoard approval={state.proposal} companyId={company.id} onActed={onActed} />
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
