import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { eq } from "drizzle-orm";
import { packageInstallationRevisions, packageProvisioningIntents, packageReleases, packageVendoredChunks } from "@hindsightai/db";
import { readPackage, shippedPackage } from "@hindsightai/skills-catalog";
import { SYSTEM_ACTOR } from "@hindsightai/shared";
import { openArchivedArtifact } from "../../src/services/package-vendored-artifacts";
import { localTarget } from "../../src/services/package-local-target";
import { provisionIntent } from "../../src/services/package-provisioning";
import { planPackage } from "../../src/services/package-plans";
import { recordRevision } from "../../src/services/package-installations";
import { createTestContext, type TestContext } from "../support/harness";
import { createCompany } from "../support/fixtures";

let ctx: TestContext, root: string;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "vendoredbytes" }); }, 120_000);
beforeEach(async () => { await ctx.reset(); root = await mkdtemp(join(tmpdir(),"flywheel-release-bytes-")); });
afterEach(() => rm(root, {recursive:true,force:true}));
afterAll(() => ctx.close());

async function fixture() {
  const bytes = Buffer.alloc(700_000);
  for (let i=0; i<bytes.length; i++) bytes[i] = i % 251;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await mkdir(join(root,"assets"));
  await writeFile(join(root,"assets/method.bin"), bytes);
  const baseline = shippedPackage("hindsight/start-from-nothing")!.definition;
  await writeFile(join(root,"team.yaml"),JSON.stringify({...baseline,skills:[],gettingStarted:[]}));
  await writeFile(join(root,"catalog-entry.yaml"),JSON.stringify({apiVersion:"catalog.hindsight/v1",id:"demo/planning",version:"2.0.0",definition:"team.yaml",components:{helper:{file:"helper.yaml",optional:true}}}));
  await writeFile(join(root,"helper.yaml"),JSON.stringify({artifacts:["method"]}));
  await writeFile(join(root,"package.lock"),JSON.stringify({artifacts:{method:{variants:[{file:"assets/method.bin",bytes:bytes.length,sha256,platform:"any",arch:"any"}]}}}));
  const release = await readPackage(root);
  const company = await createCompany(ctx);
  await ctx.services.solutions.instantiate(company.id,"answer-support-tickets",{name:"Front desk",variables:{}},SYSTEM_ACTOR);
  const [base] = await ctx.db.select().from(packageInstallationRevisions);
  const stage = (candidate = release, enable = false) => {
    const selection = { components: { helper: enable } };
    const plan = planPackage({ companyId: company.id, targets: [{ id:"local", kind:"local", gpu:false, platform:process.platform, arch:process.arch }] }, candidate, selection);
    return ctx.db.transaction(tx => recordRevision(tx, base!.installationId, candidate, selection, plan, base!.id));
  };
  return {bytes,release,stage,sha256};
}
it("restores unprovisioned vendored bytes after removing the old directory, including a later selection", async () => {
  const {bytes,release,stage,sha256} = await fixture();
  await stage();
  await rm(root,{recursive:true});
  const [stored] = await ctx.db.select().from(packageReleases).where(eq(packageReleases.digest,release.digest));
  expect(await buffer(await openArchivedArtifact(ctx.db, stored!.release, "assets/method.bin"))).toEqual(bytes);
  const before = await ctx.db.select({ ordinal:packageVendoredChunks.ordinal }).from(packageVendoredChunks);
  expect(before.length).toBeGreaterThan(1);
  const selected = await stage(stored!.release, true);
  const [intent] = await ctx.db.select().from(packageProvisioningIntents).where(eq(packageProvisioningIntents.revisionId,selected));
  await mkdir(root);
  const target = localTarget(root, stored!.release, ctx.db);
  expect(await provisionIntent(ctx.db, intent!.id, target)).toBe("ready");
  expect(await readFile(join(root,"packages/cache",sha256))).toEqual(bytes);
  expect(await ctx.db.select({ ordinal:packageVendoredChunks.ordinal }).from(packageVendoredChunks)).toHaveLength(before.length);
  await expect(openArchivedArtifact(ctx.db,stored!.release,"assets/other.bin")).rejects.toThrow(/lock/);
});
it("rolls back the release and all chunks when vendored bytes change after registration", async () => {
  const {stage,release,bytes} = await fixture();
  await writeFile(join(root,"assets/method.bin"),Buffer.alloc(bytes.length,11));
  await expect(stage()).rejects.toThrow(/digest/);
  expect(await ctx.db.select().from(packageReleases).where(eq(packageReleases.digest,release.digest))).toHaveLength(0);
  expect(await ctx.db.select().from(packageVendoredChunks)).toHaveLength(0);
});
