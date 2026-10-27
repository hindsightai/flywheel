import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { chiefOrientations, taskActivity, type Database, type Executor } from "@hindsight-os/db";
import {
  AGENT_ROLE_HEARTBEATS,
  HeartbeatPolicy,
  type Actor,
  type Approval,
  type Assumption,
  type ChiefState,
  type Finding,
  type GoalDetail,
  type KeyResult,
  type OrientationShape,
  type OrientationStage,
  type ShapeChoice,
  type TaskCreate,
} from "@hindsight-os/shared";
import { toBlockedReason } from "../db/blocked";
import { isUniqueViolation } from "../db/errors";
import { listPendingAccessRequests, toAccessRequest } from "../repos/access-requests";
import { ConflictError, NotFoundError } from "../errors";
import { findAgent, updateAgent } from "../repos/agents";
import { listTasks, updateTask } from "../repos/tasks";
import { findApproval } from "../repos/approvals";
import { activateDraftGoals, findGoal, listSubtreeGoals } from "../repos/goals";
import { listKeyResultsForGoals, toKeyResult } from "../repos/key-results";
import { findTask } from "../repos/tasks";
import type { RunService } from "../runtime/runs";
import type { AgentService } from "./agents";
import type { ApprovalService } from "./approvals";
import type { EvidenceService } from "./evidence";
import type { GoalService } from "./goals";
import type { TaskService } from "./tasks";

export type OrientationRow = typeof chiefOrientations.$inferSelect;

export interface OrientationServiceDeps {
  db: Database;
  goals: Pick<GoalService, "get">;
  approvals: Pick<ApprovalService, "list" | "get">;
  runs: Pick<RunService, "list">;
  agents: Pick<AgentService, "get">;
  /** P10b Task 8: the evidence the board rests on, which the desk reads beside the numbers (D3). */
  evidence: Pick<EvidenceService, "listFindings" | "listAssumptions" | "staleKeyResultIds">;
  /**
   * P10b Task 8: `onAgreed` opens the Chief's third task (propose the team), and the task service is built *after*
   * this one in `app.ts` — so it arrives in a holder rather than as a reference, the same way the key-result service
   * takes the orientation.
   */
  tasks: { current: Pick<TaskService, "createWithin"> | null };
}

export interface OrientationCreate {
  companyId: string;
  chiefAgentId: string;
  conversationTaskId: string;
}

/** A key result as the Chief's brief lists it (Task 4 renders this; the owner is the actor pair, not a name). */
export interface OrientationPromptKeyResult {
  metric: string;
  current: number;
  target: number;
  unit: string;
  dueDate: string;
  owner: Actor | null;
  /** P10b D9/D8: the fact under it has been superseded, and nobody is reading it. The `okr` paragraph counts these. */
  stale: boolean;
  unmeasured: boolean;
}

/** What `prompt.ts` renders as the `## Orientation` section: the stage, the boards as data, and the Boss's recent board edits. */
export interface OrientationPrompt {
  stage: OrientationStage;
  /** P11b D1: initiative or project, as the Chief picked it at the handoff. Null until she picks. */
  shape: OrientationShape | null;
  questionsAsked: number;
  draft: { objective: string; keyResults: OrientationPromptKeyResult[] } | null;
  /** `role` is the hire's title; `benched` is always false here (benching is a message, not a stored state). */
  proposal: { hires: { name: string; role: string; benched: false }[]; templateKey: string | null; deliverable: string | null } | null;
  /** `"Subscribers target now 2,000"`, one per `key_result_edited` activity on the conversation task in the last hour. */
  recentEdits: string[];
  /**
   * P10b Task 8: how much the company actually established before it put numbers down — the facts on its record and
   * the guesses it has named. The `okr` paragraph says both counts back to her, because a board resting on nothing
   * is the one failure the research stage exists to prevent.
   */
  evidence: { findings: number; assumptions: number };
}

/**
 * P10b Task 8: research precedes numbers, enforced rather than advised. A tree can only be drafted once the
 * research task exists — from `research`, or from `okr` as a redraft the Boss asked for. `objective` and `details`
 * are refused: at those two stages she has not found out what the objective takes, so a number would be a guess
 * with no source behind it.
 *
 * P11b D1: and only an initiative has numbers at all. A project reaching `draft_okr_tree` is a company inventing a
 * key result to pass a gate, which is the fault this shape removes.
 *
 * `draftableFrom` adds `team` for one state only: the Chief switched a project to an initiative while her project
 * plan sat on the desk, so the company is an initiative at `team` with no draft goal. An initiative that reached
 * `team` the ordinary way holds a draft goal, so it still gets the refusal.
 */
