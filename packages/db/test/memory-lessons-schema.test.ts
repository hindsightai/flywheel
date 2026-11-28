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
  pipelineStages,
  pipelines,
  skills,
  tasks,
  teams,
  toolApplications,
  toolConnections,
  toolInvocations,
  toolLessons,
  workProducts,
} from "../src/schema";
import { createTestDatabase, type TestDatabase } from "../src/testing";

/** The tables of tool lessons and decisions, and the skill of a task and a stage. */
describe("the tables of tool lessons and decisions", () => {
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
    const ids = { company: newId(), team: newId(), fn: newId(), type: newId(), skill: newId(), agent: newId(), wp: newId(), doc: newId(), revision: newId(), app: newId(), connection: newId(), pipeline: newId(), stage: newId(), task: newId() };
    await t.db.insert(companies).values({ id: ids.company, slug: `acme-${ids.company.slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" });
    await t.db.insert(teams).values({ id: ids.team, companyId: ids.company, name: "Team", slug: "team" });
    await t.db.insert(businessFunctions).values({ id: ids.fn, companyId: ids.company, teamId: ids.team, name: "Function", slug: "function" });
    await t.db.insert(deliverableTypes).values({ id: ids.type, companyId: ids.company, businessFunctionId: ids.fn, key: "item", label: "Item" });
    await t.db.insert(skills).values({ id: ids.skill, companyId: ids.company, teamId: ids.team, slug: "writing", name: "Writing" });
    await t.db.insert(agents).values({ id: ids.agent, companyId: ids.company, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" });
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
    await t.db.insert(toolLessons).values({ id: newId(), companyId: ids.company, toolName: "create_item", connectionId: ids.connection, mistake: "Sent no title.", fix: "Send the title." });
    await t.db.insert(decisions).values({ id: newId(), companyId: ids.company, decision: "d1", state: { state: "A comment.", instructions: "Pick one.", options: ["setup", "rule"] }, answer: "rule", confidence: 0.9, probabilities: { setup: 0.1, rule: 0.9 }, threshold: 1.01, outcome: "asked", subjectRef: "comment:1" });
    await t.db.update(toolInvocations).set({ errorText: "x" }).where(eq(toolInvocations.companyId, ids.company));

    const [tool] = await t.db.select().from(toolLessons);
    expect(tool?.timesWritten).toBe(1);
    expect(await t.db.select().from(decisions)).toHaveLength(1);
  });

  it("refuses a decision outside the check", async () => {
    const ids = await organization();
    for (const decision of ["d2", "d3", "d5", "d6"]) {
      await expect(t.db.insert(decisions).values({ id: newId(), companyId: ids.company, decision: decision as never, state: { state: "", instructions: "", options: [] }, threshold: 1.01, outcome: "asked" })).rejects.toThrow();
    }
  });

  it("clears the skill of a task and a stage when the skill goes", async () => {
    const ids = await organization();
    await t.db.delete(skills).where(eq(skills.id, ids.skill));
    const [task] = await t.db.select().from(tasks).where(eq(tasks.id, ids.task));
    expect(task?.skillId).toBeNull();
    const [stage] = await t.db.select().from(pipelineStages).where(eq(pipelineStages.id, ids.stage));
    expect(stage?.skillId).toBeNull();
  });
});
