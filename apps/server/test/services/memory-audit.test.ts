import { eq } from "drizzle-orm";
import { agentWakeupRequests, companies, lessonInputs, lessonSets, memoryAudits, memoryTagLog, newId, runs, skills, taskInteractions, tasks, teams } from "@hindsight-os/db";
import type { MemoryAudit, UnusedInputsFault } from "@hindsight-os/shared";
import { createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { AUDIT_EVERY_MS, AUDIT_TICK_MS, createMemoryAudit, UNUSED_AFTER_DAYS } from "../../src/services/memory-audit";
import { readSignature, writeSignature } from "../../src/services/memory-tag-log";

/**
 * Plan Task G1 and spec §9.1: every write has a reader. The weekly job counts the lesson inputs that no lesson used
 * for 30 days, and the memory writes that no read in 30 days could return. It only counts and shows. The texts here
 * are placeholders that name no work.
 */
const DAY = 86_400_000;
let ctx: TestContext;
let companyId: string;
let teamId: string;
let skillId: string;
let agentId: string;
const now = new Date("2026-11-20T10:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memoryaudit" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one" })).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a\ndescription: x\n---\n\n# Body\n" }] });
  skillId = ((await res.json()) as { id: string }).id;
  agentId = ((await hireAgent(ctx, companyId, { name: "Writer" })) as { id: string }).id;
});
afterAll(() => ctx.close());

const audit = () => ctx.services.memoryAudit;
/** Turns the lesson updates on or off. With `daysAgo`, the job saw them on that many days ago. */
async function turnOn(on: boolean, daysAgo?: number) {
  const [row] = await ctx.db.select().from(companies).where(eq(companies.id, companyId));
  await ctx.db.update(companies).set({ settings: { ...row!.settings, lessonRefresh: on } }).where(eq(companies.id, companyId));
  if (daysAgo !== undefined) await ctx.db.insert(memoryAudits).values({ id: newId(), companyId, nextAt: ago(-7), refreshOnSince: ago(daysAgo) });
}
async function input(over: { daysAgo: number; agent?: boolean; kind?: "note" | "finding"; used?: string }) {
  await ctx.db.insert(lessonInputs).values({
    id: newId(),
    companyId,
    teamId,
    skillId: over.agent ? null : skillId,
    agentId: over.agent ? agentId : null,
    kind: over.kind ?? "note",
    authority: over.kind === "finding" ? "agent" : "person",
    sourceRef: `comment:${newId()}`,
    text: "Input text.",
    usedInSetId: over.used ?? null,
    createdAt: ago(over.daysAgo),
  });
}
const unused = async () => (await audit().run(companyId, now)).faults.filter((fault): fault is UnusedInputsFault => fault.kind === "unused_inputs");

