import { connectionWorkTitle, findSolution, type Task, type TaskListItem } from "@hindsightai/shared";
import { businessFunction, functionIds, oneOfEach, solution as videoSolution, team, teamIds, waitingGroup, waitingQuestion, workProduct } from "@/components/teams/test-fixtures";
import { publishedOutcome, workProductItem } from "@/components/work-products/test-fixtures";
import { ids } from "@test/fixtures";
import { boardTasks, connectionStates, isPublishedWork, markOptional, onBoard, platformOf, splitByTeam, waitingOnPerson } from "../../src/lib/team-work";

/** A task as the list read answers it. */
const listed = (item: Task): TaskListItem => ({ ...item, workProduct: null, waitsOnPerson: false, goal: null });

/** One count of what waits on the person. The rail, the team tile and the board read it. */
describe("waitingOnPerson", () => {
  const { tasks, groups } = oneOfEach();
  const queue = { groups, changeRequestedTaskIds: [] };

  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", () => {
    expect(waitingOnPerson(queue, { kind: "organization" }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.video }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.shorts }).count).toBe(2);
  });

  it("names the tasks that wait: the held one, and the one that asks a question", () => {
    const [held, asked, sentBack] = tasks;
    const waiting = waitingOnPerson(queue, { kind: "organization" }).taskIds;
    expect(waiting.has(held!.id)).toBe(true);
    expect(waiting.has(asked!.id)).toBe(true);
    expect(waiting.has(sentBack!.id)).toBe(false);
  });

  it("counts nothing for a team or a function the queue does not name", () => {
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.marketing }).count).toBe(0);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.invoices }).count).toBe(0);
    expect(waitingOnPerson(undefined, { kind: "organization" }).count).toBe(0);
  });

  it("counts a wait with no team and no function in every team, and in no function", () => {
    const orphan = waitingGroup({ teamId: null, businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, questions: [waitingQuestion()] });
    const withOrphan = { groups: [...groups, orphan], changeRequestedTaskIds: [] };
    expect(waitingOnPerson(withOrphan, { kind: "team", teamId: teamIds.video }).count).toBe(3);
    expect(waitingOnPerson(withOrphan, { kind: "team", teamId: teamIds.marketing }).count).toBe(1);
    expect(waitingOnPerson(withOrphan, { kind: "function", functionId: functionIds.shorts }).count).toBe(2);
    expect(waitingOnPerson(withOrphan, { kind: "organization" }).count).toBe(3);
  });

  it("gives the team tile the same count", () => {
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], tasks: tasks.map(listed), queue });
    expect(work?.waitingCount).toBe(2);
  });
});

/** The queue answers a request on a task. The board marks that task, and names the verb. */
describe("the tasks the queue holds", () => {
  it("marks each task a request is on, with the verb of a question and of a confirmation", () => {
    const groups = [
      waitingGroup({
        questions: [
          waitingQuestion({ id: ids2.a, kind: "questions", taskId: ids2.b }),
          waitingQuestion({ id: ids2.c, kind: "confirmation", taskId: ids2.d }),
          waitingQuestion({ id: ids2.e, kind: "approve", taskId: ids2.e }),
        ],
      }),
    ];
    const waiting = waitingOnPerson({ groups, changeRequestedTaskIds: [] }, { kind: "organization" });
    expect([...waiting.taskIds].sort()).toEqual([ids2.b, ids2.d, ids2.e].sort());
    expect(waiting.verbs.get(ids2.b)).toBe("decide");
    expect(waiting.verbs.get(ids2.d)).toBe("do");
    expect(waiting.verbs.has(ids2.e)).toBe(false);
  });
});

