import { agentApiKeys, documents, resultCheckMeasures } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { MeasureDefine } from "@hindsightai/shared";
import type { CompanyBundle, CompanyExport, ExportPreview, FidelityReport, ImportJob, ImportPreview, ImportResult, Skill } from "@hindsightai/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBusinessFunction, createTeam, createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * A company goes out as a bundle and comes back as a company. The part that has to be true, more than the
 * round trip, is what the bundle does *not* carry: one test per class of secret, each scanning the serialised
 * bundle for the value the instance holds.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "portability" });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});

const SECRET_VALUE = "s3cr3t-value-that-must-not-travel-7f3a";

/** A company with one of everything the bundle carries, and one of everything it must not. */
async function richCompany() {
  const company = await createCompany(ctx);
  const companyId = company.id as string;
  const ceo = await hireAgent(ctx, companyId, { role: "ceo", name: "Ada Chief", slug: "ada", harness: { kind: "fake", config: { model: "fast", apiToken: "harness-token-must-not-travel" } } });
  const writer = await hireAgent(ctx, companyId, { role: "engineer", name: "Wren Ito", slug: "wren", reportsToAgentId: ceo.id, harness: { kind: "fake", config: {} } });
  const labelRes = await ctx.request("POST", `/api/v1/companies/${companyId}/labels`, { name: "Urgent", color: "danger" });
  expect(labelRes.status, await labelRes.clone().text()).toBe(201);
  const label = await labelRes.json();
  const launchTeam = await createTeam(ctx, companyId, { name: "Launch operations", slug: "launch-operations", taskKey: "LNCH" });
  const parent = await createTask(ctx, companyId, { teamId: launchTeam.id, title: "Plan the launch", description: "Everything before day one.", assignee: { kind: "agent", id: writer.id }, priority: 2 });
  const child = await createTask(ctx, companyId, { title: "Write the announcement", parentTaskId: parent.id, returnMode: "record" });
  await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${parent.id}/labels`, { labelIds: [label.id] });
  await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${parent.id}/comments`, { body: "Start with the audience." });
  const skill = await (await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: house-style\ndescription: How we write.\n---\n\n# House style\n\nShort sentences.\n" }] })).json();
  await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${skill.id}/agents`, { agentIds: [writer.id] });
  await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Weekly digest", taskTitle: "Digest for {date}", instructions: "Summarise the week.", agentId: writer.id, onOverlap: "queue_one", onMissed: "catch_up", skipWhenQuiet: true, skills: ["house-style"], trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 10080 } } });
  await ctx.request("POST", `/api/v1/companies/${companyId}/pipelines`, { key: "intake", name: "Intake", stages: [{ key: "new", name: "New", position: 0 }, { key: "done", name: "Done", position: 1, isTerminal: true }] });
  const pipelines = await (await ctx.request("GET", `/api/v1/companies/${companyId}/pipelines`)).json();
  const pipeline = pipelines.items[0];
  await ctx.request("PUT", `/api/v1/companies/${companyId}/pipelines/${pipeline.id}/transitions`, { transitions: [{ fromStageId: pipeline.stages[0].id, toStageId: pipeline.stages[1].id }] });
  const staged = await ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${pipeline.id}/stages/${pipeline.stages[0].id}`, { skillId: skill.id });
  expect(staged.status, await staged.clone().text()).toBe(200);
  const handbook = await (await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "company", ownerId: companyId, title: "Handbook", body: "Be kind." })).json();
  // Only an entry's install sets these. The bundle carries them.
  await ctx.db.update(documents).set({ purpose: "How the team treats people.", maxChars: 2000 }).where(eq(documents.id, handbook.id));
  // What must not travel: a secret value.
  const secretRes = await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/API_KEY`, { value: SECRET_VALUE });
  expect(secretRes.status, await secretRes.clone().text()).toBeLessThan(300);
  return { companyId, ceo, writer, parent, child, skill };
}

describe("export", () => {
  let companyId: string;
  let exported: CompanyExport;
  let bundle: CompanyBundle;
  let text: string;
  let apiKeyPlaintext: string;
  beforeAll(async () => {
    await ctx.reset();
    const made = await richCompany();
    companyId = made.companyId;
    apiKeyPlaintext = made.ceo.apiKey.key;
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/exports`, { include: {}, agents: "all" });
    expect(res.status, await res.clone().text()).toBe(201);
    exported = await res.json();
    const content = await ctx.request("GET", `/api/v1/companies/${companyId}/exports/${exported.id}/content`, undefined);
    expect(content.headers.get("content-disposition")).toMatch(/attachment; filename="acme-\d{4}-\d{2}-\d{2}\.flywheel\.json"/);
    text = await content.text();
    bundle = JSON.parse(text);
  });

  it("carries everything the company defines, under slugs and keys rather than ids", () => {
    expect(exported.counts).toEqual({ labels: 1, agents: 2, skills: 1, tasks: 2, comments: 1, routines: 1, pipelines: 1, documents: 1 });
    expect(bundle.schema).toBe("flywheel-company-bundle/2");
    expect(bundle.company).toMatchObject({ name: "Acme", slug: "acme" });
    expect(bundle.agents.map((a) => [a.slug, a.reportsToSlug, a.skillSlugs])).toEqual([
      ["ada", null, []],
      ["wren", "ada", ["house-style"]],
    ]);
    const plan = bundle.tasks.find((t) => t.title === "Plan the launch")!;
    expect(plan).toMatchObject({ assigneeSlug: "wren", labels: ["Urgent"], priority: 2 });
    expect(plan.comments).toEqual([expect.objectContaining({ body: "Start with the audience.", authorSlug: null })]);
    expect(bundle.tasks.find((t) => t.title === "Write the announcement")?.parentIdentifier).toBe(plan.identifier);
    expect(bundle.routines[0]).toMatchObject({ name: "Weekly digest", agentSlug: "wren", onOverlap: "queue_one", onMissed: "catch_up", skipWhenQuiet: true, skills: ["house-style"], triggers: [{ kind: "schedule", schedule: { kind: "interval", everyMinutes: 10080 } }] });
    expect(bundle.pipelines[0]).toMatchObject({ key: "intake", transitions: [{ fromKey: "new", toKey: "done" }] });
    // A stage gives its skill by slug.
    expect(bundle.pipelines[0]!.stages.map((stage) => [stage.key, stage.skillSlug])).toEqual([["new", "house-style"], ["done", null]]);
    expect(bundle.documents).toEqual([{ ownerKind: "company", ownerRef: null, key: "handbook", title: "Handbook", body: "Be kind.", purpose: "How the team treats people.", maxChars: 2000 }]);
    expect(bundle).not.toHaveProperty("projects");
    // Beyond the provenance line, nothing in the bundle is an id of this instance: every reference is a slug or a key.
    expect(bundle.source.companyId).toBe(companyId);
    expect(JSON.stringify({ ...bundle, source: null })).not.toContain(companyId);
  });

  it("opens project-free legacy bundles and identifies unsupported references", async () => {
    const preview = (legacy: unknown) => ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, {
      source: {type: "inline", bundle: legacy}, target: {mode: "existing_company"},
    });
    const legacy = { ...bundle, schema: "hindsight-company-bundle/1", projects: [], tasks: bundle.tasks.map(task => ({...task, projectKey: null})) };
    const ok = await preview(legacy);
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect((await preview({...legacy, projects: [{key:"OLD"}]})).status).toBe(400);
    expect((await preview({...legacy, tasks: [{...legacy.tasks[0], projectKey: "OLD"}]})).status).toBe(400);
  });

  it("names the secrets the company needs, never their values", () => {
    expect(bundle.envInputs.map((e) => e.key)).toEqual(expect.arrayContaining(["API_KEY", "ada.harness.apiToken"]));
    expect(bundle.envInputs.find((e) => e.key === "ada.harness.apiToken")).toMatchObject({ requirement: "required", usedBy: ["agent ada"] });
    expect(bundle.agents.find((a) => a.slug === "ada")?.harness).toEqual({ kind: "fake", config: { model: "fast" } });
  });

  // One test per class, each scanning the serialised bundle for what the instance actually holds.
  it("carries no secret value", () => {
    expect(text).not.toContain(SECRET_VALUE);
    expect(text).not.toContain("harness-token-must-not-travel");
  });
  it("carries no agent API key or its digest", async () => {
    const rows = await ctx.db.select({ hash: agentApiKeys.keyHash }).from(agentApiKeys);
    expect(rows.length).toBe(2);
    for (const row of rows) expect(text).not.toContain(row.hash);
    expect(text).not.toContain(apiKeyPlaintext);
  });

  it("the fidelity report counts what stays behind and says why", async () => {
    const report: FidelityReport = await (await ctx.request("GET", `/api/v1/companies/${companyId}/export/fidelity`, undefined)).json();
    expect(report.counts).toMatchObject({ secrets: 1, agentApiKeys: 2, runs: 0, attachments: 0 });
    expect(report.counts.activity).toBeGreaterThan(0);
    expect(report.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["secrets_not_exported", "agentApiKeys_not_exported", "activity_not_exported"]));
    expect(report.warnings.find((w) => w.code === "secrets_not_exported")?.message).toBe("1 secret are named in the bundle and never valued; set each again after import.");
    expect(exported.fidelity.counts.secrets).toBe(1);
    const preview: ExportPreview = await (await ctx.request("POST", `/api/v1/companies/${companyId}/exports/preview`, { include: { tasks: false }, agents: ["wren"] })).json();
    expect(preview.counts).toMatchObject({ tasks: 0, agents: 1 });
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/exports`, undefined)).json();
    expect(list.items.map((e: CompanyExport) => e.id)).toEqual([exported.id]);
  });
});

describe("import", () => {
  let companyId: string;
  let bundle: CompanyBundle;
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await richCompany()).companyId;
    bundle = await exportOf(companyId);
  });
  /** A new export of an organization. Answers its bundle. */
  const exportOf = async (id: string): Promise<CompanyBundle> => {
    const exported: CompanyExport = await (await ctx.request("POST", `/api/v1/companies/${id}/exports`, { include: {}, agents: "all" })).json();
    return (await ctx.request("GET", `/api/v1/companies/${id}/exports/${exported.id}/content`)).json();
  };

  it("into a new company: previews, then lands every entity, paused, with its links intact", async () => {
    const previewRes = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "inline", bundle }, target: { mode: "new_company", name: "Acme Two", slug: "acme-two" } });
    expect(previewRes.status, await previewRes.clone().text()).toBe(200);
    const preview: ImportPreview = await previewRes.json();
    expect(preview.company).toEqual({ action: "create", name: "Acme Two", slug: "acme-two" });
    expect(preview.agents.map((p) => [p.ref, p.action, p.plannedRef])).toEqual([["ada", "create", "ada"], ["wren", "create", "wren"]]);
    expect(preview.tasks).toEqual({ create: 2, skip: 0 });
    expect(preview.envInputs).toEqual(expect.arrayContaining([{ key: "API_KEY", status: "missing", usedBy: ["the organization's vault"] }]));
    const job: ImportJob = await (await ctx.request("GET", `/api/v1/companies/${companyId}/import-jobs/${preview.jobId}`)).json();
    expect(job).toMatchObject({ status: "previewed", targetCompanyId: null, source: "inline" });

    const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle }, target: { mode: "new_company", name: "Acme Two", slug: "acme-two" } });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const result: ImportResult = await applied.json();
    expect(result.company).toMatchObject({ name: "Acme Two", slug: "acme-two", action: "created" });
    const target = result.company.id;
    const agents = (await (await ctx.request("GET", `/api/v1/companies/${target}/agents`)).json()).items;
    const ada = agents.find((a: { slug: string }) => a.slug === "ada");
    const wren = agents.find((a: { slug: string }) => a.slug === "wren");
    expect(wren.reportsToAgentId).toBe(ada.id);
    expect(wren.status).toBe("paused");
    expect(ada.harness).toEqual({ kind: "fake", config: { model: "fast" } });
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${target}/tasks`)).json()).items;
    const plan = tasks.find((t: { title: string }) => t.title === "Plan the launch");
    const child = tasks.find((t: { title: string }) => t.title === "Write the announcement");
    expect(plan.assignee).toEqual({ kind: "agent", id: wren.id });
    expect(child.parentTaskId).toBe(plan.id);
    expect(child.returnMode).toBe("record");
    expect(plan.teamId).toBeTruthy();
    expect(child.teamId).toBe(plan.teamId);
    expect(plan.identifier).toMatch(/^LNCH-\d+$/);
    const thread = await (await ctx.request("GET", `/api/v1/companies/${target}/tasks/${plan.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string }) => i.type === "comment").map((i: { comment: { body: string } }) => i.comment.body)).toEqual(["Start with the audience."]);
    const labels = await (await ctx.request("GET", `/api/v1/companies/${target}/tasks/${plan.id}/labels`)).json();
    expect(labels.items.map((l: { name: string }) => l.name)).toEqual(["Urgent"]);
    const skills = (await (await ctx.request("GET", `/api/v1/companies/${target}/skills`)).json()).items;
    // The imported skill, and the built-in skills that every organization has.
    expect(skills.filter((s: { builtIn: boolean }) => !s.builtIn).map((s: { slug: string }) => s.slug).sort()).toEqual(["house-style"]);
    expect(skills.find((s: { slug: string }) => s.slug === "house-style")).toMatchObject({ agentCount: 1 });
    const routines = (await (await ctx.request("GET", `/api/v1/companies/${target}/routines`)).json()).items;
    // By name, not by position: the order a company's routines are read in is not part of the contract.
    const digest = routines.find((r: { name: string }) => r.name === "Weekly digest");
    expect(digest).toMatchObject({ name: "Weekly digest", enabled: false, agentId: wren.id, onOverlap: "queue_one", onMissed: "catch_up", skipWhenQuiet: true });
    // The routine names the skill the import created, by its id in the new organization.
    expect(digest.skills).toEqual([{ id: skills.find((s: { slug: string }) => s.slug === "house-style").id, slug: "house-style", name: "house-style", description: "How we write." }]);
    expect(digest.triggers[0]).toMatchObject({ kind: "schedule", schedule: { kind: "interval", everyMinutes: 10080 } });
    const pipelines = (await (await ctx.request("GET", `/api/v1/companies/${target}/pipelines`)).json()).items;
    expect(pipelines[0].transitions).toHaveLength(1);
    expect(pipelines[0].transitions[0]).toMatchObject({ fromStageId: expect.any(String), toStageId: expect.any(String) });
    // The stage has the skill that the import created, by its id in the new organization.
    expect(pipelines[0].stages.map((stage: { key: string; skillId: string | null }) => [stage.key, stage.skillId])).toEqual([["new", skills.find((s: { slug: string }) => s.slug === "house-style").id], ["done", null]]);
    const docs = await (await ctx.request("GET", `/api/v1/companies/${target}/documents?ownerKind=company&ownerId=${target}`)).json();
    expect(docs.items.map((d: { title: string; purpose: string | null; maxChars: number | null }) => [d.title, d.purpose, d.maxChars])).toEqual([["Handbook", "How the team treats people.", 2000]]);
    const recorded: ImportJob = await (await ctx.request("GET", `/api/v1/companies/${companyId}/import-jobs/${result.jobId}`)).json();
    expect(recorded).toMatchObject({ status: "applied", targetCompanyId: target });
    expect(recorded.result?.tasks).toHaveLength(2);
  });

  it("into the same company: every collision is named, renamed or skipped as asked", async () => {
    const renamed: ImportPreview = await (await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "inline", bundle }, target: { mode: "existing_company" }, collisionStrategy: "rename", nameOverrides: { ada: "Ada the Second" } })).json();
    expect(renamed.company.action).toBe("reuse");
    expect(renamed.agents.map((p) => [p.action, p.plannedRef, p.reason])).toEqual([
      ["create", "ada-2", "ada is already here; renamed; named Ada the Second"],
      ["create", "wren-2", "wren is already here; renamed"],
    ]);
    expect(renamed.labels[0]).toMatchObject({ action: "skip", reason: "already here; reused" });
    expect(renamed.envInputs.find((e) => e.key === "API_KEY")?.status).toBe("present");
    const skipped: ImportPreview = await (await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "inline", bundle }, target: { mode: "existing_company" }, collisionStrategy: "skip" })).json();
    expect(skipped.agents.every((p) => p.action === "skip")).toBe(true);
    expect(skipped.warnings).toContain(`${bundle.tasks[0]!.identifier} was assigned to wren, who is not coming; it arrives unassigned.`);

    const applied: ImportResult = await (await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle }, target: { mode: "existing_company" }, collisionStrategy: "rename", nameOverrides: { ada: "Ada the Second" }, pauseAutomations: false })).json();
    expect(applied.company.action).toBe("reused");
    const agents = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items;
    expect(agents.map((a: { slug: string }) => a.slug).sort()).toEqual(["ada", "ada-2", "wren", "wren-2"]);
    expect(agents.find((a: { slug: string }) => a.slug === "ada-2")).toMatchObject({ name: "Ada the Second", status: "active" });
    const skills = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/skills`)).json()).items;
    expect(skills.filter((s: { builtIn: boolean }) => !s.builtIn).map((s: { slug: string }) => s.slug).sort()).toEqual(["house-style", "house-style-2"]);
    // The renamed routine names the renamed skill, which the import created for it.
    const routines = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/routines`)).json()).items;
    expect(routines.map((r: { skills: { slug: string }[] }) => r.skills.map((skill) => skill.slug)).sort()).toEqual([["house-style"], ["house-style-2"]]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()).items).toHaveLength(4);
  });

  it("preserves an old task title through import while enforcing the limit on new tasks", async () => {
    const title = "x".repeat(434);
    const source = { type: "inline", bundle: { ...bundle, tasks: [{ ...bundle.tasks[0], title }] } };
    const target = { mode: "new_company", name: "Legacy", slug: "legacy" };
    const base = `/api/v1/companies/${companyId}/imports`;
    expect((await ctx.request("POST", `${base}/preview`, { source, target })).status).toBe(200);
    const applied = await ctx.request("POST", `${base}/apply`, { source, target });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const imported: ImportResult = await applied.json();
    const path = `/api/v1/companies/${imported.company.id}/tasks`;
    expect((await (await ctx.request("GET", path)).json()).items).toMatchObject([{ title }]);
    expect((await ctx.request("POST", path, { title })).status).toBe(400);
  });

  it("imports a document whose body is over its own cap, with the cap", async () => {
    const long = { ...bundle, documents: bundle.documents.map((doc) => ({ ...doc, body: "x".repeat(1500), maxChars: 1000 })) };
    const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle: long }, target: { mode: "new_company", name: "Long Docs", slug: "long-docs" } });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const result = (await applied.json()) as ImportResult;
    expect(result.documents).toEqual({ created: 1, skipped: 0 });
    const docs = await (await ctx.request("GET", `/api/v1/companies/${result.company.id}/documents?ownerKind=company&ownerId=${result.company.id}`)).json();
    expect(docs.items.map((d: { chars: number; maxChars: number | null }) => [d.chars, d.maxChars])).toEqual([[1500, 1000]]);
  });

  it("refuses a bundle whose document has a cap or a purpose out of bounds", async () => {
    for (const change of [{ maxChars: 999 }, { maxChars: 50_001 }, { purpose: "" }, { purpose: "x".repeat(301) }]) {
      const bad = { ...bundle, documents: bundle.documents.map((doc) => ({ ...doc, ...change })) };
      const res = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "inline", bundle: bad }, target: { mode: "new_company", name: "Bad Docs", slug: "bad-docs" } });
      expect(res.status, JSON.stringify(change)).toBe(400);
    }
  });

  it("gives a routine from a bundle without a delivery policy the defaults", async () => {
    const old = { ...bundle, routines: bundle.routines.map(({ onOverlap: _o, onMissed: _m, skipWhenQuiet: _q, ...rest }) => ({ ...rest, skipWhenOpen: false })) };
    const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle: old }, target: { mode: "new_company", name: "Old Bundle", slug: "old-bundle" } });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const target = ((await applied.json()) as ImportResult).company.id;
    const routines = (await (await ctx.request("GET", `/api/v1/companies/${target}/routines`)).json()).items;
    expect(routines.find((r: { name: string }) => r.name === "Weekly digest")).toMatchObject({ onOverlap: "queue_all", onMissed: "skip", skipWhenQuiet: false });
  });

  it("imports from a kept export by id, and refuses a bundle that is not one", async () => {
    const exported: CompanyExport = await (await ctx.request("POST", `/api/v1/companies/${companyId}/exports`, { include: { tasks: false }, agents: "all" })).json();
    const preview: ImportPreview = await (await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "export", exportId: exported.id }, target: { mode: "new_company", slug: "copy" } })).json();
    expect(preview.tasks).toEqual({ create: 0, skip: 0 });
    expect(preview.agents).toHaveLength(2);
    const bad = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, { source: { type: "inline", bundle: { schema: "something-else" } }, target: { mode: "existing_company" } });
    expect(bad.status).toBe(400);
    const jobs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/import-jobs`)).json();
    expect(jobs.items).toHaveLength(1);
  });

  it("a slug the new company cannot have fails the job, and the job says so", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle }, target: { mode: "new_company", slug: "acme" } });
    expect(res.status).toBe(409);
    const jobs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/import-jobs`)).json();
    expect(jobs.items[0]).toMatchObject({ status: "failed" });
    expect(jobs.items[0].error).toContain("acme");
  });

  /** Every organization has the built-in skills. A bundle never makes a second row of one. */
  describe("the built-in skills in a bundle", () => {
    const builtIn = async (id: string) => ((await (await ctx.request("GET", `/api/v1/companies/${id}/skills`)).json()).items as Skill[]).filter((skill) => skill.builtIn);
    /** Imports a bundle into a new organization. Answers the id of that organization. */
    const importInto = async (from: CompanyBundle): Promise<string> => {
      const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle: from }, target: { mode: "new_company", name: "Acme Two", slug: "acme-two" } });
      expect(applied.status, await applied.clone().text()).toBe(201);
      return ((await applied.json()) as ImportResult).company.id;
    };

    it("leaves out a built-in skill that nobody changed", () => {
      expect(bundle.skills.map((skill) => skill.slug)).toEqual(["house-style"]);
    });

    it("carries a built-in skill that a person changed, and writes it as a new version of the row that is there", async () => {
      const own = (await builtIn(companyId)).find((skill) => skill.slug === "memory-protocol")!;
      const detail = await ctx.services.skills.get(companyId, own.id, null);
      const files = detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur own line.\n` } : file));
      await ctx.services.skills.write(companyId, own.id, { files, summary: "Ours" }, { kind: "user", id: ctx.operator.id });
      const target = await importInto(await exportOf(companyId));
      const there = await builtIn(target);
      expect(there.map((skill) => skill.slug)).toEqual((await builtIn(companyId)).map((skill) => skill.slug));
      const copy = there.find((skill) => skill.slug === "memory-protocol")!;
      expect(copy).toMatchObject({ currentVersion: 2, edited: true, enabled: true });
      expect((await ctx.services.skills.get(target, copy.id, null)).files[0]!.body).toContain("Our own line.");
    });

    it("leaves out a team's copy of a built-in slug, so the import does not change the organization's row", async () => {
      const actor = { kind: "user" as const, id: ctx.operator.id };
      const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, want: "Sort the mail each morning.", team: { kind: "new", name: "A team" } }, actor);
      const body = "---\nname: memory-protocol\ndescription: Open this when the team uses the memory.\n---\n\n# Ours\n\nThe method of the team.\n";
      const copies = (await ctx.services.skills.list(companyId, null, { teamId: made.teamId })).filter((skill) => skill.slug === "memory-protocol");
      if (copies.length === 0) await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, actor, { teamId: made.teamId });
      const slugs = new Set((await builtIn(companyId)).map((skill) => skill.slug));
      const from = await exportOf(companyId);
      expect(from.skills.map((skill) => skill.slug).filter((slug) => slugs.has(slug))).toEqual([]);
      const target = await importInto(from);
      expect((await builtIn(target)).find((skill) => skill.slug === "memory-protocol")).toMatchObject({ currentVersion: 1, edited: false });
    });

    it("with the skip strategy, leaves the built-in row that is there as it is, and reports it as skipped", async () => {
      const own = (await builtIn(companyId)).find((skill) => skill.slug === "memory-protocol")!;
      const detail = await ctx.services.skills.get(companyId, own.id, null);
      const files = detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur own line.\n` } : file));
      await ctx.services.skills.write(companyId, own.id, { files, summary: "Ours" }, { kind: "user", id: ctx.operator.id });
      const request = { source: { type: "inline", bundle: await exportOf(companyId) }, target: { mode: "new_company", name: "Acme Two", slug: "acme-two" }, collisionStrategy: "skip" };
      const preview: ImportPreview = await (await ctx.request("POST", `/api/v1/companies/${companyId}/imports/preview`, request)).json();
      expect(preview.skills.find((plan) => plan.ref === "memory-protocol")).toMatchObject({ action: "skip", reason: "memory-protocol is built in and already here" });
      const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, request);
      expect(applied.status, await applied.clone().text()).toBe(201);
      const result = (await applied.json()) as ImportResult;
      expect(result.skills.find((skill) => skill.ref === "memory-protocol")).toMatchObject({ action: "skipped", id: null });
      expect((await builtIn(result.company.id)).find((skill) => skill.slug === "memory-protocol")).toMatchObject({ currentVersion: 1, edited: false });
    });
  });
});


it("counts result-check observations in the export fidelity report for their own company", async () => {
  await ctx.reset();
  const company = await createCompany(ctx);
  const team = await createTeam(ctx, company.id);
  const fn = await createBusinessFunction(ctx, company.id, { teamId: team.id, slug: "traffic", name: "Traffic" });
  const measure = await ctx.services.facts.define(company.id, fn.id, MeasureDefine.parse({ key: "visits", name: "Visits", source: "agent", from: "Analytics" }));
  const task = await createTask(ctx, company.id, { title: "Read visits", businessFunctionId: fn.id });
  await ctx.db.insert(resultCheckMeasures).values({ companyId: company.id, businessFunctionId: fn.id, taskId: task.id, measureId: measure.id, status: "missed", reason: "No source reading" });
  const result = await ctx.request("GET", `/api/v1/companies/${company.id}/export/fidelity`, undefined);
  const report = await result.json() as FidelityReport;
  expect(report.warnings).toContainEqual({ code: "result_checks_not_exported", severity: "info", message: "1 expected result-check reading stays in this instance." });
});