const DRAFTABLE: readonly OrientationStage[] = ["research", "okr"];
const draftableFrom = (row: OrientationRow): readonly OrientationStage[] => (row.draftGoalId === null ? [...DRAFTABLE, "team"] : DRAFTABLE);
const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];
/**
 * Every stage before the Boss has said yes, which is what a team proposal's refusal is about (not what is draftable).
 * It keeps `details`, so an initiative that proposes too early still reads "a team comes after the OKR". A project
 * never passes through `okr` at all.
 */
const BEFORE_AGREEMENT: readonly OrientationStage[] = ["objective", "details", "research", "okr"];
/**
 * P11b D1: where the Chief may still change the shape. Before the handoff she has not picked, and after the Boss has
 * approved the team the company is running on it.
 */
const RESHAPEABLE: readonly OrientationStage[] = ["research", "okr", "team"];
/**
 * P11b D2: where a proposal may come from, by shape. A project proposes straight out of research. `propose_team` is
 * the one approval gate for both shapes, and this is it.
 */
export const PROPOSABLE_FROM = (shape: OrientationShape | null): readonly OrientationStage[] => (shape === "project" ? ["research", "okr", "team"] : ["team_pending", "team"]);
const RECENT_EDIT_WINDOW_MS = 60 * 60 * 1000;

/**
 * P10b Task 8: the three tasks the Chief's own work is made of, in her own words, with the deliverable in the
 * description so a run reading the task knows what it has to hand over and which tool hands it over.
 *
 * The first two are opened at the handoff (`start_decomposition`), the research first and the draft blocked behind
 * it. The third is opened by `onAgreed`, because `propose_team` refuses until the Boss has agreed.
 */
/**
 * A colon, because the objective is the Boss's own sentence and his sentences are not infinitives. "Find out what
 * it takes to" + "I want to create NFTs of different characters" is what the board showed him.
 */
export const RESEARCH_TASK = (objective: string): { title: string; description: string } => ({
  title: `Find out what this takes: ${objective}`,
  description: "Record each fact with `record_fact` and each guess with `record_assumption`.",
});
export const DRAFT_TREE_TASK = { title: "Draft the objective tree", description: "Draft the objective tree with `draft_okr_tree`; every key result needs a basis." } as const;
export const PROPOSE_TEAM_TASK = { title: "Propose the team", description: "Propose the team with `propose_team`; one owner per leading key result." } as const;
/**
 * P11b D2: the second task of a project-shaped company, where an initiative gets `DRAFT_TREE_TASK`. A project has no
 * key results, so the thing she owes after the research is the plan itself.
 */
export const PLAN_TASK = { title: "Write the plan", description: "Write the plan with `propose_team`: the deliverable, how you get there, who does it, and what you are not doing." } as const;

/** Which of the two the second task is, by shape. The handoff opens it and `setShape` retitles it. */
export const secondTaskFor = (shape: OrientationShape): { title: string; description: string } => (shape === "project" ? PLAN_TASK : DRAFT_TREE_TASK);

/** One of those three as a task create: hers, actionable now, in the project the breakdown runs in. */
export function chiefOwnTask(chiefAgentId: string, projectId: string | null, text: { title: string; description: string }): TaskCreate {
  return {
    title: text.title,
    description: text.description,
    status: "todo",
    priority: 0,
    assignee: { kind: "agent", id: chiefAgentId },
    projectId,
    parentTaskId: null,
    goalId: null,
    dueDate: null,
  };
}

/** The run the typing stream follows: the one running now, else the one about to; ids are time-ordered so the newest wins a tie. */
const pickLiveRun = (items: readonly { id: string; status: string }[]): string | null =>
  items.find((run) => run.status === "running")?.id ?? items.find((run) => run.status === "queued")?.id ?? null;

const asRecord = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** `2000` → `"2,000"`; a string target (Task 9 may write one) passes through. */
const formatTarget = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value.toLocaleString("en-US");
  if (typeof value === "string" && value.trim()) return value;
  return null;
};

