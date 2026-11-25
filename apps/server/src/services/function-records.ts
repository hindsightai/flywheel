import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { agents, goals, hypotheses, pipelineStages, routines, routineSkills, routineTriggers, skills, type Executor } from "@hindsight-os/db";
import type { FunctionRecords, RoutineSchedule } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findFunction } from "../repos/business-functions";
import { listExperiments, toExperiment } from "../repos/experiments";
import { describeSchedule } from "./routine-schedule";

/** The hypothesis statuses that are still open. A held, failed or dropped hypothesis is decided. */
const OPEN_HYPOTHESIS = ["proposed", "testing"] as const;

/**
 * Plan 2026-11-24, Task G1: the records of one business function. The lead's prompt and the Plan page read them, so
 * the plan does not copy them. The goals are the active ones, the tests are the running ones, and the hypotheses are
 * the open ones. The agents are the agents of the function's team, each with the stages it owns in the function's
 * pipeline. A retired agent is left out.
 */
export async function recordsOfFunction(db: Executor, companyId: string, businessFunctionId: string): Promise<FunctionRecords> {
  const fn = await findFunction(db, companyId, businessFunctionId);
  if (!fn) throw new NotFoundError("Business function not found", { businessFunctionId });

  const goalRows = await db
    .select()
    .from(goals)
    .where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), eq(goals.status, "active")))
    .orderBy(asc(goals.endOn), asc(goals.id));

  const agentRows = await db
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.teamId, fn.teamId), ne(agents.status, "retired")))
    .orderBy(asc(agents.createdAt), asc(agents.id));
  const stageRows = fn.pipelineId
    ? await db
        .select({ name: pipelineStages.name, ownerAgentId: pipelineStages.ownerAgentId })
        .from(pipelineStages)
        .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, fn.pipelineId)))
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.key))
    : [];

  const routineRows = await db
    .select({ id: routines.id, name: routines.name, enabled: routines.enabled, agentName: agents.name })
    .from(routines)
    .leftJoin(agents, eq(agents.id, routines.agentId))
    .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, fn.id)))
    .orderBy(asc(routines.createdAt), asc(routines.id));
  const routineIds = routineRows.map((row) => row.id);
  const triggerRows = routineIds.length
    ? await db
        .select({ routineId: routineTriggers.routineId, schedule: routineTriggers.schedule })
        .from(routineTriggers)
        .where(and(inArray(routineTriggers.routineId, routineIds), eq(routineTriggers.kind, "schedule"), eq(routineTriggers.enabled, true)))
        .orderBy(asc(routineTriggers.createdAt), asc(routineTriggers.id))
    : [];
  const skillRows = routineIds.length
    ? await db
        .select({ routineId: routineSkills.routineId, slug: skills.slug })
        .from(routineSkills)
        .innerJoin(skills, eq(skills.id, routineSkills.skillId))
        .where(inArray(routineSkills.routineId, routineIds))
        .orderBy(asc(skills.slug))
    : [];
  // A routine with two schedules runs on both, so the words name both.
  const scheduleOf = (routineId: string): string | null => {
    const words = triggerRows.flatMap((row) => (row.routineId === routineId && row.schedule ? [describeSchedule(row.schedule as RoutineSchedule)] : []));
    return words.length > 0 ? words.join("; ") : null;
  };

  const hypothesisRows = await db
    .select({ id: hypotheses.id, title: hypotheses.title, statement: hypotheses.statement, status: hypotheses.status })
    .from(hypotheses)
    .where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id), inArray(hypotheses.status, [...OPEN_HYPOTHESIS])))
    .orderBy(asc(hypotheses.createdAt), asc(hypotheses.id));

  return {
    goals: goalRows.map((row) => ({ id: row.id, measureKey: row.measureKey, target: row.target, endOn: row.endOn, approach: row.approach })),
    agents: agentRows.map((row) => ({ id: row.id, name: row.name, stages: stageRows.filter((stage) => stage.ownerAgentId === row.id).map((stage) => stage.name) })),
    routines: routineRows.map((row) => ({
      id: row.id,
      name: row.name,
      schedule: scheduleOf(row.id),
      agentName: row.agentName,
      skills: skillRows.filter((skill) => skill.routineId === row.id).map((skill) => skill.slug),
      enabled: row.enabled,
    })),
    experiments: (await listExperiments(db, companyId, fn.id)).filter((row) => row.status === "running").map(toExperiment),
    hypotheses: hypothesisRows.map((row) => ({ id: row.id, title: row.title, statement: row.statement, status: row.status as (typeof OPEN_HYPOTHESIS)[number] })),
  };
}
