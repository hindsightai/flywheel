import { describe, expect, it, vi } from "vitest";
import { mergeOwnedFields, adoptionSources } from "../../src/services/package-upgrades";

describe("package upgrades", () => {
  it("applies disjoint edits, keeps concurrent edits and exposes the incoming values", () => {
    const result = mergeOwnedFields(
      { title: "A", text: "v1", owner: "team" },
      { title: "Mine", text: "v1", owner: "me" },
      { title: "New", text: "v2", owner: "team" },
    );
    expect(result.value).toEqual({ title: "Mine", text: "v2", owner: "me" });
    expect(result.conflicts).toEqual([{ path: ["title"], base: "A", local: "Mine", incoming: "New" }]);
  });
  it("adopts a proven source with a known base and leaves ambiguous matches locally owned", () => {
    expect(
      adoptionSources([
        { id: "one", source: "guide", base: "first" },
        { id: "two", source: "other", base: null },
        { id: "a", source: "dup", base: "initial" },
        { id: "b", source: "dup", base: "initial" },
      ]),
    ).toEqual({ guide: { id: "one", base: "first" } });
  });
});

import { and, eq } from "drizzle-orm";
import {
  agents, agentSkills, businessFunctions,
  deliverableTypes,
  measures,
  kpis,
  newId,
  workProducts,
  workTypeVersions,
  documents,
  documentRevisions,
  packageInstallations,
  packageInstallationRevisions,
  packageProvisioningIntents,
  routines,
  tasks, toolConnections,
} from "@hindsightai/db";
import { SYSTEM_ACTOR, PackageComponent } from "@hindsightai/shared";
import * as catalog from "@hindsightai/skills-catalog";
import { beforeAll, beforeEach, afterAll } from "vitest";
import { createTestContext, type TestContext } from "../support/harness";
import { aConnection, aSandboxEnvironment, createCompany } from "../support/fixtures";
import { readDashboardLayout } from "../../src/services/dashboard-layout";
import { packageOperation } from "../../src/services/package-run";
import { packageDigest } from "../../src/services/package-plans";

