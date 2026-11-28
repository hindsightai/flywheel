import { eq } from "drizzle-orm";
import { businessFunctions, teams } from "@hindsight-os/db";
import { ORGANIZATION_GUARDRAILS } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { BANK_TEMPLATE } from "../../src/services/bank-template";

/** Every team bank gets one template, whoever created the function. */

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "banktemplate" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
});
afterAll(() => ctx.close());

const bankIdOf = async (teamId: string) => (await ctx.db.select().from(teams).where(eq(teams.id, teamId)))[0]!.hindsightBankId!;
const importsOf = (bankId: string) => ctx.hindsight.calls.filter((call) => call.operation === "importTemplate" && call.bankId === bankId);

describe("the bank template", () => {
  it("is imported by ensure, and holds the directive person-outranks alone", async () => {
    const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [] });
    const bankId = await bankIdOf(team.id);
    expect(importsOf(bankId)).toHaveLength(1);
    const bank = ctx.hindsight.banks.get(bankId)!;
    expect(importsOf(bankId)[0]!.input).toEqual(BANK_TEMPLATE);
    expect([...bank.directives.keys()]).toEqual(["person-outranks"]);
    expect(bank.directives.get("person-outranks")).toMatchObject({ priority: 1000, isActive: true, tags: [] });
  });

  it("writes the bank of the team again when an agent creates a function through held-acts", async () => {
    const lead = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id] });
    const first = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, first.id));
    const person = { kind: "user" as const, id: ctx.operator.id };
    const guardrail = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: ORGANIZATION_GUARDRAILS[0]!.text, act: "create_function" }, person);
    await ctx.services.rules.drop(companyId, guardrail.id, person);

    const run = await startRun(ctx, companyId, lead.id, null);
    const bankId = await bankIdOf(team.id);
    ctx.hindsight.calls.length = 0;
    const res = await ctx.request("POST", "/api/v1/agents/me/business-functions", { teamId: team.id, name: "Docs", slug: "docs", reason: "The plan needs docs that no function writes now." }, boundAgent(lead.apiKey.token, run.id));
    expect(res.status, await res.clone().text()).toBe(200);

    const deadline = Date.now() + 2000;
    const written = () => ctx.hindsight.calls.some((call) => call.operation === "ensureBank" && call.bankId === bankId);
    while (!written() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(written()).toBe(true);
  });

  it("is imported once for each bank by the boot resync, and a lost directive comes back", async () => {
    const a = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [] });
    const b = await createTeam(ctx, companyId, { name: "Search", slug: "search-team", agentIds: [] });
    const [bankA, bankB] = [await bankIdOf(a.id), await bankIdOf(b.id)];
    ctx.hindsight.banks.get(bankA)!.directives.delete("person-outranks");
    ctx.hindsight.calls.length = 0;

    expect(await ctx.services.teamBanks.syncAllTemplates()).toBe(2);
    expect(importsOf(bankA)).toHaveLength(1);
    expect(importsOf(bankB)).toHaveLength(1);
    expect(ctx.hindsight.banks.get(bankA)!.directives.has("person-outranks")).toBe(true);
  });

  it("that fails to import does not fail a team create or a function create, and the bank id is stored", async () => {
    const spy = vi.spyOn(ctx.hindsight, "importTemplate").mockRejectedValue(new Error("Hindsight refused the template"));
    try {
      const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [] });
      expect(await bankIdOf(team.id)).toEqual(expect.any(String));
      const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos", deliverableTypes: [] });
      expect(made.slug).toBe("videos");
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("at boot logs a bank that fails and goes on to the next", async () => {
    const a = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [] });
    await createTeam(ctx, companyId, { name: "Search", slug: "search-team", agentIds: [] });
    const bankA = await bankIdOf(a.id);
    const real = ctx.hindsight.importTemplate.bind(ctx.hindsight);
    const spy = vi.spyOn(ctx.hindsight, "importTemplate").mockImplementation(async (bankId, manifest) => {
      if (bankId === bankA) throw new Error("Hindsight is down");
      return real(bankId, manifest);
    });
    try {
      await expect(ctx.services.teamBanks.syncAllTemplates()).resolves.toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
