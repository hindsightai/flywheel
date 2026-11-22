import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { and, eq } from "drizzle-orm";
import { deliverableTypes, workProducts, type Executor } from "@hindsight-os/db";
import { ValidationError } from "../errors";
import { findTask } from "../repos/tasks";
import { approvedVersionOf } from "../repos/work-product-reads";
import { agentWorkDir } from "../runtime/workdir";
import type { AttachmentService } from "./attachments";
import type { SlotCaller } from "./tool-runtime";

/** The file names a browser upload treats as a video. */
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;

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
 * On the task of a work product that delivers a file, a video goes up only by its asset id. That asset must be the
 * file of the version the person approved. On 2026-11-22 the review page of Short 6 played a 10 s working clip, so
 * the person could approve a file that was not the final (MYORGA-818). The server copies the approved asset into the
 * run's working directory and hands that path to the browser. A picture, such as a thumbnail, still goes up by path.
 */
export function createPublishFileGuard(deps: PublishFileDeps) {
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
    const deliversFile = ((row?.typeFields ?? []) as Array<{ name?: string }>).some((field) => field.name === "sha256");
    if (!workProductId || !deliversFile) {
      if (input.assetId) throw new ValidationError("assetId names the approved file of a work product. Your task delivers no such file. Give paths.", { field: "assetId" });
      return [...input.paths];
    }
    const approved = await approvedVersionOf(deps.db, companyId, workProductId);
    const named = approved?.assetId
      ? `The person approved version ${approved.number}. Read approved.assetId with get_work_product, and give it as assetId, with no video path.`
      : "The person has not approved a version of this work product with a file. Do not upload a video. Say so in a comment, and block the task for the agent that asked you.";
    if (input.paths.some((path) => VIDEO.test(path))) throw new ValidationError(`A video goes up only as the file the person approved, by its asset id. ${named}`, { field: "paths" });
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
