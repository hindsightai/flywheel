import { and, eq } from "drizzle-orm";
import { agentSkills, companies, newId, pipelineStages, routineSkills, skillFiles, skillVersions, skills, tasks } from "@hindsightai/db";
import { AgentSkillWrite, RoutineCreate, type CompanyBundle, type Skill, type SkillDetail } from "@hindsightai/shared";
import { builtInOf, parseSkillMarkdown, shippedSkills, type CatalogSkill } from "@hindsightai/skills-catalog";
import { defaultTenancy } from "../../src/slots/defaults";
import { createSkillService } from "../../src/services/skills";
import { createCompany, hireAgent, skillAsAnAgentReadsIt } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";

/**
 * The start of the server gives each unchanged copy of a shipped skill the shipped text. Each test here changes what
 * an agent reads for a skill in 1 way, ships a new version of the file, starts the server, and reads the skill as the
 * run reads it.
 */
const SLUG = "metrics-and-ledger";
/** A line of the shipped file. */
const SHIPPED_LINE = "A number lives in a reading. Record it with `record_reading`.";
const NEXT_LINE = "The next shipped version adds this line.";
const OTHER = "changing-the-plan";

/** What the server ships now. A test changes it to ship a new version. */
let shipped: CatalogSkill[];
let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "skillsstart", skillCatalog: () => shipped });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  shipped = shippedSkills();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const withLine = (body: string, line: string) => `${body.trimEnd()}\n\n${line}\n`;
/** Ships the next version of 1 skill: the declared version goes up by 1, and `change` writes the new body. */
function shipNext(slug = SLUG, change: (body: string) => string = (body) => withLine(body, NEXT_LINE)): void {
  shipped = shipped.map((entry) => {
    if (entry.slug !== slug) return entry;
    const version = String(Number(entry.frontmatter.version) + 1);
    return { ...entry, frontmatter: { ...entry.frontmatter, version }, files: entry.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: change(file.body.replace(/^version: .*$/m, `version: ${version}`)) } : file)) };
  });
}
const start = () => ctx.services.skills.bringUpToShippedAll();
/** A team with 1 agent. */
async function aTeam(name: string, entry = "start-from-nothing") {
  const made = await ctx.services.solutions.instantiate(companyId, entry, { name: "", variables: {}, want: "Sort the mail each morning.", team: { kind: "new", name } }, person());
  return { teamId: made.teamId, functionId: made.businessFunctionId, agent: made.agentIds[0]! };
}
/** The body of the skill as the run of the agent reads it. */
async function reads(agentId: string, slug = SLUG, organizationId = companyId): Promise<string> {
  return (await ctx.services.skills.forAgent(organizationId, agentId)).find((skill) => skill.slug === slug)?.body ?? "";
}
const ofOrganization = async (slug = SLUG, organizationId = companyId) => (await ctx.services.skills.list(organizationId, null)).find((skill) => skill.teamId === null && skill.slug === slug)!;
const versionsOf = async (skillId: string) => (await ctx.db.select({ n: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.skillId, skillId))).length;
const mainOf = (detail: SkillDetail) => detail.files.find((file) => file.path === "SKILL.md")!.body;

