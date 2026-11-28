import { eq } from "drizzle-orm";
import { agentWakeupRequests, memoryAudits, memoryTagLog, newId, runs, taskInteractions, tasks, teams } from "@hindsight-os/db";
import { createCompany, createTeam } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { AUDIT_EVERY_MS, AUDIT_TICK_MS, createMemoryAudit } from "../../src/services/memory-audit";
import { readSignature, writeSignature } from "../../src/services/memory-tag-log";

/**
 * Every write has a reader. The weekly job checks the memory writes that no read in 30 days could return. It only
 * counts and logs.
 */
const DAY = 86_400_000;
let ctx: TestContext;
let companyId: string;
let teamId: string;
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
});
afterAll(() => ctx.close());

const audit = () => ctx.services.memoryAudit;

describe("the check of saved memories that no read could return", () => {
  const log = (direction: "read" | "write", signature: string, at: Date, count = 1) =>
    ctx.db.insert(memoryTagLog).values({ id: newId(), companyId, teamId, direction, signature, day: dayOf(at), count });
  const unread = async () => (await audit().readCheck(companyId, now)).faults;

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
    await ctx.hindsight.importTemplate("bank-team-one", { mentalModels: [{ id: "model-one", name: "Model", sourceQuery: "q", tags: ["kind:exemplar"], maxTokens: 100, trigger: { refreshAfterConsolidation: false } }] });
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

  it("logs what it finds as a warning for the server, once a check runs", async () => {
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
  const nextAt = async () => (await ctx.db.select().from(memoryAudits).where(eq(memoryAudits.companyId, companyId)))[0]?.nextAt ?? null;

  it("plans its first check a week after it first runs, and the next one a week after each check", async () => {
    expect(await nextAt()).toBeNull();
    expect(await audit().weekly(now)).toBe(0);
    expect(await nextAt()).toEqual(new Date(now.getTime() + AUDIT_EVERY_MS));

    expect(await audit().weekly(new Date(now.getTime() + AUDIT_EVERY_MS - AUDIT_TICK_MS - 1))).toBe(0);
    // The job runs each hour. It runs a check due within the hour, so the check runs on or before its day.
    const later = new Date(now.getTime() + AUDIT_EVERY_MS - AUDIT_TICK_MS);
    expect(await audit().weekly(later)).toBe(1);
    expect(await nextAt()).toEqual(new Date(later.getTime() + AUDIT_EVERY_MS));
    expect(await ctx.db.select().from(memoryAudits)).toHaveLength(1);
  });

  it("opens no card, starts no run and wakes no agent", async () => {
    const count = async () => [
      (await ctx.db.select().from(taskInteractions)).length,
      (await ctx.db.select().from(runs)).length,
      (await ctx.db.select().from(agentWakeupRequests)).length,
      (await ctx.db.select().from(tasks)).length,
    ];
    const before = await count();
    await audit().weekly(now);
    await audit().weekly(new Date(now.getTime() + AUDIT_EVERY_MS));
    expect(await count()).toEqual(before);
  });
});
