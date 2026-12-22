import type { StageInFull } from "../../../src/repos/stage-definitions";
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

  it("distinguishes owner delivery from a stage that sounds like publication", () => {
    for (const done of [{ kind: "moves", to: "Published" }, { kind: "sends_out" }] as const) {
      const material = workProduct(done, { ownerHandoff: true, title: "Customer report", label: "Report" });
      const { prompt } = buildRunPrompt({ ...base, task: { ...base.task, workProduct: material } });
      expect(prompt).toContain("The boss delivers the approved version");
      expect(prompt).not.toContain("the yes sends it out");
      if (done.kind === "moves") expect(prompt).toContain('it moves to "Published"');
    }
  });

  it("closes the preparation task only for the current owner-approved handoff", () => {
    const prompt = (ownerHandoff: boolean, version: number, done: TaskWorkProduct["done"]) =>
      buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done, {
        ownerHandoff, approved: { version, on: "2026-12-21" },
        deliverable: { version: 3, writer: "Editor", writtenOn: "2026-12-20", note: null },
      }) } }).prompt;
    const ready = prompt(true, 3, { kind: "sends_out" });
    expect(ready).toContain("The boss already approved this version");
    expect(ready).toContain("Mark the preparation task done");
    expect(ready).not.toContain("next task is to hand");
    for (const other of [prompt(false, 3, { kind: "sends_out" }), prompt(true, 2, { kind: "sends_out" }), prompt(true, 3, { kind: "moves", to: "Check" })]) {
      expect(other).not.toContain("Mark the preparation task done");
    }
  });

  it("says what done on the task does to its work product", () => {
    const said = (done: TaskWorkProduct["done"]) => buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done) } }).prompt;
    expect(said({ kind: "sends_out" })).toContain("- When this task is done: it goes out. A rule may hold the done for the boss first. Then the boss approves it, and the yes sends it out.");
    expect(said({ kind: "moves", to: "Review" })).toContain('- When this task is done: it moves to "Review".\n');
    expect(said({ kind: "moves", to: "Review" })).not.toContain("- Next stage:");
    expect(said({ kind: "waits", open: 2 })).toContain("- When this task is done: 2 other tasks of it are open, so it does not move. Done on the last open task moves it.");
    expect(said({ kind: "choice", owner: "Analyst", options: ["Published", "Archived"] })).toContain("- When this task is done: it does not move by itself. Analyst chooses the next stage: Published or Archived.");
    expect(said({ kind: "closes" })).toContain("- When this task is done: it closes.");
    expect(said({ kind: "out" })).toContain("- It is out. Done on this task does not move it.");
  });

  /** The agent that finishes a stage writes the task of the next stage. The line says nothing on a task that `create_task` refuses. */
  const writable = { kind: "moves", to: "Published", toKey: "published", owner: "Writer", nextStages: 1, written: null } as const;
  const nextStageLine = (done: TaskWorkProduct["done"]) =>
    buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct(done) } })
      .prompt.split("\n")
      .find((line) => line.startsWith("- Next stage:"));

  it("says nothing on the task of a next stage with no owner, and of 1 of 2 next stages", () => {
    expect(nextStageLine({ ...writable, owner: null })).toBe('- Next stage: "Published", key "published", no owner.');
    expect(nextStageLine({ ...writable, nextStages: 2 })).toBe('- Next stage: "Published", key "published", owner Writer.');
  });

  it("gives the version of the deliverable and its note, or says that nobody wrote it", () => {
    const before = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt;
    expect(before).toContain("- Deliverable: nobody has written it yet.");
    const after = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }, { deliverable: { version: 3, note: "Tightened the opening.", writer: "Writer", writtenOn: "2026-11-23" } }) } }).prompt;
    expect(after).toContain('- Deliverable: version 3, written by Writer on 2026-11-23. Its note: "Tightened the opening.".');
    const byNobody = buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }, { deliverable: { version: 3, note: null, writer: null, writtenOn: "2026-11-23" } }) } }).prompt;
    expect(byNobody).toContain("- Deliverable: version 3, written on 2026-11-23.");
    for (const tools of ["mcp", "http"] as const) expect(sectionNamed(buildRunPrompt({ ...base, tools, task: { ...base.task, workProduct: workProduct({ kind: "moves", to: "Review" }) } }).prompt, "## The work product")).not.toMatch(/deliverable with|\/api\/v1\//);
  });

  it("names no work product on a task with none", () => {
    expect(buildRunPrompt(base).prompt).not.toContain("- Work product:");
  });

  /** The tools that worked a case are gone. No prompt names them or the word. */
  it("never says case, work item or read_case_context", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", fields: [{ name: "competitor", required: true }] }];
    const task = { ...base.task, workProduct: workProduct({ kind: "out" }, { stage: null, resolution: "Sent." }) };
    const built = buildRunPrompt({ ...base, task, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables }, wakePayload: { sentBack: { taskId: "t1", identifier: "ACME-7", note: "" } } });
    expect(built.prompt).not.toMatch(/\bcases?\b|work item|read_case_context|_case\b/i);
  });
});

