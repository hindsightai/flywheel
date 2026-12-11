import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";
import { and, asc, eq, ne, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  agents,
  artifacts,
  assets,
  businessFunctions,
  packageInstallations,
  packageReleases,
  packageRunRevisions,
  packageInstallationRevisions as revisions,
  packageTargetArtifacts as cache,
  packageProvisioningIntents as intents,
  packageRevisionAccountBindings as bindings,
  packageSubmissions,
  tasks,
  toolConnections,
  type Database,
} from "@hindsight-os/db";
import { openArchivedArtifact } from "./package-vendored-artifacts";
import type { openShippedArtifact } from "@hindsight-os/skills-catalog";
import { z } from "zod";
import { capturePackageInputs } from "./package-inputs";
import { componentDependencies, stableStringify } from "@hindsight-os/shared";
import { authorizedBinding, packageOperation } from "./package-run";
import { provisionIntent, submitPaidOperation, type ProvisionTarget } from "./package-provisioning";
import type { SecretsService } from "./secrets";
import type { AttachmentService } from "./attachments";

type Job = NonNullable<Awaited<ReturnType<typeof packageOperation>>["job"]>;
interface Caller {
  companyId: string;
  agentId: string;
  runId: string;
  taskId: string;
}
const output = z.object({
  bytes: z.int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  contentType: z.string(),
  filename: z.string().max(200),
});
const jobRef = z.object({ jobId: z.string().min(1).max(200) });

/** HTTP job protocol v1. Only an operator's scoped REST connection can supply endpoint and credentials. */
interface JobConnectionServices {
  secrets: Pick<SecretsService, "resolveForTool">;
  openArtifact?: typeof openShippedArtifact;
}
async function connectJobTarget(
  db: Database,
  job: Job,
  caller: { companyId: string; agentId: string; taskId: string | null; runId: string | null },
  services: JobConnectionServices,
  signal: AbortSignal,
) {
  const { companyId, agentId, taskId, runId } = caller;
  const selector = and(
    eq(bindings.revisionId, job.revisionId),
    eq(bindings.installationId, job.installation.id),
    eq(bindings.slot, job.account.slot),
    eq(bindings.targetId, job.targetId),
  );
  const [row] = await db
    .select({ binding: bindings, connection: toolConnections })
    .from(bindings)
    .innerJoin(toolConnections, eq(toolConnections.id, bindings.connectionId))
    .where(and(selector, eq(toolConnections.companyId, companyId)));
  if (!row || row.connection.transport !== "rest_api" || row.connection.config.packageProtocol !== "jobs/v1")
    throw new Error("Select a REST connection supporting jobs/v1");
  const base = new URL(String(row.connection.config.url));
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash)
    throw new Error("The job connection requires an HTTPS endpoint");
  const credentials = await services.secrets.resolveForTool({
    companyId,
    agentId,
    taskId,
    runId,
    connectionId: row.connection.id,
  });
  if (!credentials.ok) throw new Error("The job credential is unavailable");
  const token = credentials.values.token;
  if (!token) throw new Error("The job connection requires a scoped token");
  const authorize = async () => {
    const [current] = await db.select().from(bindings).where(selector);
    if (
      !current ||
      current.connectionId !== row.connection.id ||
      current.maxCostCents !== row.binding.maxCostCents ||
      !(await authorizedBinding(db, {
        ...job.account,
        revisionId: job.revisionId,
        companyId,
        teamId: job.installation.teamId,
        agentId,
        installationId: job.installation.id,
        targetId: job.targetId,
      }))
    )
      throw new Error("Job authorization has changed");
  };
  async function request(path: string, init: RequestInit = {}) {
    await authorize();
    return fetch(base.href.replace(/\/$/, "") + "/" + path, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      headers: { Authorization: "Bearer " + token, ...init.headers },
    });
  }
  const json = async (path: string, data: unknown) => {
    const response = await request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error("Job provider returned " + response.status);
    return response.json() as Promise<unknown>;
  };
  await authorize();
  const capabilities = await request("capabilities?target=" + encodeURIComponent(job.targetId));
  if (!capabilities.ok) throw new Error("Unable to verify the provider's spending policy");
  const observed = z
    .object({
      enforcesMaximum: z.literal(true),
      idempotent: z.literal(true),
      artifactSetupCostCents: z.literal(0),
      target: z.string(),
      platform: z.string(),
      arch: z.string(),
      gpu: z.boolean(),
    })
    .parse(await capabilities.json());
  const hardware = job.release.components[job.componentId]?.target;
  if (
    observed.target !== job.targetId ||
    (["platform", "arch", "gpu"] as const).some((k) => hardware?.[k] !== undefined && observed[k] !== hardware[k])
  )
    throw new Error("Actual worker does not satisfy the declared target");
  const target: ProvisionTarget = {
    id: job.targetId,
    async probe(operation, variant) {
      const response = await request(
        "artifacts/" + variant.sha256 + "?target=" + encodeURIComponent(job.targetId) + "&operation=" + operation,
      );
      if (response.status === 404) return { ok: false, detail: "Absent on worker" };
      if (!response.ok) throw new Error("Worker probe returned " + response.status);
      const observed = z.object({ sha256: z.string(), ready: z.boolean(), target: z.string() }).parse(await response.json());
      return {
        ok: observed.ready && observed.target === job.targetId && observed.sha256 === variant.sha256,
        detail: "Worker digest probe",
      };
    },
    async pullImage(variant) {
      await json("artifacts", { target: job.targetId, maxCostCents: 0, operation: "image", variant });
    },
    async installIsolated(variant) {
      await json("artifacts", { target: job.targetId, maxCostCents: 0, operation: "environment", variant });
    },
    async download(variant) {
      if (!variant.file) {
        await json("artifacts", { target: job.targetId, maxCostCents: 0, operation: "download", variant });
        return;
      }
      const stream = services.openArtifact
        ? services.openArtifact(job.release.manifest.id + "@" + job.release.manifest.version, job.release.digest, variant.file)
        : await openArchivedArtifact(db, job.release, variant.file);
      const reply = await request("artifacts/" + variant.sha256 + "?target=" + encodeURIComponent(job.targetId), {
        method: "PUT",
        body: stream as unknown as BodyInit,
        duplex: "half",
        headers: { "Content-Length": String(variant.bytes) },
      } as RequestInit);
      if (!reply.ok) throw new Error("Worker rejected locked input");
    },
  };
  return { row, target, request, json, authorize };
}

