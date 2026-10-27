import { ProjectCreate, TaskKey, type Actor, type Task } from "@hindsight-os/shared";
import { aChiefCompany, createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { deriveProjectKey } from "./projects";

/**
 * P10b D14: the key a project gets when nobody chose one. The format forbids digits, so every way out of a collision
 * is a letter — which is the whole reason this is a function with its own tests rather than a counter.
 */
const derive = (name: string, taken: readonly string[] = [], companyTaskKey = "ACME") => deriveProjectKey(name, new Set(taken), companyTaskKey);

/** The guarantee every case below also asserts: what comes back is a `TaskKey`, whatever went in. */
const expectKey = (key: string) => {
  expect(TaskKey.safeParse(key).success, key).toBe(true);
  expect(key).toMatch(/^[A-Z]{2,6}$/);
  return key;
};

describe("deriveProjectKey", () => {
  it("takes the initials of a name with two or more words, dropping the connectives that carry none", () => {
    expect(expectKey(derive("Thumbnail and Title Lead"))).toBe("TTL");
    expect(expectKey(derive("Rate of Return"))).toBe("RR");
    expect(expectKey(derive("Subscribers per Week"))).toBe("SPW");
    // Dropping leaves at least one word: "The Fund" is the fund, not `TF`.
    expect(expectKey(derive("The Fund"))).toBe("FUND");
  });

  it("takes the first letters of a single word, and never more than six letters in all", () => {
    expect(expectKey(derive("Subscribers"))).toBe("SUBS");
    expect(expectKey(derive("Ops"))).toBe("OPS");
    // Seven words would be seven initials; the key stops at six.
    expect(expectKey(derive("Make Every Returning Customer Hear Another Nudge Today"))).toBe("MERCHA");
  });

  it("is letters only: accents are folded and digits, punctuation and emoji are dropped", () => {
    expect(expectKey(derive("Rétention Élevée"))).toBe("RE");
    expect(expectKey(derive("growth-engine"))).toBe("GE");
    // The digits are not letters, so they are separators and nothing else: `Q4` is a `Q`.
    expect(expectKey(derive("Q4 Revenue"))).toBe("QR");
    expect(expectKey(derive("Shorts 10x"))).toBe("SX");
  });

  it("walks by letter when the candidate is taken, so a second project from the same name is the next letter", () => {
    expect(expectKey(derive("Subscribers", ["SUBS"]))).toBe("SUBSA");
    expect(expectKey(derive("Subscribers", ["SUBS", "SUBSA"]))).toBe("SUBSB");
    expect(expectKey(derive("Subscribers", ["SUBS", "SUBSA", "SUBSB"]))).toBe("SUBSC");
    expect(expectKey(derive("Thumbnail and Title Lead", ["TTL", "TTLA"]))).toBe("TTLB");
  });

  it("substitutes the last letter once the base is already six letters long, rather than growing to seven", () => {
    const six = "Make Every Returning Customer Hear Nudges"; // six initials: MERCHN
    expect(expectKey(derive(six))).toBe("MERCHN");
    expect(expectKey(derive(six, ["MERCHN"]))).toBe("MERCHA");
    expect(expectKey(derive(six, ["MERCHN", "MERCHA"]))).toBe("MERCHB");
  });

  it("never returns the company's own task key, because the two counters would mint the same identifier", () => {
    // `ACME` is the company task key: the candidate is skipped and the walk gives the next letter.
    expect(expectKey(derive("Acme Co Media Engine", [], "ACME"))).toBe("ACMEA");
    expect(expectKey(derive("Operations", [], "OPER"))).toBe("OPERA");
  });

  it("still yields a valid key for a name with no usable letters, and when a whole walk is exhausted", () => {
    expect(expectKey(derive("2027 — 10x 🚀"))).toBe("AA");
    expect(expectKey(derive("", ["AA", "AB"]))).toBe("AC");
    // Every letter after `SUBS` is taken, so the derivation falls to its deterministic sequence rather than a digit.
    const walked = ["SUBS", ...Array.from({ length: 26 }, (_, i) => `SUBS${String.fromCharCode(65 + i)}`)];
    expect(expectKey(derive("Subscribers", walked))).toBe("AA");
    expect(expectKey(derive("Subscribers", [...walked, "AA"]))).toBe("AB");
  });

  it("refuses rather than inventing a digit when every key in the company is taken", () => {
    const every: string[] = [];
    for (let a = 0; a < 26; a += 1) for (let b = 0; b < 26; b += 1) every.push(`${String.fromCharCode(65 + a)}${String.fromCharCode(65 + b)}`);
    expect(() => derive("X", every)).toThrow(/Every project key/);
  });
});

/**
 * P10c R9, R10, R15. What a project is now: a container with a parent, a deliverable, and an end.
 *
 * The walk on 2026-10-24 found four projects named after metrics with no dates, no deliverable and twenty-eight
 * tasks between them. The service is where the two structural rules live — a parent is this company's, and the
 * hierarchy is one level deep — because the shape cannot see the other rows.
 */
describe("a project with a parent and a deliverable", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  const aCompany = async (over: Record<string, unknown> = {}) => (await createCompany(ctx, { name: "Acme Video", slug: "acme-video", ...over })) as { id: string };

  it("takes a parent in the same company, and keeps it on the row the Boss reads", async () => {
    const company = await aCompany();
    const parent = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "EFG", name: "Earn from gear" }));
    const child = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "PTB", name: "Pitch the ten brands", parentProjectId: parent.id, deliverable: "Ten pitches sent and three replies read" }));
    expect(child.parentProjectId).toBe(parent.id);
    expect(child.deliverable).toBe("Ten pitches sent and three replies read");
    expect((await ctx.services.projects.get(company.id, child.id)).parentProjectId).toBe(parent.id);
  });

  /** R9: another company's project is not a parent, and it is not a hint that the id exists either. */
  it("refuses a parent from another company as not found", async () => {
    const mine = await aCompany();
    const theirs = await aCompany({ name: "Northwind", slug: "northwind" });
    const elsewhere = await ctx.services.projects.create(theirs.id, ProjectCreate.parse({ key: "NW", name: "Their work" }));
    await expect(ctx.services.projects.create(mine.id, ProjectCreate.parse({ key: "MINE", name: "My work", parentProjectId: elsewhere.id }))).rejects.toMatchObject({ status: 404 });
    await expect(ctx.services.projects.create(mine.id, ProjectCreate.parse({ key: "MINE", name: "My work", parentProjectId: UNKNOWN_ID }))).rejects.toMatchObject({ status: 404 });
  });

  /** R10: two levels is a hierarchy the Boss can read; three is a filing cabinet, which is what P10c is undoing. */
  it("refuses a sub-project of a sub-project, naming the field", async () => {
    const company = await aCompany();
    const parent = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "EFG", name: "Earn from gear" }));
    const child = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "PTB", name: "Pitch the ten brands", parentProjectId: parent.id }));
    await expect(ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "DEEP", name: "Deeper still", parentProjectId: child.id }))).rejects.toMatchObject({
      status: 400,
      details: { fields: [{ path: "parentProjectId", message: expect.stringContaining("one level") }] },
    });
  });

  /**
   * R12: the artifact that satisfies the deliverable. A project whose deliverable is a document is finished when
   * that document exists, so the row points at it — and at this company's own, or the link is not made at all. The
   * foreign key would otherwise answer a stranger's id with a database error instead of a sentence.
   */
  it("points at the artifact that satisfies the deliverable, and refuses one that is not this company's", async () => {
    const company = await aCompany();
    const theirs = await aCompany({ name: "Northwind", slug: "northwind" });
    const artifact = await ctx.services.artifacts.create(company.id, { kind: "text", title: "The ranked topic list", body: "Ten topics, ranked", assetId: null, documentId: null, taskId: null }, { runId: null, agentId: null });
    const elsewhere = await ctx.services.artifacts.create(theirs.id, { kind: "text", title: "Theirs", body: "Not ours", assetId: null, documentId: null, taskId: null }, { runId: null, agentId: null });

    const project = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "TOP", name: "Rank the topics", deliverable: "The ranked topic list", deliverableArtifactId: artifact.id }));
    expect(project.deliverableArtifactId).toBe(artifact.id);
    expect((await ctx.services.projects.patch(company.id, project.id, { deliverableArtifactId: null })).deliverableArtifactId).toBeNull();
    expect((await ctx.services.projects.patch(company.id, project.id, { deliverableArtifactId: artifact.id })).deliverableArtifactId).toBe(artifact.id);

    await expect(ctx.services.projects.patch(company.id, project.id, { deliverableArtifactId: elsewhere.id })).rejects.toMatchObject({ status: 404 });
    await expect(ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "NOPE", name: "Stray", deliverableArtifactId: UNKNOWN_ID }))).rejects.toMatchObject({ status: 404 });
  });

  /** R15: the five dateless projects that predate this phase stay readable rather than being refused. */
  it("still opens a project with a key and a name alone", async () => {
    const company = await aCompany();
    const old = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "OLD", name: "Production" }));
    expect(old).toMatchObject({ startDate: null, targetDate: null, scheduleKind: "asap", deliverable: "", parentProjectId: null, deliverableArtifactId: null });
  });

  /** R9, R10, R11: a project opened before the phase is given an end by hand, and the same two rules apply. */
  it("gives a project its parent and its deliverable by patch, under the same two rules", async () => {
    const company = await aCompany();
    const parent = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "EFG", name: "Earn from gear" }));
    const child = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "PTB", name: "Pitch the ten brands", parentProjectId: parent.id }));
    const old = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "OLD", name: "Production" }));

    const given = await ctx.services.projects.patch(company.id, old.id, { parentProjectId: parent.id, deliverable: "A week of footage, cut" });
    expect(given).toMatchObject({ parentProjectId: parent.id, deliverable: "A week of footage, cut" });
    expect((await ctx.services.projects.patch(company.id, old.id, { parentProjectId: null })).parentProjectId).toBeNull();

    await expect(ctx.services.projects.patch(company.id, old.id, { parentProjectId: child.id })).rejects.toMatchObject({ status: 400 });
    await expect(ctx.services.projects.patch(company.id, old.id, { parentProjectId: UNKNOWN_ID })).rejects.toMatchObject({ status: 404 });
    // A project cannot be inside itself, and a project that already holds sub-projects cannot be put inside one.
    await expect(ctx.services.projects.patch(company.id, old.id, { parentProjectId: old.id })).rejects.toMatchObject({ status: 400 });
    await expect(ctx.services.projects.patch(company.id, parent.id, { parentProjectId: old.id })).rejects.toMatchObject({ status: 400 });
  });
});

