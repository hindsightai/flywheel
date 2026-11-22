import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { and, eq } from "drizzle-orm";
import { deliverableTypes, workProducts, type Executor } from "@hindsight-os/db";
import { ValidationError } from "../errors";
import { findTask } from "../repos/tasks";
import { approvedVersionOf, deliversFile, workProductOfMedia } from "../repos/work-product-reads";
import { agentWorkDir } from "../runtime/workdir";
import type { AttachmentService } from "./attachments";
import type { SlotCaller } from "./tool-runtime";

/** True for the bytes of a picture: PNG, JPEG, GIF or WebP. A thumbnail goes up by path. */
const isPicture = (bytes: Buffer): boolean =>
  (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
  (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
  bytes.subarray(0, 4).toString("latin1") === "GIF8" ||
  (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP");

const hashOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export interface PublishFileDeps {
  db: Executor;
  attachments: Pick<AttachmentService, "content">;
  instanceDir: string | undefined;
}

/** What `browser_upload` puts into the page: files by path, and the approved file of a work product by its asset id. */
export interface UploadRequest {
  paths: readonly string[];
  assetId?: string | undefined;
}

/**
 * The files a browser upload may put into the page, for the task of the call.
 *
 * On the task of a work product whose type has a `file` field, the server reads each file's bytes. A file must be the
 * file of the version the person approved, or a picture, such as a thumbnail. The name of a file decides nothing.
 * From a task outside the work product, a file whose bytes are a work product's video meets that work product's
 * check. On 2026-11-22 the review page of Short 6 played a 10 s working clip for approval (MYORGA-818).
 *
 * The approved asset can also go up by its asset id. The server copies it into the run's working directory and hands
 * that path to the browser. A shell upload outside the browser is outside this check.
 */
export function createPublishFileGuard(deps: PublishFileDeps) {
  /** The approved file of a work product, and what the agent reads when another file is refused. */
  async function approvalOf(companyId: string, workProductId: string) {
    const approved = await approvedVersionOf(deps.db, companyId, workProductId);
    const named = approved?.assetId
      ? `The person approved version ${approved.number}. Read approved.assetId with get_work_product, and give it as assetId.`
      : "The person has not approved a version of this work product with a file. Do not upload it. Say so in a comment, and block the task for the agent that asked you.";
    return { approved, named };
  }

  return async function filesFor(companyId: string, caller: SlotCaller, input: UploadRequest): Promise<string[]> {
    const task = caller.taskId ? await findTask(deps.db, companyId, caller.taskId) : null;
    const workProductId = task?.workProductId ?? null;
    const [row] = workProductId
      ? await deps.db
          .select({ typeFields: deliverableTypes.fields })
          .from(workProducts)
          .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
          .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)))
          .limit(1)
      : [];
    const files = await Promise.all(input.paths.map(async (path) => ({ path, bytes: await readFile(path).catch(() => null) })));
    if (!workProductId || !deliversFile(row?.typeFields)) {
      if (input.assetId) throw new ValidationError("assetId names the approved file of a work product. Your task is not a task of one. Give paths.", { field: "assetId" });
      for (const file of files) {
        if (!file.bytes) continue;
        const owner = await workProductOfMedia(deps.db, companyId, hashOf(file.bytes));
        if (!owner) continue;
        const { approved, named } = await approvalOf(companyId, owner);
        if (approved?.sha256 !== hashOf(file.bytes)) throw new ValidationError(`That file is the video of a work product, and not the file the person approved. ${named}`, { field: "paths" });
      }
      return [...input.paths];
    }
    const { approved, named } = await approvalOf(companyId, workProductId);
    for (const file of files) {
      // A missing file is said by the browser step, with its path.
      if (!file.bytes || isPicture(file.bytes)) continue;
      if (!approved?.sha256 || hashOf(file.bytes) !== approved.sha256) throw new ValidationError(`That file is not the file the person approved. ${named}`, { field: "paths" });
    }
    if (!input.assetId) return [...input.paths];
    if (!approved?.assetId || input.assetId !== approved.assetId) throw new ValidationError(`That asset is not the file the person approved. ${named}`, { field: "assetId" });
    const file = await deps.attachments.content(approved.assetId);
    const dir = join(agentWorkDir({ instanceDir: deps.instanceDir, companyId, taskId: caller.taskId }), "approved");
    await mkdir(dir, { recursive: true });
    // Kept as a label only: the name is reduced to its last segment, so it never decides a directory.
    const path = join(dir, basename(file.filename ?? `${approved.assetId}.mp4`));
    await writeFile(path, file.bytes);
    return [path, ...input.paths];
  };
}

export type PublishFileGuard = ReturnType<typeof createPublishFileGuard>;
