import { eq } from "drizzle-orm";
import { companyOnboarding, newId, type Database, type Executor } from "@hindsight-os/db";
import { AGENT_ROLE_TITLES, BudgetPolicyUpsert, MANAGER_MONTHLY_BUDGET_CENTS, harnessConfigForRole, type Actor, type AgentHarness, type AgentHire, type AgentRole, type HeartbeatPolicy, type OnboardingRequest, type OnboardingResult } from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import { NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { renderChiefCharter, renderChiefGreeting } from "../onboarding/assets";
import { toAgent, updateAgent } from "../repos/agents";
import { findCompanyById, lockCompany } from "../repos/companies";
import { findGoal, toGoal } from "../repos/goals";
import { findProject, toProject } from "../repos/projects";
import { insertComment } from "../repos/task-comments";
import { findTask, toTask } from "../repos/tasks";
import type { AgentService } from "./agents";
import type { BudgetService } from "./budgets";
import { markConversation } from "./conversations";
import type { OrientationService } from "./orientation";
import type { RoutineService } from "./routines";
import type { TaskService } from "./tasks";

export interface OnboardingServiceDeps {
  db: Database;
  log: Logger;
  agents: Pick<AgentService, "hireWithin" | "get">;
  tasks: Pick<TaskService, "createWithin">;
  orientation: Pick<OrientationService, "createWithin">;
  /** The company's starting monthly budget is written in Finish's transaction, beside the Chief. */
  budgets: Pick<BudgetService, "createWithin">;
  /**
   * P10b Task 11: the Chief's standing weekly re-check of the company's facts. A routine create opens its own
   * transaction, so it belongs in the post-commit step beside the after-hire grant — and, like it, a failure there
   * only warns: a company with no refresh routine is one missing a habit, not one that was never onboarded.
   */
  routines?: Pick<RoutineService, "create" | "list"> | undefined;
  /** The adapters that can run on this instance; a harness the wizard names is checked against it. */
  registry: AdapterRegistry;
  /** What `agents.hire` runs after its transaction commits (the supervising skill grant); the Chief gets the same. */
  afterHire?: { current: ((companyId: string, agent: { id: string; role: AgentRole }, actor: Actor) => Promise<void>) | null } | undefined;
}

/** P10a: the Chief's name and the title of the task that is her conversation with the Boss. */
export const CHIEF_NAME = "Chief";
export const CONVERSATION_TITLE = "Chief of Staff";

/**
 * P10b Task 11: the habit that keeps the board honest.
 *
 * Every number on the board rests on a fact somebody read somewhere once. Nothing in the company notices when that
 * fact changes, so the Chief goes back to the sources, supersedes what has moved, and says in the Boss's
 * conversation which numbers now rest on a changed fact. The name is the idempotency key: a repeat Finish finds it
 * and creates no second one.
 *
 * It used to fire every seven days and re-check facts older than seven days, which was inert twice over: a company
 * here is finished in hours or days, so the routine never fired once in its life, and a fact that did survive to
 * the seventh day was checked on the same day it became eligible. Those were two numbers written independently in
 * two places that had to agree. `REFRESH_PERIOD_HOURS` is now the only one, and both are read from it.
 */
export const REFRESH_ROUTINE_NAME = "Refresh the findings";
/** How often the Chief re-reads the sources, and how old a fact must be to be worth re-reading. One number. */
export const REFRESH_PERIOD_HOURS = 24;
/** The same period, in the minutes an interval schedule is written in. */
export const REFRESH_EVERY_MINUTES = REFRESH_PERIOD_HOURS * 60;

type OnboardingRow = typeof companyOnboarding.$inferSelect;

export function createOnboardingService(deps: OnboardingServiceDeps) {
  const { db, log } = deps;

  async function findRecord(tx: Executor, companyId: string): Promise<OnboardingRow | null> {
    const [row] = await tx.select().from(companyOnboarding).where(eq(companyOnboarding.companyId, companyId)).limit(1);
    return row ?? null;
  }

  /**
   * The records a previous Finish created, read fresh so the repeat answers with current state. A row with a Chief is
   * the P10a shape; a row with a CEO and no Chief was written before P10a and repeats as it did then (plan D8).
   */
  async function present(row: OnboardingRow): Promise<OnboardingResult> {
    const companyId = row.companyId;
    if (row.chiefAgentId) {
      if (!row.conversationTaskId) throw new NotFoundError("This company's onboarding conversation was deleted; delete the company and onboard again", { companyId });
      const chief = await deps.agents.get(companyId, row.chiefAgentId);
      return { changed: false, chief, conversationTaskId: row.conversationTaskId };
    }
    const [ceo, goal, project, task] = await Promise.all([
      row.ceoAgentId ? deps.agents.get(companyId, row.ceoAgentId) : null,
      row.goalId ? findGoal(db, companyId, row.goalId) : null,
      row.projectId ? findProject(db, companyId, row.projectId) : null,
      row.taskId ? findTask(db, companyId, row.taskId) : null,
    ]);
    if (!ceo || !goal || !project || !task) {
      throw new NotFoundError("This company's onboarding records were deleted; delete the company and onboard again", { companyId });
    }
    return { changed: false, ceo, goal: toGoal(goal), project: toProject(project), task: toTask(task) };
  }

  /**
   * The weekly refresh, created once per company and owned by the Chief.
   *
   * Guarded by name rather than by a column, which is what makes it safe to run on a repeat Finish as well as the
   * first: a Finish whose post-commit step died leaves a company with no refresh, and the next one heals it. Off the
   * transaction, and warning rather than throwing, for the same reason the after-hire grant is.
   */
  async function ensureRefreshRoutine(companyId: string, chiefAgentId: string, actor: Actor): Promise<void> {
    const routines = deps.routines;
    if (!routines) return;
    try {
      const existing = await routines.list(companyId);
      if (existing.some((routine) => routine.name === REFRESH_ROUTINE_NAME)) return;
      const { routine } = await routines.create(
        companyId,
        {
          name: REFRESH_ROUTINE_NAME,
          description: "Re-check what the company believes against its sources.",
          instructions:
            `Re-check every fact older than ${REFRESH_PERIOD_HOURS} hours against the source you read it from. When it has changed, record the new one with \`record_fact\` and point \`supersedes\` at the old. Then say in the Boss's conversation which key results now rest on a changed fact. If nothing changed, say nothing and end the run.`,
          taskTitle: `${REFRESH_ROUTINE_NAME} ({date})`,
          agentId: chiefAgentId,
          projectId: null,
          goalId: null,
          priority: 1,
          enabled: true,
          // One open refresh at a time: a week she did not get to it is not a reason to stack a second.
          skipWhenOpen: true,
          trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: REFRESH_EVERY_MINUTES }, enabled: true },
        },
        actor,
      );
      log.info("the weekly refresh of the findings was created", { companyId, routineId: routine.id, agentId: chiefAgentId });
    } catch (err) {
      log.warn("the weekly refresh of the findings could not be created", { companyId, agentId: chiefAgentId, message: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    /**
     * One transaction, keyed by company, and nothing in it for the operator to supply. The company row is locked, so
     * two Finish clicks serialize and the second returns what the first created. The Chief is hired, her conversation
     * with the Boss is opened with her greeting already in it, and nothing is woken: the Boss speaks first (plan D1),
     * and her timer is off until the team is approved (D11).
     */
    async apply(companyId: string, input: OnboardingRequest, operatorId: string): Promise<OnboardingResult> {
      const company = await findCompanyById(db, companyId);
      if (!company) throw new NotFoundError("Company not found", { companyId });
      // A harness is optional; when the wizard names one it must be one this instance can actually run.
      if (input.harness && !deps.registry.get(input.harness.kind)) {
        throw new ValidationError("Request validation failed", {
          fields: [{ path: "harness.kind", message: `No adapter on this instance can run "${input.harness.kind}"` }],
        });
      }
      /*
       * Omitted: the hire takes the registry's recommendation, exactly as a hire made by hand does.
       *
       * Named: the config still goes through the role, because this harness also *replaces* the one the Chief was
       * hired with. The wizard asks for a kind and a model and nothing else, so the config it builds holds two keys
       * at most. Written over her harness as it stands, it dropped `webAccess: true` — the one capability her role
       * says she starts with. Observed on Harbourline Safety: the Chief could not open an RNLI page, raised an
       * access request for it, and the whole company stopped for five hours on a switch that should have been on.
       * Three of the four Chiefs on this instance had the same empty config.
       */
      const chosen: AgentHarness | undefined = input.harness ? { kind: input.harness.kind, config: input.harness.model ? { model: input.harness.model } : {} } : undefined;
      const supported = chosen ? (deps.registry.get(chosen.kind)?.getConfigSchema() ?? []).map((field) => field.key) : [];
      const harness: AgentHarness | undefined = chosen ? { ...chosen, config: harnessConfigForRole("chief_of_staff", chosen.config, supported) } : undefined;
      const actor: Actor = { kind: "user", id: operatorId };

      const outcome = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const done = await findRecord(tx, companyId);
        if (done) {
          /**
           * She is hired when the company is created, so by the time the wizard's Finish arrives she already
           * exists. The one thing Finish still carries that the create could not is the harness the Boss picked,
           * so it is applied here. Without this the picker on the wizard's second step would do nothing.
           */
          if (harness && done.chiefAgentId) await updateAgent(tx, companyId, done.chiefAgentId, { harness });
          return { created: false as const, row: done };
        }

        const hire: AgentHire = {
          name: CHIEF_NAME,
          role: "chief_of_staff",
          title: AGENT_ROLE_TITLES.chief_of_staff,
          // The role's static charter is the short default of a hand hire; onboarding installs the full one, about this company.
          charter: renderChiefCharter({ companyName: company.name }),
          status: "active",
          reportsToAgentId: null,
          ...(harness ? { harness } : {}),
        };
        const hired = await deps.agents.hireWithin(tx, companyId, hire, actor);
        /*
         * A short clock through the orientation, not none at all.
         *
         * It was zero so the role's quarter-hour check-in could not interrupt the Boss mid-sentence. The cost was
         * that she could not carry her own work either: observed on a live company, she posted the objective tree,
         * ended the run, scheduled no wake, and the whole company stopped for good with no pending wake anywhere.
         * `skipTimerWhenNoActionableWork` still holds her back while there is genuinely nothing to do, and
         * `onTeamApproved` moves her to the role's hourly rhythm once the team is running.
         */
        const heartbeat: HeartbeatPolicy = { ...hired.heartbeat, intervalSec: 120 };
        const updated = await updateAgent(tx, companyId, hired.id, { heartbeat });
        if (!updated) throw new Error("the Chief vanished inside her own hire transaction");
        // Re-read through `toAgent` rather than merging by hand: `runtime.nextCheckInAt` is derived from the heartbeat,
        // and a merged copy would still carry the fifteen-minute answer the 201 must not give.
        const chief = { ...toAgent(updated), apiKey: hired.apiKey };
        // Every company starts at the spec's Manager level: a small monthly budget with a hard stop, so a Chief on a real
        // harness and a Boss who has stepped away cannot run up a bill nothing stops. Written only where the company has
        // no month policy yet; one the Boss set before Finish is theirs and stays.
        await deps.budgets.createWithin(tx, companyId, BudgetPolicyUpsert.parse({ scopeKind: "company", scopeId: companyId, windowKind: "month", amountCents: MANAGER_MONTHLY_BUDGET_CENTS, hardStopEnabled: true }));

        // Her conversation with the Boss is a task, as every conversation is; `silentAssign` keeps the assignment from
        // waking her, because the Boss speaks first (D1).
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          { title: CONVERSATION_TITLE, description: "", status: "in_review", priority: 0, assignee: { kind: "agent", id: chief.id }, projectId: null, parentTaskId: null, goalId: null, dueDate: null },
          actor,
          { silentAssign: true },
        );
        await markConversation(tx, task.id, chief.id, operatorId);
        // Three paragraphs as three comments, so the Boss reads messages rather than a block. Rows written in one
        // transaction share `created_at`; the thread breaks the tie on the time-ordered id, so sequential inserts keep order.
        for (const body of renderChiefGreeting()) {
          await insertComment(tx, { id: newId(), companyId, taskId: task.id, authorKind: "agent", authorId: chief.id, body });
        }
        await deps.orientation.createWithin(tx, { companyId, chiefAgentId: chief.id, conversationTaskId: task.id });
        await tx.insert(companyOnboarding).values({ companyId, chiefAgentId: chief.id, conversationTaskId: task.id, ceoAgentId: null, goalId: null, projectId: null, taskId: null, harnessKind: chief.harness?.kind ?? "none" });
        return { created: true as const, chief, conversationTaskId: task.id };
      });

      if (!outcome.created) {
        const already = await present(outcome.row);
        // The repeat heals a first Finish whose post-commit step died; the name guard means a company that has the
        // routine gets no second one. A company onboarded before P10a has no Chief, so there is nobody to own it.
        if ("chief" in already) await ensureRefreshRoutine(companyId, already.chief.id, actor);
        return already;
      }
      // After the commit, as `agents.hire` does: the skill grant reads committed rows and must not undo the onboarding if it fails.
      if (deps.afterHire?.current) {
        try {
          await deps.afterHire.current(companyId, { id: outcome.chief.id, role: outcome.chief.role }, actor);
        } catch (err) {
          log.warn("after-hire step failed", { companyId, agentId: outcome.chief.id, role: outcome.chief.role, message: err instanceof Error ? err.message : String(err) });
        }
      }
      await ensureRefreshRoutine(companyId, outcome.chief.id, actor);
      log.info("company onboarded", { companyId, chiefAgentId: outcome.chief.id, conversationTaskId: outcome.conversationTaskId, harness: outcome.chief.harness?.kind ?? null });
      // The 201 carries the Chief's standing key, this once, as a hire's 201 does.
      return { changed: true, chief: outcome.chief, conversationTaskId: outcome.conversationTaskId };
    },
  };
}
export type OnboardingService = ReturnType<typeof createOnboardingService>;
