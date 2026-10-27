import type { Database, Executor } from "@hindsight-os/db";
import { AgentHarnessPatch, composeHireCharter, templateRole, type Actor, type Approval, type ApprovalSubject, type OrgProposalHire, type Workstream } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { setAssumptionTestTask } from "../repos/assumptions";
import { lockCompany } from "../repos/companies";
import type { KeyResultRow } from "../repos/key-results";
import { listProjects } from "../repos/projects";
import type { AgentService } from "./agents";
import type { KeyResultService } from "./key-results";
import type { OrientationService } from "./orientation";
import { deriveProjectKey, type ProjectService } from "./projects";
import type { RoutineService } from "./routines";
import type { TaskService } from "./tasks";

/** What the project and the first task are written from: the number the hire owns, as its row holds it. */
export type OwnedKeyResultRow = Pick<KeyResultRow, "id" | "goalId" | "metric" | "unit" | "current" | "target" | "dueDate">;

export interface OrgProposalServiceDeps {
  db: Database;
  log: Logger;
  agents: Pick<AgentService, "hireWithin">;
  keyResults: Pick<KeyResultService, "setOwnerWithin">;
  orientation: Pick<OrientationService, "onTeamApproved">;
  tasks: Pick<TaskService, "addCommentInTx" | "createWithin">;
  projects: Pick<ProjectService, "createWithin">;
  /**
   * P11c D3: a repeating piece of work on the plan gets its routine here, in the decision's own transaction. The
   * service's own `create` opens a transaction and reads the company and the new row outside it, so this is the
   * transactional one. There are no routine tools in the agent catalog, so this is the only way a plan's routine
   * can exist.
   */
  routines: Pick<RoutineService, "createWithin">;
  /**
   * P10b D11: the number a hire owns, read inside the approval's own transaction. The key-result service's `get`
   * opens its own connection, and the row this reads from has only just had its owner set a line earlier.
   */
  findKeyResult: (tx: Executor, companyId: string, id: string) => Promise<OwnedKeyResultRow | null>;
}

type OrgProposalSubject = Extract<ApprovalSubject, { kind: "org_proposal" }>;

/** `1000` of `count` → "1,000"; money carries its sign, and a rate or a percentage carries its unit ("12%", "3/wk"). */
function formatAmount(value: string, unit: string): string {
  const parsed = Number(value);
  const digits = Number.isFinite(parsed) ? parsed.toLocaleString("en-US", { maximumFractionDigits: 2 }) : value;
  if (unit === "usd") return `$${digits}`;
  if (unit === "count") return digits;
  return `${digits}${unit}`;
}

const DUE_DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** `"2027-04-01"` → `"April 1, 2027"`; an unparseable date is written as it was stored rather than as `Invalid Date`. */
function formatDueDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : DUE_DATE.format(parsed);
}

/** P10c R18: how long a hire's first project gets when the number it moves is due further out than that. */
const FIRST_PROJECT_DAYS = 28;

/**
 * P10c R17, R18: when a hire's first project starts and when it ends.
 *
 * The walk on 2026-10-24 opened four of these with `startDate: null` and `targetDate: null`, and twenty-eight tasks
 * went into them in one evening. A project with no end is a folder: nothing is late, nothing is finished, and the
 * Boss cannot tell from the row what he is owed.
 *
 * It starts the day the Boss said yes. It ends four weeks later, or on the number's own due date when that is
 * sooner — a project cannot sensibly outlast the thing it moves, and a number due in April is not a project, it is
 * the reason for several. A number that is already past would end the project before it began, so the start is the
 * floor (R14 holds here too).
 */
