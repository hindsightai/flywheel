import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { newId, type Database } from "@hindsight-os/db";
import { DecompositionStarted, OkrAgreed, OkrTreeDraft, OkrTreeResult, OrgProposalRequest, OrgProposalResult, ShapeChoice, ShapeChosen, WORKSTREAMS_MAX, type Actor, type Agent, type ApprovalSubject, type KeyResult, type Task, type Workstream } from "@hindsight-os/shared";
import { requireAgentPrincipal, type AgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { listAssumptions } from "../repos/assumptions";
import { lockCompany } from "../repos/companies";
import { listSubtreeGoals } from "../repos/goals";
import { listProjects } from "../repos/projects";
import { listCommentsForTask } from "../repos/task-comments";
import { insertRelation } from "../repos/task-relations";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { GoalService } from "../services/goals";
import type { KeyResultService } from "../services/key-results";
import type { OkrTreeService } from "../services/okr-tree";
import { chiefOwnTask, PROPOSABLE_FROM, RESEARCH_TASK, secondTaskFor, type OrientationRow, type OrientationService } from "../services/orientation";
import { deriveProjectKey, type ProjectService } from "../services/projects";
import { describeSchedule, ScheduleError, validateSchedule } from "../services/routine-schedule";
import type { TaskService } from "../services/tasks";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

const tags = ["Agent (chief of staff)"];

const treeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/okr-tree",
  tags,
  summary: "draft_okr_tree: write (or rewrite) the objective tree as draft goals with key results on its leaves; the orientation moves to okr",
  request: { body: { required: true, content: { "application/json": { schema: OkrTreeDraft } } } },
  responses: {
    201: { description: "The objective tree: the root objective and the whole tree under it", content: { "application/json": { schema: OkrTreeResult } } },
    400: errorResponse("A digit in a title, a fourth level, key results on a parent, or a basis that names no row of this company"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The objective is already agreed; the board is closed to the Chief"),
  },
});

const agreeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/okr-drafts/agree",
  tags,
  summary: "mark_okr_agreed: the Boss said the draft is right; the goal becomes active and the orientation moves to team_pending",
  responses: {
    200: { description: "Agreed", content: { "application/json": { schema: OkrAgreed } } },
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("There is no draft on the board, or the orientation is not at okr"),
  },
});

const startDecompositionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/start-decomposition",
  tags,
  summary: "start_decomposition: pick the shape, open the objective's project, take the research and the second task as her own, and tell the Boss the work has started; the orientation moves to research",
  request: { body: { required: true, content: { "application/json": { schema: ShapeChoice } } } },
  responses: {
    201: { description: "The project, her two tasks, and the two sentences she said to the Boss", content: { "application/json": { schema: DecompositionStarted } } },
    400: errorResponse("No shape, or a shape with no reason"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The orientation is not at details, or the breakdown has already started"),
  },
});

const proposeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/org-proposals",
  tags,
  summary: "propose_team: put a team on the Boss's desk as an org_proposal approval; an earlier pending proposal is cancelled first",
  request: { body: { required: true, content: { "application/json": { schema: OrgProposalRequest } } } },
  responses: {
    201: { description: "The proposal, pending the Boss", content: { "application/json": { schema: OrgProposalResult } } },
    400: errorResponse("A hire owns a key result that is not on the draft goal, or the operational layer is wrong"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("An initiative's objective is not agreed yet, or a project has not finished its research"),
  },
});

/**
 * P11b D1: the Boss overruled her, so she changes the shape herself. It is a tool of its own, because a shape that
 * changed as a side effect of `propose_team` or `draft_okr_tree` would change without the Boss reading it.
 */
const shapeRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/shape",
  tags,
  summary: "set_shape: record that this company is an initiative or a project, and say why on the conversation",
  request: { body: { required: true, content: { "application/json": { schema: ShapeChoice } } } },
  responses: {
    200: { description: "The shape now recorded, the stage, and what she said", content: { "application/json": { schema: ShapeChosen } } },
    400: errorResponse("No shape, or a shape with no reason"),
    401: errorResponse("No or invalid agent key"),
    403: errorResponse("Missing claim, or the caller is not the Chief of Staff"),
    404: errorResponse("The company has no orientation"),
    409: errorResponse("The breakdown has not started, or the Boss has already approved the team"),
  },
});