describe("lesson inputs that no lesson used", () => {
  it("counts no input while the lesson updates are off, since an input then waits by design", async () => {
    await input({ daysAgo: 60 });
    expect(await unused()).toEqual([]);
  });

  it("counts an input only after the lesson updates were on for 30 days", async () => {
    await turnOn(true, 10);
    await input({ daysAgo: 60 });
    expect(await unused()).toEqual([]);
  });

  it("makes an input unused for 31 days a fault, and not one of 29 days or one a lesson used", async () => {
    await turnOn(true, 40);
    const set = await ctx.services.lessons.propose(companyId, { skillId }, [{ text: "Lesson A", authority: "agent" }], "inputs");
    await input({ daysAgo: 31 });
    await input({ daysAgo: 29 });
    await input({ daysAgo: 40, used: set.setId });
    const faults = await unused();
    expect(faults).toHaveLength(1);
    expect(faults[0]).toMatchObject({ owner: "system", cause: "not_used", target: { kind: "skill", id: skillId, name: "doing-a" }, counts: { note: 1, finding: 0 }, oldestAt: ago(31).toISOString(), task: null });
    expect(UNUSED_AFTER_DAYS).toBe(30);
  });

  it("asks the person to answer when new lessons wait for an answer on a task", async () => {
    await turnOn(true, 40);
    await input({ daysAgo: 31 });
    await input({ daysAgo: 35, kind: "finding" });
    const set = await ctx.services.lessons.propose(companyId, { skillId }, [{ text: "Lesson A", authority: "agent" }], "inputs");
    const task = (await createTask(ctx, companyId, { title: "Make the first piece" })) as { id: string; identifier: string };
    await ctx.db.insert(taskInteractions).values({ id: newId(), companyId, taskId: task.id, kind: "questions", status: "pending", title: "New lessons", payload: { lessonSetId: set.setId } });
    const [fault] = await unused();
    expect(fault).toMatchObject({ owner: "person", cause: "waiting_for_answer", counts: { note: 1, finding: 1 }, task: { identifier: task.identifier, title: "Make the first piece" } });
  });

  it("says when the server last tried, when the lesson updates are on and no lesson uses the inputs", async () => {
    await turnOn(true, 40);
    await input({ daysAgo: 31 });
    await ctx.db.update(skills).set({ lessonsTriedAt: ago(3) }).where(eq(skills.id, skillId));
    const [fault] = await unused();
    expect(fault).toMatchObject({ owner: "system", cause: "not_used", triedAt: ago(3).toISOString() });
  });

  it("counts no input of an agent's own lessons, since no update makes those lessons yet", async () => {
    await turnOn(true, 40);
    await input({ daysAgo: 31, agent: true });
    expect(await unused()).toEqual([]);
  });
});

