import { and, eq } from "drizzle-orm";
import { businessFunctions, newId, type Database } from "@hindsight-os/db";
import { PROGRESS_MAX_DAYS, type Experiment, type ExperimentDecide, type ExperimentRead, type ExperimentStart } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, typesOfFunctions } from "../repos/business-functions";
import * as repo from "../repos/experiments";
import { measuresByKeys, listMeasures } from "../repos/facts";
import { findAgent } from "../repos/agents";
import { scopeOfCall } from "../repos/function-of-task";
import { choiceFieldsOf } from "./deliverable-fields";
import type { ProgressService } from "./progress";

export interface ExperimentServiceDeps {
  db: Database;
  log: Logger;
  progress: Pick<ProgressService, "read">;
  now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export const DOES_NOT_TEST = "This function does not test. The person turns testing on in the plan.";
export const NOT_A_CHOICE = "Name a choice field of the deliverable type.";

/**
 * The tests a team runs.
 *
 * A test is a record: the question, the choice and its two values, the day it started, the day it is read, and the
 * decision. The work products carry the values and the readings carry them as dimensions. The medians come from
 * the progress service, so the plan, the dashboard and a test read one median.
 */
export function createExperimentService(deps: ExperimentServiceDeps) {
  const { db, log, progress } = deps;
  const now = deps.now ?? (() => new Date());

  /** The agent must work for the function: the same team, and the function is in its scope. */
  async function requireWorksFor(companyId: string, agentId: string, functionId: string): Promise<void> {
    const agent = await findAgent(db, companyId, agentId);
    if (!agent?.teamId) throw new ForbiddenError("Join a team before you test.", { agentId });
    const fn = await findFunction(db, companyId, functionId);
    // A team with no function gets the scope of the whole organization, so the team must also match.
    const scope = await scopeOfCall(db, companyId, { agentId, taskId: null });
    if (fn?.teamId !== agent.teamId || !scope.functionIds.includes(functionId)) throw new ForbiddenError("This function is not the work of your team.", { businessFunctionId: functionId, agentId });
  }

  async function withReadout(companyId: string, functionId: string, rows: repo.ExperimentRow[]): Promise<ExperimentRead[]> {
    const today = dayOf(now());
    const keyOf = new Map((await listMeasures(db, companyId, functionId)).map((measure) => [measure.id, measure.key]));
    const reads: ExperimentRead[] = [];
    for (const row of rows) {
      // A running test reads up to today. A decided test stops at its review day or the day it was decided, the earlier one.
      const decidedOn = dayOf(row.updatedAt);
      const to = row.status === "running" ? today : [row.reviewOn, decidedOn, today].sort()[0]!;
      const earliest = dayOf(new Date(new Date(`${to}T00:00:00.000Z`).getTime() - (PROGRESS_MAX_DAYS - 1) * DAY_MS));
      const from = row.startedAt > earliest ? row.startedAt : earliest;
      const read = await progress.read(companyId, row.businessFunctionId, { from: from > to ? to : from, to, choice: row.choiceField });
      const choices = read.measures.find((measure) => measure.measureId === row.measureId)?.choices ?? [];
      const readout = row.values.map((value) => {
        const found = choices.find((choice) => choice.value === value);
        return { value, median: found?.median ?? null, sampleSize: found?.sampleSize ?? 0 };
      }) as ExperimentRead["readout"];
      reads.push({ ...repo.toExperiment(row), measureKey: keyOf.get(row.measureId) ?? "", readout });
    }
    return reads;
  }

  return {
    /**
     * An agent of the function's team starts a test.
     *
     * The function must test. The field must be a choice of a deliverable type the function has. One choice has one
     * running test. This writes the row and nothing else: only the lead writes the plan, and any agent may start a test.
     */
    async start(companyId: string, agentId: string, functionId: string, input: ExperimentStart): Promise<Experiment> {
      const fn = await findFunction(db, companyId, functionId);
      if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      await requireWorksFor(companyId, agentId, functionId);
      if (!fn.hasArms) throw new ValidationError(DOES_NOT_TEST, { field: "businessFunctionId", code: "testing_off" });
      const startedAt = dayOf(now());
      if (input.reviewOn <= startedAt) throw new ValidationError("Choose a review day after today.", { field: "reviewOn" });
      const [measure] = await measuresByKeys(db, functionId, [input.measureKey]);
      if (!measure || measure.companyId !== companyId) throw new NotFoundError(`This function reports no number called ${input.measureKey}.`, { field: "measureKey", measureKey: input.measureKey });
      let isChoice = false;
      for (const type of await typesOfFunctions(db, [functionId])) {
        if ((await choiceFieldsOf(db, companyId, type)).includes(input.choiceField)) isChoice = true;
      }
      if (!isChoice) throw new ValidationError(NOT_A_CHOICE, { field: "choiceField", choiceField: input.choiceField });

      const row = await db.transaction(async (tx) => {
        // The lock on the function row makes two starts on one choice take turns.
        await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId))).for("update");
        if (await repo.findRunningOnChoice(tx, companyId, functionId, input.choiceField)) {
          throw new ConflictError(`A test on ${input.choiceField} is already running.`, { field: "choiceField", choiceField: input.choiceField });
        }
        return repo.insertExperiment(tx, {
          id: newId(),
          companyId,
          businessFunctionId: functionId,
          question: input.question,
          choiceField: input.choiceField,
          values: input.values,
          measureId: measure.id,
          expected: input.expected,
          startedAt,
          reviewOn: input.reviewOn,
          createdByAgentId: agentId,
        });
      });
      log.info("experiment started", { companyId, businessFunctionId: functionId, experimentId: row.id, choiceField: row.choiceField, reviewOn: row.reviewOn, agentId });
      return repo.toExperiment(row);
    },

    /** The tests of one function, each with the median of its two values from the start day. */
    async list(companyId: string, functionId: string): Promise<ExperimentRead[]> {
      if (!(await findFunction(db, companyId, functionId))) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      return withReadout(companyId, functionId, await repo.listExperiments(db, companyId, functionId));
    },

    /**
     * An agent of the team decides a running test.
     *
     * `kept` and `dropped` end it. `extended` moves the review day, keeps it running and writes the result; the next decision overwrites it. Each one closes the open
     * review task, and an extension clears the link so the next review opens its own.
     */
    async decide(companyId: string, agentId: string, id: string, input: ExperimentDecide): Promise<Experiment> {
      const found = await repo.findExperiment(db, companyId, id);
      if (!found) throw new NotFoundError("Test not found", { companyId, experimentId: id });
      await requireWorksFor(companyId, agentId, found.businessFunctionId);
      if (input.decision === "extended") {
        if (!input.reviewOn) throw new ValidationError("An extension needs a new review day.", { field: "reviewOn" });
        if (input.reviewOn <= dayOf(now())) throw new ValidationError("Choose a review day after today.", { field: "reviewOn" });
      }
      const row = await db.transaction(async (tx) => {
        await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.id, found.businessFunctionId)).for("update");
        const current = await repo.findExperiment(tx, companyId, id);
        if (!current || current.status !== "running") throw new ConflictError("This test is decided already.", { experimentId: id });
        if (current.reviewTaskId) await repo.closeOpenTask(tx, companyId, current.reviewTaskId, input.result);
        return repo.updateExperiment(
          tx,
          id,
          input.decision === "extended" ? { reviewOn: input.reviewOn!, reviewTaskId: null, result: input.result } : { status: input.decision, result: input.result },
        );
      });
      log.info("experiment decided", { companyId, experimentId: id, decision: input.decision, agentId });
      return repo.toExperiment(row);
    },
  };
}

export type ExperimentService = ReturnType<typeof createExperimentService>;