/** Spec 2026-11-03: Published is the work products of PRODUCES types that went out, and nothing else. */
describe("published work", () => {
  it("holds a sent-out work product of a PRODUCES type, and leaves out an open one and a closed tracked one", () => {
    expect(isPublishedWork(workProductItem({ sentOutAt: "2026-10-29T09:00:00.000Z" }))).toBe(false);
    expect(isPublishedWork(workProductItem({ outcome: publishedOutcome("2026-10-29T09:00:00.000Z") }))).toBe(true);
    expect(isPublishedWork(workProductItem())).toBe(false);
    expect(isPublishedWork(workProductItem({ closedAt: "2026-10-29T09:00:00.000Z", type: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01", key: "ticket", label: "Ticket", isDeliverable: false, deliverableMedia: null } }))).toBe(false);
  });

  /** Task 3.17: the queue names the tasks whose `approve` request the person sent back. */
  it("names the tasks the person sent back", () => {
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], tasks: [], queue: { groups: [], changeRequestedTaskIds: [ids2.a] } });
    expect([...work!.changingTaskIds]).toEqual([ids2.a]);
  });
});

const ids2 = {
  a: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01",
  b: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02",
  c: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03",
  d: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04",
  e: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a05",
};

/** The rail's "Task Board" number is the board's own heading: the open tasks of the team's functions. */
describe("boardCount", () => {
  const fn = businessFunction();

  it("counts every open task, and leaves out a done one and a cancelled one", () => {
    const tasks = [
      workProduct({ id: ids2.a, status: "in_progress" }),
      workProduct({ id: ids2.b, status: "in_review" }),
      workProduct({ id: ids2.c, status: "done", completedAt: "2026-10-29T09:00:00.000Z" }),
      workProduct({ id: ids2.d, status: "cancelled" }),
    ].map(listed);
    const [work] = splitByTeam({ teams: [team()], functions: [fn], tasks, queue: { groups: [], changeRequestedTaskIds: [] } });
    expect(work!.boardCount).toBe(2);
  });

/** Part 1: an optional setup task has no assignee. On the board it would sit with nobody to move it. */
  it("leaves an optional setup task off the board and out of the count", () => {
    const tasks = [
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a06", setupSlotKey: "search-console", setupOptional: true }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a07" }),
    ];
    const [work] = splitByTeam({ teams: [team()], functions: [fn], tasks: tasks.map(listed), queue: { groups: [], changeRequestedTaskIds: [] } });
    expect(work!.boardCount).toBe(1);
    expect(onBoard(tasks[0]!, fn)).toBe(false);
    expect(onBoard(tasks[1]!, fn)).toBe(true);
  });

  it("keeps a custom team's one-off tasks on its board even when another team's agent helps", () => {
    const purchasing = team({ id: teamIds.marketing, name: "Purchasing", slug: "purchasing", agentIds: [] });
    const unassigned = workProduct({ id: ids2.a, teamId: purchasing.id, businessFunctionId: null, assignee: null });
    const delegated = workProduct({ id: ids2.b, teamId: purchasing.id, businessFunctionId: null, assignee: { kind: "agent", id: ids.cmo } });
    const scoped = workProduct({ id: ids2.c, teamId: purchasing.id, businessFunctionId: fn.id });
    const [video, custom] = splitByTeam({ teams: [team(), purchasing], functions: [fn], tasks: [unassigned, delegated, scoped].map(listed), queue: undefined });
    expect(boardTasks(custom!.items, custom!.functions).map((item) => item.id)).toEqual([ids2.a, ids2.b]);
    expect(video!.items.map((item) => item.id)).toEqual([ids2.c]);
    expect(custom!.boardCount).toBe(2);
  });

  /** Issue #7: a task with no function shows on the board of the team whose agent holds it, and on no other. */
  it("holds a task with no function that an agent of the team holds", () => {
    const held = workProduct({ id: ids2.a, businessFunctionId: null, assignee: { kind: "agent", id: ids.cmo } });
    const elsewhere = workProduct({ id: ids2.b, businessFunctionId: null, assignee: { kind: "agent", id: ids.writer } });
    const nobody = workProduct({ id: ids2.c, businessFunctionId: null, assignee: null });
    const other = team({ id: teamIds.marketing, slug: "marketing", agentIds: [ids.writer] });
    const [video, marketing] = splitByTeam({ teams: [team(), other], functions: [fn], tasks: [held, elsewhere, nobody].map(listed), queue: { groups: [], changeRequestedTaskIds: [] } });
    expect(video!.items.map((item) => item.id)).toEqual([ids2.a]);
    expect(video!.boardCount).toBe(1);
    expect(boardTasks(video!.items, video!.functions).map((item) => item.id)).toEqual([ids2.a]);
    expect(marketing!.items.map((item) => item.id)).toEqual([ids2.b]);
    expect(marketing!.boardCount).toBe(1);
  });
});

