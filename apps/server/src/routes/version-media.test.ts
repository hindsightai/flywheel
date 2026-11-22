import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { artifacts } from "@hindsight-os/db";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { agentWorkDir } from "../runtime/workdir";

/**
 * 2026-11-22, Short 6, MYORGA-801. The person asked to cut a line. The Editor wrote script v3, recorded version 10
 * and set the work product's sha256 to the hash of the new final. It never uploaded that file. It then asked the
 * person to approve, and the review page played the older video. The server now compares the hash of the newest
 * video with the hash the work product names before a person sees an approval or a send-out.
 */
let ctx: TestContext;
let companyId: string;
let instanceDir: string;
beforeAll(async () => {
  instanceDir = await mkdtemp(join(tmpdir(), "hos-version-media-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
});
afterAll(async () => {
  await rm(instanceDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const sha = (name: string) => createHash("sha256").update(name).digest("hex");
type Agent = { id: string; apiKey: { token: string } };

/**
 * A Short whose type has a file and a sha256 field, with the Editor on its task. `stages` gives it a build stage
 * the Editor owns and a last stage. `rule` also holds the send-out for the person.
 */
async function aShort(options: { stages?: boolean; rule?: boolean } = {}) {
  const editor = (await hireAgent(ctx, companyId, { role: "designer", name: "Editor", claims: { extra: ["governance:approvals:request"] } })) as Agent;
  const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: editor.id, agentIds: [editor.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Video",
    slug: "video",
    deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, fields: [{ name: "file", kind: "file" }, { name: "sha256", kind: "text" }] }],
  });
  const typeId = fn.deliverableTypes[0]!.id;
  const staged = options.stages || options.rule;
  if (staged) await stagesForType(ctx, companyId, typeId, [{ key: "build", name: "Build", ownerAgentId: editor.id }, { key: "out", name: "Out" }]);
  if (options.rule) await ctx.services.rules.create(companyId, { businessFunctionId: fn.id, text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  const made = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Short 6", ...(staged ? {} : { task: { assignee: { kind: "agent", id: editor.id } } }) });
  const task = made.task!;
  const key = boundAgent(editor.apiKey.token, (await startRun(ctx, companyId, editor.id, task.id)).id);
  const own = agentWorkDir({ instanceDir, companyId, taskId: task.id });
  await mkdir(own, { recursive: true });
  const ok = async (res: Response, status: number) => {
    expect(res.status, await res.clone().text()).toBe(status);
    return res;
  };
  return {
    workProduct: made.workProduct,
    task,
    key,
    version: async (body: string) => ok(await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: body }, key), 200),
    claim: async (hash: string) => ok(await ctx.request("PATCH", `/api/v1/agents/me/work-products/${made.workProduct.id}`, { fields: { sha256: hash } }, key), 200),
    upload: async (name: string) => {
      await writeFile(join(own, name), Buffer.from(name));
      return (await (await ok(await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: name, path: name }, key), 201)).json()) as { id: string; createdAt: string };
    },
    review: () => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "The final is ready." }, key),
  };
}

const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string; code?: string } }).error;
const minute = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;

