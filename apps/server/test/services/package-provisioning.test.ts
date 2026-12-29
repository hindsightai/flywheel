import { eq } from "drizzle-orm";
import {
  newId,
  artifacts,
  tasks,
  workProducts,
  packageTargetArtifacts,
  businessFunctions,
  environments,
  toolConnections,
  packageRevisionAccountBindings,
  packageReleases,
  packageInstallations,
  packageInstallationRevisions,
  packageProvisioningIntents,
} from "@hindsightai/db";
import { createReadStream } from "node:fs";
import { createAttachmentService } from "../../src/services/attachments";
import { archiveVendoredArtifacts } from "../../src/services/package-vendored-artifacts";
import { runPackageJob, remotePackageWorker } from "../../src/services/package-jobs";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { componentsForStage, compilePackage } from "@hindsightai/shared";
import { readPackage } from "@hindsightai/skills-catalog";
import { fileURLToPath } from "node:url";
import { createTestContext, type TestContext } from "../support/harness";
import {
  createCompany,
  createTeam,
  createBusinessFunction,
  aConnection,
  aSandboxEnvironment,
  startRun,
} from "../support/fixtures";
import { authorizedBinding, packageOperation } from "../../src/services/package-run";
import { planPackage } from "../../src/services/package-plans";
import { provisionLockedFile, submitPaidOperation } from "../../src/services/package-provisioning";

describe("verified target-local software", () => {
  let directory: string;
  const good = Buffer.from("verified binary");
  const lock = { sha256: createHash("sha256").update(good).digest("hex"), bytes: good.length };
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "package-cache-"));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("rejects corrupt and oversized downloads without publishing partial bytes", async () => {
    for (const bytes of [Buffer.alloc(good.length), Buffer.alloc(good.length + 1)]) {
      await expect(provisionLockedFile(directory, lock, async () => Readable.from([bytes]))).rejects.toThrow();
      expect(await readdir(directory)).toEqual([]);
    }
  });

  it("deduplicates concurrent downloads and rechecks a pre-existing artifact before adoption", async () => {
    const source = vi.fn(async () => Readable.from([good]));
    const paths = await Promise.all(Array.from({ length: 8 }, () => provisionLockedFile(directory, lock, source)));
    expect(new Set(paths).size).toBe(1);
    expect(source).toHaveBeenCalledTimes(1);
    expect(await readFile(paths[0]!)).toEqual(good);
    await provisionLockedFile(directory, lock, source);
    expect(source).toHaveBeenCalledTimes(1);
    await writeFile(paths[0]!, Buffer.alloc(good.length));
    await provisionLockedFile(directory, lock, source);
    expect(await readFile(paths[0]!)).toEqual(good);
    expect(source).toHaveBeenCalledTimes(2);
  });
});

describe("a publisher's GPU scene package", () => {
  it("gates only the rendering stage, and requires a remote CUDA worker for catalog and scratch installs", async () => {
    const release = await readPackage(
      fileURLToPath(new URL("../fixtures/catalog-packages/frameforge/scene-workshop", import.meta.url)),
      1,
    );
    const definition = compilePackage(release);
    expect(componentsForStage(release, definition, "design")).toEqual([]);
    expect(componentsForStage(release, definition, "render")).toEqual(["blender"]);
    for (const teamId of [undefined, "scratch"]) {
      const cpu = { id: "worker", kind: "remote" as const, gpu: false, arch: "x64", platform: "linux" };
      const context = { targets: [cpu], teamId };
      expect(planPackage(context, release, {}, { blender: "worker" }).preview.blockingIssues.join(" ")).toMatch(/gpu/);
      const plan = planPackage({ ...context, targets: [{ ...cpu, gpu: true }] }, release, {}, { blender: "worker" });
      expect(plan.preview.blockingIssues).toEqual([]);
      expect(plan.intents.map((i) => i.targetId)).toEqual(["worker", "worker"]);
      expect(plan.preview.setupGaps.join(" ")).toMatch(/worker-account/);
    }
  });
});

describe("paid operation recovery", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it("reconciles a lost reply with the same provider key and refuses a revoked account on replay", async () => {
    const company = await createCompany(ctx);
    const saved = new Map<string, string>();
    const provider = {
      idempotent: false,
      submit: vi.fn(async (key: string) => {
        saved.set(key, "accepted-42");
        throw new Error("reply lost");
      }),
      lookup: vi.fn(async (key: string) =>
        saved.has(key) ? { state: "accepted" as const, jobId: saved.get(key)! } : { state: "unknown" as const },
      ),
    };
    const scope = { companyId: company.id, targetId: "remote-test", operationId: "frame-1", inputDigest: "scene-digest" };
    const authorize = vi.fn(async () => {});
    expect(await submitPaidOperation(ctx.db, scope, authorize, provider)).toEqual({ state: "uncertain" });
    expect(await submitPaidOperation(ctx.db, scope, authorize, provider)).toEqual({ state: "accepted", jobId: "accepted-42" });
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(provider.lookup.mock.calls[0]).toEqual(provider.submit.mock.calls[0]);
    await expect(
      submitPaidOperation(
        ctx.db,
        scope,
        async () => {
          throw new Error("revoked");
        },
        provider,
      ),
    ).rejects.toThrow("revoked");
  });
});

