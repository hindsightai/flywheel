import { and, eq } from "drizzle-orm";
import { hypotheses, newId, skillVersions, taskInteractions, tasks, teams } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** Part C: the agent changes its team's skills. */
let ctx: TestContext;
let companyId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };
let outsider: { id: string; apiKey: { token: string } };
let teamId: string;
let otherTeamId: string;
let functionId: string;
let skillId: string;

const BANK = "hos-acme-media-network";
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const skillMd = (slug: string, line: string) => `---\nname: ${slug}\ndescription: How the team writes a hook.\n---\n\n# Writing a hook\n\n${line}\n`;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "agentskills", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as typeof lead;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as typeof writer;
  outsider = (await hireAgent(ctx, companyId, { name: "Outsider", title: "Outsider" })) as typeof outsider;
  teamId = (await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [lead.id, writer.id] })).id;
  otherTeamId = (await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [outsider.id] })).id;
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Videos", slug: "videos" })).id;
  const made = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the question.") }] }, person(), { teamId });
  skillId = made.id;
  await ctx.services.skills.putAgents(companyId, skillId, [lead.id, writer.id], null);
});
afterAll(() => ctx.close());

const write = (agent: { apiKey: { token: string } }, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/skills", body, asAgent(agent.apiKey.token));
const promptOf = async (agentId: string, slug: string) => (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === slug)?.body;
const holdSkillChanges = (businessFunctionId: string | null = functionId) =>
  ctx.services.rules.create(companyId, { businessFunctionId, text: "Ask me before an agent changes a skill.", act: "change_skill" }, person());

/** Wait for an item with this document id in a bank, bounded. Retains run after the commit. */
async function retainedAs(bankId: string, documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const item = ctx.hindsight.retained(bankId).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("the reason link of a skill change (PRD 4.11)", () => {
  async function aHypothesis(): Promise<string> {
    const id = newId();
    await ctx.db.insert(hypotheses).values({ id, companyId, teamId, businessFunctionId: functionId, slug: "number-hooks", title: "Number hooks", statement: "A number in the hook keeps viewers.", measureKey: "views", expected: {}, scope: "piece", status: "testing" });
    return id;
  }
  const newest = async () => (await ctx.db.select().from(skillVersions).where(eq(skillVersions.skillId, skillId))).sort((a, b) => b.versionNumber - a.versionNumber)[0]!;

  it("write_skill stores the hypothesis it names as its reason, also through a held request", async () => {
    const hypothesisId = await aHypothesis();
    const res = await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number.", hypothesisId });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await newest()).toMatchObject({ reasonHypothesisId: hypothesisId, reasonGoalId: null, reasonExperimentId: null });
    await holdSkillChanges();
    const held = (await (await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the big number.") }], reason: "Bigger numbers did better.", hypothesisId })).json()) as { request: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held.request.id}/accept`, {})).status).toBe(200);
    expect(await newest()).toMatchObject({ versionNumber: 3, reasonHypothesisId: hypothesisId });
  });

  it("writes a held change on the yes with no link when its hypothesis was deleted while the request waited", async () => {
    const hypothesisId = await aHypothesis();
    await holdSkillChanges();
    const held = (await (await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the big number.") }], reason: "Bigger numbers did better.", hypothesisId })).json()) as { request: { id: string } };
    await ctx.db.delete(hypotheses).where(eq(hypotheses.id, hypothesisId));
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held.request.id}/accept`, {});
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    expect(await newest()).toMatchObject({ reasonHypothesisId: null, summary: "Bigger numbers did better." });
  });

  it("refuses a reason link to a hypothesis that is not of the organization with 400", async () => {
    const res = await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "Numbers.", hypothesisId: newId() });
    expect(res.status).toBe(400);
  });
});

describe("the skill tools", () => {
  it("list_skills lists the skills of the agent's team, with the version and who has each one", async () => {
    await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("finding-sources", "Read the source.") }] }, person(), { teamId: otherTeamId });
    const res = await ctx.request("GET", "/api/v1/agents/me/skills", undefined, asAgent(writer.apiKey.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ slug: string; currentVersion: number; agentIds: string[]; builtIn: boolean }> };
    // The list also has the built-in skills of the organization.
    const ofTeam = body.items.filter((skill) => !skill.builtIn);
    expect(ofTeam.map((skill) => skill.slug)).toEqual(["writing-a-hook"]);
    expect(ofTeam[0]).toMatchObject({ currentVersion: 1 });
    expect([...ofTeam[0]!.agentIds].sort()).toEqual([lead.id, writer.id].sort());
    expect(body.items.filter((skill) => skill.builtIn).length).toBeGreaterThan(0);
  });

  it("get_skill reads the current version, or a version by its number", async () => {
    expect((await write(lead, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." })).status).toBe(201);
    const current = await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(writer.apiKey.token));
    expect(current.status).toBe(200);
    const read = (await current.json()) as { versionNumber: number; files: Array<{ body: string }> };
    expect(read.versionNumber).toBe(2);
    expect(read.files[0]!.body).toContain("Open with the number.");
    const first = (await (await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook?version=1", undefined, asAgent(writer.apiKey.token))).json()) as { versionNumber: number; files: Array<{ body: string }> };
    expect(first.versionNumber).toBe(1);
    expect(first.files[0]!.body).toContain("Open with the question.");
    expect((await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(outsider.apiKey.token))).status).toBe(404);
  });

  it("write_skill writes version 2, and the next run of each agent that has the skill reads version 2", async () => {
    const res = await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { skill: { currentVersion: number; lastChange: { author: unknown; summary: string } }; request: unknown };
    expect(body.request).toBeNull();
    expect(body.skill).toMatchObject({ currentVersion: 2, lastChange: { author: { kind: "agent", id: writer.id }, summary: "The five best videos opened with a number." } });
    for (const agentId of [lead.id, writer.id]) expect(await promptOf(agentId, "writing-a-hook")).toContain("Open with the number.");
  });

  it("write_skill adds a new skill of the team, and gives it to the agents named", async () => {
    const res = await write(lead, { slug: "cutting-the-intro", files: [{ path: "SKILL.md", body: skillMd("cutting-the-intro", "Cut the intro under five seconds.") }], agentIds: [writer.id], reason: "Viewers left in the first five seconds on four videos." });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { skill: { teamId: string; origin: string; agentIds: string[] } };
    expect(body.skill).toMatchObject({ teamId, origin: "authored", agentIds: [writer.id] });
    expect(await promptOf(writer.id, "cutting-the-intro")).toContain("Cut the intro");
    expect(await promptOf(lead.id, "cutting-the-intro")).toBeUndefined();
  });

  it("an agent of team 2 adds its own skill with a slug that team 1 has, and team 1's skill does not change", async () => {
    const res = await write(outsider, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with a joke.") }], reason: "A joke works." });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { skill: { id: string; teamId: string; agentIds: string[] } };
    expect(body.skill).toMatchObject({ teamId: otherTeamId, agentIds: [outsider.id] });
    expect(body.skill.id).not.toBe(skillId);
    expect(await promptOf(outsider.id, "writing-a-hook")).toContain("Open with a joke.");
    expect(await promptOf(writer.id, "writing-a-hook")).toContain("Open with the question.");
    expect((await ctx.db.select().from(skillVersions).where(eq(skillVersions.skillId, skillId))).length).toBe(1);
  });

  it("an agent adds a skill to its team with a slug that the organization has", async () => {
    await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("finding-sources", "Read the source.") }] }, person());
    const res = await write(outsider, { slug: "finding-sources", files: [{ path: "SKILL.md", body: skillMd("finding-sources", "Read two sources.") }], reason: "One source was wrong twice." });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { skill: { teamId: string } }).skill.teamId).toBe(otherTeamId);
  });

  it("refuses an agent that is not of the team as a holder, a slug that the frontmatter does not name, a path outside the skill and no reason", async () => {
    const files = [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }];
    expect((await write(lead, { slug: "writing-a-hook", files, agentIds: [outsider.id], reason: "r" })).status).toBe(409);
    expect((await write(lead, { slug: "another-name", files, reason: "r" })).status).toBe(400);
    expect((await write(lead, { slug: "writing-a-hook", files: [...files, { path: "../x.md", body: "x" }], reason: "r" })).status).toBe(400);
    expect((await write(lead, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: "# no frontmatter" }], reason: "r" })).status).toBe(400);
    expect((await write(lead, { slug: "writing-a-hook", files })).status).toBe(400);
    expect((await ctx.db.select().from(skillVersions).where(eq(skillVersions.skillId, skillId))).length).toBe(1);
  });
});

describe("the skill tools of an agent on no team", () => {
  const SLUG = "metrics-and-ledger";
  const alone = async () => (await hireAgent(ctx, companyId, { name: "Alone", title: "Alone" })) as typeof writer;

  it("list_skills lists the skills that the agent reads: the built-in skills of the organization", async () => {
    const agent = await alone();
    const res = await ctx.request("GET", "/api/v1/agents/me/skills", undefined, asAgent(agent.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { items: Array<{ slug: string; teamId: string | null; builtIn: boolean }> };
    // The list has each built-in skill. The prompt leaves out the testing skill, because no function of this agent tests.
    const inPrompt = (await ctx.services.skills.forAgent(companyId, agent.id)).map((skill) => skill.slug);
    expect(inPrompt).not.toContain("testing-two-values-of-a-choice");
    expect(body.items.map((skill) => skill.slug)).toEqual([...inPrompt, "testing-two-values-of-a-choice"].sort());
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.every((skill) => skill.builtIn && skill.teamId === null)).toBe(true);
  });

  it("get_skill reads a built-in skill, and answers 404 for a skill of a team", async () => {
    const agent = await alone();
    const res = await ctx.request("GET", `/api/v1/agents/me/skills/${SLUG}`, undefined, asAgent(agent.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { files: Array<{ path: string; body: string }> }).files[0]).toMatchObject({ path: "SKILL.md", body: expect.stringContaining("# Metrics and the ledger") });
    const ofATeam = await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(agent.apiKey.token));
    expect(ofATeam.status).toBe(404);
    expect(await ofATeam.text()).toContain("You read no skill called writing-a-hook.");
  });

  it("write_skill refuses, and the sentence gives the reason", async () => {
    const agent = await alone();
    const read = await ctx.services.skills.readForAgent(companyId, agent.id, SLUG);
    const res = await write(agent, { slug: SLUG, files: read.files, reason: "The results say so." });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("You are on no team. write_skill changes the skill of 1 team, so you cannot write a skill. A person can change the skill of the organization.");
    expect((await ctx.services.skills.get(companyId, read.id, null)).currentVersion).toBe(read.currentVersion);
  });
});

describe("a rule can hold a skill change", () => {
  it("with no rule, write_skill writes at once", async () => {
    const res = await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." });
    expect(((await res.json()) as { request: unknown }).request).toBeNull();
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => row.kind === "approve")).toEqual([]);
  });

  it("with the rule, write_skill makes a request whose card shows the change as a diff, and the yes writes the version", async () => {
    const rule = await holdSkillChanges();
    const res = await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." });
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { skill: { currentVersion: number }; request: { id: string; status: string; payload: Record<string, unknown> }; message: string };
    expect(body.skill.currentVersion).toBe(1);
    expect(body.request.status).toBe("pending");
    expect(body.message).toContain("The rule says: Ask me before an agent changes a skill.");
    expect(body.request.payload).toMatchObject({
      ruleId: rule.id,
      closesTask: true,
      effect: { kind: "write_skill", teamId, slug: "writing-a-hook", agentId: writer.id, reason: "The five best videos opened with a number." },
      subject: { kind: "document", documentId: null },
    });
    const subject = body.request.payload.subject as { title: string; body: string; previousBody: string };
    expect(subject.title).toBe("The skill writing-a-hook");
    expect(subject.previousBody).toContain("Open with the question.");
    expect(subject.body).toContain("Open with the number.");
    expect(String(body.request.payload.detail)).toContain("The five best videos opened with a number.");
    // Nothing is written before the yes.
    expect(await promptOf(lead.id, "writing-a-hook")).toContain("Open with the question.");
    // A second write while the request waits updates the same request.
    const again = (await (await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the big number.") }], reason: "The five best videos opened with a big number." })).json()) as { request: { id: string } };
    expect(again.request.id).toBe(body.request.id);

    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/accept`, {});
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    for (const agentId of [lead.id, writer.id]) expect(await promptOf(agentId, "writing-a-hook")).toContain("Open with the big number.");
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    expect(detail.versions[0]).toMatchObject({ versionNumber: 2, summary: "The five best videos opened with a big number.", author: { kind: "agent", id: writer.id } });
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, body.request.id));
    const [task] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, request!.taskId)));
    expect(task!.status).toBe("done");
  });

  it("a held new skill shows its files with no diff, and the no writes nothing", async () => {
    await holdSkillChanges(null);
    const res = await write(lead, { slug: "cutting-the-intro", files: [{ path: "SKILL.md", body: skillMd("cutting-the-intro", "Cut the intro.") }], reason: "Viewers left early on four videos." });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { skill: unknown; request: { id: string; payload: { subject: { previousBody: string | null; body: string } } } };
    expect(body.skill).toBeNull();
    expect(body.request.payload.subject.previousBody).toBeNull();
    expect(body.request.payload.subject.body).toContain("Cut the intro.");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/reject`, { reason: "Not yet." })).status).toBe(200);
    expect((await ctx.services.skills.list(companyId, null, { teamId })).map((skill) => skill.slug)).toEqual(["writing-a-hook"]);
  });

  it("with the rule, write_skill on a built-in skill with no copy of the team makes a request that says the skill changes, with the earlier text", async () => {
    const SLUG = "metrics-and-ledger";
    await holdSkillChanges();
    const read = await ctx.services.skills.readForAgent(companyId, writer.id, SLUG);
    const earlier = read.files.find((file) => file.path === "SKILL.md")!.body;
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur team reads the number twice.\n` } : file));
    const res = await write(writer, { slug: SLUG, files, reason: "Two readings were wrong last week." });
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { skill: { id: string; teamId: string | null }; request: { id: string; payload: { title: string; detail: string; subject: { previousBody: string | null; body: string } } } };
    expect(body.request.payload.title).toBe(`Writer wants to change the skill ${SLUG}`);
    expect(body.request.payload.detail.startsWith("The change: Two readings were wrong last week.")).toBe(true);
    expect(body.request.payload.subject.previousBody).toBe(earlier);
    expect(body.request.payload.subject.body).toContain("Our team reads the number twice.");
    // Until the yes, the skill of the slug is the organization's.
    expect(body.skill).toMatchObject({ id: read.id, teamId: null });

    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/accept`, {});
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    const [copy] = await ctx.services.skills.list(companyId, null, { teamId }).then((rows) => rows.filter((row) => row.slug === SLUG));
    expect(copy).toMatchObject({ origin: "catalog", currentVersion: 2, edited: true });
    expect(await promptOf(writer.id, SLUG)).toContain("Our team reads the number twice.");
    expect((await ctx.services.skills.get(companyId, read.id, null)).currentVersion).toBe(read.currentVersion);
  });

  it("a rule of another team's function does not hold the change", async () => {
    const otherFunction = await createBusinessFunction(ctx, companyId, { teamId: otherTeamId, name: "Search", slug: "search" });
    await holdSkillChanges(otherFunction.id);
    expect((await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "r" })).status).toBe(201);
  });
});

describe("every change goes to memory and to the team page", () => {
  it("a skill version by an agent shows on the team page with its reason, and its memory has the tags fn:, agent: and kind:change", async () => {
    await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." });
    const progress = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/progress`)).json()) as { changes: Array<Record<string, unknown>> };
    const skillChanges = progress.changes.filter((change) => change.kind === "skill");
    // The person wrote version 1. That is a change too.
    expect(skillChanges).toEqual([
      expect.objectContaining({ kind: "skill", title: "writing-a-hook", revisionNumber: 1, reason: "Created", author: { kind: "user", id: ctx.operator.id } }),
      expect.objectContaining({ kind: "skill", title: "writing-a-hook", revisionNumber: 2, reason: "The five best videos opened with a number.", author: { kind: "agent", id: writer.id } }),
    ]);

    const item = await retainedAs(BANK, `change:skill:${skillId}:v2`);
    expect(item?.tags).toEqual(expect.arrayContaining(["fn:videos", "agent:writer", "company", "kind:change"]));
    expect(item?.content).toContain("Reason: The five best videos opened with a number.");
    expect(item?.content).toContain("Open with the number.");
    // Task B4: the person's version is retained too, with the person as the speaker.
    expect((await retainedAs(BANK, `change:skill:${skillId}:v1`))?.metadata).toMatchObject({ authority: "person" });
  });

  it("an install of a catalog skill is not a change on the team page", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name: "Fresh" } }, person());
    const progress = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/progress`)).json()) as { changes: Array<{ kind: string }> };
    expect(progress.changes.filter((change) => change.kind === "skill")).toEqual([]);
  });

  it("a held skill change goes to memory after the yes", async () => {
    await holdSkillChanges();
    const body = (await (await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." })).json()) as { request: { id: string } };
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.hindsight.retained(BANK).some((i) => i.documentId === `change:skill:${skillId}:v2`)).toBe(false);
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/accept`, {});
    const item = await retainedAs(BANK, `change:skill:${skillId}:v2`);
    expect(item?.tags).toEqual(expect.arrayContaining(["fn:videos", "agent:writer", "kind:change"]));
  });

  it("a routine an agent creates or changes goes to memory as a change, with the reason", async () => {
    await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
    const created = await ctx.request(
      "POST",
      `/api/v1/companies/${companyId}/routines`,
      { name: "Weekly review", instructions: "Read the numbers.", taskTitle: "Weekly review: {date}", agentId: writer.id, businessFunctionId: functionId, trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, enabled: true }, reason: "The team needs one look a week." },
      asAgent(lead.apiKey.token),
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const routine = (await created.json()) as { id: string };
    const first = await retainedAs(BANK, `change:routine:${routine.id}:r1`);
    expect(first?.tags).toEqual(expect.arrayContaining(["fn:videos", "agent:lead", `routine:${routine.id}`, "kind:change"]));
    expect(first?.content).toContain("Reason: The team needs one look a week.");

    const patched = await ctx.request("PATCH", `/api/v1/companies/${companyId}/routines/${routine.id}`, { instructions: "Read the numbers, then the three best videos.", summary: "The numbers alone did not say why." }, asAgent(lead.apiKey.token));
    expect(patched.status, await patched.clone().text()).toBe(200);
    const second = await retainedAs(BANK, `change:routine:${routine.id}:r2`);
    expect(second?.content).toContain("Reason: The numbers alone did not say why.");
    expect(second?.content).toContain("Read the numbers, then the three best videos.");
  });
});