describe("upgrade materialization", () => {
  let ctx: TestContext;
  let companyId: string;
  const releaseId = "hindsight/answer-support-tickets";
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "packageupgrade" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
  });
  afterAll(async () => {
    await ctx.close();
  });
  const post = async (action: string, body: unknown, status = 200) => {
    const res = await ctx.request("POST", "/api/v1/solutions/" + action, body);
    const json = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(status);
    return json;
  };
  it.each([false, true])("upgrades direct lead responsibilities through charter history (edited=%s)", async edited => {
    const original = catalog.shippedPackage(releaseId)!;
    const by = { kind: "user" as const, id: ctx.operator.id };
    const made = await ctx.services.solutions.instantiate(companyId, original.definition.key, { name: "Help", variables: {} }, by);
    const agentId = made.agentIds[0]!;
    const history = async () => ctx.db.select({ text: documentRevisions.body, number: documentRevisions.revisionNumber })
      .from(documents).innerJoin(documentRevisions, eq(documents.currentRevisionId, documentRevisions.id))
      .where(and(eq(documents.ownerId, agentId), eq(documents.key, "charter")));
    const [initial] = await history();
    expect(initial!.text).not.toContain("For a bounded request");
    const local = "Own the customer escalation queue.";
    if (edited) await ctx.services.agents.patch(companyId, agentId, { charter: local }, by);
    const candidate = structuredClone(original);
    candidate.manifest.version = "3.0.0";
    candidate.definition.roles.find(r => r.lead)!.responsibility = "Own the quality of {{function_name}}.";
    candidate.digest = packageDigest(candidate);
    const upgrades = ctx.services.solutions.upgrades;
    const input = { companyId, functionId: made.businessFunctionId, release: candidate };
    const preview = await upgrades.preview(input);
    expect((await history())[0]!.text).toBe(edited ? local : initial!.text);
    const id = await upgrades.stage(input, preview.digest);
    await upgrades.activate(companyId, input.functionId, id, preview.baseRevisionId, SYSTEM_ACTOR);
    const expected = edited ? local : "Own the quality of Help.";
    expect(await history()).toEqual([{ text: expected, number: 2 }]);
    expect((await ctx.db.select().from(agents).where(eq(agents.id, agentId)))[0]!.charter).toBe(expected);
  });

  it("reports ambiguous grants and keeps retired stock out of direct reads after activation", async () => {
    const candidate = structuredClone(catalog.shippedPackage(releaseId)!);
    const made = await ctx.services.solutions.instantiate(companyId, candidate.definition.key, { name: "Support", variables: {} }, { kind: "user", id: ctx.operator.id });
    const [installation] = await ctx.db.select().from(packageInstallations).where(eq(packageInstallations.businessFunctionId,made.businessFunctionId));
    const slug = "writing-the-first-plan";
    const skillId = installation!.sources!.skills[slug]!;
    const agentId = made.agentIds[0]!;
    await ctx.db.insert(agentSkills).values({skillId,agentId});
    candidate.manifest.version = "3.0.0";
    candidate.digest = packageDigest(candidate);
    const upgrades = ctx.services.solutions.upgrades;
    const input = {companyId,functionId:made.businessFunctionId,release:candidate};
    const preview = await upgrades.preview(input);
    expect(preview.conflicts).toContainEqual(expect.objectContaining({path:["skills",slug,"grants"],local:[agentId]}));
    const revision = await upgrades.stage(input,preview.digest);
    await upgrades.activate(companyId,input.functionId,revision,preview.baseRevisionId,SYSTEM_ACTOR);
    expect(await ctx.db.select().from(agentSkills).where(eq(agentSkills.skillId,skillId))).toHaveLength(1);
    await expect(ctx.services.skills.readForAgent(companyId,agentId,slug)).rejects.toThrow();
    expect((await ctx.services.skills.forAgent(companyId,agentId)).map(s => s.slug)).not.toContain(slug);
  });

  it("reports a divergent charter document instead of overwriting it during activation", async () => {
    const original = catalog.shippedPackage(releaseId)!;
    const made = await ctx.services.solutions.instantiate(companyId, original.definition.key, { name: "Help", variables: {} }, { kind: "user", id: ctx.operator.id });
    const agentId = made.agentIds[0]!;
    const candidate = structuredClone(original);
    candidate.manifest.version = "3.0.0";
    candidate.definition.roles.find(r => r.lead)!.responsibility = "Own service quality.";
    candidate.digest = packageDigest(candidate);
    const upgrades = ctx.services.solutions.upgrades;
    const input = { companyId, functionId: made.businessFunctionId, release: candidate };
    const preview = await upgrades.preview(input);
    const id = await upgrades.stage(input, preview.digest);
    const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.ownerId, agentId), eq(documents.key, "charter")));
    await ctx.db.update(documentRevisions).set({ body: "Local document" }).where(eq(documentRevisions.id, doc!.currentRevisionId!));
    const applied = await upgrades.activate(companyId, input.functionId, id, preview.baseRevisionId, SYSTEM_ACTOR);
    expect(applied.conflicts).toContainEqual(expect.objectContaining({ path: ["roles", original.definition.roles.find(r => r.lead)!.key, agentId, "charter"] }));
    const revisions = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc!.id));
    expect(revisions).toMatchObject([{ body: "Local document" }]);
  });

  it("attaches to a scratch team, adds optional work and retires it on revert", async () => {
    const team = await ctx.services.teams.create(companyId, {
      name: "Custom research team",
      slug: "custom-research",
      leadAgentId: null,
      agentIds: [],
    });
    const input = { companyId, releaseId, teamId: team.id, selection: { components: { "weekly-topic-review": false, "email-support": false } } };
    const preview = await post("preview", input);
    const result = await post("apply", { ...input, previewDigest: preview.digest, requestKey: "research-support" }, 201);
    expect(result.teamId).toBe(team.id);
    const scope = { companyId, functionId: result.businessFunctionId };
    const next = { ...scope, releaseId, selection: { components: { "weekly-topic-review": true, "email-support": true } } };
    const candidate = await post("preview-upgrade", next);
    const staged = await post("stage-upgrade", { ...next, previewDigest: candidate.digest });
    expect((await post("installation", scope)).revisionId).toBe(candidate.baseRevisionId);
    const activation = { ...scope, revisionId: staged.revisionId, expectedRevisionId: candidate.baseRevisionId };
    await post("activate-upgrade", activation);
    const [routine] = (await ctx.db.select().from(routines)).filter((r) => r.name === "Weekly topics");
    expect(routine?.enabled).toBe(true);
    const [connection] = (await ctx.db.select().from(tasks)).filter((t) => t.setupSlotKey === "email");
    expect(connection?.status).toBe("todo");
    await post("activate-upgrade", { ...scope, revisionId: candidate.baseRevisionId, expectedRevisionId: staged.revisionId, revert: true });
    expect((await ctx.db.select().from(routines).where(eq(routines.id, routine!.id)))[0]?.enabled).toBe(false);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, connection!.id)))[0]?.status).toBe("cancelled");
    expect(await ctx.db.select().from(packageInstallationRevisions)).toHaveLength(2);
  });

  it("rechecks edits between preview and activation and keeps the prior revision active until probes pass", async () => {
    const original = catalog.shippedPackage(releaseId)!;
    const result = await ctx.services.solutions.instantiate(companyId, original.definition.key, { name: "Edited team", variables: {} }, SYSTEM_ACTOR);
    const candidate = structuredClone(original);
    candidate.manifest.version = "2.0.0";
    candidate.documents["answer-book"]!.body = "Upstream handbook";
    candidate.documents["topic-record"]!.body = "Updated topic format";
    const slug = "what-is-normal-in-support";
    const main = candidate.skills[slug]!.files.find((f) => f.path === "SKILL.md")!;
    main.body += "\nUpstream support instructions";
    candidate.manifest.components["review-support"] = { ...candidate.manifest.components["weekly-topic-review"]!, default: false };
    candidate.components["review-support"] = PackageComponent.parse({});
    candidate.components["weekly-topic-review"]!.dependsOn.push("review-support");
    candidate.components["weekly-topic-review"]!.artifacts.push("test-prerequisite");
    candidate.lock.artifacts["test-prerequisite"] = {
      operation: "prerequisite",
      variants: [{ platform: "any", arch: "any", bytes: 4, sha256: "e".repeat(64), url: "https://example.invalid/fixture" }],
    };
    candidate.digest = packageDigest(candidate);
    const upgrades = ctx.services.solutions.upgrades;
    const input = { companyId, functionId: result.businessFunctionId, release: candidate };
    const preview = await upgrades.preview(input);
    const id = await upgrades.stage(input, preview.digest);
    const [intent] = await ctx.db.select().from(packageProvisioningIntents).where(eq(packageProvisioningIntents.revisionId, id));
    await ctx.db.update(packageProvisioningIntents).set({ state: "failed" }).where(eq(packageProvisioningIntents.id, intent!.id));
    const activate = () => upgrades.activate(companyId, input.functionId, id, preview.baseRevisionId, SYSTEM_ACTOR);
    await expect(activate()).rejects.toThrow(/probe/);
    expect((await ctx.db.select().from(packageInstallations))[0]!.activeRevisionId).toBe(preview.baseRevisionId);
    const [guide] = await ctx.db.select().from(documents).where(eq(documents.key, "answer-book"));
    await ctx.services.documents.revise(companyId, guide!.id, { body: "Team handbook" }, SYSTEM_ACTOR);
    const owned = (await ctx.db.select().from(packageInstallations))[0]!.sources!;
    const localFiles = original.skills[slug]!.files.map((file) => ({
      ...file,
      body: file.path === "SKILL.md" ? file.body + "\nOur support instructions" : file.body,
    }));
    await ctx.services.skills.write(companyId, owned.skills[slug]!, { files: localFiles }, SYSTEM_ACTOR);
    await ctx.db.update(packageProvisioningIntents).set({ state: "ready" }).where(eq(packageProvisioningIntents.id, intent!.id));
    const activated = await activate();
    expect(activated.conflicts).toContainEqual(expect.objectContaining({ path: ["skills", slug, "SKILL.md"] }));
    expect(activated.conflicts).toContainEqual({
      path: ["documents", "answer-book", "body"],
      base: original.documents["answer-book"]!.body,
      local: "Team handbook",
      incoming: "Upstream handbook",
    });
    const history = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, guide!.id));
    expect(history.map((r) => r.body)).toContain("Team handbook");
    expect(history).toHaveLength(2);
    const [topic] = await ctx.db
      .select({ body: documentRevisions.body })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .where(eq(documents.key, "topic-record"));
    expect(topic?.body).toBe("Updated topic format");
    const changed = await upgrades.preview({ ...input, selection: { components: { "weekly-topic-review": false } } });
    expect(changed.components.find((item) => item.id === "review-support")?.selected).toBe(false);
  });
  it("authorizes a candidate GPU account and budget without changing active access", async () => {
    const release = structuredClone(catalog.shippedPackage(releaseId)!);
    const installed = await ctx.services.solutions.instantiate(companyId, releaseId, { name: "Case research", variables: {} }, SYSTEM_ACTOR);
    const scope = { companyId, functionId: installed.businessFunctionId };
    const upgrades = ctx.services.solutions.upgrades;
    const { connection, agent } = await aConnection(ctx, { companyId, grantTo: "organization", transport: "rest_api" });
    const worker = await aSandboxEnvironment(ctx, companyId, {
      config: { token: { secretKey: "FAKE_TOKEN" }, gpu: true, arch: "x64", platform: "linux" },
    });
    const input = { ...scope, release };
    release.manifest.version = "2.1.0";
    release.components["email-support"]!.bindings = [{ slot: "email", scopes: ["read"], paid: true }];
    release.digest = packageDigest(release);
    const base = await upgrades.preview(input);
    const active = await upgrades.stage(input, base.digest);
    await upgrades.activate(companyId, scope.functionId, active, base.baseRevisionId, SYSTEM_ACTOR);
    const email = { ...scope, slot: "email", targetId: "local", scopes: ["read"], connectionId: connection.id };
    await post("bind-account", { ...email, revisionId: active, maxCostCents: 10 });
    release.manifest.version = "2.2.0";
    release.manifest.components["worker"] = { file: "components/worker.yaml", optional: false };
    const capability = { id: "independent/analyze-case@1", input: "case/v1", output: "report/v1" };
    const step = release.definition.steps[0]!.key;
    release.manifest.stageRequirements[step] = [capability];
    release.components.worker = PackageComponent.parse({
      provides: [capability],
      target: { kind: "remote", gpu: true },
      bindings: [{ slot: "email", scopes: ["submit"], paid: true }],
      artifacts: ["worker-tool"],
    });
    release.lock.artifacts["worker-tool"] = {
      operation: "prerequisite",
      variants: [{ platform: "any", arch: "any", url: "https://example.invalid/worker", bytes: 1, sha256: "1".repeat(64) }],
    };
    release.digest = packageDigest(release);
    const change = { ...input, targets: { worker: worker.id } };
    const preview = await upgrades.preview(change);
    const candidate = await upgrades.stage(change, preview.digest);
    const details = await post("installation", scope);
    expect(details.bindings).toContainEqual(expect.objectContaining({ targetId: "local", maxCostCents: 10 }));
    expect(details.candidateBindings).toContainEqual(expect.objectContaining({ targetId: worker.id, connectionId: null }));
    await post("bind-account", { ...email, revisionId: candidate, maxCostCents: 40 });
    const workerAccount = { ...email, revisionId: candidate, targetId: worker.id, scopes: ["submit"], maxCostCents: 20 };
    await post("bind-account",workerAccount,400);
    await ctx.db.update(toolConnections).set({config:{url:"https://worker.example",packageProtocol:"jobs/v1"}}).where(eq(toolConnections.id,connection.id));
    await post("bind-account", workerAccount);
    expect((await post("installation", scope)).bindings[0].maxCostCents).toBe(10);
    const op = await packageOperation(ctx.db, { revisionId: candidate, stageKey: step }, agent.id);
    expect(op.gap).toBeNull();
    expect(op.job?.revisionId).toBe(candidate);
    await expect(upgrades.activate(companyId, scope.functionId, candidate, active, SYSTEM_ACTOR)).rejects.toThrow(/probe/);
    await ctx.db.update(packageProvisioningIntents).set({ state: "ready" }).where(eq(packageProvisioningIntents.revisionId, candidate));
    await upgrades.activate(companyId, scope.functionId, candidate, active, SYSTEM_ACTOR);
    expect((await post("installation", scope)).bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ targetId: "local", maxCostCents: 40 }),
        expect.objectContaining({ targetId: worker.id, maxCostCents: 20 }),
      ]),
    );
  });
  it("reconciles stable type, metric and dashboard declarations and retains local edits", async () => {
    const original = catalog.shippedPackage(releaseId)!;
    const made = await ctx.services.solutions.instantiate(
      companyId,
      original.definition.key,
      { name: "Custom helpdesk", variables: {} },
      SYSTEM_ACTOR,
    );
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
    await ctx.db.update(deliverableTypes).set({ label: "Local case" }).where(eq(deliverableTypes.id, type!.id));
    const layout = await readDashboardLayout(ctx.db, companyId, made.businessFunctionId);
    await ctx.db
      .update(businessFunctions)
      .set({ dashboardDefinition: { ...layout.definition, width: "wide" } })
      .where(eq(businessFunctions.id, made.businessFunctionId));
    const itemId = newId();
    await ctx.db.insert(workProducts).values({
      id: itemId,
      companyId,
      businessFunctionId: made.businessFunctionId,
      typeId: type!.id,
      title: "Existing case",
      source: "person",
      fields: { summary: "In progress" },
    });
    const [metric] = await ctx.db.select().from(measures).where(eq(measures.key, "tickets-opened"));
    const candidate = structuredClone(original);
    candidate.manifest.version = "1.2.0";
    candidate.definition.tracks!.label = "Case";
    candidate.definition.tracks!.fields.push({ name: "escalation", kind: "boolean", required: true, identity: false, choice: false });
    candidate.definition.reports[0] = { ...candidate.definition.reports[0]!, key: "tickets-opened", name: "Opened cases", windowDays: 14 };
    candidate.definition.reports.push({ ...candidate.definition.reports[0]!, key: "customer-cases", name: "Customer cases" });
    candidate.definition.dashboard = { kind: "common", order: "work-first" };
    candidate.digest = packageDigest(candidate);
    const input = { companyId, functionId: made.businessFunctionId, release: candidate };
    const upgrades = ctx.services.solutions.upgrades;
    const plan = await upgrades.preview(input);
    const revision = await upgrades.stage(input, plan.digest);
    const applied = await upgrades.activate(companyId, input.functionId, revision, plan.baseRevisionId, SYSTEM_ACTOR);
    expect(applied.conflicts).toContainEqual(expect.objectContaining({ path: ["types", type!.key, "label"], local: "Local case" }));
    const [changed] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, type!.id));
    expect(changed!.label).toBe("Local case");
    expect((await ctx.db.select().from(workProducts).where(eq(workProducts.id, itemId)))[0]).toMatchObject({
      definitionVersion: 1,
      fields: { summary: "In progress" },
    });
    expect((await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, input.functionId)))[0]?.dashboardDefinition?.width).toBe(
      "wide",
    );
    expect(changed!.fields.some((f) => f.name === "escalation")).toBe(true);
    expect(await ctx.db.select().from(workTypeVersions).where(eq(workTypeVersions.typeId, type!.id))).toHaveLength(2);
    expect((await ctx.db.select().from(measures).where(eq(measures.id, metric!.id)))[0]?.name).toBe("Opened cases");
    expect((await ctx.db.select().from(kpis).where(eq(kpis.key, "tickets-opened")))[0]?.windowDays).toBe(14);
    expect(await ctx.db.select().from(kpis).where(eq(kpis.key, "customer-cases"))).toHaveLength(1);
    expect(
      (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, input.functionId)))[0]?.dashboardDefinition?.widgets[0]?.kind,
    ).toBe("inventory");
  });
  it("reads saved package documents and restores the pinned skill after the shipped release disappears", async () => {
    const release = catalog.shippedPackage(releaseId)!;
    const installed = await ctx.services.solutions.instantiate(companyId, releaseId, { name: "Retained", variables: {} }, SYSTEM_ACTOR);
    const [record] = await ctx.db
      .select()
      .from(packageInstallations)
      .where(eq(packageInstallations.businessFunctionId, installed.businessFunctionId));
    const slug = "what-is-normal-in-support";
    const skillId = record!.sources!.skills[slug]!;
    const source = release.skills[slug]!;
    const absent = vi.spyOn(catalog, "shippedPackage").mockReturnValue(undefined);
    try {
      const exact = await ctx.services.solutions.previewPackage({ companyId, releaseId: releaseId + "@" + release.manifest.version });
      expect(exact.releaseDigest).toBe(release.digest);
      await ctx.services.skills.write(companyId, skillId, { files: source.files.map((f) => ({ ...f, body: f.body + "\nTeam edit" })) }, SYSTEM_ACTOR);
      await ctx.services.skills.rename(companyId, skillId, "our-support-handbook", SYSTEM_ACTOR);
      const restored = await ctx.services.skills.installUpdate(companyId, skillId, SYSTEM_ACTOR);
      expect(restored.slug).toBe("our-support-handbook");
      expect(restored.files.map(({ path, body }) => ({ path, body }))).toEqual(
        source.files.map((file) =>
          file.path === "SKILL.md" ? { ...file, body: file.body.replace("name: " + slug, "name: our-support-handbook") } : file,
        ),
      );
      const [guide] = await ctx.db
        .select({ body: documentRevisions.body })
        .from(documents)
        .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(eq(documents.id, record!.sources!.documents["answer-book"]!));
      expect(guide!.body).toBe(release.documents["answer-book"]!.body);
    } finally {
      absent.mockRestore();
    }
  });
  it("adopts a legacy video function in place after its local target is probed", async () => {
    const release = catalog.shippedPackage("hindsight/run-a-youtube-channel")!;
    // Start with the historical reader, then restore the current release index before adoption.
    const currentReader = catalog.assignmentPackage;
    const historicalReader = vi
      .spyOn(catalog, "assignmentPackage")
      .mockImplementation((key) => (key === release.definition.key ? undefined : currentReader(key)));
    const created = await ctx.services.solutions
      .instantiate(companyId, release.definition.key, { name: "Existing channel", variables: {} }, SYSTEM_ACTOR)
      .finally(() => historicalReader.mockRestore());
    const [doc] = await ctx.db.select().from(documents).where(eq(documents.key, "release-record"));
    await ctx.services.documents.revise(companyId, doc!.id, { body: "Our release checklist" }, SYSTEM_ACTOR);
    const adopt = (apply: boolean) => ctx.services.solutions.upgrades.adoption(companyId, created.businessFunctionId, release, apply);
    const examined = await adopt(false);
    expect(examined.sources.documents["release-record"]).toBe(doc!.id);
    expect(await ctx.db.select().from(packageInstallations)).toHaveLength(0);
    const staged = await adopt(true);
    expect(staged).toMatchObject({ applied: false, awaitingProbe: true });
    expect((await ctx.db.select().from(packageInstallations))[0]).toMatchObject({ activeRevisionId: null, teamId: created.teamId });
    expect((await adopt(true)).applied).toBe(false);
    const [candidate] = await ctx.db.select().from(packageInstallationRevisions);
    await ctx.db.update(packageProvisioningIntents).set({ state: "ready" }).where(eq(packageProvisioningIntents.revisionId, candidate!.id));
    expect((await adopt(true)).applied).toBe(true);
    expect((await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc!.id))).map((r) => r.body)).toContain(
      "Our release checklist",
    );
  });
});
