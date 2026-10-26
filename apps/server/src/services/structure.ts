import type { Database } from "@hindsight-os/db";
import {
  decisionOf,
  isNeedsYou,
  ProjectStatus,
  TaskStatus,
  type GoalTreeNode,
  type InFlightItem,
  type KeyResult,
  type ObjectiveStructure,
  type OpenWithBossItem,
  type StructureAgent,
  type StructureCounts,
  type StructureNode,
  type StructureProject,
  type Task,
  type TaskCountsByStatus,
} from "@hindsight-os/shared";
import { listAgents } from "../repos/agents";
import { listKeyResultsWithProgressForGoals, toKeyResult } from "../repos/key-results";
import { listProjects, toProject, type ProjectRow } from "../repos/projects";
import { listTasksForProjectsAndGoals, toTask } from "../repos/tasks";
import type { EvidenceService } from "./evidence";
import type { GoalService } from "./goals";

export interface StructureServiceDeps {
  db: Database;
  /**
   * The objective and its tree come from the goal service and nowhere else. R26's test is literally "the order
   * equals the sibling order `services/goals.ts` already uses", and the only way to keep that true as the tree
   * reader changes is to be that reader's caller rather than its twin.
   */
  goals: Pick<GoalService, "get" | "subtree">;
  /** D9: a number's *stale* mark is the evidence's answer, not the row's. Asked once per page, as the tree read asks it once per tree. */
  evidence: Pick<EvidenceService, "staleKeyResultIds">;
  now?: () => Date;
}