describe("a request to the person on a video work product", () => {
  it("is refused when the newest video is not the file the work product names, with both hashes", async () => {
    const short = await aShort();
    await short.version("Brief");
    const old = await short.upload("final-v2.mp4");
    await short.claim(sha("final-v2.mp4"));
    await short.version("Final from script v2");
    await short.claim(sha("final-v3.mp4"));
    await short.version("Final from script v3");

    const review = await short.review();
    expect(review.status).toBe(409);
    const error = await errorOf(review);
    expect(error.code).toBe("no_media_for_version");
    expect(error.message).toBe(
      `The work product names the file with sha256 ${sha("final-v3.mp4")}. The newest video was uploaded at ${minute(old.createdAt)} UTC, and its sha256 is ${sha("final-v2.mp4")}. The person would see a file the work product does not name. Upload the named file with hand_over and its path, or attach it with attach_file to a task of this work product. If the field is wrong, correct it with update_work_product. Then ask again. If another agent made the file, send the work product back to its stage with move_work_product.`,
    );
    const task = (await (await ctx.request("GET", `${base()}/tasks/${short.task.id}`)).json()) as { status: string };
    expect(task.status).not.toBe("in_review");
  });

  it("goes to the person after the named file is uploaded", async () => {
    const short = await aShort();
    await short.upload("final-v2.mp4");
    await short.claim(sha("final-v2.mp4"));
    await short.version("Final from script v2");
    await short.claim(sha("final-v3.mp4"));
    await short.version("Final from script v3");
    expect((await short.review()).status).toBe(409);
    await short.upload("final-v3.mp4");
    expect((await short.review()).status).toBe(200);
  });

  it("goes to the person after a change to the text only, with no new upload", async () => {
    const short = await aShort();
    await short.upload("final-v2.mp4");
    await short.claim(sha("final-v2.mp4"));
    await short.version("Final from script v2");
    await short.version("Final from script v2, with a new title");
    expect((await short.review()).status).toBe(200);
  });

  it("is refused when a video is attached and the sha256 field is empty, and says to set it", async () => {
    const short = await aShort();
    const old = await short.upload("final-v2.mp4");
    await short.version("Final from script v2");
    const review = await short.review();
    expect(review.status).toBe(409);
    const error = await errorOf(review);
    expect(error.code).toBe("no_media_for_version");
    expect(error.message).toBe(
      `The work product's sha256 field is empty. The newest video was uploaded at ${minute(old.createdAt)} UTC, and its sha256 is ${sha("final-v2.mp4")}. Set sha256 to the hash of the file the person must see, with update_work_product. Then ask again.`,
    );
  });

  it("asks nothing of a work product that holds no video and names no file", async () => {
    const short = await aShort();
    await short.version("Script v1");
    expect((await short.review()).status).toBe(200);
  });

  it("does not check a plain request_approval, such as a purchase", async () => {
    const short = await aShort();
    await short.upload("final-v2.mp4");
    await short.claim(sha("final-v3.mp4"));
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Buy a music licence" }, short.key)).status).toBe(201);
  });

  it("refuses the done a rule holds for the person until the named file is uploaded", async () => {
    const short = await aShort({ rule: true });
    await short.upload("final-v2.mp4");
    await short.claim(sha("final-v3.mp4"));
    await short.version("Final from script v3");
    const refused = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");

    await short.upload("final-v3.mp4");
    const held = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(held.status).toBe(409);
    expect(((await held.json()) as { error: { details: { requestId?: string } } }).error.details.requestId).toBeTruthy();
  });

  it("refuses an agent's move into the last stage until the named file is uploaded", async () => {
    const short = await aShort({ stages: true });
    await short.upload("final-v2.mp4");
    await short.claim(sha("final-v3.mp4"));
    const move = () => ctx.request("POST", `/api/v1/agents/me/work-products/${short.workProduct.id}/move`, { stageKey: "out" }, short.key);
    const refused = await move();
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");
    await short.upload("final-v3.mp4");
    expect((await move()).status).toBe(200);
  });
});

describe("the preview of a work product", () => {
  it("counts a video that hangs only on a task of the work product, as the page and the check do", async () => {
    const short = await aShort();
    await short.version("Final");
    const video = await short.upload("final-v2.mp4");
    await ctx.db.update(artifacts).set({ workProductId: null }).where(eq(artifacts.id, video.id));
    const detail = (await (await ctx.request("GET", `${base()}/work-products/${short.workProduct.id}`)).json()) as { preview: { mediaArtifactId: string | null } | null; artifacts: Array<{ id: string; sha256?: string | null }> };
    expect(detail.preview?.mediaArtifactId).toBe(video.id);
    expect(detail.artifacts.find((row) => row.id === video.id)?.sha256).toBe(sha("final-v2.mp4"));
  });
});