/**
 * P10c R20-R23. A temp is an agent hired for one project and retired when that project closes.
 *
 * The order is the whole of it: `decideAdmission` drops wakes for a retired agent, so retiring a temp that still
 * holds open tasks abandons that work where nobody will ever look at it again. The open tasks go back to the
 * project lead first — or to the Chief of Staff when the project has no lead, because she is the one who can tell
 * the Boss about it — and only then does the temp go.
 */
describe("the temps go when their project closes", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  const hired = async (companyId: string, body: Record<string, unknown>) => (await hireAgent(ctx, companyId, body)) as { id: string; apiKey: { token: string } };
  const taskOf = async (companyId: string, id: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${id}`)).json()) as Task;
  const agentOf = (companyId: string, id: string) => ctx.services.agents.get(companyId, id);

  async function aProjectWithATemp(companyId: string, over: { lead?: Actor | null } = {}) {
    const project = await ctx.services.projects.create(
      companyId,
      ProjectCreate.parse({ key: "PTB", name: "Pitch the ten brands", status: "active", deliverable: "Ten pitches sent and three replies read", ...(over.lead === undefined ? {} : { lead: over.lead }) }),
    );
    const temp = await hired(companyId, { role: "general", name: "Pitch Hand", hiredForProjectId: project.id });
    const todo = (await createTask(ctx, companyId, { title: "Pitch brand one", projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "todo" })) as Task;
    const inProgress = (await createTask(ctx, companyId, { title: "Pitch brand two", projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "in_progress" })) as Task;
    const done = (await createTask(ctx, companyId, { title: "Pitch brand three", projectId: project.id, assignee: { kind: "agent", id: temp.id }, status: "done" })) as Task;
    return { project, temp, todo, inProgress, done };
  }

  for (const status of ["completed", "cancelled"] as const) {
    it(`hands the temps' open work to the project lead and retires them when the project is ${status}`, async () => {
      const { company } = await aChiefCompany(ctx);
      const lead = await hired(company.id, { role: "general", name: "Brand Lead" });
      const { project, temp, todo, inProgress, done } = await aProjectWithATemp(company.id, { lead: { kind: "agent", id: lead.id } });

      expect((await agentOf(company.id, temp.id)).hiredForProjectId).toBe(project.id);
      await ctx.services.projects.patch(company.id, project.id, { status });

      // R21: the open work is the lead's now, and it is still open — nobody's work was closed to tidy it away.
      expect((await taskOf(company.id, todo.id)).assignee).toEqual({ kind: "agent", id: lead.id });
      expect((await taskOf(company.id, todo.id)).status).toBe("todo");
      expect((await taskOf(company.id, inProgress.id)).assignee).toEqual({ kind: "agent", id: lead.id });
      // A finished task stays where it was: its history is who did it, not who inherited it.
      expect((await taskOf(company.id, done.id)).assignee).toEqual({ kind: "agent", id: temp.id });
      // R22: and only then does the temp go, holding nothing.
      expect((await agentOf(company.id, temp.id)).status).toBe("retired");
      // R23: the permanent team is untouched.
      expect((await agentOf(company.id, lead.id)).status).toBe("active");
    });
  }

  /** R21: a project with no lead still has somebody to hand the work to — the one agent who talks to the Boss. */
  it("hands the work to the Chief of Staff when the project has no lead", async () => {
    const { company, chief } = await aChiefCompany(ctx);
    const { project, temp, todo } = await aProjectWithATemp(company.id, { lead: null });

    await ctx.services.projects.patch(company.id, project.id, { status: "completed" });

    expect((await taskOf(company.id, todo.id)).assignee).toEqual({ kind: "agent", id: chief.id });
    expect((await agentOf(company.id, temp.id)).status).toBe("retired");
    expect((await agentOf(company.id, chief.id)).status).toBe("active");
  });

  /** R23: an agent who happens to work in the project but was not hired for it keeps its job and its task. */
  it("leaves a permanent agent working in the project alone", async () => {
    const { company } = await aChiefCompany(ctx);
    const permanent = await hired(company.id, { role: "general", name: "Producer" });
    const { project } = await aProjectWithATemp(company.id, { lead: null });
    const theirs = (await createTask(ctx, company.id, { title: "Cut the reel", projectId: project.id, assignee: { kind: "agent", id: permanent.id }, status: "todo" })) as Task;

    await ctx.services.projects.patch(company.id, project.id, { status: "completed" });

    expect((await agentOf(company.id, permanent.id)).status).toBe("active");
    expect((await taskOf(company.id, theirs.id)).assignee).toEqual({ kind: "agent", id: permanent.id });
  });

  /** A project that closes with no temps is the ordinary case, and nothing about it changes. */
  it("closes a project with no temps without touching anybody", async () => {
    const { company } = await aChiefCompany(ctx);
    const lead = await hired(company.id, { role: "general", name: "Brand Lead" });
    const project = await ctx.services.projects.create(company.id, ProjectCreate.parse({ key: "SOLO", name: "Production", status: "active", lead: { kind: "agent", id: lead.id } }));
    expect((await ctx.services.projects.patch(company.id, project.id, { status: "completed" })).status).toBe("completed");
    expect((await agentOf(company.id, lead.id)).status).toBe("active");
  });

  /** R20: a project from another company is not a project to be hired for. */
  it("refuses a hire for a project that is not this company's", async () => {
    const { company } = await aChiefCompany(ctx);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/agents`, { role: "general", name: "Stray", hiredForProjectId: UNKNOWN_ID });
    expect(res.status).toBe(404);
  });
});
