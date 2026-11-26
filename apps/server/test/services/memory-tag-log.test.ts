import { createFakeHindsight } from "@hindsight-os/hindsight-client";
import { memoryTagLog, newId } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import type { OrganizationBanks } from "../../src/slots/banks";
import { createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createTagLog, normalTag, parseReadSignature, readCovers, readSignature, TAG_LOG_BUFFER_MAX, TAG_LOG_KEEP_DAYS, TAG_LOG_MAX_ROWS, withTagLog, writeSignature } from "../../src/services/memory-tag-log";

/**
 * Plan Task G1: the memory service logs each tag set it reads and writes. A tag that names one record keeps its
 * family only, so the log stays small. The log has a cap and a cleanup.
 */
describe("the tag of a log row", () => {
  it("keeps the family of a tag that names one record, and the value of a kind and an authority", () => {
    expect(normalTag("skill:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa1")).toBe("skill:*");
    expect(normalTag("fn:media")).toBe("fn:*");
    expect(normalTag("kind:feedback")).toBe("kind:feedback");
    expect(normalTag("authority:person")).toBe("authority:person");
    expect(normalTag("from-agent")).toBe("from-agent");
  });

  it("writes one signature for one tag set, in any order", () => {
    expect(writeSignature(["team:a", "kind:note", "skill:b", "skill:c"])).toBe("kind:note,skill:*,team:*");
    expect(readSignature([{ tags: ["skill:b"], match: "any_strict" }])).toBe(readSignature([{ match: "any_strict", tags: ["skill:c"] }]));
  });

  it("says a read covers a write when each of its groups matches the write's tags", () => {
    const write = new Set(["kind:note", "skill:*", "team:*"]);
    expect(readCovers([{ tags: ["skill:*"], match: "any_strict" }], write)).toBe(true);
    expect(readCovers([{ tags: ["skill:*", "kind:goal"], match: "all_strict" }], write)).toBe(false);
    expect(readCovers([{ tags: ["kind:supervisor"], match: "all_strict" }, { tags: ["team:*"], match: "any_strict" }], write)).toBe(false);
    // A read with no tag group reads the whole bank.
    expect(readCovers([], write)).toBe(true);
  });

  it("says a read that is not strict also returns a write with no tags, and a strict read does not", () => {
    const untagged = new Set<string>();
    expect(readCovers([{ tags: ["fn:*"], match: "any" }], untagged)).toBe(true);
    expect(readCovers([{ tags: ["fn:*"], match: "all" }], untagged)).toBe(true);
    expect(readCovers([{ tags: ["fn:*"], match: "any_strict" }], untagged)).toBe(false);
    expect(readCovers([{ tags: ["fn:*"], match: "all_strict" }], untagged)).toBe(false);
  });
});

