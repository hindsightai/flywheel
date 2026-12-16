import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  agentWakeupRequests as wakes,
  businessFunctions,
  legacyLookbackDocuments,
  companies,
  deliverableTypes,
  documentRevisions,
  documents,
  evidenceTypes,
  evidenceTypeVersions,
  skills,
  skillFiles,
  finalStagePolicies,
  newId,
  pipelineStages,
  runs,
  tasks,
  workEvidenceTargets,
  workProductEvidence,
  workProducts,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import { youtubePublications } from "@hindsight-os/db/legacy-publications";
import { findSolution, type EvidenceDefinition } from "@hindsight-os/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { solutionSkills } from "@hindsight-os/skills-catalog";
import { terminalStagePredicate } from "../repos/work-products";
import { checkFiles, writeSkillVersionWithin } from "./skills";
import { ConflictError, NotFoundError } from "../errors";
import { reconcileLegacyVerification, type VerificationRepair } from "./legacy-verification-migration";
import { installEvidencePolicy } from "./work-evidence";
import { refreshWorkMemoryWithin } from "./work-product-memory";

export type MigrationMode = "inventory" | "dry-run" | "apply" | "verify";
const checksum = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Keep the manifest useful for comparing snapshots without printing confidential source text.
const manifestTables = [
  "deliverable_types",
  "work_products",
  "work_product_activity",
  "assets",
  "documents",
  "task_blockers",
  "tasks",
  "rules",
  "document_revisions",
  "task_interactions",
  "youtube_publications",
  "agent_wakeup_requests",
  "measures",
  "kpis",
  "facts",
  "tool_connections",
  "skills",
  "work_product_memory_cases",
  "work_product_lookbacks",
  "work_product_lookback_history",
  "work_product_evidence",
  "work_evidence_targets",
  "evidence_type_versions",
  "final_stage_policies",
  "legacy_lookback_documents",
] as const;

async function sourceManifest(tx: Executor, companyId: string) {
  const manifest: Record<string, { id: string; checksum: string }[]> = {};
  const installed = await tx.execute<{ table_name: string }>(
    sql`select table_name from information_schema.tables where table_schema='hindsight_os'`,
  );
  const present = new Set(installed.map((row) => row.table_name));
  for (const table of manifestTables) {
    if (!present.has(table)) continue;
    const rows = await tx.execute<{ id: string; checksum: string }>(sql`
      select coalesce(to_jsonb(r)->>'id',to_jsonb(r)->>'work_product_id') id,
        encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex') checksum
      from hindsight_os.${sql.identifier(table)} r where company_id = ${companyId} order by 1, 2`);
    manifest[table] = Array.from(rows);
  }
  return manifest;
}

// SHA-256 over the original ordered path/body pairs shipped at the release-A base.
const oldSkillHashes: Record<string, string> = {
  "uploading-a-video": "e0a89d905bf1c15925d21020d41b6f682fc3967e7264a9cd94354e138e0b7890",
  "working-on-the-youtube-channel": "e8ac07ce82dd36e68024e50fc88bb24cf7782ba48c3e6af0398f1c6a714b1329",
};
async function convertStockSkills(tx: Executor, companyId: string, apply: boolean) {
  const result: { skillId: string; slug: string; status: string }[] = [];
  const installed = await tx.select().from(skills).where(eq(skills.companyId, companyId));
  const catalog = solutionSkills("run-a-youtube-channel");
  for (const row of installed) {
    if (!oldSkillHashes[row.slug] || !row.currentVersionId) continue;
    const incoming = catalog.find((skill) => skill.slug === row.slug);
    if (!incoming) throw new Error("The release is missing its Publisher skills.");
    const files = await tx
      .select({ path: skillFiles.path, body: skillFiles.body })
      .from(skillFiles)
      .where(eq(skillFiles.versionId, row.currentVersionId));
    const hash = (values: typeof files) =>
      checksum(values.map((f) => [f.path, f.body]).sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0)));
    const current = hash(files);
    const status =
      current === hash(incoming.files)
        ? "current"
        : row.origin === "catalog" && current === oldSkillHashes[row.slug]
          ? "stock upgrade"
          : "preserve installed edits";
    if (apply && status === "stock upgrade")
      await writeSkillVersionWithin(tx, companyId, row.id, incoming.files, checkFiles(incoming.files), "Updated from catalog", null);
    result.push({ skillId: row.id, slug: row.slug, status });
  }
  return result;
}

