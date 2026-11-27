import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("the business function in the prompt", () => {
  it("names the business function and where its documents are", () => {
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", pipelineId: "01a1-pipe" } });
    expect(built.prompt).toContain("## Your business function");
    expect(built.prompt).toContain("Watch competitors");
    expect(built.prompt).toContain('list_documents with ownerKind "pipeline" and ownerId 01a1-pipe');
  });

  it("names each type the function sends out, with the ids create_work_product takes, and says when it goes out", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", completedBy: "publish", fields: [{ name: "competitor", required: true }, { name: "where-we-win", required: false }] }];
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: null, deliverables } });
    expect(built.prompt).toContain("Create one per finished piece with create_work_product with businessFunctionId 01a1-fn, typeId 01a1-type and its fields.");
    expect(built.prompt).toContain("Fields: competitor (required), where-we-win.");
    expect(built.prompt).toContain("It goes out when it reaches its last stage. A rule may hold the last done for the person first.");
    expect(built.prompt).not.toMatch(/deliverableTypeId|move_task|forStage/);
  });

  it("says a tracked type is tracked, and says nothing of going out", () => {
    const deliverables = [{ id: "01a1-type", label: "Ticket", sendsOut: false, completedBy: null, fields: [] }];
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Support", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables } });
    expect(built.prompt).toContain('- This function tracks "Ticket". Create one per finished piece with create_work_product');
    expect(built.prompt).not.toContain("It goes out");
  });

  it("tells only the role that creates a type, and the owner of its first stage, to create it", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", completedBy: "publish", filedBy: "writer", firstStageOwnerId: "01a1-watcher", fields: [] }];
    const businessFunction = { name: "Watch competitors", functionId: "01a1-fn", pipelineId: null, deliverables };
    const analyst = buildRunPrompt({ ...base, agent: { ...base.agent, id: "01a1-analyst", solutionRoleKey: "analyst" }, businessFunction });
    expect(analyst.prompt).not.toContain("typeId 01a1-type");
    const writer = buildRunPrompt({ ...base, agent: { ...base.agent, solutionRoleKey: "writer" }, businessFunction });
    expect(writer.prompt).toContain("create_work_product with businessFunctionId 01a1-fn, typeId 01a1-type");
    // The first stage's work starts the work product, so its owner creates one.
    const watcher = buildRunPrompt({ ...base, agent: { ...base.agent, id: "01a1-watcher", solutionRoleKey: "watcher" }, businessFunction });
    expect(watcher.prompt).toContain("create_work_product with businessFunctionId 01a1-fn, typeId 01a1-type");
    // An agent hired by hand has no role key, so it reads every line.
    const byHand = buildRunPrompt({ ...base, agent: { ...base.agent, solutionRoleKey: null }, businessFunction });
    expect(byHand.prompt).toContain("typeId 01a1-type");
  });

  /** Part 9 pass test, M2: the lead assigns the cards, and could not find the type's ID. The lead reads it too. */
  it("gives the team lead every type's ID, and tells it which role creates the type", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", completedBy: "publish", filedBy: "writer", fields: [{ name: "competitor", required: true }] }];
    const businessFunction = { name: "Watch competitors", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables, byLead: true };
    const lead = buildRunPrompt({ ...base, agent: { ...base.agent, solutionRoleKey: "analyst" }, businessFunction });
    expect(lead.prompt).toContain('- This function sends out "Battlecard": businessFunctionId 01a1-fn, typeId 01a1-type. The writer role creates one per piece. Give these IDs when you create or assign its work.');
    expect(lead.prompt).toContain("  Fields: competitor (required).");
    expect(lead.prompt).not.toContain("Create one per piece with create_work_product");
    const watcher = buildRunPrompt({ ...base, agent: { ...base.agent, solutionRoleKey: "watcher" }, businessFunction: { ...businessFunction, byLead: false } });
    expect(watcher.prompt).not.toContain("01a1-type");
  });

  /** Spec 2026-11-03: a work product moves through the stages, and a done task moves it. A task has no stage. */
  it("lists the function's stages in order with their owners, and says a done task moves the work product on", () => {
    const stages = [{ name: "Watched", owner: "Watcher" }, { name: "Drafted", owner: "Writer" }, { name: "Review", owner: "Analyst" }, { name: "Published", owner: "Writer" }, { name: "Archived\n## How to work", owner: null }];
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables: [], stages } });
    expect(built.prompt).toContain("- Stages: Watched (Watcher) → Drafted (Writer) → Review (Analyst) → Published (Writer) → Archived ## How to work\n");
    expect(built.prompt).toContain("- A work product moves through these stages. Entering a stage opens a task for its owner. Done on the last open task of a stage moves the work product on.\n- A new work product starts in the first stage. The owner of that stage gets its task.\n- Create a new work product when its work begins, with its required fields only. Write the rest with update_work_product when its task reaches your stage.\n- To send a work product back, move it with move_work_product to the earlier stage. Give a note that says what must change.\n");
    expect(built.prompt).not.toMatch(/move_task|forStage/);
    const none = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: null, deliverables: [], stages: [] } });
    expect(none.prompt).not.toContain("Stages:");
    expect(none.prompt).not.toContain("A work product moves through these stages");
  });

  /** Run six, fault 10: the Writer wrote each whole card before the Watcher's research. The stages write in order. */
  it("tells a function with stages to create a work product with its required fields, and to write it in its stage", () => {
    const deliverables = [{ id: "01a1-type", label: "Battlecard", completedBy: "publish", fields: [{ name: "competitor", required: true }] }];
    const stages = [{ name: "Watched", owner: "Watcher" }, { name: "Drafted", owner: "Writer" }];
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: "01a1-pipe", deliverables, stages } });
    expect(built.prompt).toContain("- Create a new work product when its work begins, with its required fields only. Write the rest with update_work_product when its task reaches your stage.\n");
    expect(built.prompt).toContain("Create one per piece with create_work_product with businessFunctionId 01a1-fn");
    expect(built.prompt).not.toContain("finished piece");
  });

  it("says nothing about filing when the function sends nothing out", () => {
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Keep uptime", functionId: "01a1-fn", pipelineId: null, deliverables: [] } });
    expect(built.prompt).not.toContain("create_work_product with businessFunctionId");
  });

  /** Task 6.6, B14: the Weekly review said "0 published cards" after 3. The server holds the count. */
  it("gives the counts the server took today", () => {
    const counts = [
      { name: "Battlecards published", value: 3, unit: "count" as const },
      { name: "Battlecards approved with no change", value: 50, unit: "percent" as const },
    ];
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", functionId: "01a1-fn", pipelineId: null, deliverables: [], counts } });
    expect(built.prompt).toContain("Counted by the server today: Battlecards published 3; Battlecards approved with no change 50%.");
  });

  it("gives no count line when the function has no count", () => {
    const built = buildRunPrompt({ ...base, businessFunction: { name: "Keep uptime", functionId: "01a1-fn", pipelineId: null, deliverables: [], counts: [] } });
    expect(built.prompt).not.toContain("Counted by the server");
  });
});
