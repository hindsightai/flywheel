import type { Company, KeyResult, Project } from "@hindsight-os/shared";
import { aChiefCompany, aChiefCompanyWithAgreedOkr, asAgent, createGoal, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const open = (token: string, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/projects", body, asAgent(token));

async function opened(token: string, body: Record<string, unknown>): Promise<Project> {
  const res = await open(token, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Project;
}

const listProjects = async (companyId: string): Promise<Project[]> =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects`)).json()) as { items: Project[] }).items;

/** A key result in another company, written the way the product writes one: a goal of its own and the Boss as its basis. */
async function aKeyResultElsewhere(): Promise<KeyResult> {
  const other = await aChiefCompany(ctx, { name: "Other Co", slug: "other-co" });
  const goal = await createGoal(ctx, other.company.id, { title: "Grow somewhere else" });
  return ctx.services.keyResults.create(other.company.id, goal.id, {
    metric: "Subscribers",
    unit: "count",
    current: 0,
    target: 1000,
    dueDate: "2027-04-01",
    kind: "lagging",
    basis: { kind: "boss", id: null, note: "The Boss said so" },
    measurement: { kind: "boss", cadence: "weekly", connectionId: null },
  });
}

describe("an agent opens a project for the work that moves one key result", () => {
  it("opens it against a key result, leads it itself, and derives the letter key from the name", async () => {
    const chief = await aChiefCompanyWithAgreedOkr(ctx);
    const keyResult = chief.keyResults[0]!;

    const project = await opened(chief.token, { name: "Thumbnail and Title Lead", goalId: keyResult.goalId, keyResultId: keyResult.id });
    expect(project).toMatchObject({
      companyId: chief.company.id,
      key: "TTL",
      name: "Thumbnail and Title Lead",
      summary: "",
      status: "planned",
      goalId: keyResult.goalId,
      keyResultId: keyResult.id,
      lead: { kind: "agent", id: chief.chief.id },
      nextTaskNumber: 1,
    });

    // It is the company's project, and the number it moves is on the row the Boss reads. (Task 8's handoff opened
    // one before it — the project the Chief's own breakdown ran in — which is not against a number at all.)
    const listed = (await listProjects(chief.company.id)).filter((row) => row.id !== chief.project.id);
    expect(listed.map((row) => ({ id: row.id, goalId: row.goalId, keyResultId: row.keyResultId }))).toEqual([
      { id: project.id, goalId: keyResult.goalId, keyResultId: keyResult.id },
    ]);
  });

  /** D14: the second project from the same name gets a letter, never a digit — the format forbids digits. */
  it("gives a second project from the same name the next letter key", async () => {
    const chief = await aChiefCompany(ctx);
    expect((await opened(chief.token, { name: "Thumbnail and Title Lead" })).key).toBe("TTL");
    expect((await opened(chief.token, { name: "Thumbnail and Title Lead" })).key).toBe("TTLA");
    expect((await opened(chief.token, { name: "Thumbnail and Title Lead" })).key).toBe("TTLB");
    expect((await opened(chief.token, { name: "Subscribers" })).key).toBe("SUBS");
  });

  it("takes a key the caller chose, and refuses one that is taken or is the company's task key", async () => {
    const chief = await aChiefCompany(ctx);
    expect((await opened(chief.token, { name: "Subscribers", key: "SUBX" })).key).toBe("SUBX");

    const again = await open(chief.token, { name: "Subscribers again", key: "SUBX" });
    expect(again.status).toBe(409);

    const company = (await (await ctx.request("GET", `/api/v1/companies/${chief.company.id}`)).json()) as Company;
    const clash = await open(chief.token, { name: "Subscribers", key: company.taskKey });
    expect(clash.status).toBe(409);
    expect((await clash.json()).error.details.field).toBe("key");

    // A key with a digit never reaches the service: the body is the format.
    expect((await open(chief.token, { name: "Subscribers", key: "SUB1" })).status).toBe(400);
  });

  /** D: a project is the container the work goes in, so the claim is the one that delegates work — in the standard preset. */
  it("lets a hire on the standard preset open one, and hands the lead over when another agent is named", async () => {
    const chief = await aChiefCompany(ctx);
    const hire = (await hireAgent(ctx, chief.company.id, { role: "general", name: "Researcher" })) as { id: string; apiKey: { token: string } };

    const mine = await opened(hire.apiKey.token, { name: "Retention Engine" });
    expect(mine).toMatchObject({ key: "RE", lead: { kind: "agent", id: hire.id } });

    const handed = await opened(hire.apiKey.token, { name: "Retention Engine", leadAgentId: chief.chief.id });
    expect(handed).toMatchObject({ key: "REA", lead: { kind: "agent", id: chief.chief.id } });

    expect((await open(hire.apiKey.token, { name: "Retention Engine", leadAgentId: UNKNOWN_ID })).status).toBe(404);
  });

  it("refuses a goal or a key result that is not this company's, and a key result that is not on the named goal", async () => {
    const chief = await aChiefCompanyWithAgreedOkr(ctx);
    const keyResult = chief.keyResults[0]!;

    expect((await open(chief.token, { name: "Subscribers", goalId: UNKNOWN_ID })).status).toBe(404);

    const unknownKeyResult = await open(chief.token, { name: "Subscribers", keyResultId: UNKNOWN_ID });
    expect(unknownKeyResult.status).toBe(404);
    expect((await unknownKeyResult.json()).error.details.field).toBe("keyResultId");

    const elsewhere = await aKeyResultElsewhere();
    const foreign = await open(chief.token, { name: "Subscribers", keyResultId: elsewhere.id });
    expect(foreign.status).toBe(404);
    expect((await foreign.json()).error.details.field).toBe("keyResultId");

    // The goal is this company's and so is the number, but the number is not on that goal.
    const otherGoal = (await createGoal(ctx, chief.company.id, { title: "Keep the lights on" })) as { id: string };
    const mismatch = await open(chief.token, { name: "Subscribers", goalId: otherGoal.id, keyResultId: keyResult.id });
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error.details.fields).toEqual([{ path: "keyResultId", message: "Not a key result of this goal" }]);

    // Nothing was written by any of the refusals: only the project Task 8's handoff opened is there.
    expect((await listProjects(chief.company.id)).map((row) => row.id)).toEqual([chief.project.id]);
  });

  it("is the agent's own door: an operator session and an unknown key are both refused", async () => {
    const chief = await aChiefCompany(ctx);
    expect((await ctx.request("POST", "/api/v1/agents/me/projects", { name: "Subscribers" })).status).toBe(401);
    expect((await open("hos_not_a_key", { name: "Subscribers" })).status).toBe(401);
    expect(await listProjects(chief.company.id)).toEqual([]);
  });
});
