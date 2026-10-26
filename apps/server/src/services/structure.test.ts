import { eq } from "drizzle-orm";
import { projects as projectRows, tasks as taskRows } from "@hindsight-os/db";
import { ObjectiveStructure, ProjectCreate, type GoalTreeNode, type KeyResult, type Task } from "@hindsight-os/shared";
import { aChiefCompanyWithAgreedOkr, createGoal, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createBlockerService } from "./blockers";

/**
 * P10c R25-R29; spec §7.2. The one read behind the objective page.
 *
 * Every test here is a sentence the Boss would read off the page and could tell was wrong. On the walk of
 * 2026-10-24 he could not answer "how will this company reach this objective" without opening the tree, then each
 * sub-objective, then each project — and the two things that had gone missing were a research project that pointed
 * at no number and five items that were waiting for him inside projects he never opened. So the order of the
 * sub-objectives, the node each project lands under, the field the pointerless projects land in, and the list of
 * what is waiting for him are each asserted separately: they are four different ways for the page to lie.
 */
describe("the objective's structure", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  /** The endpoint, parsed by the shape the web imports: a body that does not satisfy it is a page that renders `undefined`. */
  async function structureOf(companyId: string, goalId: string) {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${goalId}/structure`);
    if (res.status !== 200) throw new Error(`structure answered ${res.status}: ${await res.text()}`);
    return ObjectiveStructure.parse(await res.json());
  }

  /** The agreed board of the video company: the root objective, its two sub-objectives, and the four numbers on them. */
  async function anAgreedObjective() {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const [partnerProgramme, everyWeek] = base.tree.children as [GoalTreeNode, GoalTreeNode];
    const keyResultOf = (metric: string): KeyResult => {
      const found = base.keyResults.find((kr) => kr.metric === metric);
      if (!found) throw new Error(`the fixture tree has no key result called ${metric}`);
      return found;
    };
    return { ...base, companyId: base.company.id, objectiveId: base.tree.id, partnerProgramme, everyWeek, keyResultOf };
  }

  const aProject = (companyId: string, over: Record<string, unknown>) => ctx.services.projects.create(companyId, ProjectCreate.parse(over));

  /**
   * R26. The order the Chief wrote the board in is the order the road has to be travelled — the gate first, then
   * what gets you through it. Alphabetical order, or the order Postgres happens to return, would present the plan
   * as a list of unrelated numbers, which is what the walk's board looked like.
   */
  it("lists the sub-objectives depth first, siblings in the order they were recorded", async () => {
    const { companyId, objectiveId, partnerProgramme, everyWeek } = await anAgreedObjective();
    // A grandchild under the first sub-objective, then a third sibling under the objective: created in that order,
    // so a breadth-first answer or a creation-time sort would both put them in the wrong place.
    const under = (await createGoal(ctx, companyId, { title: "Earn the first thousand subscribers", parentGoalId: partnerProgramme.id })) as { id: string };
    const third = (await createGoal(ctx, companyId, { title: "Be found by the people searching for it", parentGoalId: objectiveId })) as { id: string };

    const structure = await structureOf(companyId, objectiveId);
    expect(structure.nodes.map((node) => node.goal.id)).toEqual([partnerProgramme.id, under.id, everyWeek.id, third.id]);

    // The same order `goals.ts` already answers with, which is the requirement's own test: the two reads cannot disagree.
    const root = await ctx.services.goals.subtree(companyId, objectiveId);
    expect(structure.nodes.map((node) => node.goal.title)).toEqual(flatten(root).slice(1).map((node) => node.title));
    expect(structure.counts.subObjectives).toBe(structure.nodes.length);
    // The objective itself is not one of its own sub-objectives: the header draws it, and a node for it would draw it twice.
    expect(structure.nodes.map((node) => node.goal.id)).not.toContain(objectiveId);
  });

  /**
   * R27. A project appears under the node it points at and nowhere else. The walk's four projects were named after
   * metrics and sat beside the board rather than under it, so "what is anybody doing about this number" had no
   * answer on screen. A project listed twice would answer it twice and double every count in the header.
   */
  it("puts a project under the node that owns the key result it names, and under no other", async () => {
    const { companyId, objectiveId, partnerProgramme, everyWeek, keyResultOf } = await anAgreedObjective();
    const subscribers = keyResultOf("Subscribers");
    // Named by the number alone: the node that owns the number is the only thing that says where this belongs.
    const onTheNumber = await aProject(companyId, { key: "SUBS", name: "Launch the channel", keyResultId: subscribers.id, deliverable: "A live channel and video one" });
    // Named by both, in agreement — which is the only pair the project service allows: it refuses a key result
    // whose goal is not the goal the project names, so a project can never point at two different nodes.
    const bothWays = await aProject(companyId, { key: "GATE", name: "Thumbnails that earn the click", goalId: partnerProgramme.id, keyResultId: subscribers.id });
    const onTheGoal = await aProject(companyId, { key: "PITCH", name: "Pitch the ten brands", goalId: everyWeek.id, deliverable: "A media kit and ten named contacts" });

    const structure = await structureOf(companyId, objectiveId);
    const idsUnder = (goalId: string) => structure.nodes.find((node) => node.goal.id === goalId)?.projects.map((project) => project.id) ?? [];
    expect(idsUnder(partnerProgramme.id)).toEqual([bothWays.id, onTheNumber.id]);
    expect(idsUnder(everyWeek.id)).toEqual([onTheGoal.id]);
    // Nowhere else: not under the other node, and not in the objective's own list either.
    expect(structure.objectiveProjects.map((project) => project.id)).not.toContain(onTheNumber.id);
    expect(appearances(structure, onTheNumber.id)).toBe(1);
    expect(appearances(structure, bothWays.id)).toBe(1);
    expect(appearances(structure, onTheGoal.id)).toBe(1);
    // A number's work belongs to the number's node and not to its neighbour, however the project was addressed.
    expect(idsUnder(everyWeek.id)).not.toContain(onTheNumber.id);
  });

  /**
   * R28. The Chief's research project points at no goal and no number, because it runs before the board exists —
   * and on the walk it was the one project that disappeared from every view. It has nowhere to live under a
   * sub-objective, so it is listed once at the top of the page and nowhere else.
   */
  it("lists a project that points at nothing in objectiveProjects, once", async () => {
    const { companyId, objectiveId, project } = await anAgreedObjective();
    const structure = await structureOf(companyId, objectiveId);
    expect(project).toMatchObject({ goalId: null, keyResultId: null });
    expect(structure.objectiveProjects.map((row) => row.id)).toContain(project.id);
    expect(appearances(structure, project.id)).toBe(1);
    // A project pointed straight at the objective is the same kind of work and has the same nowhere to live, so it
    // joins it there rather than vanishing: the objective is not one of the nodes.
    const ownWork = await aProject(companyId, { key: "MON", name: "What it takes to monetise this channel", goalId: objectiveId });
    const after = await structureOf(companyId, objectiveId);
    expect(after.objectiveProjects.map((row) => row.id)).toContain(ownWork.id);
    expect(appearances(after, ownWork.id)).toBe(1);
  });

  /**
   * R29. Five things needed the Boss on the walk and all five were filed as tasks inside projects, where he never
   * looked. The rule is the shared helper and not the raw code list, because `inactivity` is only his at the
   * critical level — a warning-level one is the watchdog talking to itself, and listing it would teach him that
   * this list is noise.
   */
  it("lists what waits for the Boss by the isNeedsYou rule, and nothing else", async () => {
    const { companyId, objectiveId, everyWeek, chief } = await anAgreedObjective();
    const project = await aProject(companyId, { key: "PITCH", name: "Pitch the ten brands", goalId: everyWeek.id });
    const asked = (await createTask(ctx, companyId, { title: "YouTube Studio access", projectId: project.id, assignee: { kind: "agent", id: chief.id } })) as Task;
    const warned = (await createTask(ctx, companyId, { title: "Size the search demand", projectId: project.id })) as Task;
    const critical = (await createTask(ctx, companyId, { title: "Lock the 20-video slate", projectId: project.id })) as Task;
    const quiet = (await createTask(ctx, companyId, { title: "Cut video two", projectId: project.id })) as Task;

    await ctx.services.blockers.block(null, { companyId, taskId: asked.id, cause: "question_pending", params: {} });
    await ctx.services.blockers.block(null, { companyId, taskId: warned.id, cause: "inactivity", params: { level: "warning" } });
    await ctx.services.blockers.block(null, { companyId, taskId: critical.id, cause: "inactivity", params: { level: "critical" } });
    await ctx.services.blockers.block(null, { companyId, taskId: quiet.id, cause: "coalesced", params: {} });
    // Three days ago, so the row says how long he has held it rather than how long the test took.
    await ctx.db.update(taskRows).set({ blockedSince: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) }).where(eq(taskRows.id, asked.id));

    const structure = await structureOf(companyId, objectiveId);
    expect(structure.openWithBoss.map((item) => item.id).sort()).toEqual([asked.id, critical.id].sort());
    expect(structure.openWithBoss.find((item) => item.id === asked.id)).toMatchObject({
      kind: "task",
      identifier: asked.identifier,
      title: "YouTube Studio access",
      agentName: chief.name,
      blockedCode: "question_pending",
      sinceDays: 3,
    });
    // Nobody holds it, so the row names nobody rather than naming the nearest agent.
    expect(structure.openWithBoss.find((item) => item.id === critical.id)?.agentName).toBeNull();
    expect(structure.counts.openWithBoss).toBe(structure.openWithBoss.length);

    // A paused project is the Boss's too: nothing moves there until he raises the budget or lets it go. No task
    // carries that wait, so it is listed as itself, with no blocked code — a project has none.
    await ctx.db.update(projectRows).set({ pauseReason: "budget" }).where(eq(projectRows.id, project.id));
    const paused = await structureOf(companyId, objectiveId);
    expect(paused.openWithBoss.find((item) => item.kind === "project")).toMatchObject({ id: project.id, identifier: "PITCH", title: "Pitch the ten brands", blockedCode: null });
  });

  /**
   * The header's "x of y on findings" split, and the two things a project row cannot draw without: who is on it,
   * and how its tasks stand. A guess counted as a fact is the one number on this page the Boss cannot check, and a
   * temp drawn as a permanent hire is a headcount he did not agree to.
   */
  it("counts only the numbers that rest on a finding, and says who is on each project and how its tasks stand", async () => {
    const { companyId, objectiveId, everyWeek, chief } = await anAgreedObjective();
    const project = await aProject(companyId, { key: "PITCH", name: "Pitch the ten brands", goalId: everyWeek.id, lead: { kind: "agent", id: chief.id } });
    const temp = (await hireAgent(ctx, companyId, { role: "general", name: "Pitch Hand", hiredForProjectId: project.id })) as { id: string };
    await createTask(ctx, companyId, { title: "Pitch brand one", projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "todo" });
    await createTask(ctx, companyId, { title: "Pitch brand two", projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "todo" });
    await createTask(ctx, companyId, { title: "Pitch brand three", projectId: project.id, status: "done" });

    const structure = await structureOf(companyId, objectiveId);
    // The fixture's four numbers: three name a finding, and "Videos published" is the Boss's own word.
    expect(structure.counts.keyResults).toBe(4);
    expect(structure.counts.keyResultsOnFindings).toBe(3);

    const row = structure.nodes.find((node) => node.goal.id === everyWeek.id)?.projects.find((candidate) => candidate.id === project.id);
    expect(row?.agents).toEqual([{ id: chief.id, name: chief.name, temporary: false }, { id: temp.id, name: "Pitch Hand", temporary: true }]);
    // Every status key, zeros included: a row that reads `project.tasksByStatus.blocked` must not get `undefined`.
    expect(row?.tasksByStatus).toMatchObject({ triage: 0, backlog: 0, todo: 2, in_progress: 0, in_review: 0, blocked: 0, done: 1, cancelled: 0 });
    expect(structure.counts.projectsByStatus).toMatchObject({ planned: 1, active: 1, completed: 0, cancelled: 0 });
  });

  /** What is moving without him, and the decision the Chief owes him for his own words. */
  it("says what is in flight and what the Chief did with the Boss's words", async () => {
    const { companyId, objectiveId, everyWeek, chief } = await anAgreedObjective();
    const project = await aProject(companyId, { key: "PITCH", name: "Pitch the ten brands", goalId: everyWeek.id });
    const moving = (await createTask(ctx, companyId, {
      title: "Lock the 20-video slate",
      projectId: project.id,
      assignee: { kind: "agent", id: chief.id },
      status: "in_progress",
      dueDate: "2026-10-30",
    })) as Task;
    await createTask(ctx, companyId, { title: "Cut video two", projectId: project.id, status: "todo" });

    const structure = await structureOf(companyId, objectiveId);
    expect(structure.inFlight).toEqual([{ taskId: moving.id, identifier: moving.identifier, title: "Lock the 20-video slate", agentName: chief.name, dueDate: "2026-10-30", blockedCode: null }]);
    expect(structure.decision).toEqual({ decision: "clarified", note: "You said a channel runners come back to; I read that as subscribers who watch more than one video." });
  });

  /**
   * Work stopped on another task is not waiting on the Boss and is not moving either.
   *
   * One company's release candidate PDF, the only task that moves "Print-ready field guides delivered" off
   * zero, sat blocked on a dependency for sixty-four minutes. A `dependency` blocker is not a needs-you code,
   * so it was absent from his list too, and the page said "Nobody is working on this objective right now".
   */
  it("shows work that stopped on another task, and keeps it behind the work that is moving", async () => {
    const { companyId, objectiveId, everyWeek, chief } = await anAgreedObjective();
    const project = await aProject(companyId, { key: "PITCH", name: "Pitch the ten brands", goalId: everyWeek.id });
    const moving = (await createTask(ctx, companyId, { title: "Lock the slate", projectId: project.id, assignee: { kind: "agent", id: chief.id }, status: "in_progress" })) as Task;
    const stopped = (await createTask(ctx, companyId, { title: "Build the release candidate PDF", projectId: project.id, status: "todo" })) as Task;
    await createBlockerService({ db: ctx.db }).block(ctx.db, { companyId, taskId: stopped.id, cause: "dependency", params: { blocker: "ACME-9" } });

    const structure = await structureOf(companyId, objectiveId);
    expect(structure.inFlight.map((item) => [item.identifier, item.blockedCode])).toEqual([
      [moving.identifier, null],
      [stopped.identifier, "dependency"],
    ]);
    // It stopped on another task, so it is not his to answer.
    expect(structure.openWithBoss).toEqual([]);
  });

  /** A goal this company does not have is not found, rather than an empty page that looks like an objective with no plan. */
  it("answers 404 for a goal the company does not have", async () => {
    const { companyId } = await anAgreedObjective();
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${UNKNOWN_ID}/structure`)).status).toBe(404);
  });
});

/** Every node of a tree, parents before children. */
function flatten(node: GoalTreeNode): GoalTreeNode[] {
  return [node, ...node.children.flatMap(flatten)];
}

/** How many times one project is drawn on the page: under a node, or in the objective's own list. */
function appearances(structure: ObjectiveStructure, projectId: string): number {
  const underNodes = structure.nodes.flatMap((node) => node.projects).filter((project) => project.id === projectId).length;
  return underNodes + structure.objectiveProjects.filter((project) => project.id === projectId).length;
}