describe("the start keeps each change of a skill", () => {
  it("nobody changes the skill, the server starts, and the agent reads the new shipped text", async () => {
    const { agent } = await aTeam("Control");
    expect(await reads(agent)).toContain(SHIPPED_LINE);
    shipNext();
    await start();
    expect(await reads(agent)).toContain(NEXT_LINE);
  });

  it("a person edits the skill on its page, the server starts, and the change is still what the agent reads", async () => {
    const { agent } = await aTeam("Person");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    const saved = await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${own.id}`, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The person wrote this line.") } : file)) });
    expect(saved.status, await saved.clone().text()).toBe(200);
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).toContain("The person wrote this line.");
    expect(read).not.toContain(NEXT_LINE);
    expect(await versionsOf(own.id)).toBe(2);
  });

  it("an agent edits the skill with write_skill, the server starts, and the change is still what the agent reads", async () => {
    const { teamId, agent } = await aTeam("Agent");
    const other = await aTeam("Other team");
    const read = await skillAsAnAgentReadsIt(ctx, companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The agent wrote this line.") } : file));
    await ctx.services.skills.writeByAgent(companyId, { agentId: agent, taskId: null, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The results say so" }));
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    const before = await versionsOf(copy!.id);
    shipNext();
    await start();
    const after = await reads(agent);
    expect(after).toContain("The agent wrote this line.");
    expect(after).not.toContain(NEXT_LINE);
    expect(await versionsOf(copy!.id)).toBe(before);
    // The organization's copy has no change, so the other team reads the new shipped text.
    expect(await reads(other.agent)).toContain(NEXT_LINE);
  });

  it("merges a skipped release with an inherited local reference, then applies the next release exactly once", async () => {
    const { agent } = await aTeam("Inherited reference");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: [...detail.files, { path: "sourcing.md", body: "Cite primary sources." }] }, person());
    shipNext();
    const oldReplica = shipped;
    shipNext(SLUG, (body) => withLine(body, "A second upstream requirement."));
    await Promise.all([start(), start()]);
    expect(await reads(agent)).toContain(NEXT_LINE);
    expect(await reads(agent)).toContain("A second upstream requirement.");
    expect((await skillAsAnAgentReadsIt(ctx, companyId, agent, SLUG)).files).toContainEqual({ path: "sourcing.md", body: "Cite primary sources." });
    shipNext(SLUG, (body) => body.replace(NEXT_LINE, "A revised upstream requirement."));
    await start();
    await start();
    expect(await reads(agent)).toContain("A revised upstream requirement.");
    shipped = oldReplica;
    expect((await ofOrganization()).updateAvailable).toBe(false);
    await start();
    expect(await reads(agent)).toContain("A revised upstream requirement.");
    expect(await versionsOf(own.id)).toBe(4);
  });

  it("sends competing organization edits to the operator once and accepts an intentional retention", async () => {
    const { agent } = await aTeam("Organization review");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map(file => ({ ...file, body: file.body.replace(SHIPPED_LINE, "Our local wording.") })) }, person());
    shipNext(SLUG, body => body.replace(SHIPPED_LINE, "Incoming wording."));
    await Promise.all([start(), start()]);
    const reviews = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, `Review catalog update to ${SLUG}`)));
    expect(reviews).toHaveLength(1);
    const review = reviews[0]!;
    expect(review).toMatchObject({ assigneeKind: "user", assigneeId: ctx.operator.id });
    const inspected = await ctx.services.skills.get(companyId, own.id, ctx.operator.id);
    expect(inspected.catalogReview?.base?.files[0]?.body).toContain(SHIPPED_LINE);
    expect(inspected.catalogReview?.incoming.files[0]?.body).toContain("Incoming wording.");
    expect(review.description).toContain("local revision 2");
    expect(await reads(agent)).toContain("Our local wording.");
    const local = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: local.files, resolveCatalogReview: { taskId: review.id, currentVersion: local.currentVersion } }, person());
    await start();
    expect(await reads(agent)).toContain("Our local wording.");
    expect((await ofOrganization()).updateAvailable).toBe(false);
    expect((await ctx.services.skills.discover(companyId)).find(skill => skill.slug === SLUG)?.updateAvailable).toBe(false);
    expect(await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, review.id))).toEqual([{ status: "done" }]);
    expect(await versionsOf(own.id)).toBe(3);
    const accepted = (await ctx.services.skills.get(companyId, own.id, null)).versions[0]!.acceptedCatalog;
    expect(accepted).toEqual({ version: inspected.catalogReview!.incoming.version, digest: inspected.catalogReview!.incoming.digest });
  });

  it("replaces an abandoned review once and catches up to a later release when the reviewer accepts", async () => {
    const { agent } = await aTeam("Review lifecycle");
    const own = await ofOrganization();
    const local = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: local.files.map(file => ({ ...file, body: file.body.replace(SHIPPED_LINE, "Retain local wording.") })) }, person());
    shipNext(SLUG, body => body.replace(SHIPPED_LINE, "Proposed catalog wording."));
    await start();
    const first = (await ctx.services.skills.get(companyId, own.id, ctx.operator.id)).catalogReview!;
    await ctx.db.transaction(tx => ctx.services.tasks.cancelWithin(tx, companyId, first.taskId, person(), "Review was interrupted."));
    await Promise.all([start(), start()]);
    const inspected = await ctx.services.skills.get(companyId, own.id, ctx.operator.id);
    const next = inspected.catalogReview!;
    expect(next.taskId).not.toBe(first.taskId);
    shipNext(SLUG, body => withLine(body, "Subsequent independent improvement."));
    await start();
    expect((await ctx.services.skills.get(companyId, own.id, ctx.operator.id)).catalogReview?.taskId).toBe(next.taskId);
    const resolved = next.incoming.files.map(file => ({ ...file, body: file.body.replace("Proposed catalog wording.", "Retain local wording.") }));
    await ctx.services.skills.write(companyId, own.id, { files: resolved, resolveCatalogReview: { taskId: next.taskId, currentVersion: inspected.currentVersion } }, person());
    expect(await reads(agent)).toContain("Retain local wording.");
    expect(await reads(agent)).toContain("Subsequent independent improvement.");
    await start();
    const tasksForSkill = await ctx.db.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, `Review catalog update to ${SLUG}`)));
    expect(tasksForSkill.map(task => task.status).sort()).toEqual(["cancelled", "done"]);
  });

  it("recovers an old team's copied organization revision by its files, including the locally edited supporting file", async () => {
    const { agent, teamId } = await aTeam("Previous installation");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: [...detail.files, { path: "sources.md", body: "The organization's sourcing standard." }] }, person());
    const read = await skillAsAnAgentReadsIt(ctx, companyId, agent, SLUG);
    const files = read.files.map(file => file.path === "sources.md" ? { ...file, body: "The team's sourcing standard." } : file);
    await ctx.services.skills.writeByAgent(companyId, { agentId: agent, taskId: null, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "Adapt the shared sources." }));
    const [team] = await ctx.db.select().from(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    await ctx.db.update(skillVersions).set({ catalogBase: null }).where(eq(skillVersions.companyId, companyId));
    shipNext();
    await Promise.all([start(), ctx.services.skills.editByAgent(companyId, { agentId: agent, taskId: null, runId: null }, SLUG, { file: "sources.md", mode: "append", text: "Verify references independently.", reason: "A source changed." })]);
    expect(await reads(agent)).toContain(NEXT_LINE);
    const sources = await ctx.services.skills.readFileForAgent(companyId, agent, SLUG, "sources.md");
    expect(sources.file.body).toContain("The team's sourcing standard.");
    expect(sources.file.body).toContain("Verify references independently.");
    expect(await versionsOf(team!.id)).toBe(4);
  });

  it("authenticates an older person-backed catalog install against the shipped file digest", async () => {
    const { agent, teamId } = await aTeam("Person-backed installation");
    const entry = shipped.find(skill => skill.slug === OTHER)!;
    const id = await ctx.db.transaction(tx => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, entry, [agent], person()));
    // The historical catalog installer stored a bare slug, before exact package origins.
    await ctx.db.update(skills).set({originRef:OTHER}).where(eq(skills.id,id));
    await ctx.db.update(skillVersions).set({ catalogBase: null, authorKind: "user", authorId: ctx.operator.id }).where(eq(skillVersions.skillId, id));
    shipNext(OTHER);
    await start();
    expect(await reads(agent, OTHER)).toContain(NEXT_LINE);
    expect(await versionsOf(id)).toBe(2);
  });

  it("routes unknown history to the team lead and reconciles only after the normal write approval", async () => {
    const { agent, teamId, functionId } = await aTeam("Unproven history");
    const other = await aTeam("Unrelated");
    const entry = shipped.find(skill => skill.slug === OTHER)!;
    const copy = await ctx.db.transaction(tx => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, entry, [agent], null));
    await ctx.db.update(skills).set({originRef:OTHER}).where(eq(skills.id,copy));
    const custom = entry.files.map(file => ({ ...file, body: withLine(file.body, "Keep the team's standard.") }));
    await ctx.services.skills.write(companyId, copy, { files: custom }, person());
    // Simulate a migrated copy with no surviving snapshot matching the release lock.
    const [first] = await ctx.db.select().from(skillVersions).where(and(eq(skillVersions.skillId, copy), eq(skillVersions.versionNumber, 1)));
    await ctx.db.update(skillFiles).set({ body: custom[0]!.body }).where(and(eq(skillFiles.versionId, first!.id), eq(skillFiles.path, "SKILL.md")));
    // A historical user-supplied summary and version number alone cannot authenticate these files.
    await ctx.db.update(skillVersions).set({ catalogBase: null, authorKind: "user", authorId: ctx.operator.id, summary: "Updated from catalog" }).where(eq(skillVersions.skillId, copy));
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask before changing skills.", act: "change_skill" }, person());
    shipNext(OTHER);
    await start();
    const [review] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, `Review catalog update to ${OTHER}`), eq(tasks.assigneeId, agent)));
    expect(review?.description).toContain("unknown");
    await expect(ctx.services.skills.catalogFileForAgent(companyId, other.agent, OTHER, "incoming", "SKILL.md")).rejects.toThrow();
    const proposed = await ctx.services.skills.catalogFileForAgent(companyId, agent, OTHER, "incoming", "SKILL.md");
    const submit = (reviewVersion: number, extra: string) => ctx.services.skills.writeByAgent(companyId,
      { agentId: agent, taskId: review!.id, runId: null }, AgentSkillWrite.parse({ slug: OTHER, reviewVersion,
        files: [{ ...proposed.file, body: withLine(proposed.file.body, extra) }], reason: "Adopt the catalog change and retain our standard." }));
    const outcome = await submit(2, "Keep the team's standard.");
    expect(outcome.held).toBe(true);
    expect(await reads(agent, OTHER)).not.toContain(NEXT_LINE);
    await ctx.services.skills.write(companyId, copy, { files: [{ ...custom[0]!, body: withLine(custom[0]!.body, "A concurrent Boss edit.") }] }, person());
    const approve = (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/accept`, {});
    expect(await (await approve(outcome.result.request!.id)).json()).toMatchObject({ result: { effectState: "failed", effectError: expect.stringContaining("reviewVersion") } });
    expect(await reads(agent, OTHER)).toContain("A concurrent Boss edit.");
    await expect(submit(2, "Stale")).rejects.toThrow(/reviewVersion/);
    const retried = await submit(3, "Keep the team's standard. A concurrent Boss edit.");
    expect(retried.held).toBe(true);
    const approved = await approve(retried.result.request!.id);
    expect(approved.status, await approved.clone().text()).toBe(200);
    await start();
    expect(await reads(agent, OTHER)).toContain(NEXT_LINE);
    expect(await reads(agent, OTHER)).toContain("Keep the team's standard.");
    expect(await versionsOf(copy)).toBe(4);
  });

  it("a person puts an old version back, the server starts, and the old version is still what the agent reads", async () => {
    const { agent } = await aTeam("Reset");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The person wrote this line.") } : file)) }, person());
    await ctx.services.skills.reset(companyId, own.id, 1, person());
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).not.toContain(NEXT_LINE);
    expect(read).not.toContain("The person wrote this line.");
    expect(await ofOrganization()).toMatchObject({ currentVersion: 3, edited: true });
  });

  it("a person renames a team's copy of a shipped skill, the server starts, and the agent reads the copy under its new name", async () => {
    const { teamId, agent } = await aTeam("Rename");
    const entry = shipped.find((candidate) => candidate.slug === OTHER)!;
    const copy = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, entry, [agent], null));
    await ctx.services.skills.rename(companyId, copy, "our-way-to-change-the-plan", person());
    const before = await reads(agent, "our-way-to-change-the-plan");
    expect(before).not.toBe("");
    shipNext(OTHER);
    await start();
    expect(await reads(agent, "our-way-to-change-the-plan")).toBe(before);
    expect(await ctx.db.select({ slug: skills.slug }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, OTHER)))).toEqual([]);
  });

  it("a bundle brings a changed built-in skill, the server starts, and the text of the bundle is still what the agent reads", async () => {
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The first organization wrote this line.") } : file)) }, person());
    const exported = await (await ctx.request("POST", `/api/v1/companies/${companyId}/exports`, { include: {}, agents: "all" })).json();
    const bundle = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/exports/${exported.id}/content`, undefined)).json()) as CompanyBundle;
    const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle }, target: { mode: "new_company", name: "Second", slug: "second" } });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const target = ((await applied.json()) as { company: { id: string } }).company.id;
    const agent = (await hireAgent(ctx, target, { name: "Reader", title: "Reader" })) as { id: string };
    shipNext();
    await start();
    const read = await reads(agent.id, SLUG, target);
    expect(read).toContain("The first organization wrote this line.");
    expect(read).not.toContain(NEXT_LINE);
  });

  it("a skill comes from a source, the server starts, and the agent still reads the text of the source", async () => {
    // An agent on no team reads the organization's row. A team from an entry has its own copy of this slug.
    const agent = ((await hireAgent(ctx, companyId, { name: "Reader", title: "Reader" })) as { id: string }).id;
    const installed = await ctx.services.skills.install(companyId, OTHER, null, [agent], person());
    // The row as an install from a source leaves it. A refresh of the source writes the checkout and no skill.
    await ctx.db.update(skills).set({ origin: "source" }).where(eq(skills.id, installed.id));
    const before = await reads(agent, OTHER);
    shipNext(OTHER);
    await start();
    expect(await reads(agent, OTHER)).toBe(before);
    expect(((await ctx.services.skills.get(companyId, installed.id, null)) satisfies Skill).currentVersion).toBe(1);
    expect(mainOf(await ctx.services.skills.get(companyId, installed.id, null))).not.toContain(NEXT_LINE);
  });
});

describe("a rule of the person changes no line of a skill", () => {
  const RULE = "Record no number by hand.";

  /** The saved SKILL.md of the current version of the organization's skill. */
  async function savedBody(): Promise<string> {
    const [row] = await ctx.db.select({ body: skillFiles.body }).from(skills).innerJoin(skillFiles, and(eq(skillFiles.versionId, skills.currentVersionId), eq(skillFiles.path, "SKILL.md"))).where(eq(skills.id, (await ofOrganization()).id));
    return row!.body;
  }
  /** The agent and the person each read exactly the saved text. */
  async function expectSavedText(agent: string, saved: string): Promise<void> {
    expect(await savedBody()).toBe(saved);
    expect((await ctx.services.skills.readForAgent(companyId, agent, SLUG)).file.body).toBe(saved);
    expect(mainOf(await ctx.services.skills.get(companyId, (await ofOrganization()).id, null))).toBe(saved);
    expect(await reads(agent)).toBe(parseSkillMarkdown(saved).body.trim());
  }

  it("the person writes, changes, removes and restores a rule against a line, and each read gives the saved text", async () => {
    const { agent, functionId } = await aTeam("Rule");
    const saved = await savedBody();
    expect(saved).toContain(SHIPPED_LINE);
    for (const businessFunctionId of [functionId, null]) {
      const rule = await ctx.services.rules.create(companyId, { businessFunctionId, text: RULE }, person());
      await expectSavedText(agent, saved);
      const changed = await ctx.services.rules.change(companyId, rule.id, { text: "Record no number by hand. Use the tool of the team." }, person());
      await expectSavedText(agent, saved);
      const dropped = await ctx.services.rules.drop(companyId, changed.id, person());
      await expectSavedText(agent, saved);
      await ctx.services.rules.restore(companyId, dropped.id, person());
      await expectSavedText(agent, saved);
    }
    expect(await versionsOf((await ofOrganization()).id)).toBe(1);
  });

  it("an agent saves the text that it read, and the new version holds exactly that text", async () => {
    const { teamId, agent, functionId } = await aTeam("Save");
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: RULE }, person());
    const read = await skillAsAnAgentReadsIt(ctx, companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The agent wrote this line.") } : file));
    await ctx.services.skills.writeByAgent(companyId, { agentId: agent, taskId: null, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The results say so" }));
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    expect(mainOf(await ctx.services.skills.get(companyId, copy!.id, null))).toBe(mainOf({ files } as SkillDetail));
    expect((await ctx.services.skills.readForAgent(companyId, agent, SLUG)).file.body).toBe(mainOf({ files } as SkillDetail));
  });
});

/** The log lines of 1 start, as the message and the fields of each. */
async function logOfStart(): Promise<{ level: "info" | "warn"; msg: string; meta: Record<string, unknown> }[]> {
  const lines: { level: "info" | "warn"; msg: string; meta: Record<string, unknown> }[] = [];
  const info = vi.spyOn(silentLog, "info").mockImplementation((msg, meta) => void lines.push({ level: "info", msg, meta: meta ?? {} }));
  const warn = vi.spyOn(silentLog, "warn").mockImplementation((msg, meta) => void lines.push({ level: "warn", msg, meta: meta ?? {} }));
  try {
    await start();
  } finally {
    info.mockRestore();
    warn.mockRestore();
  }
  return lines;
}

describe("at the start, a team's unchanged copy of a built-in skill goes", () => {
  const DELETED = "the start deleted a team's unchanged copy of a built-in skill, so the team reads the organization's skill";
  const CHANGED = "a built-in skill has local changes";
  const USED = "a team's unchanged copy of a built-in skill stays, because a stage uses it";
  /** A team's copy as an install wrote it before the built-in skills: a catalog copy at version 1, held by the agents. */
  async function anOldCopy(teamId: string, agentIds: string[]): Promise<string> {
    const entry = shippedSkills().find((candidate) => candidate.slug === SLUG)!;
    const id = newId();
    const versionId = newId();
    await ctx.db.insert(skills).values({ id, companyId, teamId, slug: SLUG, name: entry.frontmatter.name, description: entry.frontmatter.description, origin: "catalog", originRef: SLUG, tags: entry.frontmatter.tags });
    await ctx.db.insert(skillVersions).values({ id: versionId, companyId, skillId: id, versionNumber: 1, declaredVersion: entry.frontmatter.version ?? null, summary: "Installed from catalog" });
    await ctx.db.insert(skillFiles).values(entry.files.map((file) => ({ id: newId(), companyId, versionId, path: file.path, body: file.body })));
    await ctx.db.update(skills).set({ currentVersionId: versionId }).where(eq(skills.id, id));
    if (agentIds.length > 0) await ctx.db.insert(agentSkills).values(agentIds.map((agentId) => ({ agentId, skillId: id })));
    return id;
  }
  const addLine = async (skillId: string, line: string) => {
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    await ctx.services.skills.write(companyId, skillId, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, line) } : file)) }, person());
  };
  const teamCopies = async () => (await ctx.db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, SLUG)))).map((row) => row.id).sort();

  it("deletes the unchanged copy, keeps the changed copy, and a second start changes nothing", async () => {
    const first = await aTeam("Unchanged copy");
    const second = await aTeam("Changed copy");
    const third = await aTeam("No copy");
    const own = await ofOrganization();
    await addLine(own.id, "The organization wrote this line.");
    const unchanged = await anOldCopy(first.teamId, [first.agent]);
    const changed = await anOldCopy(second.teamId, [second.agent]);
    await addLine(changed, "The second team wrote this line.");
    expect(await reads(first.agent)).not.toContain("The organization wrote this line.");

    const lines = await logOfStart();

    expect(await reads(first.agent)).toContain("The organization wrote this line.");
    expect(await reads(second.agent)).toContain("The second team wrote this line.");
    expect(await reads(second.agent)).not.toContain("The organization wrote this line.");
    expect(await reads(third.agent)).toContain("The organization wrote this line.");
    expect(await teamCopies()).toEqual([own.id, changed].sort());
    expect(await ctx.db.select({ id: agentSkills.skillId }).from(agentSkills).where(eq(agentSkills.skillId, unchanged))).toEqual([]);
    expect(lines.filter((line) => line.msg === DELETED)).toEqual([{ level: "info", msg: DELETED, meta: { companyId, teamId: first.teamId, skillId: unchanged, slug: SLUG, routinesMoved: 0, tasksMoved: 0 } }]);
    expect(lines.filter((line) => line.msg === CHANGED).map((line) => [line.level, line.meta.skillId, line.meta.teamId])).toEqual([["warn", changed, second.teamId], ["warn", own.id, null]]);

    const again = await logOfStart();
    expect(again.filter((line) => line.msg === DELETED)).toEqual([]);
    expect(again.filter((line) => line.msg === CHANGED)).toHaveLength(2);
    expect(await teamCopies()).toEqual([own.id, changed].sort());
    expect(await versionsOf(changed)).toBe(2);
    expect(await versionsOf(own.id)).toBe(2);
  });

  it("keeps a copy that a team wrote itself under the slug", async () => {
    const { teamId, agent } = await aTeam("Own skill");
    const body = `---\nname: ${SLUG}\ndescription: The skill of the team.\n---\n\n# It\n\nThe method of the team.\n`;
    const written = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, person(), { teamId });
    const lines = await logOfStart();
    expect(await reads(agent)).toContain("The method of the team.");
    expect(lines.filter((line) => line.msg === CHANGED).map((line) => line.meta)).toEqual([{ companyId, teamId, skillId: written.id, slug: SLUG, origin: "authored" }]);
  });

  it("keeps an unchanged copy that a stage points at, and says so in the log", async () => {
    const { teamId, agent } = await aTeam("In use", "watch-competitors");
    const copy = await anOldCopy(teamId, [agent]);
    const [stage] = await ctx.db.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.companyId, companyId)).limit(1);
    await ctx.db.update(pipelineStages).set({ skillId: copy }).where(eq(pipelineStages.id, stage!.id));
    const lines = await logOfStart();
    expect(await teamCopies()).toContain(copy);
    expect(lines.filter((line) => line.msg === USED).map((line) => line.meta)).toEqual([{ companyId, teamId, skillId: copy, slug: SLUG, stages: 1 }]);
    expect(lines.filter((line) => line.msg === DELETED)).toEqual([]);
  });

  it("deletes an unchanged copy that a task and a routine point at, and they point at the organization's skill", async () => {
    const { teamId, agent, functionId } = await aTeam("In use", "watch-competitors");
    const own = await ofOrganization();
    const copy = await anOldCopy(teamId, [agent]);
    const routine = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "A routine of the test", taskTitle: "The work of the routine", businessFunctionId: functionId }), person());
    await ctx.db.insert(routineSkills).values({ routineId: routine.routine.id, skillId: copy });
    const [task] = await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.companyId, companyId)).limit(1);
    await ctx.db.update(tasks).set({ skillId: copy }).where(eq(tasks.id, task!.id));

    const lines = await logOfStart();

    expect(await teamCopies()).toEqual([own.id]);
    expect(await ctx.db.select({ skillId: tasks.skillId }).from(tasks).where(eq(tasks.id, task!.id))).toEqual([{ skillId: own.id }]);
    expect(await ctx.db.select({ skillId: routineSkills.skillId }).from(routineSkills).where(eq(routineSkills.routineId, routine.routine.id))).toEqual([{ skillId: own.id }]);
    expect(lines.filter((line) => line.msg === DELETED).map((line) => line.meta)).toEqual([expect.objectContaining({ skillId: copy, routinesMoved: 1, tasksMoved: 1 })]);
  });

  it("writes 1 log line for each row it writes, each copy it turns on and each copy it updates", async () => {
    const written = await ofOrganization("memory-protocol");
    const off = await ofOrganization("learning-from-results");
    const updated = await ofOrganization();
    await ctx.db.delete(skills).where(eq(skills.id, written.id));
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, off.id));
    shipNext();
    const lines = await logOfStart();
    expect(lines.map((line) => [line.level, line.msg, line.meta.slug, line.meta.teamId ?? null])).toEqual([
      ["info", "a built-in skill was off, and the server turned it on", "learning-from-results", null],
      ["info", "the start wrote a built-in skill that the organization did not have", "memory-protocol", null],
      ["info", "a skill took the shipped version", SLUG, null],
    ]);
    expect(lines.at(-1)!.meta).toMatchObject({ companyId, skillId: updated.id, declaredVersion: String(Number(updated.declaredVersion) + 1) });
    expect(await logOfStart()).toEqual([]);
  });
});