describe("the check of saved memories that no read could return", () => {
  const log = (direction: "read" | "write", signature: string, at: Date, count = 1) =>
    ctx.db.insert(memoryTagLog).values({ id: newId(), companyId, teamId, direction, signature, day: dayOf(at), count });
  const unread = async () => (await audit().readCheck(companyId, now)).faults;

  it("keeps the check off the owner's page: a count holds only the inputs the owner can act on", async () => {
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    expect(Object.keys(await audit().run(companyId, now)).sort()).toEqual(["faults", "ranAt"]);
  });

  it("finds a tag set with writes and no reads in 30 days", async () => {
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    await log("write", "team:*", ago(6), 2);
    expect(await unread()).toEqual([
      { team: { id: teamId, name: "Team One" }, memoryKind: "exemplar", writes: 4 },
      { team: { id: teamId, name: "Team One" }, memoryKind: "other", writes: 2 },
    ]);
  });

  it("counts a read by the tag of a function as a read of the examples of that function", async () => {
    const example = writeSignature(["fn:media", "type:video", `wp:${newId()}`, `person:${newId()}`]);
    await log("write", example, ago(40));
    await log("write", example, ago(5), 4);
    await log("read", readSignature([{ tags: ["fn:media"], match: "any_strict" }]), ago(10));
    expect(await unread()).toEqual([]);
  });

  it("counts a read with no tag group as a read of every memory", async () => {
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    await log("read", readSignature([]), ago(10));
    expect(await unread()).toEqual([]);
  });

  it("counts the tags of a mental model of the team's bank as a read", async () => {
    await ctx.db.update(teams).set({ hindsightBankId: "bank-team-one" }).where(eq(teams.id, teamId));
    await ctx.hindsight.ensureBank({ bankId: "bank-team-one", reflectMission: "", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    await ctx.hindsight.createMentalModel("bank-team-one", { name: "Model", sourceQuery: "q", tags: ["kind:exemplar"], maxTokens: 100, trigger: { refreshAfterConsolidation: false } });
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    expect(await unread()).toEqual([]);
  });

  it("names the team it could not check when the memory service does not answer", async () => {
    await ctx.db.update(teams).set({ hindsightBankId: "bank-team-one" }).where(eq(teams.id, teamId));
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    ctx.hindsight.setUnreachable("down");
    const result = await audit().readCheck(companyId, now);
    ctx.hindsight.setUnreachable(null);
    expect(result).toEqual({ ran: true, faults: [], unreachableTeams: [{ id: teamId, name: "Team One" }] });
  });

  it("does not run before the log holds 30 days", async () => {
    await log("write", "kind:exemplar,team:*", ago(10), 4);
    expect(await audit().readCheck(companyId, now)).toEqual({ ran: false, faults: [], unreachableTeams: [] });
  });

  it("logs what it finds as a warning for the server, once a count runs", async () => {
    const warnings: Array<[string, unknown]> = [];
    const spy = { ...silentLog, warn: (msg: string, meta?: unknown) => void warnings.push([msg, meta]) };
    await ctx.hindsight.ensureBank({ bankId: "bank-own", reflectMission: "", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    const own = createMemoryAudit({ db: ctx.db, log: spy, banks: { for: async () => ({ hindsight: ctx.hindsight, bankId: "bank-own" }) } });
    await log("write", "kind:exemplar,team:*", ago(40));
    await log("write", "kind:exemplar,team:*", ago(5), 4);
    await own.weekly(ago(7));
    expect(await own.weekly(now)).toBe(1);
    expect(warnings).toEqual([["the memory audit found saved memories that no read could return", { companyId, unread: [{ teamId, memoryKind: "exemplar", writes: 4 }], unreachableTeamIds: [] }]]);
  });
});

describe("the weekly job", () => {
  it("plans its first count a week after it first runs, so nothing counts at update time", async () => {
    await input({ daysAgo: 31 });
    expect(await audit().weekly(now)).toBe(0);
    let read = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/memory-audit`)).json()) as MemoryAudit;
    expect(read).toEqual({ latest: null, nextAt: new Date(now.getTime() + AUDIT_EVERY_MS).toISOString() });

    expect(await audit().weekly(new Date(now.getTime() + AUDIT_EVERY_MS - AUDIT_TICK_MS - 1))).toBe(0);
    // The job runs each hour. It runs a count due within the hour, so the count runs on or before the day the page shows.
    const later = new Date(now.getTime() + AUDIT_EVERY_MS - AUDIT_TICK_MS);
    expect(await audit().weekly(later)).toBe(1);
    read = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/memory-audit`)).json()) as MemoryAudit;
    expect(read.latest?.ranAt).toBe(later.toISOString());
    expect(Date.parse(read.latest!.ranAt)).toBeLessThanOrEqual(now.getTime() + AUDIT_EVERY_MS);
    // The lesson updates are off, so the old input is no fault.
    expect(read.latest?.faults).toEqual([]);
    expect(read.nextAt).toBe(new Date(later.getTime() + AUDIT_EVERY_MS).toISOString());
    expect(await ctx.db.select().from(memoryAudits)).toHaveLength(1);
  });

  it("opens no card, starts no run and wakes no agent", async () => {
    await turnOn(true);
    await input({ daysAgo: 31 });
    await input({ daysAgo: 31, agent: true });
    const count = async () => [
      (await ctx.db.select().from(taskInteractions)).length,
      (await ctx.db.select().from(runs)).length,
      (await ctx.db.select().from(agentWakeupRequests)).length,
      (await ctx.db.select().from(tasks)).length,
      (await ctx.db.select().from(lessonSets)).length,
    ];
    const before = await count();
    await audit().weekly(now);
    await audit().weekly(new Date(now.getTime() + AUDIT_EVERY_MS));
    expect(await count()).toEqual(before);
  });

  it("records when it first sees the lesson updates on, and forgets it when they go off", async () => {
    const since = async () => (await ctx.db.select().from(memoryAudits).where(eq(memoryAudits.companyId, companyId)))[0]?.refreshOnSince ?? null;
    await turnOn(true);
    await audit().weekly(now);
    expect(await since()).toEqual(now);
    await audit().weekly(new Date(now.getTime() + DAY));
    expect(await since()).toEqual(now);
    await turnOn(false);
    await audit().weekly(new Date(now.getTime() + 2 * DAY));
    expect(await since()).toBeNull();
  });

  it("gives an empty count to an organization no job has seen", async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/memory-audit`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ latest: null, nextAt: null });
  });
});
