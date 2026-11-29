import { and, eq, inArray } from "drizzle-orm";
import { agentSkills, businessFunctions, newId, pipelineStages, skills } from "@hindsight-os/db";
import { findSolution } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** A function installed before its catalog entry gave skills to its steps has stages with no skill. The start gives each one its skill. */
let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "stageskillsatstart" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const ENTRY = findSolution("automate-seo-strategy")!;
const STAGE_SKILLS = ENTRY.steps.map((step) => step.skill!);
const install = () => ctx.services.solutions.instantiate(companyId, ENTRY.key, { name: "", variables: {} }, person());
type Installed = Awaited<ReturnType<typeof install>>;
const stageOf = async (made: Installed, key: string) => (await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.pipelineId, made.pipelineId), eq(pipelineStages.key, key))))[0]!;
const copiesOf = (made: Installed) => ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), inArray(skills.slug, STAGE_SKILLS)));
/** Each stage of the function with the slug of its skill, in the order of the work. */
async function skillsOfStages(made: Installed): Promise<Array<[string, string | null]>> {
  const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
  const rows = await ctx.db.select({ id: skills.id, slug: skills.slug }).from(skills).where(eq(skills.companyId, companyId));
  return stages.map((stage) => [stage.key, rows.find((row) => row.id === stage.skillId)?.slug ?? null]);
}
/** The function as an install before the stage skills left it: no stage has a skill, and the team has no copy of one. */
async function anEarlierInstall(): Promise<Installed> {
  const made = await install();
  await ctx.db.delete(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), inArray(skills.slug, STAGE_SKILLS)));
  expect((await skillsOfStages(made)).map(([, slug]) => slug)).toEqual([null, null, null, null, null]);
  return made;
}

describe("the start of the server, for the stages of an installed function", () => {
  it("gives each stage with no skill the team's copy of the skill of its step, and gives no agent that skill", async () => {
    const made = await anEarlierInstall();

    await ctx.services.skills.giveStageSkillsAll();
    await ctx.services.skills.giveStageSkillsAll();

    expect(await skillsOfStages(made)).toEqual(ENTRY.steps.map((step) => [step.key, step.skill]));
    const copies = await copiesOf(made);
    expect(copies.map((copy) => [copy.slug, copy.enabled, copy.origin]).sort()).toEqual(STAGE_SKILLS.map((slug) => [slug, true, "catalog"]).sort());
    expect(await ctx.db.select().from(agentSkills).where(inArray(agentSkills.skillId, copies.map((copy) => copy.id)))).toEqual([]);
  });

  it("keeps a stage that the entry does not have, and keeps the owner, the description and the skill that the team gave a stage", async () => {
    const made = await anEarlierInstall();
    // A stage of an earlier version of the entry. No step of the entry has its key now.
    await ctx.db.insert(pipelineStages).values({ id: newId(), companyId, pipelineId: made.pipelineId, key: "term-picked", name: "Term picked", description: "The term, with its evidence.", position: -1 });
    const own = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: "---\nname: reviewing-our-way\ndescription: Open this when you review a page.\n---\n\n# Reviewing our way\n\nRead the page 2 times.\n" }] }, person(), { teamId: made.teamId });
    const review = await stageOf(made, "review");
    const draft = await stageOf(made, "draft");
    const brief = await stageOf(made, "brief");
    const newOwner = ((await hireAgent(ctx, companyId, { role: "general", name: "Second writer" })) as { id: string }).id;
    await ctx.services.pipelines.patchStage(companyId, made.pipelineId, review.id, { skillId: own.id }, { actor: person() });
    await ctx.services.pipelines.patchStage(companyId, made.pipelineId, draft.id, { description: "The page, in the words of the team.", ownerAgentId: newOwner }, { actor: person() });

    await ctx.services.skills.giveStageSkillsAll();

    expect(await skillsOfStages(made)).toEqual([["term-picked", null], ["brief", "briefing-a-search-page"], ["outline", "outlining-a-search-page"], ["draft", "drafting-a-search-page"], ["review", "reviewing-our-way"], ["published", "publishing-a-search-page"]]);
    expect(await stageOf(made, "draft")).toMatchObject({ description: "The page, in the words of the team.", ownerAgentId: newOwner });
    expect(await stageOf(made, "term-picked")).toMatchObject({ description: "The term, with its evidence.", ownerAgentId: null });
    expect(await stageOf(made, "brief")).toMatchObject({ name: brief.name, description: brief.description, ownerAgentId: brief.ownerAgentId, position: brief.position });
  });

  it("leaves a stage with no skill when a person removed its skill, and when the team turned its copy off", async () => {
    const made = await install();
    const outline = await stageOf(made, "outline");
    await ctx.services.pipelines.patchStage(companyId, made.pipelineId, outline.id, { skillId: null }, { actor: person() });
    // The team turned the copy off. A stage takes no skill that is off.
    await ctx.db.update(pipelineStages).set({ skillId: null }).where(eq(pipelineStages.id, (await stageOf(made, "published")).id));
    await ctx.db.update(skills).set({ enabled: false }).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), eq(skills.slug, "publishing-a-search-page")));

    await ctx.services.skills.giveStageSkillsAll();

    expect(await skillsOfStages(made)).toEqual([["brief", "briefing-a-search-page"], ["outline", null], ["draft", "drafting-a-search-page"], ["review", "reviewing-a-search-page"], ["published", null]]);
  });

  it("gives no skill to a stage of a function that a person made by hand", async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "By hand", slug: "by-hand" })).id;
    const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    const stageIds = await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft" }, { key: "review", name: "Review" }]);
    const [stage] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, stageIds.get("draft")!));
    await ctx.db.update(businessFunctions).set({ pipelineId: stage!.pipelineId }).where(eq(businessFunctions.id, made.id));

    await ctx.services.skills.giveStageSkillsAll();

    const stages = await ctx.db.select().from(pipelineStages).where(inArray(pipelineStages.id, [...stageIds.values()]));
    expect(stages.map((stage) => stage.skillId)).toEqual([null, null]);
  });
});
