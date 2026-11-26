import { buildRunPrompt, type TaskWorkProduct } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("the working rules a run is given", () => {
  /** Spec 2026-11-03: the prompt names the work product of the task, its stage, and what done on the task does. */
  const workProduct = (done: TaskWorkProduct["done"], more: Partial<TaskWorkProduct> = {}): TaskWorkProduct => ({
    id: "01a1-wp",
    title: "Mem0 battlecard",
    typeId: "01a1-type",
    label: "Battlecard",
    sendsOut: true,
    fields: { competitor: "Mem0", "where-we-win": "" },
    stage: "Review",
    servedStage: "Review",
    stages: [{ name: "Drafted", owner: "Writer" }, { name: "Review", owner: "Analyst" }, { name: "Published", owner: null }],
    done,
    resolution: null,
    ...more,
  });

  it("names the task's work product, its type, its fields and its stages", () => {
    const built = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "sends_out" }) } });
    expect(built.prompt).toContain('- Work product: "Mem0 battlecard", a Battlecard, workProductId 01a1-wp, typeId 01a1-type. This task is one step of it.');
    expect(built.prompt).toContain('- Fields: competitor "Mem0"');
    expect(built.prompt).not.toContain("where-we-win");
    expect(built.prompt).toContain('- Stage now: "Review"\n');
    expect(built.prompt).toContain("- Its stages: Drafted (Writer) → Review (Analyst) → Published");
    expect(built.prompt).toContain("- To send it back, move it with move_work_product to an earlier stage. Give a note that says what must change. The owner of that stage gets a new task. Send it back first, then mark this task done.");
    expect(built.prompt).toContain("- When you own neither, write on this task why the work must not go on. Then call block_task with one sentence. The lead of your business function gets the task.");
    expect(built.prompt).toContain("- When a party outside the organization holds the work, give waitingOn on update_task with the name of the party. Do not block the task.");
  });

  it("says what done on the task does to its work product", () => {
    const said = (done: TaskWorkProduct["done"]) => buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done) } }).prompt;
    expect(said({ kind: "sends_out" })).toContain("- When this task is done: it goes out. A rule may hold the done for the person first. Then the person approves it, and their yes sends it out.");
    expect(said({ kind: "moves", to: "Review" })).toContain('- When this task is done: it moves to "Review". That stage opens a task for its owner.');
    expect(said({ kind: "waits", open: 2 })).toContain("- When this task is done: 2 other tasks of it are open, so it does not move. Done on the last open task moves it.");
    expect(said({ kind: "choice", owner: "Analyst", options: ["Published", "Archived"] })).toContain("- When this task is done: it does not move by itself. Analyst chooses the next stage with move_work_product: Published or Archived.");
    expect(said({ kind: "closes" })).toContain("- When this task is done: it closes.");
    const out = said({ kind: "out" });
    expect(out).toContain("- It is out. Done on this task does not move it.");
    expect(out).not.toContain("To send it back");
  });

  /** Part E: the agent that finishes a stage writes the next stage's task. The server opens one only when no agent writes it. */
  const writable = { kind: "moves", to: "Published", toKey: "published", owner: "Writer", advancedByServer: false, nextStages: 1, written: null } as const;

  const doneLine = (done: TaskWorkProduct["done"], canCreateTasks: boolean) =>
    buildRunPrompt({ ...base, canCreateTasks, task: { ...base.task, workProduct: workProduct(done) } })
      .prompt.split("\n")
      .find((line) => line.startsWith("- When this task is done:"));

  it("tells the agent to write the next stage's task", () => {
    expect(doneLine(writable, true)).toBe(
      '- When this task is done: it moves to "Published". Before you mark it done, write the task of "Published" with create_task: workProductId 01a1-wp, stageKey "published". Write numbered steps for Writer. Say what to do, what to read, which skills to use, and what done means. If you write none, the server opens a task with the stage\'s description only.',
    );
  });

  it("names the written task when it exists", () => {
    expect(doneLine({ ...writable, written: "MYORGA-685" }, true)).toBe('- When this task is done: it moves to "Published". Its task is written: MYORGA-685.');
  });

  it("keeps today's line for a stage the server advances, a stage with no owner, two next stages, and an agent without create_task", () => {
    const today = '- When this task is done: it moves to "Published". That stage opens a task for its owner.';
    expect(doneLine({ ...writable, advancedByServer: true }, true)).toBe(today);
    expect(doneLine({ ...writable, owner: null }, true)).toBe(today);
    expect(doneLine({ ...writable, nextStages: 2 }, true)).toBe(today);
    expect(doneLine(writable, false)).toBe(today);
    expect(doneLine({ ...writable, written: "MYORGA-685" }, false)).toBe(today);
  });

  it("names the stage the task was opened in when the work product has moved since", () => {
    const built = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "waits", open: 1 }, { stage: "Drafted", servedStage: "Review" }) } });
    expect(built.prompt).toContain('- Stage now: "Drafted". This task was opened in "Review".');
  });

  it("tells the agent the deliverable lives in the work product's document, to read it first and write a new version", () => {
    const before = buildRunPrompt({ ...base, tools: "mcp", task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt;
    expect(before).toContain("- Deliverable: the work product's own document holds it. Nobody has written the deliverable yet.");
    expect(before).toContain("- Read the deliverable with read_deliverable before you start. Start from its current version.");
    expect(before).toContain("- Write your stage's result into the deliverable with write_deliverable, as a new version. Send the whole text and a one-line note of what changed. Do not put the result in a task document.");
    const after = buildRunPrompt({ ...base, tools: "mcp", task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }, { deliverable: { version: 3, note: "Tightened the opening." } }) } }).prompt;
    expect(after).toContain('The deliverable is at version 3. Its note: "Tightened the opening."');
    const http = buildRunPrompt({ ...base, tools: "http", task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt;
    expect(http).toContain("PUT /api/v1/agents/me/deliverable");
    expect(http).not.toContain("write_deliverable");
  });

  it("names no work product on a task with none", () => {
    expect(buildRunPrompt(base).prompt).not.toContain("- Work product:");
  });

  /** The tools that worked a case are gone. No prompt names them or the word. */
  it("never says case, work item or read_case_context", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", completedBy: "publish", fields: [{ name: "competitor", required: true }] }];
    const task = { ...base.task, workProduct: workProduct({ kind: "out" }, { stage: null, resolution: "Sent." }) };
    const built = buildRunPrompt({ ...base, task, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables }, wakePayload: { sentBack: { taskId: "t1", identifier: "ACME-7", note: "" } } });
    expect(built.prompt).not.toMatch(/\bcases?\b|work item|read_case_context|_case\b/i);
  });
});
