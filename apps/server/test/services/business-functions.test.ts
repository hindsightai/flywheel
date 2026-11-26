import type { CommitmentSlotRecord } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { validateCommitment } from "../../src/services/business-functions";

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
      name: "Example channel",
      slug: "example-channel",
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
    ctx.services.businessFunctions.recordSlot(companyId, functionId, { slotAt: "2026-10-28T18:00:00.000Z", status: "filled", taskId: null, reason: "", ...over });
  const fileTask = async (company = companyId): Promise<string> =>
    (await (await ctx.request("POST", `/api/v1/companies/${company}/tasks`, { title: "First video" })).json()).id;

  it("writes a filled slot and a skipped slot with its reason", async () => {
    const taskId = await fileTask();
    expect(await record({ taskId })).toMatchObject({ status: "filled", reason: "", taskId });
    expect(await record({ slotAt: "2026-10-28T14:00:00.000Z", status: "skipped", reason: "nothing was approved by 14:00" })).toMatchObject({
      status: "skipped",
      reason: "nothing was approved by 14:00",
    });
    const slots = await ctx.services.businessFunctions.listSlots(companyId, functionId);
    expect(slots.map((slot) => slot.status)).toEqual(["skipped", "filled"]);
  });

  it("refuses a skipped slot with no reason, and a second record of the same slot", async () => {
    await expect(record({ status: "skipped", reason: "  " })).rejects.toThrow(/says why/);
    const taskId = await fileTask();
    await record({ taskId });
    await expect(record({ taskId })).rejects.toThrow(/already written down/);
  });

  it("refuses a filled slot that names no task, or one from another company", async () => {
    await expect(record({})).rejects.toThrow(/names its task/);
    await expect(record({ taskId: UNKNOWN_ID })).rejects.toThrow(/Task not found/);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    await expect(record({ taskId: await fileTask(other.id) })).rejects.toThrow(/Task not found/);
  });
});
