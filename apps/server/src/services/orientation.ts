import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { chiefOrientations, taskActivity, type Database, type Executor } from "@hindsight-os/db";
import { AGENT_ROLE_HEARTBEATS, HeartbeatPolicy, type Actor, type Approval, type ChiefState, type GoalDetail, type KeyResult, type OrientationStage } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import { findAgent, updateAgent } from "../repos/agents";
import { findApproval } from "../repos/approvals";
import { activateDraftGoals, findGoal, listSubtreeGoals } from "../repos/goals";
import { listKeyResultsForGoals, toKeyResult } from "../repos/key-results";
import type { RunService } from "../runtime/runs";
import type { AgentService } from "./agents";
import type { ApprovalService } from "./approvals";
import type { GoalService } from "./goals";

export type OrientationRow = typeof chiefOrientations.$inferSelect;

export interface OrientationServiceDeps {
  db: Database;
  goals: Pick<GoalService, "get">;
  approvals: Pick<ApprovalService, "list" | "get">;
  runs: Pick<RunService, "list">;
  agents: Pick<AgentService, "get">;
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
}

/** What `prompt.ts` renders as the `## Orientation` section: the stage, the boards as data, and the Boss's recent board edits. */
export interface OrientationPrompt {
  stage: OrientationStage;
  questionsAsked: number;
  draft: { objective: string; keyResults: OrientationPromptKeyResult[] } | null;
  /** `role` is the hire's title; `benched` is always false here (benching is a message, not a stored state). */
  proposal: { hires: { name: string; role: string; benched: false }[]; templateKey: string | null } | null;
  /** `"Subscribers target now 2,000"`, one per `key_result_edited` activity on the conversation task in the last hour. */
  recentEdits: string[];
}

const DRAFTABLE: readonly OrientationStage[] = ["objective", "details", "okr"];
const AGREED: readonly OrientationStage[] = ["team_pending", "team", "running", "complete"];
const RECENT_EDIT_WINDOW_MS = 60 * 60 * 1000;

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
  return { hires, templateKey };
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
    const rows = await listKeyResultsForGoals(db, companyId, subtree.map((goal) => goal.id));
    return rows.map((row) => toKeyResult(row));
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

    /** The Chief drafted (or redrafted) the OKR board: `objective|details|okr → okr`. After agreement the board is closed to her. */
    async onDraft(companyId: string, goalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findGoal(tx, companyId, goalId))) throw new NotFoundError("Goal not found", { companyId, goalId });
        return transition(tx, companyId, DRAFTABLE, "okr", { draftGoalId: goalId }, (stage) =>
          AGREED.includes(stage) ? "The objective is agreed; ask the Boss before reopening it" : `The orientation is at ${stage}; a draft is not expected here`,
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
        const row = await transition(tx, companyId, ["okr"], "team_pending", { agreedAt: new Date() }, (stage) => `The objective can only be agreed from okr; the orientation is at ${stage}`);
        if (!row.draftGoalId) throw new ConflictError("The orientation has no draft objective to agree to", { stage: row.stage });
        const subtree = await listSubtreeGoals(tx, companyId, row.draftGoalId);
        if (subtree.length === 0) throw new NotFoundError("Goal not found", { companyId, goalId: row.draftGoalId });
        await activateDraftGoals(tx, companyId, subtree.map((goal) => goal.id));
        return row;
      });
    },

    /** The Chief proposed a team: `team_pending|team → team` (a re-proposal after a bench or a decline stays at `team`). */
    async onProposal(companyId: string, approvalId: string, executor?: Executor): Promise<OrientationRow> {
      return within(executor, async (tx) => {
        if (!(await findApproval(tx, companyId, approvalId))) throw new NotFoundError("Approval not found", { companyId, approvalId });
        return transition(tx, companyId, ["team_pending", "team"], "team", { proposalApprovalId: approvalId }, (stage) =>
          DRAFTABLE.includes(stage) ? "The objective is not agreed yet; a team comes after the OKR" : `The orientation is at ${stage}; a proposal is not expected here`,
        );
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
      const [chief, draftGoal, proposal, runId] = await Promise.all([
        deps.agents.get(companyId, row.chiefAgentId),
        row.draftGoalId ? deps.goals.get(companyId, row.draftGoalId) : Promise.resolve<GoalDetail | null>(null),
        pendingProposal(companyId, row.proposalApprovalId),
        liveRunId(row),
      ]);
      // P10b: the evidence and the access asks are read here too, by Tasks 8 and 10; the fields are present and empty until then.
      return {
        chief,
        conversationTaskId: row.conversationTaskId,
        stage: row.stage,
        draftGoal,
        proposal,
        liveRunId: runId,
        objectiveProjectId: row.objectiveProjectId,
        findings: [],
        assumptions: [],
        accessRequests: [],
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
      const [goal, keyResults, proposal, edits] = await Promise.all([
        row.draftGoalId ? findGoal(db, companyId, row.draftGoalId) : Promise.resolve(null),
        row.draftGoalId ? draftTreeKeyResults(companyId, row.draftGoalId) : Promise.resolve([]),
        row.stage === "running" ? recordedProposal(companyId, row.proposalApprovalId) : pendingProposal(companyId, row.proposalApprovalId),
        recentEdits(row),
      ]);
      return {
        stage: row.stage,
        questionsAsked: row.questionsAsked,
        draft: goal
          ? { objective: goal.title, keyResults: keyResults.map((kr) => ({ metric: kr.metric, current: kr.current, target: kr.target, unit: kr.unit, dueDate: kr.dueDate, owner: kr.owner })) }
          : null,
        proposal: proposal ? proposalForPrompt(proposal) : null,
        recentEdits: edits,
      };
    },
  };
}

export type OrientationService = ReturnType<typeof createOrientationService>;
