import { BusinessFunction, WorkMemorySettings, exportWorkMemoryPreset, importWorkMemoryPreset } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });
afterAll(async () => ctx.close());

it("transfers an incident policy through two independently declared work types without activating capture", async () => {
  await ctx.reset();
  const companyId = (await createCompany(ctx)).id;
  async function declare(slug: string) {
    const team = await createTeam(ctx, companyId, { name: slug, slug, agentIds: [] });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: slug, slug });
    const path = "/api/v1/companies/" + companyId + "/business-functions/" + fn.id;
    const result = await ctx.request("POST", path + "/deliverable-types", { key: "incident", label: "Incident", fields: [], isDeliverable: false });
    expect(result.status).toBe(201);
    const type = BusinessFunction.parse(await result.json()).deliverableTypes.find(t => t.key === "incident")!;
    const settingsPath = path + "/work-memory/" + type.id;
    const settings = WorkMemorySettings.parse(await (await ctx.request("GET", settingsPath)).json());
    expect(settings.terminalStages.map(s => s.key)).toEqual(["done"]);
    return { type, settings, settingsPath };
  }
  const source = await declare("service-recovery");
  const destination = await declare("incident-review");
  const stage = source.settings.terminalStages[0]!;
  const saved = await ctx.request("PUT", source.settingsPath, { mode: "exceptions", captureStopped: true,
    terminals: [{ stageId: stage.id, outcome: "resolved", evidence: "approved_summary" }] });
  expect(saved.status).toBe(200);
  const preset = exportWorkMemoryPreset(source.type, source.settings.terminalStages, WorkMemorySettings.parse(await saved.json()).policy);
  const loaded = importWorkMemoryPreset(JSON.parse(JSON.stringify(preset)), destination.type, destination.settings.terminalStages);
  const applied = await ctx.request("PUT", destination.settingsPath, loaded);
  expect(applied.status).toBe(200);
  const settings = WorkMemorySettings.parse(await applied.json());
  const target = destination.settings.terminalStages[0]!;
  expect(target.id).not.toBe(stage.id);
  expect(settings.policy).toEqual({ mode: "disabled", captureStopped: true,
    terminals: [{ stageId: target.id, outcome: "resolved", evidence: "approved_summary" }] });
  expect(settings.coverage.eligible).toBe(0);
});