export interface AgentChiefRouteDeps {
  principal: PrincipalResolver;
  trust: TrustService;
  agents: Pick<AgentService, "get">;
  orientation: Pick<OrientationService, "find" | "onAgreed" | "onProposal" | "onResearchStarted" | "setShape">;
  goals: Pick<GoalService, "get">;
  keyResults: Pick<KeyResultService, "list">;
  /** P10b: the board is a tree now, and this service is the whole of how one is written (D12). */
  okrTree: Pick<OkrTreeService, "draft">;
  approvals: Pick<ApprovalService, "createWithin" | "cancelWithin" | "list">;
  /** P10b Task 8: the handoff opens a project of her own and two tasks in it, all inside one transaction. */
  projects: Pick<ProjectService, "createWithin">;
  tasks: Pick<TaskService, "createWithin" | "addCommentInTx">;
  db: Database;
}

const DEFAULT_RATIONALE = "The team to deliver the agreed objective";

/**
 * P10b Task 8: what she says to the Boss at the handoff, in these words every time. The sentence is here rather
 * than in a model's reply because it is the one promise the product makes, and a promise reworded every run is
 * not one the Boss can hold us to.
 *
 * It used to open with "give me a few hours". The work starts in this same transaction — the project is opened
 * and she is woken for the research task — so the old line asked the Boss to go away at the one moment the
 * product has anything to show him. It names what is running instead, and the board under it moves.
 */
export const DECOMPOSITION_LINE =
  "That's your objective, Boss. Let's get started. I've opened the project and I'm on the first task now: finding out what this actually takes. Watch it below, and I'll post what I find as I find it.";

/**
 * P11b D1: her choice of shape, in one sentence, with her reason after it.
 *
 * Fixed words for the claim and her own words for the reason. The Boss has to be able to argue with it, and he can
 * only argue with a reason. He is never asked to pick the shape himself: at this point the product has done
 * nothing for him, and a question that asks him to classify his own request is a form.
 */
export const SHAPE_LINE = (choice: ShapeChoice): string =>
  choice.shape === "project"
    ? `This is a project, Boss: one job, with one thing to hand you. ${choice.because} Tell me if you want it measured instead.`
    : `This is an initiative, Boss: it runs on, and we measure it. ${choice.because} Tell me if you just want the one thing made.`;

/** The longest the Boss's own words run in a project name or a task title before they are cut. */
const OBJECTIVE_WORDS_MAX = 80;

/**
 * The objective in the Boss's words, for the project's name and the research task's title.
 *
 * The orientation has no objective text of its own yet — the tree that carries one is what this handoff goes on to
 * produce — so the best available source is what the Boss last said on the conversation: his latest message, on one
 * line, cut at a word boundary. A company whose Boss has somehow said nothing falls back to its own name, so the
 * project is still recognisable rather than named after an empty string.
 */