/** The hires as the brief lists them; read defensively, since the subject shape arrives with Task 7. */
function proposalForPrompt(approval: Approval): OrientationPrompt["proposal"] {
  const subject = asRecord(approval.subject) ?? {};
  const rawHires = Array.isArray(subject.hires) ? subject.hires : [];
  const hires: { name: string; role: string; benched: false }[] = [];
  let templateKey: string | null = null;
  for (const raw of rawHires) {
    const hire = asRecord(raw);
    if (!hire || typeof hire.name !== "string") continue;
    const title = typeof hire.title === "string" && hire.title.trim() ? hire.title : typeof hire.role === "string" ? hire.role : "";
    hires.push({ name: hire.name, role: title, benched: false });
    if (templateKey === null && typeof hire.templateKey === "string" && hire.templateKey.trim()) templateKey = hire.templateKey;
  }
  if (templateKey === null && typeof subject.templateKey === "string" && subject.templateKey.trim()) templateKey = subject.templateKey;
  const deliverable = typeof subject.deliverable === "string" && subject.deliverable.trim() ? subject.deliverable : null;
  return { hires, templateKey, deliverable };
}

/**
 * P10a: the Chief of Staff's orientation as a stage machine (D2). Every transition is one conditional
 * `UPDATE … WHERE company_id = $1 AND stage IN (…)` that returns the row; zero rows is a `ConflictError` (or a
 * `NotFoundError` when the company has no orientation at all), so two tool calls racing cannot both win. Each
 * transition takes an optional executor so a route or another service can run it inside its own transaction.
 */