describe("the work product section", () => {
  const wp = { id: "wp-1", title: "Vector database pricing", typeId: "type-1", label: "Article", sendsOut: true, fields: { "search-term": "vector database pricing" }, stage: "Draft", taskStage: null, stages: [{ name: "Draft", owner: "Writer" }, { name: "Review", owner: "Reviewer" }], done: { kind: "moves" as const, to: "Review", toKey: "review", owner: "Reviewer" as string | null, nextStages: 1, written: null as string | null, stage: null as StageInFull | null }, resolution: null, deliverable: { version: 2, note: "Outline", writer: "Writer", writtenOn: "2026-11-20" } };
  const built = (workProduct: object) => buildRunPrompt({ ...base, task: { ...base.task, workProduct: workProduct as never } }).prompt;
  const section = (done: Partial<typeof wp.done> = {}, more: object = {}) => sectionNamed(built({ ...wp, ...more, done: { ...wp.done, ...done } }), "## The work product").trimEnd().split("\n");

  it("is the rows of the work product, its deliverable, what done does and the next stage", () => {
    expect(section()).toEqual([
      "## The work product",
      '- Work product: "Vector database pricing", a Article, workProductId wp-1, typeId type-1. This task is one step of it.',
      '- Fields: search-term "vector database pricing"',
      '- Deliverable: version 2, written by Writer on 2026-11-20. Its note: "Outline".',
      '- When this task is done: it moves to "Review".',
      '- Next stage: "Review", key "review", owner Reviewer. Its task: not written.',
    ]);
  });

  it("gives the writer and the day of the version, the approved version, and each note of a move", () => {
    const text = sectionNamed(built({ ...wp, deliverable: { version: 12, note: "Prices fixed", writer: "Writer", writtenOn: "2026-11-23" }, approved: { version: 11, on: "2026-11-23" }, moves: [{ kind: "sent_back", on: "2026-11-23", by: "Reviewer", from: "Review", to: "Draft", note: "The prices\nare wrong." }, { kind: "moved", on: "2026-11-24", by: null, from: "Draft", to: "Review", note: "Prices fixed." }] }), "## The work product").trimEnd().split("\n");
    expect(text.slice(3, 7)).toEqual([
      '- Deliverable: version 12, written by Writer on 2026-11-23. Its note: "Prices fixed".',
      "- Approved by the boss: version 11, on 2026-11-23.",
      '- Sent back on 2026-11-23 by Reviewer, from Review to Draft: "The prices are wrong."',
      '- Moved on 2026-11-24, from Draft to Review: "Prices fixed."',
    ]);
  });

  it("prints no approval line and no move line when the rows do not exist", () => {
    expect(section().join("\n")).not.toMatch(/Approved by the boss|Sent back on|Moved on/);
  });

  it("gives the task that an agent wrote for the next stage", () => {
    expect(section({ written: "ACME-12" }).at(-1)).toBe('- Next stage: "Review", key "review", owner Reviewer. Its task is written: ACME-12.');
  });

  it("gives a next stage with no owner as a fact", () => {
    expect(section({ owner: null }).at(-1)).toBe('- Next stage: "Review", key "review", no owner.');
  });

  it("prints for a step with no stage of its own, which has no stage section", () => {
    expect(built(wp)).not.toContain("## Your stage");
    expect(section()).toHaveLength(6);
  });

  it("gives the stages of a choice as a fact", () => {
    const text = sectionNamed(built({ ...wp, done: { kind: "choice", owner: "Editor", options: ["Draft", "Dropped"] } }), "## The work product");
    expect(text.trimEnd().split("\n").at(-1)).toBe("- When this task is done: it does not move by itself. Editor chooses the next stage: Draft or Dropped.");
  });

  /** The agent that ends a stage writes the task of the next stage. The requirement of that stage is in these lines. */
  const stage = (key: string, name: string, owner: string | null, more: Partial<StageInFull> = {}): StageInFull => ({ key, name, position: 0, isLast: false, owner: owner ? { id: `agent-${key}`, name: owner } : null, description: "", skill: null, nextStageKeys: [], goesBackTo: null, rules: [], ...more });
  const review = stage("review", "Review", "Reviewer", {
    description: "Each number in the page has a source.",
    skill: { slug: "checking-a-page", name: "Checking a page", description: "Open this when you check a page before it goes out.", version: 3 },
    rules: [{ text: "Each page has 1 table.", roleKey: null, checkQuestion: "Does the page have 1 table?" }, { text: "No page gives a price.", roleKey: "reviewer", checkQuestion: null }],
  });
  const inFull = ['- Description of "Review": Each number in the page has a source.', '- Skill of "Review": checking-a-page. Open this when you check a page before it goes out.', '- Rule of "Review": Each page has 1 table. Check: Does the page have 1 table?', '- Rule of "Review": No page gives a price.'];

  it("gives the description, the skill and each rule of the next stage, while its task is not written", () => {
    expect(section({ stage: review }).slice(-5)).toEqual(['- Next stage: "Review", key "review", owner Reviewer. Its task: not written.', ...inFull]);
  });

  it("gives no part of a next stage whose task is written, and no next stage on a task of the last stage", () => {
    expect(section({ written: "ACME-12", stage: null }).at(-1)).toBe('- Next stage: "Review", key "review", owner Reviewer. Its task is written: ACME-12.');
    for (const done of [{ kind: "closes" }, { kind: "sends_out" }] as const) expect(sectionNamed(built({ ...wp, done }), "## The work product")).not.toMatch(/Next stage|Description of|Skill of|Rule of/);
  });

  it("prints no line and no label for a part that the next stage does not have", () => {
    expect(section({ stage: stage("review", "Review", "Reviewer") })).toEqual(section());
    expect(section({ stage: stage("review", "Review", "Reviewer", { skill: { slug: "checking-a-page", name: "Checking a page", description: "", version: 1 }, rules: [{ text: " ", roleKey: null, checkQuestion: null }] }) }).slice(-2)).toEqual(['- Next stage: "Review", key "review", owner Reviewer. Its task: not written.', '- Skill of "Review": checking-a-page.']);
  });

  it("gives the slug only, for a skill whose description is in the Skills section", () => {
    const held = { slug: "checking-a-page", description: review.skill!.description, body: "The method." };
    const text = sectionNamed(buildRunPrompt({ ...base, skills: [held], task: { ...base.task, workProduct: { ...wp, done: { ...wp.done, stage: review } } } }).prompt, "## The work product");
    expect(text).toContain('- Skill of "Review": checking-a-page.\n');
  });

  it("gives each stage of a choice in full", () => {
    const text = sectionNamed(built({ ...wp, done: { kind: "choice", owner: "Editor", options: ["Review", "Dropped"], stages: [review, stage("dropped", "Dropped", null, { description: "Nobody works on the page." })] } }), "## The work product").trimEnd().split("\n");
    expect(text.slice(-7)).toEqual(['- Next stage: "Review", key "review", owner Reviewer.', ...inFull, '- Next stage: "Dropped", key "dropped", no owner.', '- Description of "Dropped": Nobody works on the page.']);
  });

  it("gives no part of the stage of the task, because the section Your stage has it", () => {
    const own = { key: "review", name: "Review", owner: "Reviewer", description: "Each number in the page has a source.", skill: "checking-a-page" };
    expect(section({ stage: review }, { taskStage: own }).at(-1)).toBe('- Next stage: "Review", key "review", owner Reviewer. Its task: not written.');
  });

  it("holds no method", () => {
    expect(section().join("\n")).not.toMatch(/read_deliverable|write_deliverable|create_task|move_work_product|waitingOn|stop_work_product|block_task|Send it back/);
  });
});
