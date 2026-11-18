import { and, eq } from "drizzle-orm";
import { businessFunctions, newId, type Database } from "@hindsight-os/db";
import { EVIDENCE_NOTE_MAX, PROGRESS_MAX_DAYS, SYSTEM_ACTOR, type Experiment, type ExperimentDecide, type ExperimentRead, type ExperimentStart } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, typesOfFunctions } from "../repos/business-functions";
import * as repo from "../repos/experiments";
import { measuresByKeys, listMeasures } from "../repos/facts";
import { findAgent } from "../repos/agents";
import { leadOfFunction, scopeOfCall } from "../repos/function-of-task";
import { choiceFieldsOf } from "./deliverable-fields";
import { addEvidenceWithin, findHypothesis } from "./hypotheses";
import type { MemoryService } from "./memory";
import type { ProgressService } from "./progress";
import type { TaskService } from "./tasks";

export interface ExperimentServiceDeps {
  db: Database;
  log: Logger;
  progress: Pick<ProgressService, "read">;
  tasks: Pick<TaskService, "createWithin">;
  /** Part E2: a decided test goes to the team's memory. */
  memory?: Pick<MemoryService, "retainExperiment" | "syncLabelsOf">;
  now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export const DOES_NOT_TEST = "This function does not test. The person turns testing on in the function's settings.";
export const NOT_A_CHOICE = "Name a choice field of the deliverable type.";
export const NOT_A_HYPOTHESIS = "Name a hypothesis of this function, or leave hypothesisId out.";

/**
 * The tests a team runs.
 *
 * A test is a record: the question, the choice and its two values, the day it started, the day it is read, and the
 * decision. The work products carry the values and the readings carry them as dimensions. The medians come from
 * the progress service, so the plan, the dashboard and a test read one median.
 */
export function createExperimentService(deps: ExperimentServiceDeps) {
  const { db, log, progress } = deps;
  const tasks = deps.tasks;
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

  /** The task text for the lead. It gives the readout and names the tool that ends the test. */
  function reviewDescription(read: ExperimentRead): string {
    const lines = read.readout.map((entry) => `- ${entry.value}: ${entry.median === null ? "no median yet" : `median ${entry.median}`}, ${entry.sampleSize} ${entry.sampleSize === 1 ? "piece" : "pieces"}`);
    return [
      `The test started on ${read.startedAt}. Its review day is ${read.reviewOn}.`,
      `Question: ${read.question}`,
      `Expected: ${read.expected}`,
      `Number: ${read.measureKey}. Choice: ${read.choiceField}.`,
      "Readout to today:",
      ...lines,
      `Test id: ${read.id}`,
      "Decide the test with decide_experiment: kept with the value that won, dropped when neither won, or extended with a new review day. Write the result with the medians and the sample sizes.",
    ].join("\n");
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
      // PRD 4.9: a test may name the hypothesis it tests. The hypothesis must be of this function.
      if (input.hypothesisId !== undefined && (await findHypothesis(db, companyId, input.hypothesisId))?.businessFunctionId !== functionId) {
        throw new ValidationError(NOT_A_HYPOTHESIS, { field: "hypothesisId", hypothesisId: input.hypothesisId });
      }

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
          hypothesisId: input.hypothesisId ?? null,
        });
      });
      log.info("experiment started", { companyId, businessFunctionId: functionId, experimentId: row.id, choiceField: row.choiceField, reviewOn: row.reviewOn, agentId });
      // PRD 4.15.2: the values of the test go into the label groups of the team bank.
      void deps.memory?.syncLabelsOf(companyId, functionId);
      return repo.toExperiment(row);
    },

    /** The tests of one function, each with the median of its two values from the start day. */
    async list(companyId: string, functionId: string): Promise<ExperimentRead[]> {
      if (!(await findFunction(db, companyId, functionId))) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      return withReadout(companyId, functionId, await repo.listExperiments(db, companyId, functionId));
    },

    /** The tests of one function, for an agent that works for it. The same check as `start`. */
    async listForAgent(companyId: string, agentId: string, functionId: string): Promise<ExperimentRead[]> {
      if (!(await findFunction(db, companyId, functionId))) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      await requireWorksFor(companyId, agentId, functionId);
      return withReadout(companyId, functionId, await repo.listExperiments(db, companyId, functionId));
    },

    /**
     * An agent of the team decides a running test.
     *
     * `kept` and `dropped` end it. `kept` stores the value that won. `extended` moves the review day, keeps it running and writes the result; the next decision overwrites it. Each one closes the open
     * review task, and an extension clears the link so the next review opens its own.
     */
    async decide(companyId: string, agentId: string, id: string, input: ExperimentDecide): Promise<Experiment> {
      const found = await repo.findExperiment(db, companyId, id);
      if (!found) throw new NotFoundError("Test not found", { companyId, experimentId: id });
      await requireWorksFor(companyId, agentId, found.businessFunctionId);
      // Testing off is one rule: no test starts, no review opens, and no test is decided.
      const fn = await findFunction(db, companyId, found.businessFunctionId);
      if (!fn?.hasArms) throw new ValidationError(DOES_NOT_TEST, { field: "businessFunctionId", code: "testing_off" });
      if (input.decision === "extended") {
        if (!input.reviewOn) throw new ValidationError("An extension needs a new review day.", { field: "reviewOn" });
        if (input.reviewOn <= dayOf(now())) throw new ValidationError("Choose a review day after today.", { field: "reviewOn" });
      }
      const row = await db.transaction(async (tx) => {
        await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.id, found.businessFunctionId)).for("update");
        const current = await repo.findExperiment(tx, companyId, id);
        if (!current || current.status !== "running") throw new ConflictError("This test is decided already.", { experimentId: id });
        // Kept names the value that won, and it must be one of the test's two values.
        if (input.decision === "kept" && (input.value === undefined || !current.values.includes(input.value))) {
          throw new ValidationError(`Give the winning value with kept: ${current.values.join(" or ")}.`, { field: "value" });
        }
        if (current.reviewTaskId) await repo.closeOpenTask(tx, companyId, current.reviewTaskId, input.result);
        // PRD 4.9: the decision of a test is evidence on the hypothesis it tests. An extension decides nothing.
        if (current.hypothesisId && input.decision !== "extended") {
          const linked = await addEvidenceWithin(tx, companyId, current.hypothesisId, { kind: "test", ref: current.id, note: `${input.decision}: ${input.result}`.slice(0, EVIDENCE_NOTE_MAX) });
          if (!linked) log.warn("the decided test was not linked to its hypothesis", { companyId, experimentId: id, hypothesisId: current.hypothesisId });
        }
        return repo.updateExperiment(
          tx,
          id,
          input.decision === "extended"
            ? { reviewOn: input.reviewOn!, reviewTaskId: null, result: input.result }
            : { status: input.decision, result: input.result, keptValue: input.decision === "kept" ? input.value! : null },
        );
      });
      log.info("experiment decided", { companyId, experimentId: id, decision: input.decision, agentId });
      if (input.decision !== "extended") void deps.memory?.syncLabelsOf(companyId, row.businessFunctionId);
      // Part E2: the result goes to the team's memory after the commit, with the medians the readout gives.
      if (deps.memory && input.decision !== "extended") {
        const memory = deps.memory;
        void withReadout(companyId, row.businessFunctionId, [row])
          .then(([read]) => (read ? memory.retainExperiment({ companyId, agentId, experiment: read, decidedOn: dayOf(now()) }) : undefined))
          .catch((err: unknown) => log.warn("the decided test was not retained", { companyId, experimentId: id, error: err instanceof Error ? err.message : String(err) }));
      }
      return repo.toExperiment(row);
    },

    /**
     * Opens the review task of each running test whose review day has come.
     *
     * "Today" is the UTC day, as in `start` and `list`. A test has no time zone of its own. A test is due when its
     * review day is today or earlier and it has no open review task. A stored task that is done or cancelled does
     * not count as open. A function with testing off is skipped. Each test runs in its own transaction on the locked row, so two sweeps open one task and one
     * failure leaves the other tests alone. The task goes to the lead of the function and wakes it.
     */
    async openDueReviews(at: Date): Promise<number> {
      const today = dayOf(at);
      let opened = 0;
      for (const due of await repo.listDueRunning(db, today)) {
        try {
          // A function with testing off gets no review task. Its tests wait until the person turns testing on.
          if (!(await findFunction(db, due.companyId, due.businessFunctionId))?.hasArms) continue;
          const lead = await leadOfFunction(db, due.companyId, due.businessFunctionId);
          if (!lead) {
            log.warn("no review task: the function has no lead", { companyId: due.companyId, experimentId: due.id, businessFunctionId: due.businessFunctionId });
            continue;
          }
          const [read] = await withReadout(due.companyId, due.businessFunctionId, [due]);
          const made = await db.transaction(async (tx) => {
            const row = await repo.lockExperiment(tx, due.id);
            if (!row || row.status !== "running" || row.reviewOn > today) return null;
            if (row.reviewTaskId && (await repo.isTaskOpen(tx, row.companyId, row.reviewTaskId))) return null;
            const task = await tasks.createWithin(
              tx,
              row.companyId,
              {
                title: `Decide the test: ${row.question}`,
                description: reviewDescription(read!),
                status: "todo",
                priority: 0,
                assignee: { kind: "agent", id: lead },
                parentTaskId: null,
                projectId: null,
                dueDate: null,
                businessFunctionId: row.businessFunctionId,
              },
              null,
              { createdBy: SYSTEM_ACTOR },
            );
            await repo.updateExperiment(tx, row.id, { reviewTaskId: task.id });
            return task;
          });
          if (made) {
            opened += 1;
            log.info("experiment review opened", { companyId: due.companyId, experimentId: due.id, taskId: made.id, leadAgentId: lead });
          }
        } catch (err) {
          log.warn("experiment review could not open", { companyId: due.companyId, experimentId: due.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return opened;
    },
  };
}

export type ExperimentService = ReturnType<typeof createExperimentService>;