export function hireProjectBounds(approvedOn: Date, keyResultDueDate: string): { startDate: string; targetDate: string } {
  const startDate = approvedOn.toISOString().slice(0, 10);
  const horizon = new Date(`${startDate}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + FIRST_PROJECT_DAYS);
  const latest = horizon.toISOString().slice(0, 10);
  const targetDate = keyResultDueDate > latest ? latest : keyResultDueDate;
  return { startDate, targetDate: targetDate < startDate ? startDate : targetDate };
}

/**
 * P10c R19: what a hire's first project hands over.
 *
 * Named after the number rather than the activity, because the first thing missing from a number nobody has
 * measured is a reading of it: on the walk not one of the four key results had a current value, and no project said
 * whose job it was to get one.
 */
export function firstProjectDeliverable(metric: string): string {
  return `The first reading of ${metric}, and the week-one work that moves it`;
}

/**
 * P10b D11: the first task of a hire that owns a number — a plan, not line work, because the hire is a lead and the
 * first thing a lead owes is how they intend to move the figure they were given.
 */
export function firstTaskText(keyResult: OwnedKeyResultRow): { title: string; description: string } {
  const from = formatAmount(keyResult.current, keyResult.unit);
  const to = formatAmount(keyResult.target, keyResult.unit);
  return {
    title: `Plan how you will move ${keyResult.metric}`,
    description: `Move ${keyResult.metric} from ${from} to ${to} by ${formatDueDate(keyResult.dueDate)}. Read the objective tree and what the company has found out so far. Your first deliverable is a plan as a document, and the tasks for your first week.`,
  };
}

/**
 * P11c D3: the first task of one piece of work on the plan.
 *
 * It repeats what the Boss read, because the hire reading this task has not read the plan. A repeating workstream
 * gets one too: its routine does not fire until the cadence comes round, and a hire with nothing until next Monday
 * is the idle team P10b D11 was written to fix.
 */
export function workstreamTaskText(
  stream: Pick<Workstream, "name" | "kind" | "deliverable" | "cadenceDescribes" | "byDate" | "testsAssumption">,
  keyResult: OwnedKeyResultRow | null,
): { title: string; description: string } {
  /*
   * P10c R19: the figures go in front of the hire.
   *
   * `firstTaskText` wrote "Move {metric} from {from} to {to} by {date}", and the failure the spec cites is a number
   * reading green at zero. The hire that is given the work has to read where the number stands and where it has to
   * get to, because it has not read the board.
   */
  const number = keyResult ? ` It moves ${keyResult.metric} from ${formatAmount(keyResult.current, keyResult.unit)} to ${formatAmount(keyResult.target, keyResult.unit)} by ${formatDueDate(keyResult.dueDate)}.` : "";
  const when = stream.byDate ? ` The date is fixed outside this company: ${formatDueDate(stream.byDate)}.` : "";
  const repeats = stream.kind === "routine" && stream.cadenceDescribes ? ` This work repeats: ${stream.cadenceDescribes}. The routine opens its own task each time. Get the first one ready.` : "";
  const tests = stream.testsAssumption ? ` We are still guessing this: ${stream.testsAssumption}. What you find settles it.` : "";
  return {
    title: stream.kind === "routine" ? `Set up: ${stream.name}` : `Deliver: ${stream.deliverable}`,
    description: `The Boss approved this plan. ${stream.name} hands over: ${stream.deliverable}.${number}${when}${repeats}${tests} Hand it over on this project, then tell the Chief it is ready.`,
  };
}

/**
 * What the Chief is told when the Boss dropped the hire a piece of work was given to.
 *
 * It names the hire who is gone, the work, and who holds it now. Her charter already tells her to give a hire its
 * work in conversation, and work silently handed to somebody else is worse than work she is told about.
 */
export function reassignedComment(moves: readonly { name: string; owner: string; to: string }[]): string {
  return moves.map((move) => `${move.name}: ${move.owner} is not on the team, so ${move.to} now leads it.`).join(" ");
}

/**
 * Which hires the Boss actually approved, and which he left off.
 *
 * Paperclip's approval is seven checkboxes and a button reading "start on the checked scope", so unchecking something
 * starts the rest. This product had the checkboxes on the Chief's board and no way to act on them: unticking a hire
 * sent her a message asking for a new proposal, and the Boss waited another round for a team he had already chosen.
 * `undefined` means the whole proposal, which is what every caller that does not offer the boxes sends.
 *
 * Matched by name because that is what the Boss read and ticked. A name that is not on the proposal is refused rather
 * than ignored: the proposal has changed under him, and hiring whoever now stands in that place is worse than asking
 * him again.
 */
export function chooseHires(hires: readonly OrgProposalHire[], approved: readonly string[] | undefined): { hired: OrgProposalHire[]; dropped: OrgProposalHire[] } {
  if (!approved) return { hired: [...hires], dropped: [] };
  const wanted = new Set(approved);
  for (const name of wanted) {
    if (!hires.some((hire) => hire.name === name)) throw new ConflictError(`This proposal has nobody called ${name}; read it again before you approve it`, { name });
  }
  const hired = hires.filter((hire) => wanted.has(hire.name));
  if (hired.length === 0) throw new ConflictError("Approving nobody is a decline; decline it instead", {});
  return { hired, dropped: hires.filter((hire) => !wanted.has(hire.name)) };
}

/** What a partly approved proposal says on the Chief's conversation, so she does not act as if she has a bigger team. */
export function partialApprovalComment(hired: readonly OrgProposalHire[], dropped: readonly OrgProposalHire[]): string {
  const names = (list: readonly OrgProposalHire[]) => list.map((hire) => hire.name).join(", ");
  const unowned = dropped.filter((hire) => hire.ownsKeyResultId !== null);
  const owner = unowned.length === 0 ? "" : ` ${names(unowned)} owned ${unowned.length === 1 ? "a number, so that number has" : "numbers, so those numbers have"} no owner now.`;
  return `Approved the team proposal without ${names(dropped)}. Hired: ${names(hired)}.${owner}`;
}

/** What a declined (or sent-back) proposal says on the Chief's conversation, so she reads the reason where she talks to the Boss. */
export function declineComment(decisionNote: string, next: "rejected" | "revision_requested" = "rejected"): string {
  const note = decisionNote.trim();
  const verb = next === "revision_requested" ? "Sent the team proposal back" : "Declined the team proposal";
  return note ? `${verb}: ${note}` : `${verb}.`;
}

/**
 * P10a Task 10: what the Boss's decision on an `org_proposal` approval does, inside the decision's own transaction.
 *
 * D3: the agents are created on approval, never before — a decline leaves nothing behind. Each hire is `active` the
 * moment it exists (the operator is the actor, so `hireWithin` does not park it in `pending_approval`), reports to the
 * Chief, runs on her harness, and starts with a charter composed from its template role, the objective, and the mission
 * the Boss read on the proposal. D10: the key result a hire was proposed to own is handed to it here. Nobody but the
 * Chief is woken by the approval itself.
 *
 * P10b D11: approval also starts the team. The first live walk of P10a approved a proposal and found an idle team —
 * four agents on `intervalSec: 0` with nothing delegated to them, waiting for the Chief's next timer — so each hire
 * that owns a key result now gets its project (named after the metric, keyed off that name, on the key result's own
 * goal, led by the hire) and one first task in it, assigned to the hire with its `assigned` wake. A hire that owns no
 * number gets neither: the Chief gives it work in conversation.
 *
 * P11c D3: the plan says how the work gets done, so approval opens the work the Boss read. One piece of work on the
 * plan is one project carrying the number it moves and the thing it hands over, led by the hire the plan named, with
 * one task in it and its `assigned` wake. Who owns a number no longer decides who starts working. A plan that
 * carries no layer was raised before this existed, and it keeps the path above exactly.
 *
 * A decline (or a request for revision) is written to the conversation task as the Boss's comment, which is what wakes
 * the Chief with the reason; the approval row itself stays as `decide()` left it.
 */
export function createOrgProposalService(deps: OrgProposalServiceDeps) {
  const { log } = deps;

  function conversationTaskId(approval: Approval): string | null {
    const id = approval.payload.conversationTaskId;
    return typeof id === "string" && id.length > 0 ? id : null;
  }

  /**
   * The project a hire starts in and the one task waiting in it. The company lock is already held, so the taken keys
   * are read under it and each key the loop mints is added to the set: two hires whose metrics suggest the same
   * letters get `WH` and `WHA` rather than one conflict that would roll the whole approval back.
   */
  async function openFirstProject(
    tx: Executor,
    companyId: string,
    companyTaskKey: string,
    taken: Set<string>,
    agentId: string,
    keyResult: OwnedKeyResultRow,
    by: Actor,
  ): Promise<void> {
    const lead: Actor = { kind: "agent", id: agentId };
    const name = keyResult.metric;
    const key = deriveProjectKey(name, taken, companyTaskKey);
    taken.add(key);
    const bounds = hireProjectBounds(new Date(), keyResult.dueDate);
    const project = await deps.projects.createWithin(tx, companyId, {
      key,
      name,
      summary: "",
      // The work starts now: the hire is woken for its first task in the same breath.
      status: "active",
      goalId: keyResult.goalId,
      keyResultId: keyResult.id,
      lead,
      // P10c R17, R18, R19: today, four weeks (or the number's own date when that is sooner), and something it hands over.
      startDate: bounds.startDate,
      targetDate: bounds.targetDate,
      /*
       * D5 with R18. `hireProjectBounds` always returns a day, so the kind is `by_date`.
       *
       * R18 chose that day: four weeks out, or the number's own due date when that is sooner. The charter
       * tells an agent to date a project only when something outside this company fixed the day, and four
       * weeks is this company's own bound. R18 is the Boss's rule and it stands, so the kind reports the day
       * R18 chose. Raise it with him before changing either.
       */
      scheduleKind: "by_date",
      parentProjectId: null,
      deliverable: firstProjectDeliverable(keyResult.metric),
      deliverableArtifactId: null,
    });
    const text = firstTaskText(keyResult);
    // Not silent: the `assigned` wake is the whole point of D11 — it is what starts the hire's first run.
    await deps.tasks.createWithin(
      tx,
      companyId,
      // No due date: the number's date is in the description, and a plan owed this week should not read as due in 2027.
      { title: text.title, description: text.description, status: "todo", priority: 0, assignee: lead, projectId: project.id, parentTaskId: null, goalId: keyResult.goalId, dueDate: null },
      by,
    );
  }

  async function hireTeam(tx: Executor, approval: Approval, subject: OrgProposalSubject, by: Actor, approvedHires: readonly string[] | undefined): Promise<string[]> {
    const companyId = approval.companyId;
    const { hired: chosen, dropped } = chooseHires(subject.hires, approvedHires);
    if (approval.requestedBy?.kind !== "agent") throw new ConflictError("An org proposal is raised by the Chief of Staff; this one has no agent requester", { approvalId: approval.id });
    const chief = await findAgent(tx, companyId, approval.requestedBy.id);
    if (!chief) throw new NotFoundError("Agent not found", { companyId, agentId: approval.requestedBy.id });
    // `hireWithin` takes this lock too; taking it here means the project keys below are read under it rather than
    // before it, and the company row is where the task key the derivation must avoid comes from.
    const company = await lockCompany(tx, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    const takenProjectKeys = new Set((await listProjects(tx, companyId)).map((row) => row.key));
    const harness = AgentHarnessPatch.safeParse(chief.harness);
    const hired: string[] = [];
    // D2: the lead's agent id is needed after the loop, and a hire is named rather than numbered on the proposal.
    const hiredByName = new Map<string, string>();
    /*
     * P11c D3: the plan says what the work is, so the work comes from the plan rather than from who owns a number.
     *
     * The old path opened a project only for a hire that owned a key result, which left a hire that owned none with
     * no project, no task and no wake while the home page moved to the running view. It also opened nothing at all
     * for a project-shaped plan, because no hire there owns a number.
     *
     * A plan with no layer is one raised before this existed. Those keep the old path exactly.
     */
    const plan = subject.workstreams ?? [];
    for (const hire of chosen) {
      const role = templateRole(hire.templateKey ?? subject.templateKey, hire.roleKey);
      const charter = composeHireCharter({
        roleTitle: hire.title,
        roleCharter: role?.charter ?? `You are the ${hire.title}. ${hire.mission}`,
        objective: subject.objective,
        mission: hire.mission,
      });
      const agent = await deps.agents.hireWithin(
        tx,
        companyId,
        { role: "general", name: hire.name, title: hire.title, charter, status: "active", reportsToAgentId: chief.id, ...(harness.success ? { harness: harness.data } : {}) },
        by,
      );
      hired.push(agent.id);
      hiredByName.set(hire.name, agent.id);
      if (!hire.ownsKeyResultId) continue;
      await deps.keyResults.setOwnerWithin(tx, companyId, hire.ownsKeyResultId, { kind: "agent", id: agent.id });
      // The number still gets its owner either way. Only the project is the plan's job now.
      if (plan.length > 0) continue;
      const keyResult = await deps.findKeyResult(tx, companyId, hire.ownsKeyResultId);
      if (!keyResult) throw new NotFoundError("Key result not found", { companyId, keyResultId: hire.ownsKeyResultId });
      await openFirstProject(tx, companyId, company.taskKey, takenProjectKeys, agent.id, keyResult, by);
    }
    // D2: who holds a piece of work the plan named nobody for, or named a hire the Boss then dropped.
    const lead = chosen.find((hire) => hire.lead) ?? chosen[0];
    const leadId = hiredByName.get(lead?.name ?? "") ?? hired[0];
    const leadName = lead?.name ?? "the lead";
    const reassigned: { name: string; owner: string; to: string }[] = [];
    const startDate = new Date().toISOString().slice(0, 10);
    for (const stream of plan) {
      const named = stream.ownerName ? hiredByName.get(stream.ownerName) : undefined;
      if (stream.ownerName && !named && leadId) reassigned.push({ name: stream.name, owner: stream.ownerName, to: leadName });
      const ownerId = named ?? leadId;
      // Nobody at all means the Boss approved nothing, which `chooseHires` already refuses. Belt and braces.
      if (!ownerId) continue;
      const owner: Actor = { kind: "agent", id: ownerId };
      const keyResult = stream.movesKeyResultId ? await deps.findKeyResult(tx, companyId, stream.movesKeyResultId) : null;
      // A number deleted between the proposal and the approval. Without this the insert takes a dangling uuid and
      // the whole decision dies on a foreign key, with a Postgres message rather than one the operator can act on.
      if (stream.movesKeyResultId && !keyResult) throw new NotFoundError("Key result not found", { companyId, keyResultId: stream.movesKeyResultId });
      // The key comes from the workstream's own name, which is a short phrase the Chief wrote. `objectiveWords`
      // once produced `IWCBCA` from a sentence, which is why the objective is not used here.
      const key = deriveProjectKey(stream.name, takenProjectKeys, company.taskKey);
      takenProjectKeys.add(key);
      /*
       * P10c R17, R18: a project that moves a number ends when the plan says, or four weeks out, or on the
       * number's own date when that is sooner. A project with no end is a folder: nothing is late and nothing is
       * finished. `byDate` wins because it is a day the world fixed and `hireProjectBounds` is a default.
       *
       * Work against no number gets `byDate` or nothing. D5 makes `asap` what a null date says out loud.
       */
      const bounds = keyResult ? hireProjectBounds(new Date(), keyResult.dueDate) : null;
      const targetDate = stream.byDate ?? bounds?.targetDate ?? null;
      const project = await deps.projects.createWithin(tx, companyId, {
        key,
        name: stream.name,
        summary: "",
        status: "active",
        goalId: keyResult?.goalId ?? null,
        // This is the tie: the number the Boss read is on the project that moves it.
        keyResultId: stream.movesKeyResultId,
        lead: owner,
        startDate: bounds?.startDate ?? startDate,
        targetDate,
        /*
         * D5: work that repeats says so, because a routine points at this project. Otherwise the row reports the
         * day it holds — `byDate` is a day the world fixed and R18's four weeks is the Boss's own rule.
         */
        scheduleKind: stream.kind === "routine" ? "recurring" : targetDate ? "by_date" : "asap",
        parentProjectId: null,
        deliverable: stream.deliverable,
        deliverableArtifactId: null,
      });
      const text = workstreamTaskText(stream, keyResult);
      // Not silent: the `assigned` wake is what starts the owner's first run.
      const task = await deps.tasks.createWithin(
        tx,
        companyId,
        { title: text.title, description: text.description, status: "todo", priority: 0, assignee: owner, projectId: project.id, parentTaskId: null, goalId: keyResult?.goalId ?? null, dueDate: null },
        by,
      );
      /*
       * D3: the guess now has the work that settles it. The row has carried a `test_task_id` since P10b and nothing
       * ever wrote it, so every guess on every board read "nobody has been given this question".
       *
       * A guess settled between the proposal and the approval writes nothing and is not an error: the plan is
       * still the plan, and the work still runs.
       */
      if (stream.testsAssumptionId) await setAssumptionTestTask(tx, companyId, stream.testsAssumptionId, task.id);
      if (stream.kind !== "routine" || !stream.cadence) continue;
      /*
       * D5: the routine is what makes the work repeat, and it sits on this workstream's own project so the project
       * page can show it. The cadence is the one the Boss read on the plan, and the trigger's own sentence comes
       * from the same function that wrote `cadenceDescribes`, so the two always agree.
       */
      await deps.routines.createWithin(
        tx,
        companyId,
        {
          name: stream.name,
          description: `From the plan the Boss approved. It hands over: ${stream.deliverable}`,
          instructions: `${stream.name} hands over: ${stream.deliverable}. Do it for this run, put it on this project, and report what it reads.`,
          taskTitle: `${stream.name}: {date}`,
          agentId: ownerId,
          projectId: project.id,
          goalId: keyResult?.goalId ?? null,
          priority: 0,
          enabled: true,
          skipWhenOpen: true,
          trigger: { kind: "schedule", schedule: stream.cadence, enabled: true },
        },
        by,
      );
    }
    // She proposed four and the Boss took two: she is woken by this approval and would otherwise delegate to people
    // who were never created. The comment goes on the conversation she talks to him on, in her own thread.
    const conversation = conversationTaskId(approval);
    if (dropped.length > 0 && conversation) {
      await deps.tasks.addCommentInTx(tx, companyId, conversation, { body: partialApprovalComment(chosen, dropped) }, by);
    }
    if (reassigned.length > 0 && conversation) {
      await deps.tasks.addCommentInTx(tx, companyId, conversation, { body: reassignedComment(reassigned) }, by);
    }
    try {
      await deps.orientation.onTeamApproved(companyId, tx);
    } catch (err) {
      // A proposal approved when the orientation is not at `team` (re-approved, or raised by an older flow): the team
      // is still hired; the stage is somebody else's to move.
      if (!(err instanceof ConflictError)) throw err;
      log.warn("org proposal approved outside the team stage; the orientation was left where it was", { companyId, approvalId: approval.id, message: err.message });
    }
    return hired;
  }

  return {
    /**
     * Inside `decide()`'s transaction, after the row is settled and before the requester is woken. `approved` hires the
     * team; `rejected` and `revision_requested` post the reason on the conversation. Returns the hired agent ids.
     */
    async onDecided(
      tx: Executor,
      approval: Approval,
      next: "approved" | "rejected" | "revision_requested",
      by: Actor,
      decisionNote: string,
      approvedHires?: readonly string[] | undefined,
    ): Promise<string[]> {
      if (approval.subject.kind !== "org_proposal") throw new ConflictError("Not an org proposal: its subject is not renderable as a team", { approvalId: approval.id, subject: approval.subject.kind });
      if (next === "approved") return hireTeam(tx, approval, approval.subject, by, approvedHires);
      const taskId = conversationTaskId(approval);
      if (!taskId) {
        log.warn("org proposal declined with no conversation task to tell the Chief on", { companyId: approval.companyId, approvalId: approval.id });
        return [];
      }
      await deps.tasks.addCommentInTx(tx, approval.companyId, taskId, { body: declineComment(decisionNote, next === "revision_requested" ? "revision_requested" : "rejected") }, by);
      return [];
    },

    /** The task the Chief is woken on when the proposal is approved: the approval links no task, so the wake rides her conversation. */
    wakeTaskId: conversationTaskId,
  };
}

export type OrgProposalService = ReturnType<typeof createOrgProposalService>;
