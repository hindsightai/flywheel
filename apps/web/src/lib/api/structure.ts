import { useQuery } from "@tanstack/react-query";
import { BlockedReasonCode, GoalDetail, GoalTreeNode, KeyResult, ObjectiveDecision, Project, ProjectStatus, TaskStatus, type ProjectStatus as ProjectStatusValue, type TaskStatus as TaskStatusValue } from "@hindsight-os/shared";
import { apiFetch, type ResponseParser } from "./client";
import { queryKeys } from "./keys";

/**
 * P10c R25: everything the objective page draws, in one call — spec §7.2.
 *
 * `GET /companies/{companyId}/goals/{id}/structure`. The page is built against the spec's shape rather than
 * against the endpoint, because four calls is how a page becomes a waterfall and one shape is how the page and the
 * endpoint stay the same thing.
 */

/**
 * Spec §8.3: who is on a project, and whether they stay. A temp is hired for one project and retired when it
 * closes (R20, R22), which is a different badge — so the flag travels with the name rather than being inferred
 * from an agents list the page would have to fetch and join by hand.
 */
export interface StructureAgent {
  id: string;
  name: string;
  /** True when the agent was hired for this project only. */
  temporary: boolean;
}

/**
 * A project as the objective page shows it: the project record, and the two things a row needs that the record
 * does not carry — who is on it and how its tasks stand. Every status key is present, zeros included, so a row
 * reads the counts without asking whether the key exists.
 */
export interface StructureProject extends Project {
  agents: readonly StructureAgent[];
  tasksByStatus: Record<TaskStatusValue, number>;
}

/** One sub-objective, with its numbers and the work pointed at it. R26 fixes the order; R27 fixes what lands here. */
export interface StructureNode {
  goal: GoalTreeNode;
  keyResults: readonly KeyResult[];
  projects: readonly StructureProject[];
}

export interface StructureCounts {
  subObjectives: number;
  keyResults: number;
  keyResultsOnFindings: number;
  projectsByStatus: Record<ProjectStatusValue, number>;
  openWithBoss: number;
}

/** R29: one thing that is waiting for the Boss, by the rule `isNeedsYou()`. `kind` says which record it is. */
export interface OpenWithBossItem {
  kind: "task" | "project";
  id: string;
  identifier: string;
  title: string;
  /** Null when nobody holds it — the page then says so rather than naming an agent that does not exist. */
  agentName: string | null;
  blockedCode: BlockedReasonCode | null;
  sinceDays: number;
}

/** Work an agent is doing right now. */
export interface InFlightItem {
  taskId: string;
  identifier: string;
  title: string;
  agentName: string | null;
  dueDate: string | null;
}

export interface ObjectiveStructure {
  objective: GoalDetail;
  /** What the Chief did with the Boss's words, and the note she owes him for it. Null when the goal is not hers. */
  decision: { decision: ObjectiveDecision; note: string } | null;
  counts: StructureCounts;
  nodes: readonly StructureNode[];
  /** R28: the work that serves the objective itself and carries no number. */
  objectiveProjects: readonly StructureProject[];
  openWithBoss: readonly OpenWithBossItem[];
  inFlight: readonly InFlightItem[];
}

/* -------------------------------------------------------------------------------------------------------------
 * The parser.
 *
 * Every other hook in this directory hands `apiFetch` a shape from `@hindsight-os/shared`; this one cannot yet,
 * because `ObjectiveStructure` lands in shared with the endpoint itself. So the envelope is checked here, by
 * hand, and every part that already has a shape is checked by that shape — `GoalDetail`, `GoalTreeNode`,
 * `KeyResult`, `Project`, `ProjectStatus`, `TaskStatus`, `BlockedReasonCode`, `ObjectiveDecision`. When the shared
 * schema exists this whole block is one import and is deleted.
 *
 * It is here rather than absent because a page that trusts an unparsed body renders `undefined` as a number, and
 * "0 sub-objectives" on a company that has four is the kind of wrong the Boss cannot see.
 * ----------------------------------------------------------------------------------------------------------- */

class StructureShapeError extends Error {
  constructor(path: string) {
    super(`The structure response is not what spec §7.2 describes: ${path}`);
    this.name = "StructureShapeError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function at(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new StructureShapeError(path);
  return value;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new StructureShapeError(path);
  return value;
}

function via<T>(schema: ResponseParser<T>, value: unknown, path: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new StructureShapeError(path);
  return parsed.data;
}

function int(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) throw new StructureShapeError(path);
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string") throw new StructureShapeError(path);
  return value;
}

function textOrNull(value: unknown, path: string): string | null {
  return value === null ? null : text(value, path);
}

