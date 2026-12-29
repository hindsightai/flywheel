import { and, eq } from "drizzle-orm";
import { pipelineStages, workProductActivity, workProductEvidence, workProducts } from "@hindsightai/db";
import type { EvidenceDefinition } from "@hindsightai/shared";
import { createTestContext, type TestContext } from "../support/harness";
import {
  aWorkProduct,
  boundAgent,
  createBusinessFunction,
  createCompany,
  createTeam,
  hireAgent,
  stagesForType,
  startRun,
} from "../support/fixtures";
import { currentCompletionEvidence, installEvidencePolicy } from "../../src/services/work-evidence";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
it("replays an observation's original response across replacement and final delivery", async () => {
  const { id: companyId } = await createCompany(ctx);
  const owner = await hireAgent(ctx, companyId, { role: "engineer", name: "On call" });
  const team = await createTeam(ctx, companyId, {
    name: "Operations",
    slug: "operations",
    leadAgentId: owner.id,
    agentIds: [owner.id],
  });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Response",
    slug: "response",
    deliverableTypes: [{ key: "incident", label: "Incident", fields: [], isDeliverable: false }],
  });
  const typeId = fn.deliverableTypes[0]!.id;
  const stages = await stagesForType(ctx, companyId, typeId, [{ key: "verify", ownerAgentId: owner.id }]);
  const stageId = stages.get("verify")!;
  const definition: EvidenceDefinition = {
    fields: [
      { name: "deployment", kind: "text", required: true },
      { name: "healthy", kind: "boolean", required: true },
    ],
    identityFields: ["deployment"],
    acceptedValues: { healthy: true },
    reporter: "stage_owner",
    requireApproval: false,
  };
  const policy = await ctx.db.transaction((tx) =>
    installEvidencePolicy(tx, {
      companyId,
      businessFunctionId: fn.id,
      typeId,
      stageId,
      key: "deployment-health",
      definition,
      reason: "Require a healthy deployment",
      expectedVersion: 0,
    }),
  );
  const work = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Restore the indexer" });
  const id = work.workProduct.id,
    taskId = work.task!.id;
  const run = await startRun(ctx, companyId, owner.id, taskId);
  const key = boundAgent(owner.apiKey.token, run.id);
  const post = (body: Record<string, unknown>) => ctx.request("POST", `/api/v1/agents/me/work-products/${id}/evidence`, body, key);
  const first = {
    evidenceType: "deployment-health",
    idempotencyKey: "first",
    observedAt: "2026-01-01T00:01:00.000Z",
    values: { deployment: "blue", healthy: false },
  };
  await ctx.db.update(pipelineStages).set({ isTerminal: false }).where(eq(pipelineStages.id, stageId));
  expect((await post(first)).status).toBe(409);
  await ctx.db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, stageId));
  const blocked = await post(first);
  expect(blocked.status, await blocked.clone().text()).toBe(200);
  const initial = await blocked.json();
  expect(initial).toMatchObject({ completed: false, target: { deployment: "blue" } });
  expect((await post({ ...first, values: { deployment: "blue", healthy: true } })).status).toBe(409);
  const change = {
    ...first,
    idempotencyKey: "replacement",
    observedAt: "2026-01-01T00:02:00.000Z",
    values: { deployment: "green", healthy: false },
  };
  expect((await post(change)).status).toBe(409);
  const replacement = await post({ ...change, replacesObservationId: initial.observationId });
  expect(replacement.status, await replacement.clone().text()).toBe(200);
  const stable = {
    ...change,
    idempotencyKey: "verified",
    observedAt: "2026-01-01T00:03:00.000Z",
    values: { deployment: "green", healthy: true },
  };
  const submissions = await Promise.all([post(stable), post(stable)]);
  const results = await Promise.all(
    submissions.map(async (res) => {
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    }),
  );
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({ completed: true });
  expect(await (await post(first)).json()).toEqual(initial);
  expect((await post({ ...stable, idempotencyKey: "new-after-close" })).status).toBe(403);
  expect((await post({ ...stable, note: "different payload" })).status).toBe(409);
  const [wp] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, id));
  expect(wp).toMatchObject({ closedAt: expect.any(Date), finalPolicyId: policy.policyId });
  expect(await ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, id))).toHaveLength(3);
  expect(
    await ctx.db
      .select()
      .from(workProductActivity)
      .where(and(eq(workProductActivity.workProductId, id), eq(workProductActivity.kind, "closed"))),
  ).toMatchObject([{ observationId: results[0].observationId }]);
  await ctx.db.delete(pipelineStages).where(eq(pipelineStages.id, stageId));
  const [archived] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, id));
  expect(archived?.finalPolicyId).toBe(policy.policyId);
  expect(await currentCompletionEvidence(ctx.db, companyId, archived!)).toMatchObject({ accepted: true, policyId: policy.policyId });
  expect(await ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, id))).toHaveLength(3);
});