describe("the log", () => {
  let ctx: TestContext;
  let companyId: string;
  let teamId: string;

  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memorytaglog" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    teamId = (await createTeam(ctx, companyId)).id;
  });
  afterAll(() => ctx.close());

  const rows = () => ctx.db.select().from(memoryTagLog).where(eq(memoryTagLog.companyId, companyId));

  it("adds the calls of one tag set on one day into one row", async () => {
    const log = createTagLog({ db: ctx.db, log: silentLog });
    const at = new Date("2026-11-20T10:00:00Z");
    log.record(companyId, teamId, "write", "kind:note,team:*", at);
    log.record(companyId, teamId, "write", "kind:note,team:*", at);
    log.record(companyId, teamId, "read", "[]", at);
    await log.flush();
    log.record(companyId, teamId, "write", "kind:note,team:*", at);
    await log.flush();
    const written = await rows();
    expect(written.map((row) => [row.direction, row.signature, row.day, row.count]).sort()).toEqual([
      ["read", "[]", "2026-11-20", 1],
      ["write", "kind:note,team:*", "2026-11-20", 3],
    ]);
  });

  it("logs the tag set of a recall that the memory service makes for an agent", async () => {
    const agent = (await hireAgent(ctx, companyId, { name: "Writer" })) as { id: string };
    const team = await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [agent.id] });
    await ctx.services.memory.recallForAgent(companyId, agent.id, { query: "anything", tags: [] });
    await ctx.services.tagLog.flush();
    const reads = (await rows()).filter((row) => row.direction === "read" && row.teamId === team.id);
    expect(reads.map((row) => parseReadSignature(row.signature))).toEqual([[{ match: "any_strict", tags: expect.arrayContaining([expect.stringMatching(/:\*$/)]) }]]);
  });

  it("keeps at most a cap of entries between two writes to the database", async () => {
    const log = createTagLog({ db: ctx.db, log: silentLog });
    const at = new Date("2026-11-20T10:00:00Z");
    for (let i = 0; i < TAG_LOG_BUFFER_MAX + 5; i += 1) log.record(companyId, teamId, "write", `kind:k${i}`, at);
    expect(log.dropped()).toBe(5);
    await log.flush();
    expect(await rows()).toHaveLength(TAG_LOG_BUFFER_MAX);
  });

  it("deletes the rows older than the days it keeps, and the oldest rows past the cap of an organization", async () => {
    const log = createTagLog({ db: ctx.db, log: silentLog });
    const now = new Date("2026-11-20T10:00:00Z");
    const day = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    await ctx.db.insert(memoryTagLog).values([
      { id: newId(), companyId, teamId, direction: "write", signature: "kind:old", day: day(TAG_LOG_KEEP_DAYS + 1), count: 1 },
      { id: newId(), companyId, teamId, direction: "write", signature: "kind:kept", day: day(TAG_LOG_KEEP_DAYS - 1), count: 1 },
    ]);
    await log.cleanup(now, { maxRows: 1 });
    expect((await rows()).map((row) => row.signature)).toEqual(["kind:kept"]);
    expect(TAG_LOG_MAX_ROWS).toBeGreaterThan(1);
  });

  it("never drops a read of the last 30 days to keep the cap", async () => {
    const log = createTagLog({ db: ctx.db, log: silentLog });
    const now = new Date("2026-11-20T10:00:00Z");
    const day = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    await ctx.db.insert(memoryTagLog).values([
      { id: newId(), companyId, teamId, direction: "read", signature: "[1]", day: day(20), count: 1 },
      { id: newId(), companyId, teamId, direction: "read", signature: "[2]", day: day(25), count: 1 },
      { id: newId(), companyId, teamId, direction: "write", signature: "kind:new", day: day(1), count: 9 },
      { id: newId(), companyId, teamId, direction: "write", signature: "kind:older", day: day(35), count: 9 },
    ]);
    await log.cleanup(now, { maxRows: 2 });
    expect((await rows()).map((row) => row.signature).sort()).toEqual(["[1]", "[2]"]);
  });
});

describe("withTagLog", () => {
  const company = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa1", slug: "acme", hindsightBankId: null };
  const team = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1", slug: "one", hindsightBankId: "bank-one" };

  function setup() {
    const fake = createFakeHindsight();
    const inner: OrganizationBanks = { for: async () => ({ hindsight: fake, bankId: "bank-one" }) };
    const recorded: unknown[][] = [];
    const tagLog = { record: (...args: unknown[]) => void recorded.push(args.slice(0, 4)) };
    return { fake, inner, recorded, banks: withTagLog(inner, tagLog) };
  }

  it("logs each tag set that a recall and a reflect read, and each tag set that a retain writes", async () => {
    const { fake, banks, recorded } = setup();
    await fake.ensureBank({ bankId: "bank-one", reflectMission: "", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    const target = await banks.for(company, team);
    await target.hindsight.retain("bank-one", [{ content: "x", tags: ["team:t", "kind:note"], scopes: [], documentId: null }]);
    await target.hindsight.recall("bank-one", { query: "q", tagGroups: [{ tags: ["skill:s"], match: "any_strict" }], maxTokens: 100 });
    await target.hindsight.reflect("bank-one", { query: "q" });
    expect(recorded).toEqual([
      [company.id, team.id, "write", "kind:note,team:*"],
      [company.id, team.id, "read", readSignature([{ tags: ["skill:*"], match: "any_strict" }])],
      [company.id, team.id, "read", "[]"],
    ]);
  });

  it("passes every other call through, and keeps the hook a later step sets", async () => {
    const { banks, inner } = setup();
    const target = await banks.for(company, team);
    expect(await target.hindsight.countMentalModels("bank-one").catch(() => "no bank")).toBe("no bank");
    const hook = () => {};
    banks.bankCreated = hook;
    expect(inner.bankCreated).toBe(hook);
  });
});
