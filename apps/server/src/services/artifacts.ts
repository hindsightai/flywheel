import { authorizeMutation } from "../auth/run-authority";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { agents, artifacts, assets, documentRevisions, documents, newId, tasks, type Database, type Executor } from "@hindsightai/db";
import type { Actor, Artifact, ArtifactCreate, ArtifactGallery, ArtifactGroup, ArtifactKind } from "@hindsightai/shared";
import { NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";

export interface ArtifactServiceDeps {
  db: Database;
}

export function createArtifactService(deps: ArtifactServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  /**
   * One source per artifact, checked here as well as by the constraint.
   *
   * The constraint is the guarantee; this is the sentence. A caller that sends both an asset and a body
   * should be told which field is wrong, not handed a Postgres check-constraint violation as a 500.
   */
  function validateSource(input: ArtifactCreate): void {
    const sources = [input.assetId, input.documentId, input.body].filter((value) => value !== null && value !== "");
    if (sources.length !== 1) throw new ValidationError("An artifact has exactly one source: a file, a document, or its own text", { field: "assetId" });
    if (input.kind === "document" && !input.documentId) throw new ValidationError("A document artifact needs a document", { field: "documentId" });
    if (input.kind === "text" && input.body === null) throw new ValidationError("A text artifact needs its text", { field: "body" });
    if (input.kind !== "document" && input.documentId) throw new ValidationError("Only a document artifact points at a document", { field: "kind" });
    if (input.kind !== "text" && input.body !== null) throw new ValidationError("Only a text artifact carries its own text", { field: "kind" });
  }

  const toArtifact = (row: {
    artifact: typeof artifacts.$inferSelect;
    asset: typeof assets.$inferSelect | null;
    taskIdentifier: string | null;
    taskTitle: string | null;
    agentName: string | null;
    documentBody?: string | null;
  }): Artifact => ({
    id: row.artifact.id,
    kind: row.artifact.kind,
    title: row.artifact.title,
    asset: row.asset
      ? {
          id: row.asset.id,
          filename: row.asset.originalFilename,
          contentType: row.asset.contentType,
          byteSize: row.asset.byteSize,
          createdBy: row.asset.createdByKind && row.asset.createdById ? ({ kind: row.asset.createdByKind, id: row.asset.createdById } as Actor) : null,
          createdAt: row.asset.createdAt.toISOString(),
          url: `/api/v1/assets/${row.asset.id}/content`,
        }
      : null,
    documentId: row.artifact.documentId,
    body: row.artifact.body,
    // A document's own text is not the artifact's `body`, which only a `text` artifact has. This is for reading, not editing.
    preview: row.documentBody ?? null,
    taskId: row.artifact.taskId,
    taskIdentifier: row.taskIdentifier,
    taskTitle: row.taskTitle,
    workProductId: row.artifact.workProductId,
    producedByRunId: row.artifact.producedByRunId,
    producedByAgentId: row.artifact.producedByAgentId,
    producedByAgentName: row.agentName,
    createdAt: row.artifact.createdAt.toISOString(),
  });

  async function createWithin(tx: Executor, companyId: string, input: ArtifactCreate & { workProductId?: string | null }, by: { runId: string | null; agentId: string | null }) {
    validateSource(input);
    if (by.agentId) await authorizeMutation(tx, { kind: "agent", id: by.agentId, runId: by.runId ?? undefined },
      { companyId, taskIds: [input.taskId], productIds: [input.workProductId] });
    const id = newId();
    if (input.assetId) {
      const [asset] = await tx.select({ requestThreadOnly: assets.requestThreadOnly }).from(assets).where(and(eq(assets.companyId, companyId), eq(assets.id, input.assetId))).limit(1).for("update");
      if (!asset || asset.requestThreadOnly) throw new NotFoundError("File not found", { assetId: input.assetId });
    }
    if (input.documentId) {
      const [document] = await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.companyId, companyId), eq(documents.id, input.documentId))).limit(1);
      if (!document) throw new NotFoundError("Document not found", { documentId: input.documentId });
    }
    await tx.insert(artifacts).values({
      id,
      companyId,
      kind: input.kind,
      title: input.title.trim(),
      assetId: input.assetId,
      documentId: input.documentId,
      body: input.body,
      taskId: input.taskId,
      workProductId: input.workProductId ?? null,
      producedByRunId: by.runId,
      producedByAgentId: by.agentId,
    });
    return id;
  }

  return {
    /**
     * The gallery: a flat list and the same items grouped by the task that produced them.
     *
     * Both, in one response, because the page offers a grouping toggle and fetching twice for it would make
     * the two views able to disagree about what exists.
     */
    async gallery(companyId: string, options: { kinds?: readonly ArtifactKind[] | undefined; search?: string | undefined; taskId?: string | undefined; agentId?: string | undefined }): Promise<ArtifactGallery> {
      await requireCompany(companyId);
      const conditions = [eq(artifacts.companyId, companyId)];
      if (options.kinds && options.kinds.length > 0) conditions.push(inArray(artifacts.kind, [...options.kinds]));
      if (options.taskId) conditions.push(eq(artifacts.taskId, options.taskId));
      if (options.agentId) conditions.push(eq(artifacts.producedByAgentId, options.agentId));
      /*
       * The document's opening lines come along, so a card can say what it is.
       *
       * Every artifact a company makes here is a document, and a document artifact carries only a title and an
       * id. So the gallery drew the same grey glyph on every card and the Boss said "I have no idea what I'm
       * looking at". A text artifact already shows its first lines; a document had nothing to show.
       */
      const rows = await db
        .select({
          artifact: artifacts,
          asset: assets,
          taskIdentifier: tasks.identifier,
          taskTitle: tasks.title,
          agentName: agents.name,
          documentBody: sql<string | null>`left(${documentRevisions.body}, 600)`,
        })
        .from(artifacts)
        .leftJoin(assets, eq(assets.id, artifacts.assetId))
        .leftJoin(tasks, eq(tasks.id, artifacts.taskId))
        .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
        .leftJoin(documents, eq(documents.id, artifacts.documentId))
        .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(...conditions))
        .orderBy(desc(artifacts.createdAt));

      const needle = options.search?.trim().toLowerCase() ?? "";
      const items = rows
        .map(toArtifact)
        // Searched in memory on a company's own gallery, which is bounded by how much a company has made.
        // A full-text index here would be machinery for a list nobody has yet grown past a few hundred.
        .filter((artifact) => needle === "" || `${artifact.title} ${artifact.taskTitle ?? ""} ${artifact.body ?? ""}`.toLowerCase().includes(needle));

      const byTask = new Map<string, ArtifactGroup>();
      for (const artifact of items) {
        const key = artifact.taskId ?? "";
        const group = byTask.get(key);
        if (group) {
          group.items.push(artifact);
          group.count += 1;
          // The list is newest-first, so the first one seen is the newest in the group.
        } else {
          byTask.set(key, {
            taskId: artifact.taskId,
            taskIdentifier: artifact.taskIdentifier,
            taskTitle: artifact.taskTitle,
            count: 1,
            newestAt: artifact.createdAt,
            items: [artifact],
          });
        }
      }
      return { items, groups: [...byTask.values()].sort((a, b) => b.newestAt.localeCompare(a.newestAt)), total: items.length };
    },

    /** `workProductId`: the work product the artifact hangs on. Only the agent's hand-over names one. */
    createWithin,
    async create(companyId: string, input: ArtifactCreate & { workProductId?: string | null }, by: { runId: string | null; agentId: string | null }): Promise<Artifact> {
      await requireCompany(companyId);
      const id = await db.transaction(tx => createWithin(tx, companyId, input, by));
      return this.get(companyId, id);
    },

    async get(companyId: string, artifactId: string): Promise<Artifact> {
      const [row] = await db
        .select({
          artifact: artifacts,
          asset: assets,
          taskIdentifier: tasks.identifier,
          taskTitle: tasks.title,
          agentName: agents.name,
          // The same 600 characters the gallery takes. One read of one deliverable must say what the card says.
          documentBody: sql<string | null>`left(${documentRevisions.body}, 600)`,
        })
        .from(artifacts)
        .leftJoin(assets, eq(assets.id, artifacts.assetId))
        .leftJoin(tasks, eq(tasks.id, artifacts.taskId))
        .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
        .leftJoin(documents, eq(documents.id, artifacts.documentId))
        .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, artifactId)))
        .limit(1);
      if (!row) throw new NotFoundError("Artifact not found", { artifactId });
      return toArtifact(row);
    },

    async remove(companyId: string, artifactId: string): Promise<void> {
      const deleted = await db.delete(artifacts).where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, artifactId))).returning({ id: artifacts.id });
      if (deleted.length === 0) throw new NotFoundError("Artifact not found", { artifactId });
    },
  };
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
