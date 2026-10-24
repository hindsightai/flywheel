import { eq } from "drizzle-orm";
import { companyOnboarding, newId, type Database, type Executor } from "@hindsight-os/db";
import { AGENT_ROLE_TITLES, type AgentHarness, type AgentHire, type OnboardingRequest, type OnboardingResult } from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import { NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { renderCeoCharter, renderFirstTaskBrief, renderGreeting } from "../onboarding/assets";
import { findCompanyById, lockCompany } from "../repos/companies";
import { findGoal, toGoal } from "../repos/goals";
import { findProject, toProject } from "../repos/projects";
import { insertComment } from "../repos/task-comments";
import { findTask, toTask } from "../repos/tasks";
import type { AgentService } from "./agents";
import type { GoalService } from "./goals";
import type { ProjectService } from "./projects";
import type { TaskService } from "./tasks";

export interface OnboardingServiceDeps {
  db: Database;
  log: Logger;
  agents: AgentService;
  goals: GoalService;
  projects: ProjectService;
  tasks: TaskService;
  /** The adapters that can run on this instance; a harness the wizard names is checked against it. */
  registry: AdapterRegistry;
}

export const ONBOARDING_PROJECT = { name: "Onboarding", key: "ONB" } as const;
export const FIRST_TASK_TITLE = "Getting started";
export const DEFAULT_CEO_NAME = "CEO";

type OnboardingRow = typeof companyOnboarding.$inferSelect;

export function createOnboardingService(deps: OnboardingServiceDeps) {
  const { db, log } = deps;

  async function findRecord(tx: Executor, companyId: string): Promise<OnboardingRow | null> {
    const [row] = await tx.select().from(companyOnboarding).where(eq(companyOnboarding.companyId, companyId)).limit(1);
    return row ?? null;
  }

  /** The records a previous Finish created, read fresh so the repeat answers with current state. */
  async function present(row: OnboardingRow): Promise<OnboardingResult> {
    const companyId = row.companyId;
    // P10a (0053) made `ceo_agent_id` nullable for companies onboarded with a Chief of Staff; this CEO path still needs one.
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

  return {
    /**
     * One transaction, keyed by company, and nothing in it for the operator to supply. The company row is locked, so
     * two Finish clicks serialize and the second returns what the first created. Assigning the first task to the CEO
     * is the wake the runtime starts a run from: by the time this returns, an agent is already working.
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
      const ceoName = input.ceoName?.trim() || DEFAULT_CEO_NAME;
      // Omitted: the hire takes the registry's recommendation, exactly as a hire made by hand does.
      const harness: AgentHarness | undefined = input.harness ? { kind: input.harness.kind, config: input.harness.model ? { model: input.harness.model } : {} } : undefined;

      const outcome = await db.transaction(async (tx) => {
        if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const done = await findRecord(tx, companyId);
        if (done) return { created: false as const, row: done };

        const hire: AgentHire = {
          name: ceoName,
          role: "ceo",
          title: AGENT_ROLE_TITLES.ceo,
          // P0's static ceo template is the charter of a CEO hired by hand; onboarding writes its own, about this company.
          charter: renderCeoCharter({ ceoName, companyName: company.name, companyDescription: company.description }),
          status: "active",
          reportsToAgentId: null,
          ...(harness ? { harness } : {}),
        };
        // P2 issues the agent's standing API key inside the hire; the key never leaves the server through this route.
        const { apiKey: _apiKey, ...ceo } = await deps.agents.hireWithin(tx, companyId, hire, { kind: "user", id: operatorId });
        const goal = await deps.goals.createWithin(tx, companyId, {
          title: `Get ${company.name} running`,
          description: "",
          status: "active",
          parentGoalId: null,
          owner: { kind: "agent", id: ceo.id },
          targetDate: null,
        });
        const project = await deps.projects.createWithin(tx, companyId, {
          ...ONBOARDING_PROJECT,
          summary: "",
          status: "active",
          goalId: goal.id,
          lead: { kind: "agent", id: ceo.id },
          startDate: null,
          targetDate: null,
        });
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          {
            title: FIRST_TASK_TITLE,
            description: renderFirstTaskBrief({ companyName: company.name }),
            status: "todo",
            priority: 2,
            assignee: { kind: "agent", id: ceo.id },
            projectId: project.id,
            goalId: goal.id,
            parentTaskId: null,
            dueDate: null,
          },
          { kind: "user", id: operatorId },
        );
        // The first thing the operator reads, from the CEO, in the thread they land on.
        await insertComment(tx, { id: newId(), companyId, taskId: task.id, authorKind: "agent", authorId: ceo.id, body: renderGreeting({ ceoName, companyName: company.name }) });
        await tx.insert(companyOnboarding).values({ companyId, ceoAgentId: ceo.id, goalId: goal.id, projectId: project.id, taskId: task.id, harnessKind: ceo.harness?.kind ?? "none" });
        return { created: true as const, result: { changed: true, ceo, goal, project, task } satisfies OnboardingResult };
      });

      if (!outcome.created) return present(outcome.row);
      log.info("company onboarded", { companyId, ceoAgentId: outcome.result.ceo.id, taskId: outcome.result.task.id, harness: outcome.result.ceo.harness?.kind ?? null });
      return outcome.result;
    },
  };
}
export type OnboardingService = ReturnType<typeof createOnboardingService>;
