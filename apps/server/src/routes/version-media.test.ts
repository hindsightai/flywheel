import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { agentWorkDir } from "../runtime/workdir";

/**
 * 2026-11-22, Short 6, MYORGA-801. The person asked to cut a line. The Editor wrote script v3 and recorded version 10
 * of the deliverable. It uploaded no video after 23:04. It then asked the person to approve, and the review page
 * played the 23:04 video, which still had the cut line. A request on a video work product now needs a video uploaded
 * for the newest version, and the page shows only the video of the version on screen.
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
/** Each step is a few milliseconds after the last, so an upload and a version never share a time. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 15));
type Agent = { id: string; apiKey: { token: string } };

/** A Short with a file field, the Editor on its task, and two helpers: record a version, and upload a video. */
async function aShort(options: { rule?: boolean } = {}) {
  const editor = (await hireAgent(ctx, companyId, { role: "designer", name: "Editor", claims: { extra: ["governance:approvals:request"] } })) as Agent;
  const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: editor.id, agentIds: [editor.id] });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Video", slug: "video", deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, fields: [{ name: "file", kind: "file" }] }] });
  const typeId = fn.deliverableTypes[0]!.id;
  if (options.rule) {
    await stagesForType(ctx, companyId, typeId, [{ key: "build", name: "Build", ownerAgentId: editor.id }, { key: "upload", name: "Upload" }]);
    await ctx.services.rules.create(companyId, { businessFunctionId: fn.id, text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  }
  const made = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Short 6", ...(options.rule ? {} : { task: { assignee: { kind: "agent", id: editor.id } } }) });
  const task = made.task!;
  const key = boundAgent(editor.apiKey.token, (await startRun(ctx, companyId, editor.id, task.id)).id);
  const own = agentWorkDir({ instanceDir, companyId, taskId: task.id });
  await mkdir(own, { recursive: true });
  const version = async (body: string) => {
    await pause();
    const res = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: body }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    await pause();
  };
  const upload = async (name: string) => {
    await pause();
    await writeFile(join(own, name), Buffer.from(name));
    const res = await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: name, path: name }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    await pause();
    return (await res.json()) as { id: string; createdAt: string };
  };
  return { workProduct: made.workProduct, task, key, version, upload };
}

const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string; code?: string } }).error;
const minute = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;

describe("a request on a version that names a new video", () => {
  it("is refused when no video was uploaded since the version before it, and says what to do", async () => {
    const short = await aShort();
    await short.version("Brief");
    const old = await short.upload("final-v2.mp4");
    await short.version("Final from script v2");
    await short.version("Final from script v3");

    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Approve Short 6" }, short.key);
    expect(asked.status).toBe(409);
    const error = await errorOf(asked);
    expect(error.code).toBe("no_media_for_version");
    expect(error.message).toBe(
      `Version 3 of the deliverable has no video of its own. No video was uploaded after version 2. The newest video is from ${minute(old.createdAt)} UTC, so the person would see an older video under version 3. Upload the file with hand_over and its path, or attach it with attach_file to a task of this work product. Then ask again. If another agent made the file, send the work product back to its stage with move_work_product.`,
    );

    // request_review is refused the same way, and the task stays as it was.
    const review = await ctx.request("POST", `/api/v1/agents/me/tasks/${short.task.id}/request-review`, { summary: "The final is ready." }, short.key);
    expect(review.status).toBe(409);
    expect((await errorOf(review)).code).toBe("no_media_for_version");
    const task = (await (await ctx.request("GET", `${base()}/tasks/${short.task.id}`)).json()) as { status: string };
    expect(task.status).not.toBe("in_review");
  });

  it("goes to the person after the video of that version is uploaded", async () => {
    const short = await aShort();
    await short.version("Brief");
    await short.upload("final-v2.mp4");
    await short.version("Final from script v2");
    await short.version("Final from script v3");
    await short.upload("final-v3.mp4");

    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Approve Short 6" }, short.key);
    expect(asked.status, await asked.clone().text()).toBe(201);
  });

  it("asks nothing of a work product that holds no picture or video", async () => {
    const short = await aShort();
    await short.version("Brief");
    await short.version("Script v1");
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Approve the script" }, short.key)).status).toBe(201);
  });

  it("holds the done a rule holds for the person only after the video of the newest version is uploaded", async () => {
    const short = await aShort({ rule: true });
    await short.version("Brief");
    await short.upload("final-v2.mp4");
    await short.version("Final from script v2");
    await short.version("Final from script v3");

    const refused = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("no_media_for_version");

    await short.upload("final-v3.mp4");
    const held = await ctx.request("PATCH", `${base()}/tasks/${short.task.id}`, { status: "done" }, short.key);
    expect(held.status).toBe(409);
    const error = (await held.json()) as { error: { details: { requestId?: string } } };
    expect(error.error.details.requestId).toBeTruthy();
  });
});

describe("the preview of a work product", () => {
  it("has no media when the newest version has no video of its own, and never the older video", async () => {
    const short = await aShort();
    await short.version("Brief");
    const old = await short.upload("final-v2.mp4");
    await short.version("Final from script v2");
    const before = (await (await ctx.request("GET", `${base()}/work-products/${short.workProduct.id}`)).json()) as { preview: { mediaArtifactId: string | null } | null };
    expect(before.preview?.mediaArtifactId).toBe(old.id);

    await short.version("Final from script v3");
    const after = (await (await ctx.request("GET", `${base()}/work-products/${short.workProduct.id}`)).json()) as { preview: { mediaArtifactId: string | null } | null };
    expect(after.preview?.mediaArtifactId).toBeNull();

    const fresh = await short.upload("final-v3.mp4");
    const uploaded = (await (await ctx.request("GET", `${base()}/work-products/${short.workProduct.id}`)).json()) as { preview: { mediaArtifactId: string | null } | null };
    expect(uploaded.preview?.mediaArtifactId).toBe(fresh.id);
  });
});