/** Part 1: a task made before migration 0042 reads `setupOptional` false. The list of ways to do better still names it. */
describe("markOptional", () => {
  it("marks a task the list of ways to do better names, and leaves the others as they are", () => {
    const old = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a08", setupSlotKey: "search-console" });
    const other = workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a09" });
    const [marked, kept] = markOptional([old, other], new Set([old.id]));
    expect(marked!.setupOptional).toBe(true);
    expect(kept).toBe(other);
  });
});

/** The chip names the account the work goes out on. That is the first slot, and only when it is required. */
describe("platformOf", () => {
  it("names the first slot when it is required", () => {
    expect(platformOf(findSolution("order-to-cash")!, "fn", [])).toBe("HubSpot");
  });

  it("names nothing when the first slot is not required", () => {
    const social = findSolution("run-social-media")!;
    expect(social.startingWork.connections.map((slot) => slot.level)).toEqual(["recommended"]);
    expect(platformOf(social, "fn", [])).toBeNull();
  });
});

describe("connectionStates", () => {
  it("finds the connect task by its slot key, whatever its title says", () => {
    const solution = videoSolution();
    const slot = solution.startingWork.connections[0]!;
    const task = workProduct({ title: "An old title", setupSlotKey: slot.key, businessFunctionId: functionIds.shorts, status: "done", resolution: "Connected." });
    expect(connectionStates(solution, functionIds.shorts, [task])[0]).toMatchObject({ connected: true, task: { id: task.id } });
  });

  it("finds no task when no task carries the slot key, as a missing task does today", () => {
    const solution = videoSolution();
    const task = workProduct({ title: connectionWorkTitle(solution.startingWork.connections[0]!), setupSlotKey: null, businessFunctionId: functionIds.shorts });
    expect(connectionStates(solution, functionIds.shorts, [task])[0]).toMatchObject({ connected: false, task: null });
  });

  it("lists a suggested slot only when the lead raised it and a task exists", () => {
    const seo = findSolution("automate-seo-strategy")!;
    expect(connectionStates(seo, functionIds.shorts, []).map((state) => state.slot.key)).toEqual(["search-console"]);
    const raised = workProduct({ setupSlotKey: "keyword-data", businessFunctionId: functionIds.shorts });
    expect(connectionStates(seo, functionIds.shorts, [raised]).map((state) => state.slot.key)).toEqual(["search-console", "keyword-data"]);
  });
});

describe("platformOf, by the tool of the slot", () => {
  it("names the tool the person picked, else the suggested tool", () => {
    const solution = videoSolution();
    const slot = solution.startingWork.connections[0]!;
    const picked = workProduct({ setupSlotKey: slot.key, setupToolIdentity: "vimeo", businessFunctionId: functionIds.shorts });
    expect(platformOf(solution, functionIds.shorts, [picked])).toBe("Vimeo");
    const open = workProduct({ setupSlotKey: slot.key, setupToolIdentity: null, businessFunctionId: functionIds.shorts });
    expect(platformOf(solution, functionIds.shorts, [open])).toBe("YouTube");
  });
});
