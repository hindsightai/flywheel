import { createHash } from "node:crypto";
import { basename } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { agents, assets, runEvents, runs, taskAttachments, taskRelations, type Database } from "@hindsightai/db";
import { ValidationError } from "../errors";
import { readHandoverBytes, resolveHandoverPath } from "../runtime/workdir";
import { MAX_ASSET_BYTES, type AttachmentService } from "./attachments";

interface Replay {
  companyId: string;
  sourceId: string;
  targetId: string;
  readerId: string;
  instanceDir: string | undefined;
}

function refusedOpaqueType(content: unknown) {
  if (typeof content !== "string") return false;
  try {
    const error = JSON.parse(content)?.error;
    return error?.code === "validation_failed" && error.message === "That kind of file cannot be uploaded here" &&
      error.details?.field === "contentType" && error.details.contentType === "application/octet-stream";
  } catch {
    return false;
  }
}

/** Replay only explicit file attachments refused by the former content-type policy.
 * The consumer supplies a source task, but never a path, filename, or transcript.
 */
export async function restoreFailedTaskFiles(db: Database, attachments: Pick<AttachmentService, "restoreFile">, input: Replay) {
  const { companyId, readerId, sourceId, targetId, instanceDir } = input;
  const calls = await db.execute<{ id: string; agentId: string; path: string; attemptedAt: Date | string; content: unknown }>(sql`
    select call.id, r.agent_id as "agentId", call.data->'input'->>'path' as path,
      call.created_at as "attemptedAt", result.data->'content' as content
    from ${taskRelations} edge
    join ${runs} r on r.company_id = edge.company_id and r.task_id = edge.task_id
    join ${agents} producer on producer.company_id = r.company_id and producer.id = r.agent_id
    join ${agents} reader on reader.company_id = producer.company_id and reader.id = ${readerId}
      and reader.team_id = producer.team_id
    join ${runEvents} call on call.company_id = r.company_id and call.run_id = r.id and call.kind = 'tool_use'
    join ${runEvents} result on result.run_id = r.id and result.company_id = r.company_id and result.seq > call.seq
      and result.kind = 'tool_result' and result.data->>'id' = call.data->>'id' and result.data->'isError' = 'true'::jsonb
    where edge.company_id = ${companyId} and edge.task_id = ${sourceId} and edge.related_task_id = ${targetId} and edge.kind = 'blocks'
      and r.status in ('completed','failed','cancelled')
      and call.data->>'tool' in ('mcp__flywheel__flywheel_attach_file','flywheel_attach_file')
      and coalesce(call.data->'input'->>'taskId', edge.task_id::text) = edge.task_id::text
      and lower(right(call.data->'input'->>'path', 4)) = '.svg'
      and not exists (select 1 from ${assets} saved where saved.id = call.id)
    order by call.created_at desc, call.id limit 16
  `);
  for (const call of calls) {
    if (!refusedOpaqueType(call.content) || call.path.length > 1024) continue;
    const scope = { companyId, taskId: sourceId };
    const full = resolveHandoverPath({ instanceDir, ...scope, path: call.path });
    if (!full) continue;
    const bytes = await readHandoverBytes(instanceDir, scope, full, { attemptedAt: new Date(call.attemptedAt), maxBytes: MAX_ASSET_BYTES })
      .catch(err => { if (err instanceof ValidationError) return null; throw err; });
    if (!bytes) continue;
    const filename = basename(full);
    await db.transaction(async tx => {
      // Serialize retries (including duplicate calls for the same file) on this source task.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${sourceId}, 0))`);
      const [restored] = await tx.select({ id: assets.id }).from(assets).where(eq(assets.id, call.id));
      if (restored) return;
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const [existing] = await tx.select({ id: assets.id }).from(taskAttachments)
        .innerJoin(assets, eq(assets.id, taskAttachments.assetId))
        .where(and(eq(taskAttachments.companyId, companyId), eq(taskAttachments.taskId, sourceId),
          eq(assets.originalFilename, filename), eq(assets.sha256, sha256))).limit(1);
      if (!existing) await attachments.restoreFile(tx, { companyId, sourceId, eventId: call.id, agentId: call.agentId, filename, sha256, bytes });
    });
  }
}