export function createOrientationService(deps: OrientationServiceDeps) {
  const { db } = deps;

  const noOrientation = (companyId: string) => new NotFoundError("This company has no Chief of Staff orientation", { companyId });

  async function find(executor: Executor, companyId: string): Promise<OrientationRow | null> {
    const [row] = await executor.select().from(chiefOrientations).where(eq(chiefOrientations.companyId, companyId)).limit(1);
    return row ?? null;
  }

  async function require(executor: Executor, companyId: string): Promise<OrientationRow> {
    const row = await find(executor, companyId);
    if (!row) throw noOrientation(companyId);
    return row;
  }

  /** Runs `fn` inside the caller's transaction when one is given, else in one of its own. */
  const within = <T>(executor: Executor | undefined, fn: (tx: Executor) => Promise<T>): Promise<T> => (executor ? fn(executor) : db.transaction(fn));

  /** The one conditional UPDATE every transition is made of. The `from` list is the whole guard; nothing is read first. */
  async function transition(
    executor: Executor,
    companyId: string,
    from: readonly OrientationStage[],
    to: OrientationStage,
    changes: Partial<typeof chiefOrientations.$inferInsert>,
    refused: (current: OrientationStage) => string,
  ): Promise<OrientationRow> {
    const [row] = await executor
      .update(chiefOrientations)
      .set({ ...changes, stage: to, updatedAt: sql`now()` })
      .where(and(eq(chiefOrientations.companyId, companyId), inArray(chiefOrientations.stage, [...from])))
      .returning();
    if (row) return row;
    const current = await require(executor, companyId);
    throw new ConflictError(refused(current.stage), { stage: current.stage, allowedFrom: [...from] });
  }

  async function createWithin(executor: Executor, input: OrientationCreate): Promise<OrientationRow> {
    try {
      const [row] = await executor
        .insert(chiefOrientations)
        .values({ companyId: input.companyId, chiefAgentId: input.chiefAgentId, conversationTaskId: input.conversationTaskId })
        .returning();
      if (!row) throw new Error("insert into chief_orientations returned no row");
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("This company already has a Chief of Staff orientation", { companyId: input.companyId });
      throw err;
    }
  }

  /**
   * The proposal on the desk is the one `onProposal` recorded, and only while it is still pending. No fallback to
   * another open `org_proposal`: the orientation only shows what it put on the desk, so a proposal some other agent
   * raised (or one the Boss already decided) never appears as the Chief's.
   */
  /**
   * Marks one of the Chief's own three tasks done, by the title the product gave it.
   *
   * By title because nothing stores their ids: the three are opened from these constants and are hers, in her
   * objective project, so the title identifies one. A task already closed, or never opened, is left alone.
   *
   * Through the repository on the caller's own transaction, never through the task service. The service opens its
   * own transaction, and this runs inside one that already holds the company row: the second waited for a lock the
   * first would not release until the second returned. That froze every connection in the pool behind one idle
   * transaction, and with it the whole product — the Boss's pages hung on a blank skeleton.
   */
  async function closeChiefTask(tx: Executor, companyId: string, row: OrientationRow, title: string): Promise<void> {
    const open = await listTasks(tx, companyId, { status: ["todo", "in_progress", "in_review"], assignee: { kind: "agent", id: row.chiefAgentId } }, 50);
    const hers = open.find((task) => task.title === title);
    if (hers) await updateTask(tx, companyId, hers.id, { status: "done", completedAt: new Date() });
  }

  async function pendingProposal(companyId: string, proposalApprovalId: string | null): Promise<Approval | null> {
    if (!proposalApprovalId) return null;
    const open = (await deps.approvals.list(companyId, "pending")).items;
    return open.find((approval) => approval.id === proposalApprovalId && approval.kind === "org_proposal") ?? null;
  }

  /**
   * The proposal the Boss approved, for the brief at `running`: by then it is `approved`, so the pending-only read
   * returns nothing and the Go line could never name the team's first deliverable. Loaded by the recorded id whatever
   * its status; still only an `org_proposal`, and null when the row has gone.
   */
  async function recordedProposal(companyId: string, proposalApprovalId: string | null): Promise<Approval | null> {
    if (!proposalApprovalId) return null;
    try {
      const approval = await deps.approvals.get(companyId, proposalApprovalId);
      return approval.kind === "org_proposal" ? approval : null;
    } catch (err) {
      if (err instanceof NotFoundError) return null;
      throw err;
    }
  }

  /**
   * Every number on the draft board, for the brief. P10b: the board is a tree and key results live on its leaves,
   * so reading the root's own key results would hand the Chief an objective with no numbers under it. Two queries
   * for the whole tree, in `listSubtreeGoals` order (the root first, then each level).
   */
  async function draftTreeKeyResults(companyId: string, rootId: string): Promise<KeyResult[]> {
    const subtree = await listSubtreeGoals(db, companyId, rootId);
    const [rows, staleIds] = await Promise.all([
      listKeyResultsForGoals(db, companyId, subtree.map((goal) => goal.id)),
      // D9: the *stale* mark is a join, not a column, and the brief needs it — a target still resting on a fact
      // somebody has since replaced is the thing she has to go and look at again.
      deps.evidence.staleKeyResultIds(companyId),
    ]);
    const stale = new Set(staleIds);
    return rows.map((row) => toKeyResult(row, stale.has(row.id)));
  }

  async function liveRunId(row: OrientationRow): Promise<string | null> {
    const { items } = await deps.runs.list(row.companyId, { agentId: row.chiefAgentId, taskId: row.conversationTaskId, status: ["running", "queued"], limit: 10 });
    return pickLiveRun(items);
  }

  async function recentEdits(row: OrientationRow): Promise<string[]> {
    const since = new Date(Date.now() - RECENT_EDIT_WINDOW_MS);
    const rows = await db
      .select({ data: taskActivity.data })
      .from(taskActivity)
      .where(and(eq(taskActivity.companyId, row.companyId), eq(taskActivity.taskId, row.conversationTaskId), eq(taskActivity.kind, "key_result_edited"), gte(taskActivity.createdAt, since)))
      .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    const edits: string[] = [];
    for (const { data } of rows) {
      const params = asRecord(data);
      const target = formatTarget(params?.target);
      if (!params || typeof params.metric !== "string" || !params.metric.trim() || target === null) continue;
      edits.push(`${params.metric} target now ${target}`);
    }
    return edits;
  }

  return {
    createWithin,

    /** Starts the orientation at `objective`. Onboarding calls `createWithin` inside its own transaction. */
    create(input: OrientationCreate): Promise<OrientationRow> {
      return createWithin(db, input);
    },

    /** The raw row, or null when the company has no Chief. */
    find(companyId: string, executor: Executor = db): Promise<OrientationRow | null> {
      return find(executor, companyId);
    },

    /**
     * A Boss message moves `objective → details`, unless it ends with a question mark (a question is not an objective);
     * in `details` it counts one more question answered. Elsewhere, and for a company with no Chief, it changes nothing.
     */
    async onBossMessage(companyId: string, _text: string, executor: Executor = db): Promise<OrientationRow | null> {
      // The Boss's words never move the stage on their own: at `objective` the Chief must ask first (see `onChiefAsked`),
      // so her first run is told to listen, not to draft. In `details` a Boss message is an answer to count.
      const [row] = await executor
        .update(chiefOrientations)
        .set({ questionsAsked: sql`${chiefOrientations.questionsAsked} + 1`, updatedAt: sql`now()` })
        .where(and(eq(chiefOrientations.companyId, companyId), eq(chiefOrientations.stage, "details")))
        .returning();
      return row ?? (await find(executor, companyId));
    },

    /** The Chief spoke at `objective`: she has asked what the Boss wants, so the next Boss message is the answer to draft from. */
    async onChiefAsked(companyId: string, executor: Executor = db): Promise<OrientationRow | null> {
      const [row] = await executor
        .update(chiefOrientations)
        .set({ stage: "details", updatedAt: sql`now()` })
        .where(and(eq(chiefOrientations.companyId, companyId), eq(chiefOrientations.stage, "objective")))
        .returning();
      return row ?? (await find(executor, companyId));
    },

    /**
     * P10b Task 8: she has the three things and has asked the Boss for a few hours: `details → research`, with the
     * project her own breakdown runs in and the moment the clock started.
     *
     * The one transition that is not about what the Boss said — it is about her taking the work on — and the gate
     * `DRAFTABLE` now stands behind: no tree before the research task that pays for it exists.
     *
     * P11b D1: she also says which of the two shapes this company is, and why. The Boss is never asked to classify
     * his own request, so the choice is hers and the reason is what he argues with.
     */
    async onResearchStarted(companyId: string, projectId: string, choice: ShapeChoice, executor?: Executor): Promise<OrientationRow> {
      return within(executor, (tx) =>
        transition(tx, companyId, ["details"], "research", { objectiveProjectId: projectId, researchStartedAt: new Date(), shape: choice.shape, shapeBecause: choice.because }, (stage) =>
          stage === "objective"
            ? "The Boss has not told you what he wants yet; ask before you break it down"
            : `The orientation is at ${stage}; the breakdown starts from details`,
        ),
      );
    },

    /**
     * P11b D1: the Boss overruled her. The shape and her reason are rewritten, and at `research` her second task is
     * retitled to the one the new shape needs.
     *
     * Retitled rather than closed and reopened, because the `blocks` relation from the research task is what frees
     * it, and a replacement task would not carry it. A stale task is not harmless: it wakes her and sends her to a
     * tool that refuses her.
     */
    async setShape(companyId: string, choice: ShapeChoice, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        // `transition` writes the stage it is given, so the current one keeps the company where it is. Read it once,
        // inside this transaction, and let the `from` list do the whole guard.
        const current = await require(tx, companyId);
        const row = await transition(tx, companyId, RESHAPEABLE, current.stage, { shape: choice.shape, shapeBecause: choice.because }, (stage) =>
          stage === "objective" || stage === "details"
            ? "You have not started the breakdown yet; pick the shape when you call start_decomposition"
            : `The orientation is at ${stage}; the shape is settled once the Boss has approved the team`,
        );
        if (row.stage === "research") {
          const want = secondTaskFor(choice.shape);
          const stale = secondTaskFor(choice.shape === "project" ? "initiative" : "project");
          const open = await listTasks(tx, companyId, { status: ["todo", "in_progress", "in_review"], assignee: { kind: "agent", id: row.chiefAgentId } }, 50);
          const hers = open.find((task) => task.title === stale.title);
          if (hers) await updateTask(tx, companyId, hers.id, { title: want.title, description: want.description });
        }
        return row;
      });
    },

    /** The Chief drafted (or redrafted) the OKR board: `research|okr → okr`. After agreement the board is closed to her. */
    async onDraft(companyId: string, goalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findGoal(tx, companyId, goalId))) throw new NotFoundError("Goal not found", { companyId, goalId });
        // D1: a project carries no key results. Inventing one to pass this gate is the fault the second shape removes.
        const current = await require(tx, companyId);
        if (current.shape === "project") {
          throw new ConflictError("This company is a project; it has one deliverable and no key results. Call set_shape first if the Boss wants it measured", { stage: current.stage, shape: current.shape });
        }
        return transition(tx, companyId, draftableFrom(current), "okr", { draftGoalId: goalId }, (stage) =>
          AGREED.includes(stage)
            ? "The objective is agreed; ask the Boss before reopening it"
            : stage === "objective" || stage === "details"
              ? `The orientation is at ${stage}; find out what the objective takes first — call start_decomposition`
              : `The orientation is at ${stage}; a draft is not expected here`,
        );
      });
    },

    /**
     * "That's right, Chief": `okr → team_pending`, the draft tree becomes `active`, and the moment is recorded.
     *
     * P10b: the board is a tree, so agreement is about the **whole** of it — the root objective and every
     * sub-objective under it that is still a draft, in one statement. Agreeing only the root would leave the road
     * to it reading as a proposal nobody had said yes to, and the team proposal hangs off those leaves' numbers.
     */
    async onAgreed(companyId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        // D1: a project has no board, so there is nothing here for the Boss to agree to.
        const current = await require(tx, companyId);
        if (current.shape === "project") throw new ConflictError("This company is a project; there is no board to agree. Put the plan on the desk with propose_team", { stage: current.stage });
        const row = await transition(tx, companyId, ["okr"], "team_pending", { agreedAt: new Date() }, (stage) => `The objective can only be agreed from okr; the orientation is at ${stage}`);
        if (!row.draftGoalId) throw new ConflictError("The orientation has no draft objective to agree to", { stage: row.stage });
        const subtree = await listSubtreeGoals(tx, companyId, row.draftGoalId);
        if (subtree.length === 0) throw new NotFoundError("Goal not found", { companyId, goalId: row.draftGoalId });
        await activateDraftGoals(tx, companyId, subtree.map((goal) => goal.id));
        /**
         * P10b Task 8: the third task of her own work, created here rather than at the handoff, because
         * `propose_team` is refused until the stage is `team_pending` — a task telling her to call a tool that
         * would refuse her is a task that teaches her the tool is broken. Assigned with its `assigned` wake, so
         * agreement is what puts the team on her desk rather than a timer.
         */
        const tasks = deps.tasks.current;
        if (!tasks) throw new Error("the orientation service was built without the task service");
        await tasks.createWithin(tx, companyId, chiefOwnTask(row.chiefAgentId, row.objectiveProjectId, PROPOSE_TEAM_TASK), { kind: "agent", id: row.chiefAgentId });
        return row;
      });
    },

    /**
     * The Chief proposed a team: `team_pending|team → team` (a re-proposal after a bench or a decline stays at `team`).
     * P11b D2: a project proposes straight out of `research`, because it has no board to agree first.
     */
    async onProposal(companyId: string, approvalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findApproval(tx, companyId, approvalId))) throw new NotFoundError("Approval not found", { companyId, approvalId });
        const current = await require(tx, companyId);
        const row = await transition(tx, companyId, PROPOSABLE_FROM(current.shape), "team", { proposalApprovalId: approvalId }, (stage) =>
          BEFORE_AGREEMENT.includes(stage) ? "The objective is not agreed yet; a team comes after the OKR" : `The orientation is at ${stage}; a proposal is not expected here`,
        );
        /*
         * The task that asked for this is done, because this is the thing it asked for. Which task that is depends on
         * the shape: an initiative's third task is "Propose the team", and a project's second is "Write the plan".
         *
         * "Propose the team" stayed open after the team was proposed and approved. It was still the Chief's
         * actionable task, so ten minutes later the Boss's inbox had one line under "Needs you": a task telling
         * him the Chief was waiting on him to reply about proposing a team she had already proposed and he had
         * already approved.
         */
        await closeChiefTask(tx, companyId, row, current.shape === "project" ? PLAN_TASK.title : PROPOSE_TEAM_TASK.title);
        return row;
      });
    },

    /**
     * The Boss approved the team: `team → running`. D11: the Chief was hired with her timer off so it could not interrupt
     * the Boss mid-sentence; from here she checks in on the role's heartbeat. The agent row is written in the same
     * transaction as the stage, so an approval that fails half-way leaves neither.
     */
    async onTeamApproved(companyId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        const row = await transition(tx, companyId, ["team"], "running", {}, (stage) => `A team can only be approved from team; the orientation is at ${stage}`);
        const chief = await findAgent(tx, companyId, row.chiefAgentId);
        if (!chief) throw new NotFoundError("Agent not found", { companyId, agentId: row.chiefAgentId });
        const heartbeat = HeartbeatPolicy.parse({ ...chief.heartbeat, ...AGENT_ROLE_HEARTBEATS.chief_of_staff });
        await updateAgent(tx, companyId, chief.id, { heartbeat });
        return row;
      });
    },

    /** The orientation is over: `running → complete`. The home page stops rendering the desk after this. */
    async complete(companyId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, (tx) => transition(tx, companyId, ["running"], "complete", { completedAt: new Date() }, (stage) => `The orientation can only complete from running; it is at ${stage}`));
    },

    /** The home page's read: the Chief, the stage, both boards, and the run whose words are streaming. */
    async state(companyId: string): Promise<ChiefState> {
      const row = await require(db, companyId);
      const [chief, draftGoal, proposal, runId, findings, assumptions, accessRequests, conversation] = await Promise.all([
        deps.agents.get(companyId, row.chiefAgentId),
        row.draftGoalId ? deps.goals.get(companyId, row.draftGoalId) : Promise.resolve<GoalDetail | null>(null),
        pendingProposal(companyId, row.proposalApprovalId),
        liveRunId(row),
        // P10b Task 8: the board and the evidence under it on one page, newest first — which is the order the two
        // lists already come back in.
        deps.evidence.listFindings(companyId) as Promise<Finding[]>,
        deps.evidence.listAssumptions(companyId) as Promise<Assumption[]>,
        // Task 9: the accounts she is waiting on, pending only — a decided ask is no longer something the Boss owes
        // her. Read from the repo rather than through the access service, which reads the orientation itself.
        listPendingAccessRequests(db, companyId),
        // Why she is not answering. The conversation task carries the open blocker, so a cap or a missing credential
        // reaches the composer as a sentence instead of silence.
        findTask(db, companyId, row.conversationTaskId),
      ]);
      return {
        chief,
        conversationTaskId: row.conversationTaskId,
        stage: row.stage,
        shape: row.shape,
        shapeBecause: row.shapeBecause,
        draftGoal,
        proposal,
        liveRunId: runId,
        objectiveProjectId: row.objectiveProjectId,
        findings,
        assumptions,
        accessRequests: accessRequests.map(toAccessRequest),
        blocked: conversation ? toBlockedReason(conversation.blockedReasonCode, conversation.blockedReasonParams, conversation.blockedSince) : null,
      };
    },

    /**
     * The brief's input (Task 4 renders it); null when the company has no Chief or the orientation is complete. While the
     * proposal is on the desk (`team`) only a pending one counts, as on the home page; at `running` the approved one is
     * what the Go line is about, so it is read by its id regardless of status.
     */
    async forPrompt(companyId: string): Promise<OrientationPrompt | null> {
      const row = await find(db, companyId);
      if (!row || row.stage === "complete") return null;
      const [goal, keyResults, proposal, edits, findings, assumptions] = await Promise.all([
        row.draftGoalId ? findGoal(db, companyId, row.draftGoalId) : Promise.resolve(null),
        row.draftGoalId ? draftTreeKeyResults(companyId, row.draftGoalId) : Promise.resolve([]),
        row.stage === "running" ? recordedProposal(companyId, row.proposalApprovalId) : pendingProposal(companyId, row.proposalApprovalId),
        recentEdits(row),
        deps.evidence.listFindings(companyId),
        deps.evidence.listAssumptions(companyId),
      ]);
      return {
        stage: row.stage,
        shape: row.shape,
        questionsAsked: row.questionsAsked,
        draft: goal
          ? {
              objective: goal.title,
              keyResults: keyResults.map((kr) => ({ metric: kr.metric, current: kr.current, target: kr.target, unit: kr.unit, dueDate: kr.dueDate, owner: kr.owner, stale: kr.stale, unmeasured: kr.unmeasured })),
            }
          : null,
        proposal: proposal ? proposalForPrompt(proposal) : null,
        recentEdits: edits,
        evidence: { findings: findings.length, assumptions: assumptions.length },
      };
    },
  };
}

export type OrientationService = ReturnType<typeof createOrientationService>;