export async function runPackageJob(
  db: Database,
  job: Job,
  caller: Caller,
  services: JobConnectionServices & { attachments: Pick<AttachmentService, "upload" | "openContent"> },
  signal: AbortSignal,
) {
  const { companyId, agentId, taskId, runId } = caller;
  const { row, target, request, json, authorize } = await connectJobTarget(db, job, caller, services, signal);
  for (const intent of job.intents) {
    if ((await provisionIntent(db, intent.id, target)) !== "ready") throw new Error("Worker is waiting for " + intent.artifactId);
  }
  const maxCostCents = row.binding.maxCostCents ?? 0;
  const [pin] = await db
    .select({ revisionId: packageRunRevisions.revisionId, input: packageRunRevisions.input })
    .from(packageRunRevisions)
    .where(eq(packageRunRevisions.runId, runId));
  if (pin && pin.revisionId !== job.revisionId) throw new Error("Job does not belong to the pinned revision");
  const input = pin?.input ?? (await capturePackageInputs(db, job, taskId));
  for (const asset of input.attachments) {
    // The pin was admitted only from this task's standalone uploads. Honor later detachment or restriction, too.
    const current = await capturePackageInputs(db, job, taskId);
    if (!current.attachments.some((a) => a.id === asset.id && a.sha256 === asset.sha256))
      throw new Error("Access to a pinned operation input was removed");
    const known = await request(
      "artifacts/" + asset.sha256 + "?target=" + encodeURIComponent(job.targetId) + "&operation=download",
    );
    if (known.ok) {
      const checked = z.object({ ready: z.boolean(), sha256: z.string(), target: z.string() }).parse(await known.json());
      if (checked.ready && checked.sha256 === asset.sha256 && checked.target === job.targetId) continue;
    } else if (known.status !== 404) throw new Error("Could not verify the stage input on its worker");
    const content = await services.attachments.openContent(asset.id);
    const response = await request("artifacts/" + asset.sha256 + "?target=" + encodeURIComponent(job.targetId), {
      method: "PUT",
      body: content.stream,
      duplex: "half",
      headers: { "Content-Length": String(asset.bytes), "Content-Type": asset.contentType },
    } as RequestInit);
    if (!response.ok) throw new Error("Worker rejected a declared stage input");
  }
  const inputs = {
    fields: input.fields,
    attachments: input.attachments.map(({ name, sha256, bytes, contentType }) => ({ name, sha256, bytes, contentType })),
  };
  const workDigest = createHash("sha256").update(stableStringify(inputs)).digest("hex");
  const payload = {
    target: job.targetId,
    maxCostCents,
    release: job.release.digest,
    component: job.componentId,
    inputs,
    artifacts: job.intents.map((i) => ({ id: i.artifactId, digest: i.lockDigest })).sort((a, b) => a.id.localeCompare(b.id)),
  };
  const scope = {
    companyId,
    targetId: job.targetId,
    operationId: taskId + "/" + job.componentId + "/" + workDigest,
    inputDigest: createHash("sha256")
      .update(JSON.stringify([row.connection.id, payload]))
      .digest("hex"),
  };
  const accepted = await submitPaidOperation(db, scope, authorize, {
    idempotent: true,
    async lookup(key) {
      const response = await request("jobs/by-key/" + key);
      if (response.status === 404) return { state: "absent" };
      if (!response.ok) return { state: "unknown" };
      return { state: "accepted", ...jobRef.parse(await response.json()) };
    },
    async submit(key) {
      const terms = z
        .object({ maxCostCents: z.int().nonnegative(), enforcesMaximum: z.literal(true), idempotent: z.literal(true) })
        .parse(await json("quotes", payload));
      if (terms.maxCostCents > maxCostCents) throw new Error("Job exceeds its authorized maximum");
      const response = await request("jobs", {
        method: "POST",
        headers: { "Idempotency-Key": key, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error("Job submission returned " + response.status);
      return jobRef.parse(await response.json()).jobId;
    },
  });
  if (accepted.state !== "accepted") throw new Error("Provider submission uncertain. Reconcile the existing job key.");
  const [submission] = await db
    .select()
    .from(packageSubmissions)
    .where(
      and(
        eq(packageSubmissions.companyId, companyId),
        eq(packageSubmissions.operationId, scope.operationId),
        eq(packageSubmissions.targetId, job.targetId),
        eq(packageSubmissions.inputDigest, scope.inputDigest),
      ),
    );
  if (!submission) throw new Error("Missing durable job reference");
  const [existing] = await db.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.id, submission.id));
  if (existing) return existing.id;
  const jobPath = "jobs/" + encodeURIComponent(accepted.jobId);
  async function poll() {
    const status = await request(jobPath);
    if (!status.ok) throw new Error("Job status is unavailable");
    return z
      .object({ state: z.enum(["pending", "running", "completed", "failed"]), output: output.optional() })
      .parse(await status.json());
  }
  let report = await poll();
  while (report.state === "pending" || report.state === "running") {
    await wait(5_000, undefined, { signal });
    report = await poll();
  }
  if (report.state !== "completed" || !report.output) throw new Error("Provider job " + accepted.jobId + " is " + report.state);
  const body = await request(jobPath + "/output");
  if (!body.ok || !body.body) throw new Error("Provider output is unavailable");
  const asset = await services.attachments.upload(companyId, {
    filename: report.output.filename,
    contentType: report.output.contentType,
    as: "deliverable",
    stream: body.body,
    byteSize: report.output.bytes,
    by: { kind: "agent", id: agentId },
  });
  const [verified] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, asset.id), eq(assets.companyId, companyId)));
  if (verified?.sha256 !== report.output.sha256 || verified.byteSize !== report.output.bytes)
    throw new Error("Provider output digest mismatch");
  const [task] = await db
    .select({ workProductId: tasks.workProductId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)));
  const kind = asset.contentType.startsWith("image/") ? "image" : asset.contentType.startsWith("video/") ? "video" : "file";
  await db
    .insert(artifacts)
    .values({
      id: submission.id,
      companyId,
      kind,
      title: report.output.filename,
      assetId: asset.id,
      taskId,
      workProductId: task?.workProductId ?? null,
      producedByRunId: runId,
      producedByAgentId: agentId,
    })
    .onConflictDoNothing();
  return submission.id;
}

