import { newId, rules } from "@hindsight-os/db";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { listActiveRules } from "../../src/repos/rules";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let otherFunctionId: string;
beforeAll(async () => {
  ctx = await createTestContext();
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId, { name: "First", slug: "first" });
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "First", slug: "first" })).id;
  const other = await createTeam(ctx, companyId, { name: "Second", slug: "second" });
  otherFunctionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: other.id, name: "Second", slug: "second" })).id;
});
afterAll(() => ctx.close());

/** A person rule of a function, with a stage and a role or neither. */
async function aRule(text: string, over: { businessFunctionId?: string | null; stageKey?: string | null; roleKey?: string | null } = {}) {
  await ctx.db.insert(rules).values({
    id: newId(),
    companyId,
    businessFunctionId: over.businessFunctionId === undefined ? functionId : over.businessFunctionId,
    text,
    source: "person",
    status: "active",
    stageKey: over.stageKey ?? null,
    roleKey: over.roleKey ?? null,
    createdByKind: "user",
    createdById: ctx.operator.id,
  });
}
const textsFor = async (scope: { stageKey: string | null; roleKey: string | null }) => (await listActiveRules(ctx.db, companyId, [functionId], scope)).map((row) => row.text);

/** Plan Part E, Task E1: the run prompt reads the person's rules for the task's stage and the agent's role. */
describe("the active rules of a run", () => {
  it("leave out a person rule of another function", async () => {
    await aRule("Rule of this function.");
    await aRule("Rule of the other function.", { businessFunctionId: otherFunctionId });
    await aRule("Rule of the organization.", { businessFunctionId: null });
    expect(await textsFor({ stageKey: null, roleKey: null })).toEqual(["Rule of this function.", "Rule of the organization."]);
  });

  it("hold a rule with a stage only on a task of that stage", async () => {
    await aRule("Rule of every stage.");
    await aRule("Rule of the draft stage.", { stageKey: "draft" });
    expect(await textsFor({ stageKey: "draft", roleKey: null })).toEqual(["Rule of every stage.", "Rule of the draft stage."]);
    expect(await textsFor({ stageKey: "review", roleKey: null })).toEqual(["Rule of every stage."]);
    expect(await textsFor({ stageKey: null, roleKey: null })).toEqual(["Rule of every stage."]);
  });

  it("hold a rule with a role only for an agent of that role", async () => {
    await aRule("Rule of every role.");
    await aRule("Rule of the writer.", { roleKey: "writer" });
    expect(await textsFor({ stageKey: null, roleKey: "writer" })).toEqual(["Rule of every role.", "Rule of the writer."]);
    expect(await textsFor({ stageKey: null, roleKey: "editor" })).toEqual(["Rule of every role."]);
    expect(await textsFor({ stageKey: null, roleKey: null })).toEqual(["Rule of every role."]);
  });
});
