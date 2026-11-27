import { buildRunPrompt, type TaskWorkProduct } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("the work product of a task in the prompt", () => {
  /** Spec 2026-11-03: the prompt names the work product of the task, its stage, and what done on the task does. */
  const workProduct = (done: TaskWorkProduct["done"], more: Partial<TaskWorkProduct> = {}): TaskWorkProduct => ({
    id: "01a1-wp",
    title: "Mem0 battlecard",
    typeId: "01a1-type",
    label: "Battlecard",
    sendsOut: true,
    fields: { competitor: "Mem0", "where-we-win": "" },
    stage: "Review",
    taskStage: { key: "review", name: "Review", owner: "Analyst", description: "", skill: null },
    stages: [{ name: "Drafted", owner: "Writer" }, { name: "Review", owner: "Analyst" }, { name: "Published", owner: null }],
    done,
    resolution: null,
    ...more,
  });

  it("gives the task's work product, its type and its fields", () => {
    const built = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "sends_out" }) } });
    expect(built.prompt).toContain('- Work product: "Mem0 battlecard", a Battlecard, workProductId 01a1-wp, typeId 01a1-type. This task is one step of it.');
    expect(built.prompt).toContain('- Fields: competitor "Mem0"');
    expect(built.prompt).not.toContain("where-we-win");
  });

  it("says what done on the task does to its work product", () => {
    const said = (done: TaskWorkProduct["done"]) => buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done) } }).prompt;
    expect(said({ kind: "sends_out" })).toContain("- When this task is done: it goes out. A rule may hold the done for the person first. Then the person approves it, and their yes sends it out.");
    expect(said({ kind: "moves", to: "Review" })).toContain('- When this task is done: it moves to "Review".\n');
    expect(said({ kind: "moves", to: "Review" })).not.toContain("- Next stage:");
    expect(said({ kind: "waits", open: 2 })).toContain("- When this task is done: 2 other tasks of it are open, so it does not move. Done on the last open task moves it.");
    expect(said({ kind: "choice", owner: "Analyst", options: ["Published", "Archived"] })).toContain("- When this task is done: it does not move by itself. Analyst chooses the next stage: Published or Archived.");
    expect(said({ kind: "closes" })).toContain("- When this task is done: it closes.");
    expect(said({ kind: "out" })).toContain("- It is out. Done on this task does not move it.");
  });

  /** The agent that finishes a stage writes the task of the next stage. The server opens one only when no agent can write it. */
  const writable = { kind: "moves", to: "Published", toKey: "published", owner: "Writer", nextStages: 1, written: null } as const;
  const nextStageLine = (done: TaskWorkProduct["done"]) =>
    buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done) } })
      .prompt.split("\n")
      .find((line) => line.startsWith("- Next stage:"));

  it("says that the server opens the task of a next stage with no owner, and of 1 of 2 next stages", () => {
    expect(nextStageLine({ ...writable, owner: null })).toBe('- Next stage: "Published", key "published", no owner. The server opens its task.');
    expect(nextStageLine({ ...writable, nextStages: 2 })).toBe('- Next stage: "Published", key "published", owner Writer. The server opens its task.');
  });

  it("gives the version of the deliverable and its note, or says that nobody wrote it", () => {
    const before = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt;
    expect(before).toContain("- Deliverable: nobody has written it yet.");
    const after = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }, { deliverable: { version: 3, note: "Tightened the opening." } }) } }).prompt;
    expect(after).toContain('- Deliverable: version 3. Its note: "Tightened the opening.".');
    for (const tools of ["mcp", "http"] as const) expect(sectionNamed(buildRunPrompt({ ...base, tools, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt, "## The work product")).not.toMatch(/deliverable with|\/api\/v1\//);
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

describe("the work product section", () => {
  const wp = { id: "wp-1", title: "Vector database pricing", typeId: "type-1", label: "Article", sendsOut: true, fields: { "search-term": "vector database pricing" }, stage: "Draft", taskStage: null, stages: [{ name: "Draft", owner: "Writer" }, { name: "Review", owner: "Reviewer" }], done: { kind: "moves" as const, to: "Review", toKey: "review", owner: "Reviewer" as string | null, nextStages: 1, written: null as string | null }, resolution: null, deliverable: { version: 2, note: "Outline" } };
  const built = (workProduct: object) => buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct as never } }).prompt;
  const section = (done: Partial<typeof wp.done> = {}) => sectionNamed(built({ ...wp, done: { ...wp.done, ...done } }), "## The work product").trimEnd().split("\n");

  it("is the rows of the work product, its deliverable, what done does and the next stage", () => {
    expect(section()).toEqual([
      "## The work product",
      '- Work product: "Vector database pricing", a Article, workProductId wp-1, typeId type-1. This task is one step of it.',
      '- Fields: search-term "vector database pricing"',
      '- Deliverable: version 2. Its note: "Outline".',
      '- When this task is done: it moves to "Review".',
      '- Next stage: "Review", key "review", owner Reviewer. Its task: not written.',
    ]);
  });

  it("gives the task that an agent wrote for the next stage", () => {
    expect(section({ written: "ACME-12" }).at(-1)).toBe('- Next stage: "Review", key "review", owner Reviewer. Its task is written: ACME-12.');
  });

  it("says that the server opens the task of a next stage with no owner", () => {
    expect(section({ owner: null }).at(-1)).toBe('- Next stage: "Review", key "review", no owner. The server opens its task.');
  });

  it("prints for a step with no stage of its own, which has no stage section", () => {
    expect(built(wp)).not.toContain("## Your stage");
    expect(section()).toHaveLength(6);
  });

  it("gives the stages of a choice as a fact", () => {
    const text = sectionNamed(built({ ...wp, done: { kind: "choice", owner: "Editor", options: ["Draft", "Dropped"] } }), "## The work product");
    expect(text.trimEnd().split("\n").at(-1)).toBe("- When this task is done: it does not move by itself. Editor chooses the next stage: Draft or Dropped.");
  });

  it("holds no method", () => {
    expect(section().join("\n")).not.toMatch(/read_deliverable|write_deliverable|create_task|move_work_product|waitingOn|stop_work_product|block_task|Send it back/);
  });
});