it("remaps the work type and version history into the destination and requires its own source account", async () => {
  const { exportWorkDefinitions, importWorkDefinitions } = await import("../../src/services/portable-work-definitions");
  const { deliverableTypes, pipelines } = await import("@hindsightai/db");
  const source = (await createCompany(ctx, { name: "Sender", slug: "sender", taskKey: "SRC" })).id;
  const dest = (await createCompany(ctx, { name: "Receiver", slug: "receiver", taskKey: "DST" })).id;
  const team = await createTeam(ctx, source, { name: "Reports", slug: "reports" });
  const fn = await createBusinessFunction(ctx, source, {
    teamId: team.id,
    name: "Operations",
    slug: "ops-reports",
    deliverableTypes: [{ key: "report", label: "Report", fields: [] }],
  });
  const typeId = fn.deliverableTypes[0]!.id;
  const stages = await stagesForType(ctx, source, typeId, [{ key: "verify", name: "Verify" }]);
  const [row] = await ctx.db
    .select({ key: pipelines.key })
    .from(deliverableTypes)
    .innerJoin(pipelines, eq(pipelines.id, deliverableTypes.pipelineId))
    .where(eq(deliverableTypes.id, typeId));
  const definition: EvidenceDefinition = {
    fields: [
      { name: "account", kind: "text" },
      { name: "received", kind: "boolean" },
    ],
    identityFields: ["account"],
    boundValues: { account: "original" },
    acceptedValues: { received: true },
    reporter: "stage_owner",
    requireApproval: false,
  };
  await ctx.db.transaction((tx) =>
    installEvidencePolicy(tx, {
      companyId: source,
      businessFunctionId: fn.id,
      typeId,
      stageId: stages.get("verify")!,
      key: "receipt-check",
      definition,
      reason: "Use the designated account",
      expectedVersion: 0,
    }),
  );
  const exported = await exportWorkDefinitions(ctx.db, source);
  expect(exported[0]?.types[0]?.policies[0]?.definition).toMatchObject({ boundValues: {}, requiredBindings: ["account"] });
  const next = await ctx.services.pipelines.createPipeline(
    dest,
    {
      key: "imported",
      name: "Imported",
      description: "",
      intakeForm: [],
      stages: [
        { key: "verify", name: "Verify", description: "", position: 0, ownerAgentId: null, isTerminal: true, slaMinutes: null },
      ],
    },
    { kind: "user", id: ctx.operator.id },
  );
  const warnings = await importWorkDefinitions(
    ctx.db,
    dest,
    exported,
    new Map([[row!.key, next.id]]),
    () => null,
    ctx.operator.id,
    new Set(),
  );
  expect(warnings).toContainEqual(expect.stringContaining("Bind the destination source"));
  const rerender = await exportWorkDefinitions(ctx.db, dest);
  expect(rerender).toMatchObject([
    {
      slug: "ops-reports",
      team: { slug: "reports" },
      types: [
        {
          key: "report",
          versions: [{ version: 1 }],
          policies: [{ key: "receipt-check", stageKey: "verify", definition: { boundValues: {}, requiredBindings: ["account"] } }],
        },
      ],
    },
  ]);
  expect(JSON.stringify(rerender)).not.toContain(typeId);
});

it("exclusively assigns an external identifier during a race and keeps its original owner after a replacement", async () => {
  const { id: companyId } = await createCompany(ctx, { name: "Archive", slug: "archive", taskKey: "ARC" });
  const owner = await hireAgent(ctx, companyId, { name: "Curator", role: "engineer" });
  const team = await createTeam(ctx, companyId, { name: "Archives", slug: "archives", agentIds: [owner.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Loans",
    slug: "loans",
    deliverableTypes: [{ key: "loan", label: "Loan", fields: [], isDeliverable: false }],
  });
  const typeId = fn.deliverableTypes[0]!.id;
  const stages = await stagesForType(ctx, companyId, typeId, [{ key: "confirm", ownerAgentId: owner.id }]);
  const exclusive = { namespace: "registry-item", fields: ["externalId"] };
  const definition: EvidenceDefinition = {
    fields: [
      { name: "externalId", kind: "text" },
      { name: "branch", kind: "text" },
      { name: "returned", kind: "boolean" },
    ],
    identityFields: ["externalId", "branch"],
    exclusiveIdentity: exclusive,
    acceptedValues: { returned: true },
    reporter: "stage_owner",
    requireApproval: false,
  };
  await ctx.db.transaction((tx) =>
    installEvidencePolicy(tx, {
      companyId,
      businessFunctionId: fn.id,
      typeId,
      stageId: stages.get("confirm")!,
      key: "tracking",
      expectedVersion: 0,
      reason: "The registry assigns one item per loan",
      definition,
    }),
  );
  const items: Array<{ id: string; auth: Record<string, string> }> = [];
  for (const title of ["Loan A", "Loan B"]) {
    const work = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title });
    const run = await startRun(ctx, companyId, owner.id, work.task!.id);
    items.push({ id: work.workProduct.id, auth: boundAgent(owner.apiKey.token, run.id) });
  }
  const post = (index: number, externalId: string, replacesObservationId?: string) => {
    const item = items[index]!;
    return ctx.request(
      "POST",
      `/api/v1/agents/me/work-products/${item.id}/evidence`,
      {
        evidenceType: "tracking",
        idempotencyKey: externalId,
        observedAt: new Date().toISOString(),
        values: { externalId, branch: String(index), returned: false },
        ...(replacesObservationId && { replacesObservationId }),
      },
      item.auth,
    );
  };
  const attempts = await Promise.all([post(0, "item-42"), post(1, "item-42")]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = attempts.findIndex((r) => r.status === 200);
  const first = await attempts[winner]!.json();
  expect((await post(winner, "item-43", first.observationId)).status).toBe(200);
  expect((await post(1 - winner, "item-42")).status).toBe(409);
  expect((await post(1 - winner, "item-44")).status).toBe(200);
});
