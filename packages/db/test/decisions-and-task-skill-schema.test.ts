import { eq } from "drizzle-orm";
import { newId } from "../src/ids";
import { companies, decisions, pipelineStages, pipelines, skills, tasks, teams } from "../src/schema";
import { createTestDatabase, type TestDatabase } from "../src/testing";

/** The table of decisions, and the skill of a task and a stage. */
describe("the table of decisions and the skill of a task", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "decisions_task_skill" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  /** One organization with a team, a skill, a stage on the skill and a task on the skill. */
  async function organization() {
    await t.reset();
    const ids = { company: newId(), team: newId(), skill: newId(), pipeline: newId(), stage: newId(), task: newId() };
    await t.db.insert(companies).values({ id: ids.company, slug: `acme-${ids.company.slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" });
    await t.db.insert(teams).values({ id: ids.team, companyId: ids.company, name: "Team", slug: "team" });
    await t.db.insert(skills).values({ id: ids.skill, companyId: ids.company, teamId: ids.team, slug: "writing", name: "Writing" });
    await t.db.insert(pipelines).values({ id: ids.pipeline, companyId: ids.company, name: "Pipeline", key: "pipeline" });
    await t.db.insert(pipelineStages).values({ id: ids.stage, companyId: ids.company, pipelineId: ids.pipeline, key: "draft", name: "Draft", skillId: ids.skill });
    await t.db.insert(tasks).values({ id: ids.task, companyId: ids.company, identifier: "ACME-1", title: "Write", skillId: ids.skill });
    return ids;
  }

  it("keeps a decision of the kind d1", async () => {
    const ids = await organization();
    await t.db.insert(decisions).values({ id: newId(), companyId: ids.company, decision: "d1", state: { state: "A comment.", instructions: "Pick one.", options: ["setup", "rule"] }, answer: "rule", confidence: 0.9, probabilities: { setup: 0.1, rule: 0.9 }, threshold: 1.01, outcome: "asked", subjectRef: "comment:1" });
    expect(await t.db.select().from(decisions)).toHaveLength(1);
  });

  it("refuses a decision outside the check", async () => {
    const ids = await organization();
    for (const decision of ["d2", "d3", "d4", "d5", "d6"]) {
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
