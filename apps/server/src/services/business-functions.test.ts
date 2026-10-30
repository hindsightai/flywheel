import type { CommitmentSlotRecord } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { validateCommitment } from "./business-functions";

let ctx: TestContext;
let companyId: string;
let functionId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId);
  functionId = (
    await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Generated Genius AI",
      slug: "generated-genius-ai",
      commitment: { kind: "clock_slot", times: ["08:00", "18:00"], timezone: "America/Chicago" },
    })
  ).id;
});
afterAll(() => ctx.close());

describe("validateCommitment", () => {
  it("asks each shape for the fields it needs, and nothing else", () => {
    expect(() => validateCommitment({ kind: "clock_slot", times: ["08:00"], timezone: "America/Chicago", count: null, periodMinutes: null, withinMinutes: null, wipCap: null })).not.toThrow();
    expect(() => validateCommitment({ kind: "clock_slot", times: [], timezone: "America/Chicago", count: null, periodMinutes: null, withinMinutes: null, wipCap: null })).toThrow();
    expect(() => validateCommitment({ kind: "rate", times: [], timezone: null, count: 50, periodMinutes: 1440, withinMinutes: null, wipCap: null })).not.toThrow();
    expect(() => validateCommitment({ kind: "rate", times: [], timezone: null, count: 50, periodMinutes: null, withinMinutes: null, wipCap: null })).toThrow();
    expect(() => validateCommitment({ kind: "response_window", times: [], timezone: null, count: null, periodMinutes: null, withinMinutes: 120, wipCap: null })).not.toThrow();
    expect(() => validateCommitment({ kind: "response_window", times: [], timezone: null, count: null, periodMinutes: null, withinMinutes: null, wipCap: null })).toThrow();
  });
});

/**
 * The record of what each clock slot did.
 *
 * Nothing calls this yet: the clock that reads a commitment and fills or skips a slot is later work. The table
 * and the write exist now because the migration is this plan's, and the rule a skipped slot is written with its
 * reason and never made up belongs with the table rather than with whoever gets there first.
 */
describe("the record of a clock slot", () => {
  const record = (over: Partial<CommitmentSlotRecord>) =>
    ctx.services.businessFunctions.recordSlot(companyId, functionId, { slotAt: "2026-10-28T18:00:00.000Z", status: "filled", caseId: null, reason: "", ...over });
  const fileCase = async (company = companyId): Promise<string> =>
    (await (await ctx.request("POST", `/api/v1/companies/${company}/cases`, { title: "Madam C.J. Walker" })).json()).id;

  it("writes a filled slot and a skipped slot with its reason", async () => {
    const caseId = await fileCase();
    expect(await record({ caseId })).toMatchObject({ status: "filled", reason: "", caseId });
    expect(await record({ slotAt: "2026-10-28T14:00:00.000Z", status: "skipped", reason: "nothing was approved by 14:00" })).toMatchObject({
      status: "skipped",
      reason: "nothing was approved by 14:00",
    });
    const slots = await ctx.services.businessFunctions.listSlots(companyId, functionId);
    expect(slots.map((slot) => slot.status)).toEqual(["skipped", "filled"]);
  });

  it("refuses a skipped slot with no reason, and a second record of the same slot", async () => {
    await expect(record({ status: "skipped", reason: "  " })).rejects.toThrow(/says why/);
    const caseId = await fileCase();
    await record({ caseId });
    await expect(record({ caseId })).rejects.toThrow(/already written down/);
  });

  it("refuses a filled slot that names no work item, or one from another company", async () => {
    await expect(record({})).rejects.toThrow(/names its work item/);
    await expect(record({ caseId: UNKNOWN_ID })).rejects.toThrow(/Case not found/);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    await expect(record({ caseId: await fileCase(other.id) })).rejects.toThrow(/Case not found/);
  });
});