/** Provision remote candidates before activation. This path has no job submission operation. */
export function remotePackageWorker(db: Database, secrets: JobConnectionServices["secrets"], report: (error: unknown) => void) {
  let running: Promise<void> | null = null;
  async function next() {
    const [row] = await db
      .select({
        intent: intents,
        revision: revisions,
        release: packageReleases.release,
        installation: packageInstallations,
        lead: businessFunctions.leadAgentId,
      })
      .from(intents)
      .innerJoin(revisions, eq(revisions.id, intents.revisionId))
      .innerJoin(packageReleases, eq(packageReleases.id, revisions.releaseId))
      .innerJoin(packageInstallations, eq(packageInstallations.id, revisions.installationId))
      .innerJoin(businessFunctions, eq(businessFunctions.id, packageInstallations.businessFunctionId))
      .leftJoin(cache, and(eq(cache.targetId, intents.targetId), eq(cache.lockDigest, intents.lockDigest)))
      .where(
        and(
          ne(intents.targetId, "local"),
          inArray(intents.state, ["pending", "failed"]),
          or(isNull(cache.leaseUntil), lte(cache.leaseUntil, new Date())),
          or(
            eq(revisions.id, packageInstallations.activeRevisionId),
            eq(revisions.baseRevisionId, packageInstallations.activeRevisionId),
            and(isNull(revisions.baseRevisionId), isNull(packageInstallations.activeRevisionId)),
          ),
        ),
      )
      .orderBy(sql`case when ${intents.state} = 'pending' then 0 else 1 end`, asc(intents.createdAt), asc(intents.id))
      .limit(1);
    if (!row) return;
    async function resolveTarget(): Promise<ProvisionTarget> {
      if (!row) throw new Error("Missing worker intent");
      const roster = await db
        .select({ id: agents.id, role: agents.solutionRoleKey })
        .from(agents)
        .where(
          and(
            eq(agents.companyId, row.installation.companyId),
            ne(agents.status, "retired"),
            or(
              eq(agents.teamId, row.installation.teamId),
              eq(agents.businessFunctionId, row.installation.businessFunctionId),
              row.lead ? eq(agents.id, row.lead) : undefined,
            ),
          ),
        );
      async function connect(job: Job, agentId: string) {
        return (
          await connectJobTarget(
            db,
            job,
            { companyId: job.installation.companyId, agentId, runId: null, taskId: null },
            { secrets },
            AbortSignal.timeout(10 * 60_000),
          )
        ).target;
      }
      for (const stageKey of Object.keys(row.revision.definition.stageRequirements)) {
        const owner = row.revision.definition.solution.steps.find((step) => step.key === stageKey)?.ownerRole;
        const priority = (a: (typeof roster)[number]) => (a.role === owner ? 0 : a.id === row.lead ? 1 : 2);
        for (const agent of roster.sort((a, b) => priority(a) - priority(b))) {
          const operation = await packageOperation(db, { revisionId: row.revision.id, stageKey }, agent.id);
          if (!operation.job?.intents.some((i) => i.id === row.intent.id) || operation.gap) continue;
          return connect(operation.job, agent.id);
        }
      }
      for (const id of row.revision.definition.selectedComponents) {
        const component = row.release.components[id]!;
        if (row.revision.targets[id] !== row.intent.targetId || !component.bindings.length) continue;
        const dependencies = componentDependencies(row.release, row.revision.definition, [id]);
        if (
          !dependencies.some(
            (dep) =>
              row.revision.targets[dep] === row.intent.targetId &&
              row.release.components[dep]!.artifacts.includes(row.intent.artifactId),
          )
        )
          continue;
        const account = component.bindings.find((b) => b.paid) ?? component.bindings[0]!;
        for (const agent of roster) {
          if (
            !(await authorizedBinding(db, {
              ...account,
              revisionId: row.revision.id,
              installationId: row.installation.id,
              companyId: row.installation.companyId,
              teamId: row.installation.teamId,
              agentId: agent.id,
              targetId: row.intent.targetId,
            }))
          )
            continue;
          return connect(
            {
              installation: row.installation,
              revisionId: row.revision.id,
              release: row.release,
              account,
              componentId: id,
              targetId: row.intent.targetId,
              intents: [row.intent],
            },
            agent.id,
          );
        }
      }
      throw new Error("Select a scoped worker connection to provision this artifact");
    }
    // Connect inside the leased operation so failures enter the same backoff as a failed probe.
    let connected: Promise<ProvisionTarget> | undefined;
    const get = () => (connected ??= resolveTarget());
    await provisionIntent(db, row.intent.id, {
      id: row.intent.targetId,
      probe: async (op, v) => (await get()).probe(op, v),
      download: async (v) => (await get()).download(v),
      pullImage: async (v) => (await get()).pullImage(v),
      installIsolated: async (v) => (await get()).installIsolated(v),
    });
  }
  return () => {
    running ??= next()
      .catch(report)
      .finally(() => {
        running = null;
      });
  };
}
