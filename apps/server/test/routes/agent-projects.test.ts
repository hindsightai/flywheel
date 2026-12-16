import type { Company, Project } from "@hindsightai/shared";
import { asAgent, createCompany, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const open = (token: string, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/projects", body, asAgent(token));

/**
 * P10c R13: what an agent has to send now — a start and an end. Every case below that is not about those fields
 * themselves spreads this, because a project without them is not openable.
 */
const bounded = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ startDate: "2026-10-24", targetDate: "2026-11-21", scheduleKind: "by_date", ...over });

async function opened(token: string, body: Record<string, unknown>): Promise<Project> {
  const res = await open(token, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Project;
}

const listProjects = async (companyId: string): Promise<Project[]> =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects`)).json()) as { items: Project[] }).items;

/** A company, one hire and its standing key: every case below opens a project through that agent's own door. */
async function anAgentWithAKey(companyBody?: Record<string, unknown>) {
  const company = companyBody ? await createCompany(ctx, companyBody) : await createCompany(ctx);
  const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { id: string; apiKey: { token: string } };
  return { company, agent, token: agent.apiKey.token };
}

describe("an agent opens a project for a bounded piece of work", () => {
  it("leads it itself, and derives the letter key from the name", async () => {
    const { company, agent, token } = await anAgentWithAKey();

    const project = await opened(token, bounded({ name: "Thumbnail and Title Lead" }));
    expect(project).toMatchObject({
      companyId: company.id,
      key: "TTL",
      name: "Thumbnail and Title Lead",
      summary: "",
      status: "planned",
      lead: { kind: "agent", id: agent.id },
      nextTaskNumber: 1,
    });

    // It is the company's project, on the list the Boss reads.
    expect((await listProjects(company.id)).map((row) => row.id)).toEqual([project.id]);
  });

  /** D14: the second project from the same name gets a letter, never a digit — the format forbids digits. */
  it("gives a second project from the same name the next letter key", async () => {
    const { token } = await anAgentWithAKey();
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTL");
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTLA");
    expect((await opened(token, bounded({ name: "Thumbnail and Title Lead" }))).key).toBe("TTLB");
    expect((await opened(token, bounded({ name: "Subscribers" }))).key).toBe("SUBS");
  });

  it("takes a key the caller chose, and refuses one that is taken or is the company's task key", async () => {
    const { company, token } = await anAgentWithAKey();
    expect((await opened(token, bounded({ name: "Subscribers", key: "SUBX" }))).key).toBe("SUBX");

    const again = await open(token, bounded({ name: "Subscribers again", key: "SUBX" }));
    expect(again.status).toBe(409);

    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()) as Company;
    const clash = await open(token, bounded({ name: "Subscribers", key: read.taskKey }));
    expect(clash.status).toBe(409);
    expect((await clash.json()).error.details.field).toBe("key");

    // A key with a digit never reaches the service: the body is the format.
    expect((await open(token, bounded({ name: "Subscribers", key: "SUB1" }))).status).toBe(400);
  });

  /** D: a project is the container the work goes in, so the claim is the one that delegates work — in the standard preset. */
  it("lets a hire on the standard preset open one, and hands the lead over when another agent is named", async () => {
    const { company, agent } = await anAgentWithAKey();
    const hire = (await hireAgent(ctx, company.id, { role: "general", name: "Researcher" })) as { id: string; apiKey: { token: string } };

    const mine = await opened(hire.apiKey.token, bounded({ name: "Retention Engine" }));
    expect(mine).toMatchObject({ key: "RE", lead: { kind: "agent", id: hire.id } });

    const handed = await opened(hire.apiKey.token, bounded({ name: "Retention Engine", leadAgentId: agent.id }));
    expect(handed).toMatchObject({ key: "REA", lead: { kind: "agent", id: agent.id } });

    expect((await open(hire.apiKey.token, bounded({ name: "Retention Engine", leadAgentId: UNKNOWN_ID }))).status).toBe(404);
  });

  /**
   * P10c R13. The walk's four projects were named after metrics, had no dates, and twenty-eight tasks between
   * them. An agent that cannot say when the work starts has not opened a project, it has opened a folder.
   *
   * R15 reversed on the Boss's call: an agent cannot know when a project ends. The team runs in minutes and the
   * world does not, so a required end date made an agent invent a month and the board reported it as chosen.
   */
  it("refuses a project with no start date, and takes one with no end date", async () => {
    const { company, token } = await anAgentWithAKey();
    const res = await open(token, { name: "Production" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { details: { fields: { path: string }[] } } };
    expect(body.error.details.fields.map((field) => field.path).sort()).toEqual(["startDate"]);
    expect(await listProjects(company.id)).toEqual([]);

    const openEnded = await open(token, { name: "Production", startDate: "2026-10-24" });
    expect(openEnded.status).toBe(201);
    expect(((await openEnded.json()) as { targetDate: string | null }).targetDate).toBeNull();
  });

  /** R14: a project that ends before it starts is a date mistake nobody should have to find on the page later. */
  it("refuses a target date before the start date, and takes the two on the same day", async () => {
    const { token } = await anAgentWithAKey();
    const backwards = await open(token, bounded({ name: "Production", startDate: "2026-10-24", targetDate: "2026-10-23" }));
    expect(backwards.status).toBe(400);
    expect(((await backwards.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((field) => field.path)).toContain("targetDate");
    expect((await opened(token, bounded({ name: "Production", startDate: "2026-10-24", targetDate: "2026-10-24" }))).targetDate).toBe("2026-10-24");
  });

  /**
   * D5. The rule holds here and nowhere else. A model that invents a month is the fault the walk on 2026-10-24
   * found, and the board then reported that month to the Boss as a day somebody had chosen.
   */
  it("refuses an agent a target date unless the schedule says by_date, and names the field", async () => {
    const { token } = await anAgentWithAKey();
    const refused = await open(token, bounded({ name: "Production", scheduleKind: "asap" }));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { details: { fields: { path: string }[] } } }).error.details.fields.map((field) => field.path)).toContain("targetDate");
    expect((await opened(token, bounded({ name: "Production" }))).scheduleKind).toBe("by_date");
  });

  /** R9, R10: the dates and the parent land on the row, and a sub-project is one level deep. */
  it("keeps the dates and the parent on the project it opened", async () => {
    const { token } = await anAgentWithAKey();
    const parent = await opened(token, bounded({ name: "Earn from gear" }));
    const child = await opened(token, bounded({ name: "Pitch the ten brands", parentProjectId: parent.id }));
    expect(child).toMatchObject({
      parentProjectId: parent.id,
      startDate: "2026-10-24",
      targetDate: "2026-11-21",
    });

    // Three levels is a filing cabinet, which is the thing this phase is undoing.
    const deeper = await open(token, bounded({ name: "Deeper still", parentProjectId: child.id }));
    expect(deeper.status).toBe(400);
    // A parent from another company is not found, rather than refused in a way that says the id exists.
    expect((await open(token, bounded({ name: "Elsewhere", parentProjectId: UNKNOWN_ID }))).status).toBe(404);
  });

  it("is the agent's own door: an operator session and an unknown key are both refused", async () => {
    const { company } = await anAgentWithAKey();
    expect((await ctx.request("POST", "/api/v1/agents/me/projects", bounded({ name: "Subscribers" }))).status).toBe(401);
    expect((await open("flywheel_not_a_key", bounded({ name: "Subscribers" }))).status).toBe(401);
    expect(await listProjects(company.id)).toEqual([]);
  });
});