describe("the update of a built-in skill that the organization wrote itself", () => {
  it("leaves the skill as it was when the shipped file cannot be written", async () => {
    await ctx.db.delete(skills).where(eq(skills.id, (await ofOrganization()).id));
    const body = `---\nname: ${SLUG}\ndescription: The skill of the organization.\n---\n\n# Ours\n\nThe method of the organization.\n`;
    const own = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, person());
    shipped = shipped.map((entry) => (entry.slug === SLUG ? { ...entry, files: [{ path: "SKILL.md", body: "A file with no frontmatter." }] } : entry));
    await expect(ctx.services.skills.installUpdate(companyId, own.id, person())).rejects.toThrow();
    expect(await ctx.db.select({ origin: skills.origin, originRef: skills.originRef }).from(skills).where(eq(skills.id, own.id))).toEqual([{ origin: "authored", originRef: null }]);
  });
});

describe("2 servers that start at the same time", () => {
  it("give an unchanged copy the shipped version once", async () => {
    const own = await ofOrganization();
    shipNext();
    // The second server read the list before the first server wrote the version.
    const stale = await ctx.services.skills.list(companyId, null);
    await start();
    expect(await versionsOf(own.id)).toBe(2);
    const list = vi.spyOn(ctx.services.skills, "list").mockResolvedValueOnce(stale);
    try {
      expect(await ctx.services.skills.updateUnedited(companyId, null)).toEqual({ updated: [], skipped: [], failed: [] });
    } finally {
      list.mockRestore();
    }
    expect(await versionsOf(own.id)).toBe(2);
  });
});