export function objectiveWords(companyName: string, latestBossMessage: string | null): string {
  const collapsed = (latestBossMessage ?? "").replace(/\s+/g, " ").trim();
  if (!collapsed) return `${companyName} objective`.slice(0, OBJECTIVE_WORDS_MAX);
  if (collapsed.length <= OBJECTIVE_WORDS_MAX) return collapsed;
  const cut = collapsed.slice(0, OBJECTIVE_WORDS_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > OBJECTIVE_WORDS_MAX / 2 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/**
 * P10a Task 7: the three routes behind the Chief of Staff's desk tools (`draft_okr_tree`, `mark_okr_agreed`, `propose_team`).
 * Each takes the agent door, the tool's claim, and then the one check no claim expresses: the caller is the company's
 * Chief of Staff, the agent the orientation was opened on. The claims are a cap the operator can widen; the desk is hers
 * alone. Every stage change goes through the orientation service (D2), inside the same transaction as the rows it is
 * about, so a refused transition leaves no half-written board.
 */
export function agentChiefRoutes(deps: AgentChiefRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  /** The caller as the Chief, with her orientation; 403 for any other agent, 404 for a company with no orientation. */
  async function requireChief(p: AgentPrincipal): Promise<{ chief: Agent; orientation: OrientationRow }> {
    const chief = await deps.agents.get(p.companyId, p.agentId);
    if (chief.role !== "chief_of_staff") throw new ForbiddenError(`${chief.name} is not the Chief of Staff; the desk tools are hers`, { agentId: chief.id });
    const orientation = await deps.orientation.find(p.companyId);
    if (!orientation) throw new NotFoundError("This company has no Chief of Staff orientation", { companyId: p.companyId });
    if (orientation.chiefAgentId !== chief.id) throw new ForbiddenError(`${chief.name} is not the Chief of Staff this orientation was opened on`, { agentId: chief.id });
    return { chief, orientation };
  }

  /** Every key result on the objective tree rooted at `rootId` — the leaves', since a parent carries none. */
  async function treeKeyResults(companyId: string, rootId: string): Promise<KeyResult[]> {
    const subtree = await listSubtreeGoals(deps.db, companyId, rootId);
    const perGoal = await Promise.all(subtree.map((goal) => deps.keyResults.list(companyId, goal.id)));
    return perGoal.flat();
  }

  app.openapi(treeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief } = await requireChief(p);
    const result = await deps.okrTree.draft(p.companyId, chief.id, c.req.valid("json"));
    return c.json(result, 201);
  });

  app.openapi(agreeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    await requireChief(p);
    const row = await deps.orientation.onAgreed(p.companyId);
    return c.json({ stage: row.stage }, 200);
  });


  /**
   * P10b Task 8: the handoff. The breakdown is her own work, so it is a project and tasks like anything else the
   * company does — one transaction: the project under the company lock (so the derived key cannot collide with a
   * project somebody else is opening), the research task with its `assigned` wake, the drafting task behind it with
   * none (a `blocks` relation frees it with `dependency_cleared` when the research closes), the stage, and her
   * sentence to the Boss. A refused transition takes the whole lot with it.
   *
   * P11b D1: she also picks the shape here, which is the one moment she has heard the Boss out and done no work
   * yet. The shape chooses her second task and the project's deliverable, and she says the choice on the
   * conversation so the Boss can argue with it.
   */
  app.openapi(startDecompositionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief, orientation } = await requireChief(p);
    // Read the choice and build her sentence before the transaction, so the comment and the 201 say the same words.
    const choice = c.req.valid("json");
    const shapeLine = SHAPE_LINE(choice);
    // Said in her words before anything is written; the transition inside the transaction is the race guard.
    // The project is checked first because it is the sharper answer to the common mistake: calling it twice. By
    // then the stage has moved on, and "the breakdown starts from details" would tell her to go back rather than
    // that the thing she asked for already exists.
    if (orientation.objectiveProjectId) throw new ConflictError("The breakdown has already started; the objective has a project", { stage: orientation.stage, projectId: orientation.objectiveProjectId });
    if (orientation.stage !== "details") throw new ConflictError(`The orientation is at ${orientation.stage}; the breakdown starts from details`, { stage: orientation.stage });
    const actor: Actor = { kind: "agent", id: chief.id };

    const { project, tasks } = await deps.db.transaction(async (tx) => {
      const company = await lockCompany(tx, p.companyId);
      if (!company) throw new NotFoundError("Company not found", { companyId: p.companyId });
      // His **first** message, not his latest: the first thing the Boss says on this conversation is his objective,
      // and everything after it is the discovery he answered. Naming the project from the latest message called it
      // after "Starting from scratch, nothing exists yet" in the first walk — his answer, not the thing he wants.
      const said = (await listCommentsForTask(tx, p.companyId, orientation.conversationTaskId)).filter((comment) => comment.authorKind === "user");
      const objective = objectiveWords(company.name, said[0]?.body ?? null);
      const taken = new Set((await listProjects(tx, p.companyId)).map((row) => row.key));
      // The key comes from the company's name, not from the project's. The project is named after what the Boss
      // said, which is a sentence rather than a name: "I want competitive battlecards and competitive analysis
      // for Hindsight Agent Memory" gave `IWCBCA`, and every task under it read `IWCBCA-4`. The company's name is
      // the one name somebody chose, and Paperclip keys the whole organization off exactly that.
      const opened = await deps.projects.createWithin(tx, p.companyId, {
        key: deriveProjectKey(company.name, taken, company.taskKey),
        name: objective,
        summary: "",
        // The work starts now: she is woken for the research task in the same breath.
        status: "active",
        // The objective this project is about does not exist yet — `draft_okr_tree` writes it next — so there is no
        // goal to name here, and `draftWithin` does not come back to set one.
        goalId: null,
        keyResultId: null,
        lead: actor,
        // P10c R11: this project has an end like any other — it is finished when the Boss has agreed a board.
        parentProjectId: null,
        // P11b D2: a project's breakdown ends in an approved plan; an initiative's ends in an agreed board.
        deliverable: choice.shape === "project" ? "A plan the Boss has approved" : "An objective tree the Boss has agreed",
        deliverableArtifactId: null,
        startDate: null,
        targetDate: null,
        // D5: nothing outside fixes the day. This project is finished when the Boss has agreed a board.
        scheduleKind: "asap",
      });
      const research = await deps.tasks.createWithin(tx, p.companyId, chiefOwnTask(chief.id, opened.id, RESEARCH_TASK(objective)), actor);
      // Silent on purpose: without it the second task's `assigned` wake would put her on the drafting before she has
      // a single fact, and two wakes at the handoff is two runs where the product promised one.
      const second = await deps.tasks.createWithin(tx, p.companyId, chiefOwnTask(chief.id, opened.id, secondTaskFor(choice.shape)), actor, { silentAssign: true });
      await insertRelation(tx, { id: newId(), companyId: p.companyId, taskId: research.id, relatedTaskId: second.id, kind: "blocks" });
      await deps.orientation.onResearchStarted(p.companyId, opened.id, choice, tx);
      // Her shape first, then the sentence the product always says. Two comments, because the second is a fixed
      // promise and a sentence reworded every run is not one the Boss can hold us to. Both are her own on her own
      // conversation, so the self-comment rule means neither wakes anybody.
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: shapeLine }, actor);
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: DECOMPOSITION_LINE }, actor);
      return { project: opened, tasks: [research, second] satisfies Task[] };
    });
    return c.json({ project, tasks, line: DECOMPOSITION_LINE, shapeLine }, 201);
  });

  /**
   * P11b D1: the Boss overrules her. The stored shape and the sentence she says land in one transaction, because a
   * changed shape nobody told the Boss about is a company that quietly stopped being what he read it was.
   */
  app.openapi(shapeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["objectives:write"]);
    const { chief, orientation } = await requireChief(p);
    const choice = c.req.valid("json");
    const line = SHAPE_LINE(choice);
    const actor: Actor = { kind: "agent", id: chief.id };
    const row = await deps.db.transaction(async (tx) => {
      const changed = await deps.orientation.setShape(p.companyId, choice, tx);
      await deps.tasks.addCommentInTx(tx, p.companyId, orientation.conversationTaskId, { body: line }, actor);
      return changed;
    });
    return c.json({ shape: choice.shape, stage: row.stage, line }, 200);
  });

  app.openapi(proposeRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["org:propose"]);
    const { chief, orientation } = await requireChief(p);
    const body = c.req.valid("json");
    const shape = orientation.shape ?? "initiative";
    // Checked before anything is written, in the Chief's words; the transition inside the transaction is the race guard.
    if (!PROPOSABLE_FROM(shape).includes(orientation.stage)) {
      throw new ConflictError(
        shape === "project"
          ? `The orientation is at ${orientation.stage}; the plan goes on the desk once you have found out what this takes`
          : "The Boss has not agreed the objective yet",
        { stage: orientation.stage, shape },
      );
    }

    const fields: { path: string; message: string }[] = [];
    if (shape === "project") {
      // D2: the deliverable is the whole point of a project, and the objective cannot be borrowed from a goal
      // that does not exist.
      if (!body.deliverable) fields.push({ path: "deliverable", message: "A project's plan names the one thing it hands over" });
      if (!body.objective) fields.push({ path: "objective", message: "A project has no agreed objective to take a title from; give one" });
    } else {
      if (body.deliverable) fields.push({ path: "deliverable", message: "An initiative's key results are how we will know; a deliverable belongs to a project" });
      if (!orientation.draftGoalId) throw new ConflictError("The orientation has no agreed objective to propose a team for", { stage: orientation.stage });
    }
    const goal = shape === "project" ? null : await deps.goals.get(p.companyId, orientation.draftGoalId!);
    // P10b: a hire owns a number, and the numbers are on the tree's leaves rather than on the root objective, so the
    // key results of the whole agreed tree are what a proposal may name — not the root's own (it has none).
    // D2: a project has no tree, so no hire may name a number.
    const tree: KeyResult[] = shape === "project" ? [] : await treeKeyResults(p.companyId, orientation.draftGoalId!);
    const keyResultIds = new Set(tree.map((kr) => kr.id));
    // One owner who can move it: a number owned twice has nobody answering for it, and approval would open two
    // projects against the one key result. The doctrine says one, so the proposal is where that is held.
    const claimed = new Set<string>();
    // The Boss approves this proposal hire by hire, and a ticked hire is named rather than numbered: two hires
    // with one name would make a tick ambiguous, and hiring both is not what he asked for. Two agents in one
    // company sharing a name is unreadable on every page besides.
    const named = new Set<string>();
    for (const [index, hire] of body.hires.entries()) {
      if (named.has(hire.name)) fields.push({ path: `hires.${index}.name`, message: "Another hire on this proposal already has that name" });
      named.add(hire.name);
      const path = `hires.${index}.ownsKeyResultId`;
      if (!hire.ownsKeyResultId) continue;
      if (shape === "project") fields.push({ path, message: "A project has no key results; nobody owns one" });
      else if (!keyResultIds.has(hire.ownsKeyResultId)) fields.push({ path, message: "Not a key result of the agreed objective" });
      else if (claimed.has(hire.ownsKeyResultId)) fields.push({ path, message: "Another hire on this proposal already owns that key result" });
      else claimed.add(hire.ownsKeyResultId);
    }
    /*
     * P11c D3: the operational layer. Nothing tied a number to the work that moves it, so a board of four numbers
     * sat over a company with no stated way of reaching any of them. These checks are the tie, held here because
     * every one of them reads the shape or a row.
     */
    const streams = body.workstreams ?? [];
    if (streams.length === 0) fields.push({ path: "workstreams", message: "A plan says how the work gets done; give one piece of work per number, plus the reading of it" });
    /*
     * The ceiling on what one click starts. Every workstream opens a project and a wake, so a four-number tree with
     * two pieces of work each is eight projects and eight runs at once on a live company, with no way back. P10c
     * already found four projects unreadable. One per number plus the reading, with one spare, is six.
     *
     * A project shape has no numbers, so the formula would give it two, and a tactical job of three or four steps
     * is a real plan. It keeps the plain eight.
     */
    const ceiling = shape === "project" ? WORKSTREAMS_MAX : Math.min(WORKSTREAMS_MAX, tree.length + 2);
    if (streams.length > ceiling) fields.push({ path: "workstreams", message: `A plan the Boss approves in one click holds at most ${ceiling} pieces of work; this one has ${streams.length}` });
    const perNumber = new Map<string, number>();
    const hireNames = new Set(body.hires.map((hire) => hire.name));
    // Read once. A workstream may name a guess it tests, and a settled guess needs no test.
    const openGuesses = new Map((await listAssumptions(deps.db, p.companyId)).filter((row) => row.status === "open").map((row) => [row.id, row.statement]));
    const covered = new Set<string>();
    const filled: Workstream[] = [];
    for (const [index, stream] of streams.entries()) {
      const at = (field: string) => `workstreams.${index}.${field}`;
      if (stream.ownerName && !hireNames.has(stream.ownerName)) fields.push({ path: at("ownerName"), message: "No hire on this proposal has that name" });
      if (stream.testsAssumptionId && !openGuesses.has(stream.testsAssumptionId)) fields.push({ path: at("testsAssumptionId"), message: "Not an open guess of this company" });
      let describes: string | null = null;
      if (stream.kind === "routine") {
        if (!stream.cadence) fields.push({ path: at("cadence"), message: "Work that repeats says how often; a routine with no cadence never runs" });
        if (stream.byDate) fields.push({ path: at("byDate"), message: "Work that repeats does not end on a day" });
        if (stream.cadence) {
          try {
            validateSchedule(stream.cadence);
            describes = describeSchedule(stream.cadence);
          } catch (err) {
            // Refused here rather than at approval: a cadence that cannot fire would roll the whole decision back
            // after the Boss has clicked.
            fields.push({ path: at("cadence"), message: err instanceof ScheduleError ? err.message : "This cadence cannot run" });
          }
        }
      } else if (stream.cadence) {
        fields.push({ path: at("cadence"), message: "Bounded work has no cadence; make it repeat or drop the cadence" });
      }
      if (shape === "project") {
        if (stream.movesKeyResultId) fields.push({ path: at("movesKeyResultId"), message: "A project has no key results; nothing here moves a number" });
      } else if (!stream.movesKeyResultId) {
        fields.push({ path: at("movesKeyResultId"), message: "Every piece of work on an initiative's plan moves one number" });
      } else if (!keyResultIds.has(stream.movesKeyResultId)) {
        fields.push({ path: at("movesKeyResultId"), message: "Not a key result of the agreed objective" });
      } else {
        covered.add(stream.movesKeyResultId);
        // Two is the work and the reading of it. A third project on one number is a folder with a metric for a name.
        const already = (perNumber.get(stream.movesKeyResultId) ?? 0) + 1;
        perNumber.set(stream.movesKeyResultId, already);
        if (already === 3) {
          const metric = tree.find((kr) => kr.id === stream.movesKeyResultId)?.metric ?? stream.movesKeyResultId;
          fields.push({ path: at("movesKeyResultId"), message: `${metric} already has two pieces of work; that is the work and the reading of it` });
        }
      }
      filled.push({ ...stream, cadenceDescribes: describes, testsAssumption: stream.testsAssumptionId ? (openGuesses.get(stream.testsAssumptionId) ?? null) : null });
    }
    if (shape !== "project" && streams.length > 0) {
      // Every number a hire answers for has stated work behind it. The battlecard company passed the old gate with
      // "pages per battlecard, at most 1", and that number read green at zero with no battlecard made.
      for (const [index, hire] of body.hires.entries()) {
        if (!hire.ownsKeyResultId || covered.has(hire.ownsKeyResultId)) continue;
        const metric = tree.find((kr) => kr.id === hire.ownsKeyResultId)?.metric ?? hire.ownsKeyResultId;
        fields.push({ path: `hires.${index}.ownsKeyResultId`, message: `No piece of work moves ${metric}; a number with no work behind it is a wish` });
      }
      // Projects move a number and routines keep it moving. A plan with nothing repeating has nobody reading it again.
      if (!streams.some((stream) => stream.kind === "routine")) {
        fields.push({ path: "workstreams", message: "Nothing on this plan repeats; one piece of work has to keep the numbers being read" });
      }
    }
    if (fields.length > 0) throw new ValidationError("Request validation failed", { fields });

    const requestedBy: Actor = { kind: "agent", id: chief.id };
    // The numbers are read off the agreed tree here, not taken from the Chief: the plan then says what the board
    // says, and she cannot describe a number nobody has. Her words are the objective, the missions and `notDoing`.
    const keyResults = tree.map((kr) => ({ id: kr.id, metric: kr.metric, current: kr.current, target: kr.target, unit: kr.unit, direction: kr.direction, dueDate: kr.dueDate }));
    const subject: ApprovalSubject = {
      kind: "org_proposal",
      shape,
      objective: body.objective ?? goal!.title,
      budgetCents: body.budgetCents,
      templateKey: body.templateKey,
      hires: body.hires,
      keyResults,
      // D2: a project has no board, so it says what it hands over and how she gets there instead.
      deliverable: body.deliverable ?? null,
      // The cadence in words and the guess in words are the server's, like the key results: the plan then says what
      // the rows say, and the page never has to show an identifier.
      workstreams: filled,
      notDoing: body.notDoing,
    };
    const approval = await deps.db.transaction(async (tx) => {
      // The lock makes "one proposal on the desk" true under two calls at once: the second waits, then sees the first.
      if (!(await lockCompany(tx, p.companyId))) throw new NotFoundError("Company not found", { companyId: p.companyId });
      // One proposal on the desk at a time: whatever the Chief put there before and the Boss has not decided is withdrawn.
      // A proposal sent back for revision is still decidable, so it is withdrawn too; otherwise an old one could hire a second team.
      const open = (await deps.approvals.list(p.companyId, "all")).items.filter((a) => a.kind === "org_proposal" && (a.status === "pending" || a.status === "revision_requested") && a.requestedBy?.kind === "agent" && a.requestedBy.id === chief.id);
      for (const earlier of open) await deps.approvals.cancelWithin(tx, p.companyId, earlier.id, requestedBy);
      // D10: not linked to the conversation task, so the Boss's thread never shows an "approval pending" sentence on her own conversation.
      const created = await deps.approvals.createWithin(
        tx,
        p.companyId,
        { kind: "org_proposal", title: "Team proposal", rationale: body.rationale ?? DEFAULT_RATIONALE, payload: { goalId: goal?.id ?? null, conversationTaskId: orientation.conversationTaskId }, subject, taskIds: [] },
        requestedBy,
      );
      await deps.orientation.onProposal(p.companyId, created.id, tx);
      return created;
    });
    return c.json({ approval }, 201);
  });

  return app;
}