/** Every key of a closed enum, with a whole number under each: a count by status is only readable if none is missing. */
function countsByEnum<K extends string>(value: unknown, keys: readonly K[], path: string): Record<K, number> {
  const row = at(value, path);
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = int(row[key], `${path}.${key}`);
  return out;
}

function structureProject(value: unknown, path: string): StructureProject {
  const row = at(value, path);
  return {
    ...via(Project, row, path),
    agents: list(row.agents, `${path}.agents`).map((entry, index) => {
      const agent = at(entry, `${path}.agents[${index}]`);
      return { id: text(agent.id, `${path}.agents[${index}].id`), name: text(agent.name, `${path}.agents[${index}].name`), temporary: agent.temporary === true };
    }),
    tasksByStatus: countsByEnum(row.tasksByStatus, TaskStatus.options, `${path}.tasksByStatus`),
  };
}

/** @internal Exported for the hook and for the tests that feed it a §7.2 body. */
export const ObjectiveStructureParser: ResponseParser<ObjectiveStructure> = {
  safeParse(input: unknown) {
    try {
      const body = at(input, "body");
      const decision = body.decision === null ? null : at(body.decision, "decision");
      const counts = at(body.counts, "counts");
      return {
        success: true,
        data: {
          objective: via(GoalDetail, body.objective, "objective"),
          decision: decision && { decision: via(ObjectiveDecision, decision.decision, "decision.decision"), note: text(decision.note, "decision.note") },
          counts: {
            subObjectives: int(counts.subObjectives, "counts.subObjectives"),
            keyResults: int(counts.keyResults, "counts.keyResults"),
            keyResultsOnFindings: int(counts.keyResultsOnFindings, "counts.keyResultsOnFindings"),
            projectsByStatus: countsByEnum(counts.projectsByStatus, ProjectStatus.options, "counts.projectsByStatus"),
            openWithBoss: int(counts.openWithBoss, "counts.openWithBoss"),
          },
          nodes: list(body.nodes, "nodes").map((entry, index) => {
            const node = at(entry, `nodes[${index}]`);
            return {
              goal: via(GoalTreeNode, node.goal, `nodes[${index}].goal`),
              keyResults: list(node.keyResults, `nodes[${index}].keyResults`).map((kr, k) => via(KeyResult, kr, `nodes[${index}].keyResults[${k}]`)),
              projects: list(node.projects, `nodes[${index}].projects`).map((project, p) => structureProject(project, `nodes[${index}].projects[${p}]`)),
            };
          }),
          objectiveProjects: list(body.objectiveProjects, "objectiveProjects").map((project, index) => structureProject(project, `objectiveProjects[${index}]`)),
          openWithBoss: list(body.openWithBoss, "openWithBoss").map((entry, index) => {
            const item = at(entry, `openWithBoss[${index}]`);
            const kind = item.kind === "project" ? "project" : "task";
            return {
              kind,
              id: text(item.id, `openWithBoss[${index}].id`),
              identifier: text(item.identifier, `openWithBoss[${index}].identifier`),
              title: text(item.title, `openWithBoss[${index}].title`),
              agentName: textOrNull(item.agentName, `openWithBoss[${index}].agentName`),
              blockedCode: item.blockedCode === null ? null : via(BlockedReasonCode, item.blockedCode, `openWithBoss[${index}].blockedCode`),
              sinceDays: int(item.sinceDays, `openWithBoss[${index}].sinceDays`),
            };
          }),
          inFlight: list(body.inFlight, "inFlight").map((entry, index) => {
            const item = at(entry, `inFlight[${index}]`);
            return {
              taskId: text(item.taskId, `inFlight[${index}].taskId`),
              identifier: text(item.identifier, `inFlight[${index}].identifier`),
              title: text(item.title, `inFlight[${index}].title`),
              agentName: textOrNull(item.agentName, `inFlight[${index}].agentName`),
              dueDate: textOrNull(item.dueDate, `inFlight[${index}].dueDate`),
            };
          }),
        },
      };
    } catch (error) {
      return { success: false, error };
    }
  },
};

export function fetchObjectiveStructure(companyId: string, goalId: string, signal?: AbortSignal): Promise<ObjectiveStructure> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}/structure`, { schema: ObjectiveStructureParser, ...(signal ? { signal } : {}) });
}

/**
 * The objective page's one read.
 *
 * Keyed under the goal, so the invalidation that follows a hire, a decision or a project change refreshes the
 * structure with everything else the company holds. `enabled` is false until the slug has been resolved to an id:
 * the endpoint is addressed by id, and the route carries the slug.
 */
export function useObjectiveStructure(companyId: string, goalId: string | null) {
  return useQuery({
    queryKey: queryKeys.goalStructure(companyId, goalId ?? "none"),
    queryFn: ({ signal }) => fetchObjectiveStructure(companyId, goalId as string, signal),
    enabled: goalId !== null,
  });
}