describe("an agent never runs with no method", () => {
  it("a new organization is not made when its built-in skills cannot be written", async () => {
    shipped = shipped.map((entry) => (entry.slug === SLUG ? { ...entry, files: [{ path: "SKILL.md", body: "A file with no frontmatter." }] } : entry));
    const refused = await ctx.request("POST", "/api/v1/companies", { name: "Second", slug: "second" });
    expect(refused.status).toBe(400);
    expect(await ctx.db.select({ id: companies.id }).from(companies).where(eq(companies.slug, "second"))).toEqual([]);
    shipped = shippedSkills();
    const made = await ctx.request("POST", "/api/v1/companies", { name: "Second", slug: "second" });
    expect(made.status, await made.clone().text()).toBe(201);
    const organizationId = ((await made.json()) as { id: string }).id;
    expect((await ctx.services.skills.list(organizationId, null)).map((skill) => skill.slug)).toEqual(builtInOf(() => shipped).map((entry) => entry.slug));
  });

  it("the start throws a sentence for the log when the shipped skills cannot be read", () => {
    const unreadable = createSkillService({ db: ctx.db, log: silentLog, git: {} as never, secrets: { readValue: async () => null }, tenancy: defaultTenancy, tasks: { cancelWithin: ctx.services.tasks.cancelWithin, doneWithin: ctx.services.tasks.doneWithin, createWithin: ctx.services.tasks.createWithin }, solutionCatalog: () => [], catalog: () => {
      throw new Error("ENOENT: no such file or directory, scandir 'skills'");
    } });
    expect(() => unreadable.readCatalogAtStart()).toThrow("The server cannot read the shipped skills, so no agent would have a method: ENOENT: no such file or directory, scandir 'skills'");
    shipped = shippedSkills();
    expect(ctx.services.skills.readCatalogAtStart()).toBe(shipped.length);
  });

  it("the read of an agent's skills logs an error for a built-in skill with no row", async () => {
    const { teamId, agent } = await aTeam("A row is gone");
    await ctx.db.delete(skills).where(eq(skills.id, (await ofOrganization()).id));
    const error = vi.spyOn(silentLog, "error").mockImplementation(() => {});
    try {
      expect((await ctx.services.skills.forAgent(companyId, agent)).map((skill) => skill.slug)).not.toContain(SLUG);
      expect(error.mock.calls).toEqual([["a built-in skill has no row that is on, so the agent reads no such skill", { companyId, teamId, slug: SLUG }]]);
    } finally {
      error.mockRestore();
    }
  });
});