/** Every node of a tree, parents before children: the order R26 asks for, and the order the tree is written in. */
function depthFirst(node: GoalTreeNode): GoalTreeNode[] {
  return [node, ...node.children.flatMap(depthFirst)];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long this has been somebody's, in whole days. Days and not hours because the page's word is "held 3 days". */
function daysSince(iso: string | Date, now: Date): number {
  const since = typeof iso === "string" ? new Date(iso) : iso;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
}

/** Every status key present with a whole number under it, so a project row never reads `undefined` as a count. */
function emptyTaskCounts(): TaskCountsByStatus {
  const counts = {} as TaskCountsByStatus;
  for (const status of TaskStatus.options) counts[status] = 0;
  return counts;
}

/**
 * P10c R25; spec §7.2. Everything the objective page draws, assembled in one read.
 *
 * Six queries for the whole page, whatever the size of the tree: the objective, its tree, the key results of every
 * node, the company's projects, the company's agents, and the tasks of the projects and goals involved. The walk of
 * 2026-10-24 is the argument for it being one read — four reads is how a page becomes a waterfall, and the Boss
 * reads this one on a phone.
 */
export function createStructureService(deps: StructureServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    /**
     * The objective, its plan, and what is waiting on whom.
     *
     * `nodes` is flat and depth first (R26) rather than nested, because the page draws one section per
     * sub-objective in reading order; each node still carries its own `children`, which is the tree reader's own
     * answer and costs nothing to keep.
     */
    async objective(companyId: string, goalId: string): Promise<ObjectiveStructure> {
      const [objective, root] = await Promise.all([deps.goals.get(companyId, goalId), deps.goals.subtree(companyId, goalId)]);
      const nodes = root.children.flatMap(depthFirst);
      const nodeIds = new Set(nodes.map((node) => node.id));
      const goalIds = [root.id, ...nodes.map((node) => node.id)];

      const [keyResultRows, staleIds, projectRows, agentRows] = await Promise.all([
        listKeyResultsWithProgressForGoals(db, companyId, goalIds),
        deps.evidence.staleKeyResultIds(companyId).then((ids) => new Set(ids)),
        listProjects(db, companyId),
        listAgents(db, companyId),
      ]);

      const keyResultsByGoal = new Map<string, KeyResult[]>();
      const goalOfKeyResult = new Map<string, string>();
      for (const row of keyResultRows) {
        const forGoal = keyResultsByGoal.get(row.goalId) ?? [];
        forGoal.push(toKeyResult(row, staleIds.has(row.id)));
        keyResultsByGoal.set(row.goalId, forGoal);
        goalOfKeyResult.set(row.id, row.goalId);
      }

      /**
       * R27, R28: where one project belongs — the id of the node it points at, `"objective"` for the objective's
       * own list, or null when it belongs to some other objective and is not on this page at all.
       *
       * The key result decides whenever the project names one, even if the project also names a goal: R27 says the
       * project appears under the node that *owns that key result*, so two disagreeing pointers have one answer
       * rather than two places to be drawn.
       */
      const placementOf = (row: ProjectRow): string | "objective" | null => {
        const owner = row.keyResultId !== null ? goalOfKeyResult.get(row.keyResultId) : (row.goalId ?? null);
        // R28: a project that points at nothing belongs to the objective itself. The Chief's research project is
        // the case that matters — it runs before the board exists, so it can never point at a goal, and on the walk
        // it was the one project that appeared nowhere.
        if (row.keyResultId === null && row.goalId === null) return "objective";
        if (owner === undefined || owner === null) return null;
        // The objective is not one of its own nodes, so work pointed straight at it joins the pointerless work
        // rather than vanishing.
        return owner === root.id ? "objective" : nodeIds.has(owner) ? owner : null;
      };

      const placed = projectRows.flatMap((row) => {
        const placement = placementOf(row);
        return placement === null ? [] : [{ row, placement }];
      });

      const taskRows = await listTasksForProjectsAndGoals(db, companyId, placed.map(({ row }) => row.id), goalIds);
      const tasks = taskRows.map(toTask);

      const agentNames = new Map(agentRows.map((agent) => [agent.id, agent.name]));
      const nameOf = (assignee: Task["assignee"]): string | null => (assignee?.kind === "agent" ? agentNames.get(assignee.id) ?? null : null);
      const tempsByProject = new Map<string, string[]>();
      for (const agent of agentRows) {
        if (!agent.hiredForProjectId) continue;
        tempsByProject.set(agent.hiredForProjectId, [...(tempsByProject.get(agent.hiredForProjectId) ?? []), agent.id]);
      }

      const tasksByProject = new Map<string, Task[]>();
      for (const task of tasks) {
        if (!task.projectId) continue;
        tasksByProject.set(task.projectId, [...(tasksByProject.get(task.projectId) ?? []), task]);
      }

      /**
       * Spec §8.3: who is on a project. The lead first, then whoever holds its tasks, then the temps hired for it
       * even when they hold nothing yet — a temp with no task is still a head the Boss agreed to. One entry each,
       * and nobody whose agent row has gone, so a retired id is absent rather than a name the page invents.
       */
      const agentsOn = (row: ProjectRow): StructureAgent[] => {
        const ids = [
          ...(row.leadKind === "agent" && row.leadId ? [row.leadId] : []),
          ...(tasksByProject.get(row.id) ?? []).flatMap((task) => (task.assignee?.kind === "agent" ? [task.assignee.id] : [])),
          ...(tempsByProject.get(row.id) ?? []),
        ];
        const seen = new Set<string>();
        return ids.flatMap((id) => {
          const name = agentNames.get(id);
          if (name === undefined || seen.has(id)) return [];
          seen.add(id);
          return [{ id, name, temporary: agentRows.some((agent) => agent.id === id && agent.hiredForProjectId === row.id) }];
        });
      };

      const structureProject = (row: ProjectRow): StructureProject => {
        const counts = emptyTaskCounts();
        for (const task of tasksByProject.get(row.id) ?? []) counts[task.status] += 1;
        return { ...toProject(row), agents: agentsOn(row), tasksByStatus: counts };
      };

      const projectsByNode = new Map<string, StructureProject[]>();
      const objectiveProjects: StructureProject[] = [];
      for (const { row, placement } of placed) {
        const project = structureProject(row);
        if (placement === "objective") objectiveProjects.push(project);
        else projectsByNode.set(placement, [...(projectsByNode.get(placement) ?? []), project]);
      }

      const structureNodes: StructureNode[] = nodes.map((node) => ({
        goal: node,
        keyResults: keyResultsByGoal.get(node.id) ?? [],
        projects: projectsByNode.get(node.id) ?? [],
      }));

      /**
       * R29: what the Boss owes an answer to.
       *
       * The rule is the shared `isNeedsYou()` and not the `NEEDS_YOU_CODES` list it reads, because `inactivity`
       * is only his at the critical level — a warning-level one is the watchdog talking to itself, and a list that
       * carried it would teach him that this list is noise.
       *
       * A paused project is his as well, and it is the only non-task here: nothing moves there until he raises the
       * budget or lets it go, and no task of its own carries that wait. It has no blocked reason code because a
       * project row has none, and the page draws no kind badge without one. Its age is the project's last change,
       * which is the nearest thing the row records to the moment it stopped.
       */
      const at = now();
      const openWithBoss: OpenWithBossItem[] = [
        ...tasks.flatMap((task) =>
          task.blockedReason && isNeedsYou(task.blockedReason)
            ? [
                {
                  kind: "task" as const,
                  id: task.id,
                  identifier: task.identifier,
                  title: task.title,
                  agentName: nameOf(task.assignee),
                  blockedCode: task.blockedReason.code,
                  sinceDays: daysSince(task.blockedReason.since, at),
                },
              ]
            : [],
        ),
        ...placed.flatMap(({ row }) =>
          row.pauseReason !== null
            ? [{ kind: "project" as const, id: row.id, identifier: row.key, title: row.name, agentName: null, blockedCode: null, sinceDays: daysSince(row.updatedAt, at) }]
            : [],
        ),
      ].sort((a, b) => b.sinceDays - a.sinceDays || a.identifier.localeCompare(b.identifier));

      /**
       * What is not waiting on him: work moving, then work stopped on something other than his answer.
       *
       * This held `in_progress` alone. TIDEWA-13, "Build the release candidate guide PDF", is the one task that
       * moves "Print-ready field guides delivered" off zero. It carried its objective, it had been blocked on a
       * dependency for sixty-four minutes, and a `dependency` blocker is not a needs-you code, so it was absent
       * from `openWithBoss` as well. The page knew about it and said "Nobody is working on this objective right
       * now".
       *
       * Moving first, then stopped, each soonest due first, and a task with no date after the ones that have one.
       */
      /*
       * A blocked reason, not the `blocked` status. `blockers.block` never touches `status`: it writes the
       * reason and leaves the status where the agent left it. On the live company the release candidate PDF
       * read `blocked` only because an agent had also changed the status by hand, and a task whose agent did
       * not would have been stopped and invisible just the same.
       */
      const FINISHED: readonly string[] = ["done", "cancelled"];
      const stoppedWithoutHim = (task: Task) =>
        task.blockedReason !== null && !isNeedsYou(task.blockedReason) && !FINISHED.includes(task.status) && task.status !== "in_progress";
      const inFlight: InFlightItem[] = tasks
        .filter((task) => task.status === "in_progress" || stoppedWithoutHim(task))
        .map((task) => ({
          taskId: task.id,
          identifier: task.identifier,
          title: task.title,
          agentName: nameOf(task.assignee),
          dueDate: task.dueDate,
          blockedCode: stoppedWithoutHim(task) ? (task.blockedReason?.code ?? null) : null,
        }))
        .sort(
          (a, b) =>
            Number(a.blockedCode !== null) - Number(b.blockedCode !== null) ||
            (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31") ||
            a.identifier.localeCompare(b.identifier),
        );

      const everyProject = [...objectiveProjects, ...structureNodes.flatMap((node) => node.projects)];
      const projectsByStatus = {} as StructureCounts["projectsByStatus"];
      for (const status of ProjectStatus.options) projectsByStatus[status] = 0;
      for (const project of everyProject) projectsByStatus[project.status] += 1;

      const counts: StructureCounts = {
        subObjectives: structureNodes.length,
        keyResults: keyResultRows.length,
        // Only a `finding` basis is a fact the company established; `assumption` and `boss` are not, and the
        // header's "three of four on findings" is the one figure that says how much of the board is a guess.
        keyResultsOnFindings: keyResultRows.filter((row) => row.basisKind === "finding").length,
        projectsByStatus,
        openWithBoss: openWithBoss.length,
      };

      return {
        objective,
        decision: decisionOf(objective.description),
        counts,
        nodes: structureNodes,
        objectiveProjects,
        openWithBoss,
        inFlight,
      };
    },
  };
}

export type StructureService = ReturnType<typeof createStructureService>;
