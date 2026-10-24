"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ChiefState, Company, OrientationStage } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { PageContainer } from "@/components/app-shell";
import styles from "./chief-home.module.css";
import { ChiefStage } from "./chief-stage";
import { OkrBoard } from "./okr-board";
import { TeamBoard } from "./team-board";

/** The four steps of getting a company started, in order; each is a message key under `chief.process.steps`. */
export const PROCESS_STEPS = ["objective", "keyResults", "team", "go"] as const;
export type ProcessStep = (typeof PROCESS_STEPS)[number];

/**
 * Which step the orientation stage is on. `details` is still the objective: the Chief is asking what she needs to
 * draft, and so is `research` (P10b), where she is finding out what the objective takes and no number exists yet;
 * it stays here until the stepper gains its own Research step. `team_pending` is already the team step: the key results are agreed and she is composing the proposal.
 * `running` and `complete` map to Go, though the home shows the Chief of Staff view by then, not this process.
 */
export function stepForStage(stage: OrientationStage): ProcessStep {
  switch (stage) {
    case "objective":
    case "details":
    case "research":
      return "objective";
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

export interface OnboardingProcessProps {
  company: Company;
  state: ChiefState;
  /** The moment the Chief's grin after an agreement ends; the home arms it when the stage moves while the page is open. */
  grinUntil?: number | undefined;
  /** Fires after anything that wakes her, so the home polls briskly for the run that follows. */
  onActed: () => void;
}

/**
 * P10a-ui: getting the company started is a process, not a chat page. A stepper names the four steps; the Chief
 * carries every one of them from the stage card, speaking; and under the stage sits only the board for the step
 * the company is on — the draft key results while they are being settled, the agreed ones while she composes the
 * team, the team proposal once it is on the desk. Before a board exists nothing stands in for it. When the team is
 * approved the stage moves to `running`, the process is over, and the home shows the Chief of Staff view instead.
 */
export function OnboardingProcess({ company, state, grinUntil, onActed }: OnboardingProcessProps) {
  return (
    <PageContainer>
      <div className={cn(styles.game, styles.process)} data-testid="onboarding-process" data-stage={state.stage}>
        <ProcessStepper stage={state.stage} />
        <ChiefStage companyId={company.id} state={state} grinUntil={grinUntil} onActed={onActed} desk={<StepBoard companyId={company.id} state={state} onActed={onActed} />} />
      </div>
    </PageContainer>
  );
}

/** Objective · Key results · Team · Go: done steps ticked, the current one marked, the rest dimmed. */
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
 * The board for the step the company is on, and only when its data is there: the draft goal at `okr`, the agreed
 * goal (read-only, compact) at `team_pending`, the proposal at `team` with the agreed objective folded into one line
 * above it. Anything else — and any step whose data has not landed yet — renders nothing.
 */
function StepBoard({ companyId, state, onActed }: { companyId: string; state: ChiefState; onActed: () => void }) {
  const t = useTranslations("chief.process");
  const goal = state.draftGoal;
  switch (state.stage) {
    case "okr":
      return goal ? <OkrBoard goal={goal} agreed={false} companyId={companyId} onActed={onActed} /> : null;
    case "team_pending":
      return goal ? <OkrBoard goal={goal} agreed compact companyId={companyId} /> : null;
    case "team":
      if (!state.proposal) return null;
      return (
        <div className={styles.stepBoard}>
          {goal ? (
            <p className={styles.okrSummary} data-testid="okr-summary">
              <span className={styles.eyebrow}>{t("agreedObjective")}</span>
              <span className={styles.okrSummaryTitle}>{goal.title}</span>
              <span className={styles.okrSummaryCount}>{t("keyResultCount", { count: goal.keyResults.length })}</span>
            </p>
          ) : null}
          <TeamBoard approval={state.proposal} companyId={companyId} keyResults={goal?.keyResults} onActed={onActed} />
        </div>
      );
    default:
      return null;
  }
}