export async function workModelMigration(db: Database, instance: string, companyId: string, mode: MigrationMode, expectedDigest?: string) {
  return db.transaction(
    async (tx) => {
      const applying = mode === "apply";
      if (applying) {
        await tx.execute(sql`set local lock_timeout = '10s'`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"work-model:" + companyId},0))`);
        // Hold the inputs steady until the observations, skills and scheduled checks commit together.
        const installed = await tx.execute<{ table_name: string }>(
          sql`select table_name from information_schema.tables where table_schema='hindsight_os'`,
        );
        const present = new Set(installed.map((row) => row.table_name));
        const tables = manifestTables.filter((table) => present.has(table)).map((table) => sql`hindsight_os.${sql.identifier(table)}`);
        await tx.execute(sql`lock table ${sql.join(tables, sql`, `)} in share row exclusive mode`);
      }
      const [company] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId));
      if (!company) throw new NotFoundError("Organization not found on this instance.");
      const manifest = await sourceManifest(tx, companyId);
      const digest = checksum([instance, companyId, manifest]);
      if (applying && expectedDigest !== digest) throw new ConflictError("The source inventory changed. Review a fresh dry-run manifest.");
      const legacyMemories =
        "legacy_lookback_documents" in manifest
          ? await tx
              .select({
                workProductId: legacyLookbackDocuments.workProductId,
                localReportUrl: legacyLookbackDocuments.localReportUrl,
                sourceBankId: legacyLookbackDocuments.sourceBankId,
                status: legacyLookbackDocuments.status,
                detail: legacyLookbackDocuments.detail,
                replacementRevision: legacyLookbackDocuments.replacementRevision,
              })
              .from(legacyLookbackDocuments)
              .where(eq(legacyLookbackDocuments.companyId, companyId))
          : [];
      const signedReceipts = await tx
        .select({
          workProductId: documents.ownerId,
          sourceId: documentRevisions.id,
          kind: documents.key,
          author: documentRevisions.authorKind,
        })
        .from(documents)
        .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(
          and(
            eq(documents.companyId, companyId),
            eq(documents.ownerKind, "work_product"),
            sql`${documents.key} in ('bank-confirmation','publication-receipt')`,
          ),
        );
      if (!("youtube_publications" in manifest) && "work_product_evidence" in manifest) {
        const rows = await tx
          .select({ work: workProducts, observation: workProductEvidence })
          .from(workProducts)
          .leftJoin(
            workEvidenceTargets,
            and(
              eq(workEvidenceTargets.workProductId, workProducts.id),
              eq(workEvidenceTargets.companyId, companyId),
              eq(workEvidenceTargets.policyId, workProducts.finalPolicyId),
            ),
          )
          .leftJoin(
            workProductEvidence,
            and(eq(workProductEvidence.id, workEvidenceTargets.observationId), eq(workProductEvidence.workProductId, workProducts.id)),
          )
          .where(eq(workProducts.companyId, companyId))
          .orderBy(workProducts.id);
        const products = rows.map(({ work, observation }) => ({
          id: work.id,
          type: work.typeId,
          revision: work.approvedRevisionId,
          closedAt: (work.closedAt ?? work.sentOutAt)?.toISOString() ?? null,
          observationId: observation?.id ?? null,
          observedRevision: observation?.revisionId ?? null,
          decision:
            observation && work.approvedRevisionId && observation.revisionId && observation.revisionId !== work.approvedRevisionId
              ? "historical observation; current approved revision awaiting verification"
              : observation
                ? "current evidence recorded"
                : work.closedAt || work.sentOutAt
                  ? "historically complete; no current evidence"
                  : "no current evidence",
        }));
        return {
          instance,
          companyId,
          mode,
          capturedAt: new Date().toISOString(),
          digest,
          manifest,
          legacyMemories,
          signedReceipts,
          products,
          skillChanges: [],
          verificationRepairs: [],
          imported: 0,
        };
      }
      if (!("work_product_evidence" in manifest)) {
        if (mode !== "inventory" && mode !== "dry-run")
          throw new ConflictError("Install the additive schema before applying or verifying conversion.");
        const historic = await tx
          .select({
            id: workProducts.id,
            type: workProducts.typeId,
            revision: workProducts.approvedRevisionId,
            closed: workProducts.closedAt,
            sent: workProducts.sentOutAt,
            videoId: youtubePublications.videoId,
            observedRevision: youtubePublications.revisionId,
          })
          .from(workProducts)
          .leftJoin(
            youtubePublications,
            and(eq(youtubePublications.workProductId, workProducts.id), eq(youtubePublications.companyId, companyId)),
          )
          .where(eq(workProducts.companyId, companyId))
          .orderBy(workProducts.id);
        const products = historic.map(({ closed, sent, ...p }) => ({
          ...p,
          closedAt: (closed ?? sent)?.toISOString() ?? null,
          observationId: null,
          decision: p.videoId && p.observedRevision !== p.revision ? "verify current replacement" : "pre-upgrade inventory",
        }));
        return {
          instance,
          companyId,
          mode,
          capturedAt: new Date().toISOString(),
          digest,
          manifest,
          legacyMemories,
          signedReceipts,
          products,
          skillChanges: [],
          verificationRepairs: [],
          imported: 0,
        };
      }
      const rows = await tx
        .select({
          work: workProducts,
          publication: youtubePublications,
          type: deliverableTypes,
          solution: businessFunctions.solutionKey,
          sourceAgent: runs.agentId,
          revisionOwner: documents.ownerId,
          revisionKind: documents.ownerKind,
          sourceTask: tasks.id,
          runTask: runs.taskId,
        })
        .from(workProducts)
        .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
        .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
        .leftJoin(
          youtubePublications,
          and(eq(youtubePublications.workProductId, workProducts.id), eq(youtubePublications.companyId, companyId)),
        )
        .leftJoin(runs, and(eq(runs.id, youtubePublications.sourceRunId), eq(runs.companyId, companyId)))
        .leftJoin(tasks, and(eq(tasks.id, youtubePublications.sourceTaskId), eq(tasks.companyId, companyId)))
        .leftJoin(
          documentRevisions,
          and(eq(documentRevisions.id, youtubePublications.revisionId), eq(documentRevisions.companyId, companyId)),
        )
        .leftJoin(documents, and(eq(documents.id, documentRevisions.documentId), eq(documents.companyId, companyId)))
        .where(eq(workProducts.companyId, companyId))
        .orderBy(workProducts.id);
      const skillChanges = await convertStockSkills(tx, companyId, applying);
      const verificationRepairs: VerificationRepair[] = [];
      const products = [];
      let imported = 0;
      const preset = findSolution("run-a-youtube-channel")!.finalEvidence!.find((d) => d.key === "upload-check")!;
      for (const { work, type, solution, publication, sourceAgent, sourceTask, revisionKind, revisionOwner, runTask } of rows) {
        const closed = work.closedAt ?? work.sentOutAt;
        const item = {
          id: work.id,
          type: type.id,
          revision: work.approvedRevisionId,
          closedAt: closed?.toISOString() ?? null,
          videoId: publication?.videoId ?? null,
          observedRevision: publication?.revisionId ?? null,
          observationId: null as string | null,
          decision: "no legacy observation",
        };
        products.push(item);
        if (!publication) {
          if (closed) item.decision = "historically complete; no legacy publication record";
          continue;
        }
        if (
          solution !== "run-a-youtube-channel" ||
          type.key !== preset.typeKey ||
          !type.pipelineId ||
          !sourceAgent ||
          !sourceTask ||
          runTask !== sourceTask ||
          revisionOwner !== work.id ||
          revisionKind !== "work_product"
        ) {
          item.decision = "verify original type, revision or reporter";
          continue;
        }
        const channels = new Set(rows.filter((r) => r.type.id === type.id && r.publication).map((r) => r.publication!.channelId));
        if (channels.size !== 1) {
          item.decision = "verify channel binding";
          continue;
        }
        const [stage] = await tx
          .select()
          .from(pipelineStages)
          .where(
            and(
              eq(pipelineStages.pipelineId, type.pipelineId),
              eq(pipelineStages.companyId, companyId),
              eq(pipelineStages.key, preset.stageKey),
              terminalStagePredicate(),
            ),
          );
        if (!stage) {
          item.decision = "verify installed final stage";
          continue;
        }
        const definition: EvidenceDefinition = { ...preset.definition, boundValues: { channelId: publication.channelId } };
        const [policy] = await tx
          .select({ id: finalStagePolicies.id, key: evidenceTypes.key, definition: evidenceTypeVersions.definition })
          .from(finalStagePolicies)
          .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
          .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
          .where(and(eq(finalStagePolicies.typeId, type.id), eq(finalStagePolicies.stageId, stage.id)))
          .orderBy(desc(finalStagePolicies.version))
          .limit(1);
        if (policy && (policy.key !== preset.key || !isDeepStrictEqual(policy.definition, definition))) {
          item.decision = "verify customized evidence definition";
          continue;
        }
        let policyId = policy?.id;
        if (applying && !policyId)
          policyId = (
            await installEvidencePolicy(tx, {
              companyId,
              typeId: type.id,
              businessFunctionId: work.businessFunctionId,
              stageId: stage.id,
              key: preset.key,
              definition,
              expectedVersion: 0,
              reason: "Import existing observations for the installed channel.",
            })
          ).policyId;
        const replay = "legacy:youtube_publications:" + work.id;
        const [prior] = await tx
          .select({
            id: workProductEvidence.id,
            values: workProductEvidence.values,
            revisionId: workProductEvidence.revisionId,
            observedAt: workProductEvidence.observedAt,
            runId: workProductEvidence.runId,
          })
          .from(workProductEvidence)
          .where(and(eq(workProductEvidence.workProductId, work.id), eq(workProductEvidence.idempotencyKey, replay)));
        item.observationId = prior?.id ?? null;
        const target = { channelId: publication.channelId, videoId: publication.videoId };
        const values = {
          ...target,
          visibility: publication.visibility,
          ...(publication.visibility === "scheduled" && publication.releaseAt ? { scheduledFor: publication.releaseAt.toISOString() } : {}),
        };
        if (
          prior &&
          (!isDeepStrictEqual(prior.values, values) ||
            prior.revisionId !== publication.revisionId ||
            prior.observedAt.getTime() !== publication.observedAt.getTime() ||
            prior.runId !== publication.sourceRunId)
        ) {
          item.decision = "legacy observation changed after import";
          continue;
        }
        if (applying && !prior && policyId) {
          item.observationId = newId();
          await tx.insert(workProductEvidence).values({
            id: item.observationId,
            companyId,
            businessFunctionId: work.businessFunctionId,
            workProductId: work.id,
            policyId,
            revisionId: publication.revisionId,
            reporter: "legacy_agent_observation",
            actorId: sourceAgent,
            runId: publication.sourceRunId,
            taskId: sourceTask,
            observedAt: publication.observedAt,
            target,
            values,
            note: publication.evidence,
            idempotencyKey: replay,
          });
          await tx
            .insert(workEvidenceTargets)
            .values({ companyId, workProductId: work.id, policyId, observationId: item.observationId })
            .onConflictDoNothing();
          if (work.stageId === stage.id && !work.finalPolicyId)
            await tx.update(workProducts).set({ finalPolicyId: policyId }).where(eq(workProducts.id, work.id));
          imported++;
        }
        if (!closed)
          verificationRepairs.push(
            ...(await reconcileLegacyVerification(tx, {
              companyId,
              workProductId: work.id,
              stageId: stage.id,
              policyId: policyId ?? null,
              observationId: item.observationId,
              observedRevisionId: publication.revisionId,
              approvedRevisionId: work.approvedRevisionId,
              releaseAt: publication.releaseAt,
              visibility: publication.visibility,
              channelId: publication.channelId,
              videoId: publication.videoId,
              apply: applying,
            })),
          );
        const [effective] = policyId
          ? await tx
              .select({ id: workProductEvidence.id, revision: workProductEvidence.revisionId })
              .from(workEvidenceTargets)
              .innerJoin(workProductEvidence, eq(workProductEvidence.id, workEvidenceTargets.observationId))
              .where(
                and(
                  eq(workEvidenceTargets.companyId, companyId),
                  eq(workEvidenceTargets.workProductId, work.id),
                  eq(workEvidenceTargets.policyId, policyId),
                  eq(workProductEvidence.workProductId, work.id),
                ),
              )
          : [];
        item.decision =
          item.observationId && !effective
            ? "verify missing current target"
            : effective && effective.id !== item.observationId && effective.revision === work.approvedRevisionId
              ? "verified replacement"
              : work.approvedRevisionId !== publication.revisionId
                ? "verify current replacement"
                : item.observationId
                  ? "converted"
                  : "ready to convert";
        if (item.decision === "verify current replacement" && policyId && work.approvedRevisionId) {
          const subject = { workProductId: work.id, policyId, revisionId: work.approvedRevisionId, observationId: null };
          const checks = await tx
            .select({ id: wakes.id })
            .from(wakes)
            .innerJoin(
              tasks,
              and(
                eq(tasks.id, wakes.taskId),
                eq(tasks.companyId, companyId),
                eq(tasks.workProductId, work.id),
                eq(tasks.workProductStageId, stage.id),
              ),
            )
            .where(
              and(
                eq(wakes.companyId, companyId),
                inArray(wakes.status, ["pending", "deferred"]),
                sql`${wakes.payload}->'evidenceVerification' = ${JSON.stringify(subject)}::jsonb`,
              ),
            );
          if (checks.length === 1) item.decision = "current revision awaiting scheduled verification";
        }
      }
      if (applying) {
        for (const { work } of rows) {
          if (work.closedAt || work.sentOutAt) await refreshWorkMemoryWithin(tx, work.id);
        }
      }
      return {
        instance,
        companyId,
        mode,
        capturedAt: new Date().toISOString(),
        digest,
        manifest,
        legacyMemories,
        signedReceipts,
        products,
        skillChanges,
        verificationRepairs,
        imported,
      };
    },
    { isolationLevel: "repeatable read", accessMode: mode === "apply" ? "read write" : "read only" },
  );
}
