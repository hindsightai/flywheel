import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { newId, packageInstallations, packageInstallationRevisions as revisions, packageProvisioningIntents as intents, packageRunRevisions, packageTargetArtifacts, runs } from "@hindsight-os/db";
import { SYSTEM_ACTOR } from "@hindsight-os/shared";
import { collectLocalPackageArtifacts } from "../../src/services/package-artifact-retention";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let instance: string;
let files: string;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "packagegc" }); }, 120_000);
beforeEach(async () => {
  await ctx.reset();
  instance = await mkdtemp(join(tmpdir(), "hos-package-gc-"));
  files = join(instance, "packages", "cache");
  await mkdir(files, { recursive: true });
});
afterEach(async () => { await rm(instance, { recursive: true, force: true }); });
afterAll(async () => { await ctx.close(); });

it("keeps shared, staged, rollback and pinned assets until their last target-specific reference goes away", async () => {
  const company = await createCompany(ctx);
  const first = await ctx.services.solutions.instantiate(company.id, "answer-support-tickets", {name:"Front desk", variables:{}}, SYSTEM_ACTOR);
  const request = { releaseId:"hindsight/order-to-cash", companyId:company.id };
  const preview = await ctx.services.solutions.previewPackage(request);
  const response = await ctx.request("POST", "/api/v1/solutions/apply", { ...request, previewDigest:preview.digest, requestKey:"orders" });
  expect(response.status).toBe(201);
  const second = await response.json();
  const [a] = await ctx.db.select().from(packageInstallations).where(eq(packageInstallations.businessFunctionId, first.businessFunctionId));
  const [b] = await ctx.db.select().from(packageInstallations).where(eq(packageInstallations.businessFunctionId, second.businessFunctionId));
  const [base] = await ctx.db.select().from(revisions).where(eq(revisions.id, a!.activeRevisionId!));
  const selected = newId(), prepared = newId(), detached = newId();
  await ctx.db.insert(revisions).values([selected, prepared, detached].map(id => ({...base!, id, baseRevisionId: base!.id})));
  await ctx.db.update(packageInstallations).set({ activeRevisionId: selected }).where(eq(packageInstallations.id, a!.id));
  const runId = newId();
  await ctx.db.insert(runs).values({id:runId,agentId:first.agentIds[0]!,companyId:company.id,scope:"company",invocationSource:"manual",status:"running",harness:"fake"});
  await ctx.db.insert(packageRunRevisions).values({runId, revisionId: detached});
  const shared = "a".repeat(64), rollback = "b".repeat(64), pending = "c".repeat(64), pinned = "d".repeat(64), orphan = "e".repeat(64);
  const intent = (revisionId: string, lockDigest: string, state: string, targetId = "local") =>
    ({ id:newId(), revisionId, lockDigest, state, targetId, artifactId:lockDigest });
  await ctx.db.insert(intents).values([intent(selected,shared,"ready"), intent(b!.activeRevisionId!,shared,"ready"), intent(base!.id,rollback,"ready"),
    intent(prepared,pending,"pending"), intent(detached,pinned,"ready"), intent(prepared,orphan,"ready","other-worker")]);
  for (const digest of [shared, rollback, pending, pinned, orphan]) await writeFile(join(files, digest), digest);
  await ctx.db.insert(packageTargetArtifacts).values({targetId:"local",lockDigest:orphan,state:"ready"});
  await collectLocalPackageArtifacts(ctx.db, instance);
  expect((await readdir(files)).sort()).toEqual([shared,rollback,pending,pinned]);
  expect(await ctx.db.select().from(packageTargetArtifacts)).toHaveLength(0);
  await ctx.db.delete(packageInstallations).where(eq(packageInstallations.id, b!.id));
  await collectLocalPackageArtifacts(ctx.db, instance);
  expect(await readFile(join(files, shared), "utf8")).toBe(shared);
  await ctx.db.delete(packageRunRevisions).where(eq(packageRunRevisions.runId, runId));
  await ctx.db.delete(packageInstallations).where(eq(packageInstallations.id, a!.id));
  await collectLocalPackageArtifacts(ctx.db, instance);
  expect(await readdir(files)).not.toContain(shared);
});

it("reclaims managed environments and leaves leases, staging files, unowned paths and symlinks alone", async () => {
  const leased = "a".repeat(64), orphan = "b".repeat(64), linked = "c".repeat(64);
  const envs = join(instance,"packages/environments"), outside = join(instance,"original");
  await mkdir(join(envs,orphan), {recursive:true});
  await writeFile(outside, "keep");
  await symlink(outside,join(envs,orphan,"source-link"));
  await symlink(outside,join(files,linked));
  await writeFile(join(files, leased),"in progress");
  await writeFile(join(files, ".incoming-payload"),"part");
  await writeFile(join(files, "readme"),"notes");
  await ctx.db.insert(packageTargetArtifacts).values({targetId:"local",lockDigest:leased,state:"working",leaseId:newId(),leaseUntil:new Date(Date.now()+60_000)});
  await collectLocalPackageArtifacts(ctx.db,instance);
  expect(await readFile(join(files,leased),"utf8")).toBe("in progress");
  await ctx.db.delete(packageTargetArtifacts).where(eq(packageTargetArtifacts.lockDigest,leased));
  await collectLocalPackageArtifacts(ctx.db,instance);
  expect(await readdir(envs)).toEqual([]);
  expect((await readdir(files)).sort()).toEqual([".incoming-payload",linked,"readme"]);
  expect(await readFile(outside,"utf8")).toBe("keep");
});

it("refuses a managed cache replaced with a link", async () => {
  const outside = join(instance,"outside");
  await mkdir(outside);
  await writeFile(join(outside,"d".repeat(64)),"keep");
  await rm(files,{recursive:true});
  await symlink(outside,files);
  await expect(collectLocalPackageArtifacts(ctx.db,instance)).rejects.toThrow(/link/);
  expect(await readdir(outside)).toHaveLength(1);
});

it("defers collection while another transaction registers package work", async () => {
  const digest = "f".repeat(64);
  await writeFile(join(files, digest), "staged");
  await ctx.db.transaction(async tx => {
    await tx.execute(sql`lock table ${intents} in row exclusive mode`);
    await collectLocalPackageArtifacts(ctx.db, instance);
    expect(await readdir(files)).toContain(digest);
  });
  await collectLocalPackageArtifacts(ctx.db, instance);
  expect(await readdir(files)).toEqual([]);
});
