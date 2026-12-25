import { and, eq } from "drizzle-orm";
import { businessFunctions, functionPathSteps, hypotheses, newId, pipelineStages, skills, skillVersions, taskInteractions, tasks, teams } from "@hindsightai/db";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, skillAsAnAgentReadsIt, startRun } from "../support/fixtures";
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

describe("the task of a skill version", () => {
  const newest = async () => (await ctx.db.select().from(skillVersions).where(eq(skillVersions.skillId, skillId))).sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  const body = (line: string) => ({ slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", line) }], reason: "The boss said so." });
  async function onATask(): Promise<{ taskId: string; key: Record<string, string> }> {
    const task = await createTask(ctx, companyId, { title: "Change how the team writes a hook", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } });
    const run = await startRun(ctx, companyId, writer.id, task.id);
    return { taskId: task.id, key: boundAgent(writer.apiKey.token, run.id) };
  }

  it("write_skill stores the task of the run on the version", async () => {
    const { taskId, key } = await onATask();
    expect((await ctx.request("POST", "/api/v1/agents/me/skills", body("Open with the number."), key)).status).toBe(201);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId });
  });

  it("write_skill with no run stores no task", async () => {
    expect((await write(writer, body("Open with the number."))).status).toBe(201);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId: null });
  });

  it("a held write keeps the task of the run when the boss says yes", async () => {
    const { taskId, key } = await onATask();
    await holdSkillChanges();
    const held = (await (await ctx.request("POST", "/api/v1/agents/me/skills", body("Open with the number."), key)).json()) as { request: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held.request.id}/accept`, {})).status).toBe(200);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId });
  });

  it("a held write stores no task when the task was deleted while the request waited", async () => {
    const { taskId, key } = await onATask();
    await holdSkillChanges();
    const held = (await (await ctx.request("POST", "/api/v1/agents/me/skills", body("Open with the number."), key)).json()) as { request: { id: string } };
    await ctx.db.delete(tasks).where(eq(tasks.id, taskId));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held.request.id}/accept`, {})).status).toBe(200);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId: null });
  });

  it("an edit by the boss stores no task", async () => {
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${skillId}`, { files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }] });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId: null });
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

  it("get_skill reads SKILL.md of the current version, or of a version by its number", async () => {
    expect((await write(lead, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." })).status).toBe(201);
    const current = await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(writer.apiKey.token));
    expect(current.status).toBe(200);
    const read = (await current.json()) as { versionNumber: number; file: { path: string; body: string }; otherFiles: unknown[] };
    expect(read.versionNumber).toBe(2);
    expect(read.file.path).toBe("SKILL.md");
    expect(read.file.body).toContain("Open with the number.");
    expect(read.otherFiles).toEqual([]);
    const first = (await (await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook?version=1", undefined, asAgent(writer.apiKey.token))).json()) as { versionNumber: number; file: { body: string } };
    expect(first.versionNumber).toBe(1);
    expect(first.file.body).toContain("Open with the question.");
    expect((await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(outsider.apiKey.token))).status).toBe(404);
  });

  it("get_skill gives the path and the size of each other file with no text, and gives 1 file by its path", async () => {
    const numbers = "# Hooks with a number\n\nGive the number first.\n";
    const questions = "# Hooks with a question\n\nAsk what the viewer asks.\n";
    const files = [
      { path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") },
      { path: "references/numbers.md", body: numbers },
      { path: "references/questions.md", body: questions },
    ];
    const wrote = await write(lead, { slug: "writing-a-hook", files, reason: "The five best videos opened with a number." });
    expect(wrote.status, await wrote.clone().text()).toBe(201);
    // write_skill answers with the sizes of the files that it wrote, and with no text of a file.
    const sizes = files.map((file) => ({ path: file.path, characters: file.body.length }));
    expect(((await wrote.json()) as { skill: { files: unknown[] } }).skill.files).toEqual(sizes);

    const get = (query: string) => ctx.request("GET", `/api/v1/agents/me/skills/writing-a-hook${query}`, undefined, asAgent(writer.apiKey.token));
    const whole = await get("");
    const text = await whole.clone().text();
    expect(text).not.toContain("Give the number first.");
    expect(text).not.toContain("Ask what the viewer asks.");
    const read = (await whole.json()) as Record<string, unknown>;
    expect(read).toMatchObject({ slug: "writing-a-hook", versionNumber: 2, file: files[0], otherFiles: sizes.slice(1) });
    expect(read).not.toHaveProperty("files");

    const one = await get(`?path=${encodeURIComponent("references/questions.md")}`);
    expect(one.status).toBe(200);
    expect(await one.json()).toEqual({ slug: "writing-a-hook", versionNumber: 2, file: files[2] });
    expect(await (await get("?path=SKILL.md&version=1")).json()).toEqual({ slug: "writing-a-hook", versionNumber: 1, file: { path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the question.") } });

    const none = await get("?path=references/titles.md");
    expect(none.status).toBe(404);
    expect(await none.text()).toContain("The skill writing-a-hook has no file references/titles.md at version 2. Its files: SKILL.md, references/numbers.md, references/questions.md.");
    expect((await get("?path=references/numbers.md&version=1")).status).toBe(404);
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
    expect(((await res.json()) as { file: { path: string; body: string } }).file).toMatchObject({ path: "SKILL.md", body: expect.stringContaining("# Metrics and the ledger") });
    const ofATeam = await ctx.request("GET", "/api/v1/agents/me/skills/writing-a-hook", undefined, asAgent(agent.apiKey.token));
    expect(ofATeam.status).toBe(404);
    expect(await ofATeam.text()).toContain("You read no skill called writing-a-hook.");
  });

  it("write_skill refuses, and the sentence gives the reason", async () => {
    const agent = await alone();
    const read = await skillAsAnAgentReadsIt(ctx, companyId, agent.id, SLUG);
    const res = await write(agent, { slug: SLUG, files: read.files, reason: "The results say so." });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("You are on no team. write_skill changes the skill of 1 team, so you cannot change a skill. The boss can change the skill of the organization.");
    expect((await ctx.services.skills.get(companyId, read.id, null)).currentVersion).toBe(read.currentVersion);
  });

  it("edit_skill refuses, and the sentence gives the tool that the agent called", async () => {
    const agent = await alone();
    const res = await ctx.request("POST", `/api/v1/agents/me/skills/${SLUG}/edit`, { file: "SKILL.md", mode: "append", text: "One more line.", reason: "The results say so." }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("You are on no team. edit_skill changes the skill of 1 team, so you cannot change a skill.");
  });
});

/** The payload of a held change, as the boss reads it on the request. The answer of write_skill does not carry it. */
const payloadOf = async (requestId: string) => (await ctx.db.select({ payload: taskInteractions.payload }).from(taskInteractions).where(eq(taskInteractions.id, requestId)))[0]!.payload as Record<string, unknown> & { title: string; detail: string; subject: { title: string; body: string; previousBody: string | null } };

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
    const text = await res.clone().text();
    const body = (await res.json()) as { skill: { currentVersion: number }; request: { id: string; taskId: string; status: string; title: string }; message: string };
    expect(body.skill.currentVersion).toBe(1);
    // The answer gives the request and no text of a file.
    expect(Object.keys(body.request).sort()).toEqual(["id", "status", "taskId", "title"]);
    expect(body.request).toMatchObject({ status: "pending", title: "Writer wants to change the skill writing-a-hook" });
    expect(text).not.toContain("Open with the number.");
    expect(text).not.toContain("Open with the question.");
    expect(body.message).toContain("The rule says: Ask me before an agent changes a skill.");
    const payload = await payloadOf(body.request.id);
    expect(payload).toMatchObject({
      ruleId: rule.id,
      closesTask: true,
      effect: { kind: "write_skill", teamId, slug: "writing-a-hook", agentId: writer.id, reason: "The five best videos opened with a number." },
      subject: { kind: "document", documentId: null },
    });
    const subject = payload.subject;
    expect(subject.title).toBe("The skill writing-a-hook");
    expect(subject.previousBody).toContain("Open with the question.");
    expect(subject.body).toContain("Open with the number.");
    expect(String(payload.detail)).toContain("The five best videos opened with a number.");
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
    const body = (await res.json()) as { skill: unknown; request: { id: string } };
    expect(body.skill).toBeNull();
    const { subject } = await payloadOf(body.request.id);
    expect(subject.previousBody).toBeNull();
    expect(subject.body).toContain("Cut the intro.");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/reject`, { reason: "Not yet." })).status).toBe(200);
    expect((await ctx.services.skills.list(companyId, null, { teamId })).map((skill) => skill.slug)).toEqual(["writing-a-hook"]);
  });

  it("with the rule, write_skill on a built-in skill with no copy of the team makes a request that says the skill changes, with the earlier text", async () => {
    const SLUG = "metrics-and-ledger";
    await holdSkillChanges();
    const read = await skillAsAnAgentReadsIt(ctx, companyId, writer.id, SLUG);
    const earlier = read.files.find((file) => file.path === "SKILL.md")!.body;
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur team reads the number twice.\n` } : file));
    const res = await write(writer, { slug: SLUG, files, reason: "Two readings were wrong last week." });
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { skill: { id: string; teamId: string | null }; request: { id: string; title: string } };
    expect(body.request.title).toBe(`Writer wants to change the skill ${SLUG}`);
    const payload = await payloadOf(body.request.id);
    expect(payload.title).toBe(`Writer wants to change the skill ${SLUG}`);
    expect(payload.detail.startsWith("The change: Two readings were wrong last week.")).toBe(true);
    expect(payload.subject.previousBody).toBe(earlier);
    expect(payload.subject.body).toContain("Our team reads the number twice.");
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

describe("every change shows on the team page", () => {
  it("a skill version by an agent shows on the team page with its reason", async () => {
    await write(writer, { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the number.") }], reason: "The five best videos opened with a number." });
    const progress = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/progress`)).json()) as { changes: Array<Record<string, unknown>> };
    const skillChanges = progress.changes.filter((change) => change.kind === "skill");
    // The person wrote version 1. That is a change too.
    expect(skillChanges).toEqual([
      expect.objectContaining({ kind: "skill", title: "writing-a-hook", revisionNumber: 1, reason: "Created", author: { kind: "user", id: ctx.operator.id } }),
      expect.objectContaining({ kind: "skill", title: "writing-a-hook", revisionNumber: 2, reason: "The five best videos opened with a number.", author: { kind: "agent", id: writer.id } }),
    ]);
  });

  it("an install of a catalog skill is not a change on the team page", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, want: "Sort the mail each morning.", team: { kind: "new", name: "Fresh" } }, person());
    const progress = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/progress`)).json()) as { changes: Array<{ kind: string }> };
    expect(progress.changes.filter((change) => change.kind === "skill")).toEqual([]);
  });
});

describe("edit_skill changes 1 part of a skill of the team", () => {
  const edit = (agent: { apiKey: { token: string } }, slug: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    ctx.request("POST", `/api/v1/agents/me/skills/${slug}/edit`, body, headers ?? asAgent(agent.apiKey.token));
  const newest = async (id = skillId) => (await ctx.db.select().from(skillVersions).where(eq(skillVersions.skillId, id))).sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  const mainOf = async (id = skillId) => (await ctx.services.skills.get(companyId, id, null)).files.find((file) => file.path === "SKILL.md")!.body;
  async function onATask(agent: { id: string; apiKey: { token: string } }): Promise<{ taskId: string; key: Record<string, string> }> {
    const task = await createTask(ctx, companyId, { title: "Change how the team writes a hook", businessFunctionId: functionId, assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    return { taskId: task.id, key: boundAgent(agent.apiKey.token, run.id) };
  }

  it("replace swaps the text of find, writes a version with the reason as its summary and the task of the run, and keeps the rest of the file", async () => {
    const { taskId, key } = await onATask(writer);
    const res = await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "Open with the question.", text: "Open with the answer.", reason: "The boss sent back 3 pieces for the opening." }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await res.json()).toMatchObject({ skill: { currentVersion: 2 }, request: null });
    expect(await newest()).toMatchObject({ versionNumber: 2, summary: "The boss sent back 3 pieces for the opening.", taskId, authorKind: "agent", authorId: writer.id });
    expect(await mainOf()).toBe(skillMd("writing-a-hook", "Open with the answer."));
  });

  it("replace with no find replaces the whole file, and append puts the text under the file after 1 empty line", async () => {
    expect((await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "replace", text: skillMd("writing-a-hook", "Open with a number."), reason: "A new method." })).status).toBe(201);
    expect(await mainOf()).toBe(skillMd("writing-a-hook", "Open with a number."));
    expect((await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "End on the answer.", reason: "The boss asked for it twice." })).status).toBe(201);
    expect(await mainOf()).toBe(`${skillMd("writing-a-hook", "Open with a number.").trimEnd()}\n\nEnd on the answer.`);
    expect((await newest()).versionNumber).toBe(3);
  });

  it("refuses a find that matches nothing, a find that matches twice, and a file the skill does not have, and writes nothing", async () => {
    const none = await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "Close with a joke.", text: "x", reason: "r" });
    expect(none.status).toBe(400);
    expect(await none.text()).toContain("The text of find matches 0 places in SKILL.md. It must match exactly 1 place.");
    const twice = await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "a hook", text: "x", reason: "r" });
    expect(twice.status).toBe(400);
    expect(await twice.text()).toContain("matches 2 places");
    const missing = await edit(writer, "writing-a-hook", { file: "references/a.md", mode: "append", text: "x", reason: "r" });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("Its files: SKILL.md.");
    expect((await newest()).versionNumber).toBe(1);
  });

  it("refuses a slug of another team, and leaves that team's skill as it was", async () => {
    const other = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("finding-sources", "Read the source.") }] }, person(), { teamId: otherTeamId });
    const res = await edit(writer, "finding-sources", { file: "SKILL.md", mode: "append", text: "Read it twice.", reason: "r" });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Your team has no skill finding-sources.");
    expect((await newest(other.id)).versionNumber).toBe(1);
  });

  it("the first edit of a built-in skill makes the team's copy from the organization's text", async () => {
    const [builtIn] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, "starting-and-ending-a-task")));
    expect(builtIn?.teamId).toBeNull();
    const res = await edit(lead, "starting-and-ending-a-task", { file: "SKILL.md", mode: "append", text: "Read the stage skill first.", reason: "The boss asked for it." });
    expect(res.status, await res.clone().text()).toBe(201);
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, "starting-and-ending-a-task")));
    expect(copy).toBeDefined();
    expect(await mainOf(copy!.id)).toBe(`${(await mainOf(builtIn!.id)).trimEnd()}\n\nRead the stage skill first.`);
  });

  it("a rule with the act change_skill holds the edit, the request holds the files after the edit, and the yes writes them", async () => {
    await holdSkillChanges();
    const res = await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "Open with the question.", text: "Open with the answer.", reason: "The boss sent back 3 pieces for the opening." });
    expect(res.status, await res.clone().text()).toBe(202);
    const body = (await res.json()) as { request: { id: string } };
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, body.request.id));
    const payload = request!.payload as { effect: { kind: string; files: Array<{ path: string; body: string }> } };
    expect(payload.effect.kind).toBe("write_skill");
    expect(payload.effect.files).toEqual([{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with the answer.") }]);
    expect((await newest()).versionNumber).toBe(1);
    // A second edit while the request waits is made on the files of the request.
    expect((await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "End on the answer.", reason: "And the ending." })).status).toBe(202);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${body.request.id}/accept`, {})).status).toBe(200);
    expect(await mainOf()).toBe(`${skillMd("writing-a-hook", "Open with the answer.").trimEnd()}\n\nEnd on the answer.`);
  });

  /** The lead of the function, a stage whose skill is writing-a-hook, and the open task of the step how-each-stage-is-done. */
  async function onTheStepTask(): Promise<{ taskId: string; key: Record<string, string> }> {
    await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
    const pipeline = await ctx.services.pipelines.createPipeline(companyId, { key: "hooks", name: "Hooks", description: "", intakeForm: [], stages: [{ key: "draft", name: "Draft", description: "", ownerAgentId: writer.id, isTerminal: false, slaMinutes: null, position: 0 }, { key: "done", name: "Done", description: "", ownerAgentId: null, isTerminal: true, slaMinutes: null, position: 1 }] }, person());
    await ctx.db.update(businessFunctions).set({ pipelineId: pipeline.id }).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, pipeline.stages.find((stage) => stage.key === "draft")!.id));
    const step = await onATask(lead);
    await ctx.db.insert(functionPathSteps).values({ id: newId(), companyId, businessFunctionId: functionId, stepKey: "how-each-stage-is-done", status: "open", taskId: step.taskId });
    return step;
  }

  it("the lead's change of a stage skill on the task of the step how-each-stage-is-done is not held: the sections are the team's own work", async () => {
    await holdSkillChanges();
    const { taskId, key } = await onTheStepTask();
    const res = await edit(lead, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "Open with the question.", text: "Open with the answer.", reason: "From the channel study." }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await newest()).toMatchObject({ versionNumber: 2, taskId });
    // write_skill on that task is not held either.
    const whole = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("writing-a-hook", "Open with a number.") }], reason: "From the channel study." }, key);
    expect(whole.status, await whole.clone().text()).toBe(201);
    // The same edit on another task is held.
    const other = await onATask(lead);
    expect((await edit(lead, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "End on the answer.", reason: "r" }, other.key)).status).toBe(202);
  });

  it("on the step task, a change by an agent that is not the lead, or of a skill of no stage, is held as usual", async () => {
    await holdSkillChanges();
    const { taskId } = await onTheStepTask();
    await ctx.services.tasks.patch(companyId, taskId, { assignee: { kind: "agent", id: writer.id } }, person());
    const run = await startRun(ctx, companyId, writer.id, taskId);
    expect((await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "End on the answer.", reason: "r" }, boundAgent(writer.apiKey.token, run.id))).status).toBe(202);
    await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("cutting-the-intro", "Cut the intro.") }] }, person(), { teamId });
    await ctx.services.tasks.patch(companyId, taskId, { assignee: { kind: "agent", id: lead.id } }, person());
    const leadRun = await startRun(ctx, companyId, lead.id, taskId);
    expect((await edit(lead, "cutting-the-intro", { file: "SKILL.md", mode: "append", text: "Cut it short.", reason: "r" }, boundAgent(lead.apiKey.token, leadRun.id))).status).toBe(202);
  });

  it("an edit on the step task that is not held changes the current version and leaves a waiting request as it is", async () => {
    await holdSkillChanges();
    const held = (await (await edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "A change the boss has not approved.", reason: "r" })).json()) as { request: { id: string } };
    const before = await payloadOf(held.request.id);
    const { key } = await onTheStepTask();
    const res = await edit(lead, "writing-a-hook", { file: "SKILL.md", mode: "replace", find: "Open with the question.", text: "Open with the answer.", reason: "From the channel study." }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await mainOf()).toBe(skillMd("writing-a-hook", "Open with the answer."));
    expect(await payloadOf(held.request.id)).toEqual(before);
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, held.request.id));
    expect(request!.status).toBe("pending");
  });

  it("two edits at once both land", async () => {
    const results = await Promise.all([
      edit(writer, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "Line one.", reason: "r1" }),
      edit(lead, "writing-a-hook", { file: "SKILL.md", mode: "append", text: "Line two.", reason: "r2" }),
    ]);
    expect(results.map((res) => res.status)).toEqual([201, 201]);
    const body = await mainOf();
    expect(body).toContain("Line one.");
    expect(body).toContain("Line two.");
    expect((await newest()).versionNumber).toBe(3);
  });
});
