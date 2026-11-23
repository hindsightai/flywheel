import { eq } from "drizzle-orm";
import { newId, tasks, teamInstructions, toolInvocations, toolLessons } from "@hindsight-os/db";
import { aConnection, createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { toolLessonsFor } from "../services/run-reads";

vi.setConfig({ testTimeout: 20_000 });

/**
 * Plan Task F3: a run reads the agent's own lessons, the team's instructions, the tool lessons of the tools it
 * reaches, and the library list of a task on a skill that reads the library. Nothing of it needs a recall. The texts
 * are placeholders that name no work.
 */
let ctx: TestContext;
let companyId: string;
let agentId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "executormemory" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [agentId] })).id;
});
afterAll(() => ctx.close());

const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const promptOfTask = async (taskId: string) => {
  await run();
  const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_TASK_ID === taskId).at(-1);
  expect(call, "a run on the task").toBeDefined();
  return call!.prompt;
};

describe("a run reads memory with no recall", () => {
  it("reads the team's instructions, newest first, and not a removed line", async () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1, 10, minutes));
    await ctx.db.insert(teamInstructions).values([
      { id: newId(), companyId, teamId, text: "The older line.", createdAt: at(0) },
      { id: newId(), companyId, teamId, text: "The newer line.", createdAt: at(5) },
      { id: newId(), companyId, teamId, text: "A removed line.", status: "removed", createdAt: at(9) },
    ]);
    const task = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const prompt = await promptOfTask(task.id);
    expect(prompt).toContain("## How this team works");
    expect(prompt).toContain("- The newer line.\n- The older line.");
    expect(prompt).not.toContain("A removed line.");
  });

  /** Review of Part F: a run reads the lines of the team whose work it is, not of the agent's own team. */
  it("reads the lines of the team of the task's function", async () => {
    const otherTeam = (await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [] })).id;
    const fn = await createBusinessFunction(ctx, companyId, { teamId: otherTeam, name: "Other work", slug: "other-work" });
    await ctx.db.insert(teamInstructions).values([
      { id: newId(), companyId, teamId, text: "A line of the agent's team." },
      { id: newId(), companyId, teamId: otherTeam, text: "A line of the task's team." },
    ]);
    const task = await createTask(ctx, companyId, { title: "A task", businessFunctionId: fn.id, assignee: { kind: "agent", id: agentId }, status: "todo" });
    const prompt = await promptOfTask(task.id);
    expect(prompt).toContain("- A line of the task's team.");
    expect(prompt).not.toContain("A line of the agent's team.");
  });

  it("reads the agent's own active lessons", async () => {
    const set = await ctx.services.lessons.propose(companyId, { agentId }, [{ text: "An own lesson.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    const task = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const prompt = await promptOfTask(task.id);
    expect(prompt).toContain("## Your lessons");
    expect(prompt).toContain("- An own lesson.");
  });

  it("lists the library documents of the organization, each with its team, for a task on a skill that reads the library, and for no other task", async () => {
    const skill = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: reading-a\ndescription: The skill reading-a.\nreads: library\n---\n\n# Body\n" }] });
    expect(skill.status, await skill.clone().text()).toBeLessThan(300);
    const skillId = ((await skill.json()) as { id: string }).id;
    const otherTeam = (await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [] })).id;
    await ctx.services.library.write({ companyId, teamId, kind: "research", title: "Widget report", body: "The widget counts.", sourceRef: "task:x" });
    await ctx.services.library.write({ companyId, teamId: otherTeam, kind: "lookback", title: "Widget look-back", body: "The widget counts fell.", sourceRef: "task:y" });
    const reads = await createTask(ctx, companyId, { title: "Count the widgets", assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.db.update(tasks).set({ skillId }).where(eq(tasks.id, reads.id));
    const prompt = await promptOfTask(reads.id);
    expect(prompt).toContain("## Related documents in the library");
    expect(prompt).toMatch(/- "Widget report" \(research, \d{4}-\d{2}-\d{2}, team team-one\)/);
    expect(prompt).toMatch(/- "Widget look-back" \(lookback, \d{4}-\d{2}-\d{2}, team team-two\)/);
    expect(prompt).not.toContain("The widget counts.");
    const plain = await createTask(ctx, companyId, { title: "Count the widgets again", assignee: { kind: "agent", id: agentId }, status: "todo" });
    expect(await promptOfTask(plain.id)).not.toContain("## Related documents in the library");
  });
});

describe("the tool lessons of the tools a run reaches", () => {
  it("gives each tool its most written lessons and its most common error of the last 30 days", async () => {
    const { company, connection } = await aConnection(ctx, { companyId });
    const other = await aConnection(ctx, { companyId: company.id, applicationKey: "another", connectionName: "Another" });
    const reached = [{ connectionId: connection.id, name: connection.name, through: "direct" as const, tools: [{ identity: "notion", name: "Notion", kinds: [] }] }];
    await ctx.db.insert(toolLessons).values([
      { id: newId(), companyId: company.id, toolName: "tool_one", connectionId: connection.id, mistake: "Rare.", fix: "Fix rare.", timesWritten: 1 },
      { id: newId(), companyId: company.id, toolName: "tool_one", connectionId: connection.id, mistake: "Often.", fix: "Fix often.", timesWritten: 5 },
      { id: newId(), companyId: company.id, toolName: "Notion", connectionId: null, mistake: "By name.", fix: "Fix by name.", timesWritten: 2 },
      { id: newId(), companyId: company.id, toolName: "tool_two", connectionId: other.connection.id, mistake: "Not reached.", fix: "No.", timesWritten: 9 },
    ]);
    const now = new Date("2026-11-20T00:00:00.000Z");
    const call = (code: string, daysAgo: number) => ({ id: newId(), companyId: company.id, connectionId: connection.id, toolName: "tool_one", status: "failed" as const, argumentsHash: newId(), errorCode: code, createdAt: new Date(now.getTime() - daysAgo * 86_400_000) });
    await ctx.db.insert(toolInvocations).values([call("timeout", 1), call("timeout", 2), call("bad_input", 3), call("old_error", 40), call("old_error", 41), call("old_error", 42)]);
    const tools = await toolLessonsFor(ctx.db, company.id, reached, now);
    expect(tools.map((tool) => tool.tool)).toEqual(["tool_one", "Notion"]);
    expect(tools[0]!.lessons.map((lesson) => lesson.mistake)).toEqual(["Often.", "Rare."]);
    expect(tools[0]!.commonError).toEqual({ code: "timeout", times: 2 });
    expect(tools[1]!.lessons.map((lesson) => lesson.mistake)).toEqual(["By name."]);
  });
});
