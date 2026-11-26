import { eq } from "drizzle-orm";
import { newId } from "../src/ids";
import {
  agents,
  businessFunctions,
  companies,
  decisions,
  deliverableTypes,
  documentRevisions,
  documents,
  lessonChecks,
  lessonInputs,
  lessonSets,
  lessons,
  pipelineStages,
  pipelines,
  skills,
  tasks,
  teamInstructions,
  teams,
  toolApplications,
  toolConnections,
  toolInvocations,
  toolLessons,
  users,
  workProducts,
} from "../src/schema";
import { createTestDatabase, type TestDatabase } from "../src/testing";

/** Task A1: the tables of lessons, their inputs and checks, tool lessons, team instructions and decisions. */
describe("the tables of lessons", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "memory_lessons" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  /** One organization with a team, a skill, an agent, a work product with one revision, and a connection. */
  async function organization() {
    await t.reset();
    const ids = { company: newId(), team: newId(), fn: newId(), type: newId(), skill: newId(), agent: newId(), person: newId(), wp: newId(), doc: newId(), revision: newId(), app: newId(), connection: newId(), pipeline: newId(), stage: newId(), task: newId() };
    await t.db.insert(companies).values({ id: ids.company, slug: `acme-${ids.company.slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" });
    await t.db.insert(teams).values({ id: ids.team, companyId: ids.company, name: "Team", slug: "team" });
    await t.db.insert(businessFunctions).values({ id: ids.fn, companyId: ids.company, teamId: ids.team, name: "Function", slug: "function" });
    await t.db.insert(deliverableTypes).values({ id: ids.type, companyId: ids.company, businessFunctionId: ids.fn, key: "item", label: "Item" });
    await t.db.insert(skills).values({ id: ids.skill, companyId: ids.company, teamId: ids.team, slug: "writing", name: "Writing" });
    await t.db.insert(agents).values({ id: ids.agent, companyId: ids.company, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" });
    await t.db.insert(users).values({ id: ids.person, displayName: "Person", slug: `p-${ids.person.slice(-6)}`, avatarSeed: "p" });
    await t.db.insert(workProducts).values({ id: ids.wp, companyId: ids.company, businessFunctionId: ids.fn, typeId: ids.type, title: "One", source: "person" });
    await t.db.insert(documents).values({ id: ids.doc, companyId: ids.company, ownerKind: "work_product", ownerId: ids.wp, key: "deliverable", title: "One" });
    await t.db.insert(documentRevisions).values({ id: ids.revision, companyId: ids.company, documentId: ids.doc, revisionNumber: 1, body: "text" });
    await t.db.insert(toolApplications).values({ id: ids.app, companyId: ids.company, key: "app", name: "App", type: "mcp_http" });
    await t.db.insert(toolConnections).values({ id: ids.connection, companyId: ids.company, applicationId: ids.app, name: "App", transport: "mcp_http" });
    await t.db.insert(pipelines).values({ id: ids.pipeline, companyId: ids.company, name: "Pipeline", key: "pipeline" });
    await t.db.insert(pipelineStages).values({ id: ids.stage, companyId: ids.company, pipelineId: ids.pipeline, key: "draft", name: "Draft", skillId: ids.skill });
    await t.db.insert(tasks).values({ id: ids.task, companyId: ids.company, identifier: "ACME-1", title: "Write", skillId: ids.skill });
    return ids;
  }

  it("keeps one row in each table", async () => {
    const ids = await organization();
    const set = newId();
    const lesson = newId();
    const input = newId();
    await t.db.insert(lessonSets).values({ id: set, companyId: ids.company, skillId: ids.skill, versionNumber: 1, status: "active", reason: "Three inputs.", baselineFailures: 2, baselineCount: 10 });
    await t.db.insert(lessonInputs).values({ id: input, companyId: ids.company, teamId: ids.team, skillId: ids.skill, kind: "note", authority: "person", sourceRef: "comment:1", memoryDocumentId: "doc-1", text: "Give the date.", usedInSetId: set });
    await t.db.insert(lessons).values({ id: lesson, companyId: ids.company, setId: set, skillId: ids.skill, text: "Give the date.", authority: "person", sourceInputIds: [input] });
    await t.db.insert(lessonChecks).values({ id: newId(), companyId: ids.company, lessonId: lesson, workProductId: ids.wp, revisionId: ids.revision, agentId: ids.agent, passed: true });
    await t.db.insert(toolLessons).values({ id: newId(), companyId: ids.company, toolName: "create_item", connectionId: ids.connection, mistake: "Sent no title.", fix: "Send the title." });
    await t.db.insert(teamInstructions).values({ id: newId(), companyId: ids.company, teamId: ids.team, text: "Work in the morning.", quote: "Do it in the morning.", personId: ids.person });
    await t.db.insert(decisions).values({ id: newId(), companyId: ids.company, decision: "d1", state: { state: "A comment.", instructions: "Pick one.", options: ["setup", "lesson"] }, answer: "lesson", confidence: 0.9, probabilities: { setup: 0.1, lesson: 0.9 }, threshold: 1.01, outcome: "asked", subjectRef: "comment:1" });
    await t.db.update(toolInvocations).set({ errorText: "x" }).where(eq(toolInvocations.companyId, ids.company));

    const [row] = await t.db.select().from(lessons).where(eq(lessons.id, lesson));
    expect(row).toMatchObject({ timesRepeated: 0, timesMissed: 0, missedInARow: 0, position: 0, sourceInputIds: [input] });
    const [tool] = await t.db.select().from(toolLessons);
    expect(tool?.timesWritten).toBe(1);
    const [instruction] = await t.db.select().from(teamInstructions);
    expect(instruction?.status).toBe("active");
    expect(await t.db.select().from(decisions)).toHaveLength(1);
  });

  it("refuses a lesson with both a skill and an agent, and a lesson with neither", async () => {
    const ids = await organization();
    const set = newId();
    await t.db.insert(lessonSets).values({ id: set, companyId: ids.company, skillId: ids.skill, versionNumber: 1 });
    const both = t.db.insert(lessons).values({ id: newId(), companyId: ids.company, setId: set, skillId: ids.skill, agentId: ids.agent, text: "A line.", authority: "self" });
    await expect(both).rejects.toThrow();
    const neither = t.db.insert(lessons).values({ id: newId(), companyId: ids.company, setId: set, text: "A line.", authority: "self" });
    await expect(neither).rejects.toThrow();
  });

  it("refuses a value outside each check", async () => {
    const ids = await organization();
    await expect(t.db.insert(lessonInputs).values({ id: newId(), companyId: ids.company, teamId: ids.team, agentId: ids.agent, kind: "other" as never, authority: "self", sourceRef: "run:1", text: "x" })).rejects.toThrow();
    await expect(t.db.insert(decisions).values({ id: newId(), companyId: ids.company, decision: "d6" as never, state: { state: "", instructions: "", options: [] }, threshold: 1.01, outcome: "asked" })).rejects.toThrow();
  });

  it("deletes a skill's lessons, sets and inputs with the skill, and clears the skill of a task and a stage", async () => {
    const ids = await organization();
    const set = newId();
    await t.db.insert(lessonSets).values({ id: set, companyId: ids.company, skillId: ids.skill, versionNumber: 1 });
    await t.db.insert(lessonInputs).values({ id: newId(), companyId: ids.company, teamId: ids.team, skillId: ids.skill, kind: "finding", authority: "agent", sourceRef: "review:1", text: "x" });
    await t.db.insert(lessons).values({ id: newId(), companyId: ids.company, setId: set, skillId: ids.skill, text: "x", authority: "agent" });

    await t.db.delete(skills).where(eq(skills.id, ids.skill));

    expect(await t.db.select().from(lessons)).toHaveLength(0);
    expect(await t.db.select().from(lessonSets)).toHaveLength(0);
    expect(await t.db.select().from(lessonInputs)).toHaveLength(0);
    const [task] = await t.db.select().from(tasks).where(eq(tasks.id, ids.task));
    expect(task?.skillId).toBeNull();
    const [stage] = await t.db.select().from(pipelineStages).where(eq(pipelineStages.id, ids.stage));
    expect(stage?.skillId).toBeNull();
  });

  it("lets a work product, an agent and a person go, and keeps or clears the rows that name them", async () => {
    const ids = await organization();
    const set = newId();
    const lesson = newId();
    await t.db.insert(lessonSets).values({ id: set, companyId: ids.company, skillId: ids.skill, versionNumber: 1 });
    await t.db.insert(lessons).values({ id: lesson, companyId: ids.company, setId: set, skillId: ids.skill, text: "x", authority: "person" });
    const check = newId();
    await t.db.insert(lessonChecks).values({ id: check, companyId: ids.company, lessonId: lesson, workProductId: ids.wp, revisionId: ids.revision, agentId: ids.agent, passed: false });
    await t.db.insert(teamInstructions).values({ id: newId(), companyId: ids.company, teamId: ids.team, text: "x", personId: ids.person });

    await t.db.delete(agents).where(eq(agents.id, ids.agent));
    const [kept] = await t.db.select().from(lessonChecks).where(eq(lessonChecks.id, check));
    expect(kept?.agentId).toBeNull();

    await t.db.delete(users).where(eq(users.id, ids.person));
    const [instruction] = await t.db.select().from(teamInstructions);
    expect(instruction?.personId).toBeNull();

    await t.db.delete(workProducts).where(eq(workProducts.id, ids.wp));
    expect(await t.db.select().from(lessonChecks)).toHaveLength(0);
  });
});
