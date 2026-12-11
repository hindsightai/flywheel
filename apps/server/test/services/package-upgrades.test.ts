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

import { eq } from "drizzle-orm";
import {
  documents,
  documentRevisions,
  packageInstallations,
  packageInstallationRevisions,
  packageProvisioningIntents,
  routines,
  tasks,
} from "@hindsight-os/db";
import { SYSTEM_ACTOR } from "@hindsight-os/shared";
import * as catalog from "@hindsight-os/skills-catalog";
import { beforeAll, beforeEach, afterAll } from "vitest";
import { createTestContext, type TestContext } from "../support/harness";
import { createCompany } from "../support/fixtures";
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
    candidate.components["weekly-topic-review"]!.artifacts.push("test-prerequisite");
    candidate.lock.artifacts["test-prerequisite"] = {
      operation: "prerequisite",
      variants: [{ platform: "any", arch: "any", bytes: 4, sha256: "e".repeat(64), file: "fixture" }],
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
  });
  it("adopts a legacy video function in place after its local target is probed", async () => {
    const release = catalog.shippedPackage("hindsight/run-a-youtube-channel")!;
    // Start with the historical reader, then restore the current release index before adoption.
    const currentReader = catalog.shippedPackage;
    const historicalReader = vi
      .spyOn(catalog, "shippedPackage")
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
