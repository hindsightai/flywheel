import { and, eq, isNotNull } from "drizzle-orm";
import { businessFunctions, newId, pipelineStages, stageChanges, tasks as taskRows, type Database } from "@hindsight-os/db";
import { fillVariables, findSolution, PipelineStagePatch, SYSTEM_ACTOR } from "@hindsight-os/shared";
import { leadOfFunction } from "../repos/function-of-task";
import { mergeSkillFiles } from "./merge-skill-files";
import type { TaskService } from "./tasks";

type Base = NonNullable<typeof pipelineStages.$inferSelect.catalogOverview>;

export function acceptedStageOverview(base: Base, body: string, revision: number): Base {
  const accepted = { ...base, body, revision };
  delete accepted.review;
  return accepted;
}

function incomingOverview(base: Base) {
  const step = findSolution(base.solutionKey)?.steps.find((step) => step.key === base.stepKey);
  if (!step) return null;
  const revision = step.overviewRevision ?? 1;
  if (revision <= (base.revision ?? 1) || revision < (base.review?.revision ?? 1)) return null;
  return { body: fillVariables(step.description, base.variables), revision };
}

export async function upgradeStageOverviews(db: Database, tasks: Pick<TaskService, "createWithin">) {
  const stages = await db.select({ id: pipelineStages.id, base: pipelineStages.catalogOverview })
    .from(pipelineStages).where(isNotNull(pipelineStages.catalogOverview));
  for (const candidate of stages) {
    const base = candidate.base;
    if (!base) continue;
    if (!incomingOverview(base)) continue;

    await db.transaction(async (tx) => {
      const [stage] = await tx.select().from(pipelineStages).where(eq(pipelineStages.id, candidate.id)).for("update");
      const activeBase = stage?.catalogOverview;
      if (!stage || !activeBase) return;
      const incoming = incomingOverview(activeBase);
      if (!incoming) return;
      if (activeBase.review) {
        const [task] = await tx.select({ status: taskRows.status }).from(taskRows).where(eq(taskRows.id, activeBase.review.taskId));
        if (task && task.status !== "cancelled" && task.status !== "done") return;
      }
      const file = (body: string) => [{ path: "overview.md", body }];
      const merged = mergeSkillFiles(file(activeBase.body), file(stage.description), file(incoming.body));
      const description = merged.files[0]!.body;
      if (merged.conflicts.length === 0 && PipelineStagePatch.shape.description.safeParse(description).success) {
        await tx.update(pipelineStages).set({ description, catalogOverview: acceptedStageOverview(activeBase, incoming.body, incoming.revision), updatedAt: new Date() }).where(eq(pipelineStages.id, stage.id));
        if (description !== stage.description) {
          await tx.insert(stageChanges).values({ id: newId(), companyId: stage.companyId, stageId: stage.id, field: "description", earlierValue: stage.description, newValue: description, actorKind: SYSTEM_ACTOR.kind, actorId: SYSTEM_ACTOR.id });
        }
        return;
      }

      const [fn] = await tx.select({ id: businessFunctions.id }).from(businessFunctions)
        .where(and(eq(businessFunctions.pipelineId, stage.pipelineId), eq(businessFunctions.companyId, stage.companyId)));
      if (!fn) return;
      const lead = await leadOfFunction(tx, stage.companyId, fn.id);
      const task = await tasks.createWithin(tx, stage.companyId, {
        title: "Review the catalog overview for " + stage.name,
        description: [
          "Review the changes to stage " + stage.key + " in catalog entry " + activeBase.solutionKey + ".",
          "Read the current overview with list_stages. In this task, call update_stage with the wording to keep.",
          "Give the overview you read in expectedDescription. To keep it, also give that wording in description.",
          "Previously accepted catalog overview\n" + activeBase.body,
          "Current local overview\n" + stage.description,
          "Incoming catalog overview\n" + incoming.body,
        ].join("\n\n"),
        status: "todo", assignee: lead ? { kind: "agent", id: lead } : null,
        priority: 0, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: fn.id,
      }, null, { createdBy: SYSTEM_ACTOR });
      await tx.update(pipelineStages).set({ catalogOverview: { ...activeBase, review: { taskId: task.id, incoming: incoming.body, revision: incoming.revision, local: stage.description } } }).where(eq(pipelineStages.id, stage.id));
    });
  }
}