it("retrieves a paid remote result after restart, rechecks grants on each execution and keeps other teams separate", async () => {
  const ctx = await createTestContext();
  const dir = await mkdtemp(join(tmpdir(), "scene-output-"));
  try {
    const { company, connection, agent, task } = await aConnection(ctx, {
      withTask: true,
      grantTo: "organization",
      transport: "rest_api",
    });
    const worker = await aSandboxEnvironment(ctx, company.id, {
      config: { token: { secretKey: "FAKE_TOKEN" }, gpu: true, arch: "x64", platform: "linux" },
    });
    const team = await createTeam(ctx, company.id);
    const fn = await createBusinessFunction(ctx, company.id, {
      name: "Custom scenes",
      slug: "custom-scenes",
      teamId: team.id,
      deliverableTypes: [{ key: "scene", label: "Scene", isDeliverable: false }],
    });
    const fixture = fileURLToPath(new URL("../fixtures/catalog-packages/frameforge/scene-workshop/", import.meta.url));
    const release = await readPackage(fixture, 1);
    const def = compilePackage(release);
    await ctx.db.transaction((tx) => archiveVendoredArtifacts(tx, release));
    const workId = newId();
    await ctx.db
      .insert(workProducts)
      .values({
        id: workId,
        companyId: company.id,
        businessFunctionId: fn.id,
        typeId: fn.deliverableTypes[0]!.id,
        title: "Scene",
        source: "person",
        fields: { lighting: "sunlight", privateNotes: "Internal only" },
      });
    await ctx.db.update(tasks).set({ businessFunctionId: fn.id, workProductId: workId }).where(eq(tasks.id, task!.id));
    const releaseId = newId(),
      installationId = newId(),
      revisionId = newId();
    await ctx.db
      .insert(packageReleases)
      .values({
        id: releaseId,
        release,
        digest: release.digest,
        packageId: release.manifest.id,
        version: release.manifest.version,
      });
    await ctx.db
      .insert(packageInstallations)
      .values({
        id: installationId,
        companyId: company.id,
        teamId: team.id,
        businessFunctionId: fn.id,
        activeRevisionId: revisionId,
      });
    await ctx.db
      .insert(packageInstallationRevisions)
      .values({ id: revisionId, installationId, releaseId, selection: {}, targets: { blender: worker.id }, definition: def });
    for (const [artifactId, art] of Object.entries(release.lock.artifacts)) {
      await ctx.db
        .insert(packageProvisioningIntents)
        .values({ id: newId(), revisionId, targetId: worker.id, artifactId, lockDigest: art.variants[0]!.sha256 });
    }
    await ctx.db
      .update(toolConnections)
      .set({ config: { url: "https://worker.invalid", packageProtocol: "jobs/v1" } })
      .where(eq(toolConnections.id, connection.id));
    const pin = { revisionId, stageKey: "render" };
    const operation = () => packageOperation(ctx.db, pin, agent.id);
    expect((await operation()).gap).toMatch(/Authorize/);
    expect((await packageOperation(ctx.db, { ...pin, stageKey: "design" }, agent.id)).gap).toBeNull();
    await ctx.db
      .insert(packageRevisionAccountBindings)
      .values({
        revisionId,
        installationId,
        slot: "worker-account",
        targetId: worker.id,
        connectionId: connection.id,
        scopes: ["submit", "retrieve"],
        maxCostCents: 12,
      });
    expect((await operation()).gap).toBeNull();
    const who = {
      revisionId,
      installationId,
      companyId: company.id,
      teamId: newId(),
      targetId: worker.id,
      slot: "worker-account",
      scopes: ["submit"],
      paid: true,
      agentId: agent.id,
    };
    expect(await authorizedBinding(ctx.db, who)).toBe(false);
    const run = await startRun(ctx, company.id, agent.id, task!.id);
    const caller = { companyId: company.id, agentId: agent.id, runId: run.id, taskId: task!.id };
    const bytes = await readFile(new URL("../../../web/e2e/fixtures/cover.png", import.meta.url));
    const digest = createHash("sha256").update(bytes).digest("hex");
    const files = new Set<string>();
    const keys = new Set<string>();
    let posts = 0;
    let expectedLighting = "sunlight";
    vi.stubGlobal("fetch", async (raw: string, options: RequestInit) => {
      const url = new URL(raw);
      const headers = new Headers(options.headers);
      expect(headers.get("authorization")).toBe("Bearer test-token");
      const body = typeof options.body === "string" ? JSON.parse(options.body) : {};
      if (url.pathname === "/capabilities")
        return Response.json({
          enforcesMaximum: true,
          idempotent: true,
          artifactSetupCostCents: 0,
          target: worker.id,
          platform: "linux",
          arch: "x64",
          gpu: true,
        });
      if (url.pathname === "/artifacts") {
        files.add(body.variant.sha256);
        return Response.json({});
      }
      if (url.pathname.startsWith("/artifacts/")) {
        const hash = url.pathname.split("/").pop()!;
        if (options.method === "PUT") {
          const uploaded = createHash("sha256");
          for await (const chunk of options.body as unknown as Readable) uploaded.update(chunk);
          expect(uploaded.digest("hex")).toBe(hash);
          files.add(hash);
        }
        return files.has(hash)
          ? Response.json({ ready: true, target: worker.id, sha256: hash })
          : new Response(null, { status: 404 });
      }
      if (url.pathname === "/quotes") return Response.json({ enforcesMaximum: true, idempotent: true, maxCostCents: 9 });
      if (url.pathname === "/jobs") {
        expect(body.maxCostCents).toBe(12);
        expect(body.inputs.fields).toEqual({ lighting: expectedLighting });
        expect(body.artifacts.map((a: { digest: string }) => a.digest).sort()).toEqual([...files].sort());
        keys.add(headers.get("idempotency-key")!);
        posts++;
        throw new Error("Lost reply after billing");
      }
      if (url.pathname.startsWith("/jobs/by-key/")) {
        expect(keys.has(url.pathname.split("/").pop()!)).toBe(true);
        return Response.json({ jobId: "job-9" });
      }
      if (url.pathname === "/jobs/job-9/output") return new Response(bytes);
      if (url.pathname === "/jobs/job-9")
        return Response.json({
          state: "completed",
          output: { filename: "result.png", bytes: bytes.length, contentType: "image/png", sha256: digest },
        });
      throw new Error("Unexpected provider request " + url.pathname);
    });
    const services = {
      attachments: createAttachmentService({ db: ctx.db, dataDir: dir }),
      secrets: {
        resolveForTool: async () => ({ ok: true, values: { token: "test-token" }, versions: {}, missing: [], refused: [] }),
      },
      openArtifact: (_identity: string, _digest: string, file: string) => createReadStream(join(fixture, file)),
    };
    await ctx.db.update(businessFunctions).set({ leadAgentId: agent.id }).where(eq(businessFunctions.id, fn.id));
    const probeCandidates = remotePackageWorker(ctx.db, services.secrets, (error) => {
      throw error;
    });
    // A candidate has an inactive revision; its nonbillable probes can complete before activation.
    await ctx.db.update(packageInstallations).set({ activeRevisionId: null }).where(eq(packageInstallations.id, installationId));
    await vi.waitFor(
      async () => {
        probeCandidates();
        const state = await ctx.db
          .select()
          .from(packageProvisioningIntents)
          .where(eq(packageProvisioningIntents.revisionId, revisionId));
        expect(
          state.every((i) => i.state === "ready"),
          JSON.stringify(await ctx.db.select().from(packageTargetArtifacts)),
        ).toBe(true);
      },
      { timeout: 3000 },
    );
    expect(posts).toBe(0);
    await ctx.db
      .update(packageInstallations)
      .set({ activeRevisionId: revisionId })
      .where(eq(packageInstallations.id, installationId));
    const call = async () => runPackageJob(ctx.db, (await operation()).job!, caller, services, new AbortController().signal);
    await expect(call()).rejects.toThrow(/uncertain/);
    const artifactId = await call();
    expect(await call()).toBe(artifactId);
    expect(posts).toBe(1);
    expectedLighting = "night";
    await ctx.db
      .update(workProducts)
      .set({ fields: { lighting: expectedLighting, privateNotes: "Still private" } })
      .where(eq(workProducts.id, workId));
    await expect(call()).rejects.toThrow(/uncertain/);
    expect(await call()).not.toBe(artifactId);
    expect(posts).toBe(2);
    const [artifact] = await ctx.db.select().from(artifacts).where(eq(artifacts.id, artifactId));
    const downloaded = await services.attachments.openContent(artifact!.assetId!);
    const retrieved = new Response(downloaded.stream);
    expect(Buffer.from(await retrieved.arrayBuffer())).toEqual(bytes);
    await ctx.db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, connection.id));
    expect((await operation()).gap).toMatch(/Authorize/);
    await expect(call()).rejects.toThrow(/authorization/);
    await ctx.db.update(toolConnections).set({ enabled: true }).where(eq(toolConnections.id, connection.id));
    expect((await operation()).gap).toBeNull();
    await ctx.db
      .update(environments)
      .set({ config: { gpu: false, arch: "x64", platform: "linux" } })
      .where(eq(environments.id, worker.id));
    expect((await operation()).gap).toMatch(/Target no longer supports/);
  } finally {
    vi.unstubAllGlobals();
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});
