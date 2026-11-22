import { createHash } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// 2026-11-22, Short 6, MYORGA-801: the work product named the hash of a new final, and only the older video was
// uploaded. The review page played the older video under the new version and said nothing. This flow seeds that
// state through the person's API, opens the review page, and uploads the named file.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E media ${stamp}`;
const company = { name, slug: slugify(name) };
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test("the review page names a video that is not the file of the version, and plays the file once it is uploaded", async ({ page, request }) => {
  let companyId: string | null = null;
  const at = (path: string) => `${apiUrl}/api/v1/companies/${companyId}${path}`;
  /** Upload the bytes as a video on a task of the work product. Answers the URL the player plays. */
  const uploadVideo = async (req: APIRequestContext, taskId: string, filename: string, bytes: Buffer) => {
    const asset = await json<{ id: string }>(req.post(at("/assets"), { multipart: { file: { name: filename, mimeType: "video/mp4", buffer: bytes }, as: "deliverable" } }));
    await json(req.post(at("/artifacts"), { data: { kind: "video", title: filename, assetId: asset.id, documentId: null, body: null, taskId } }));
    return `/api/v1/assets/${asset.id}/content`;
  };
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    const team = await json<{ id: string }>(request.post(at("/teams"), { data: { name: "Video", slug: "video" } }));
    const fn = await json<{ id: string; deliverableTypes: Array<{ id: string }> }>(
      request.post(at("/business-functions"), {
        data: { teamId: team.id, name: "Video", slug: `video-${stamp}`, traits: { reviewableOutput: true }, deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, fields: [{ name: "file", kind: "file" }, { name: "sha256", kind: "text" }] }] },
      }),
    );
    const v2Bytes = Buffer.from(`final from script v2 ${stamp}`);
    const v3Bytes = Buffer.from(`final from script v3 ${stamp}`);
    const workProduct = await json<{ id: string }>(request.post(at("/work-products"), { data: { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Short 6", fields: { sha256: sha(v2Bytes) } } }));
    const task = await json<{ id: string; identifier: string }>(request.post(at("/tasks"), { data: { title: "Review Short 6", workProductId: workProduct.id } }));

    // Version 1 with its video, whose hash the work product names.
    const doc = await json<{ id: string }>(request.post(at("/documents"), { data: { ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Short 6", body: "Final from script v2.", summary: "Final from script v2" } }));
    const oldUrl = await uploadVideo(request, task.id, "final-v2.mp4", v2Bytes);
    // Version 2 names a new file, and nobody uploads it.
    await json(request.patch(at(`/work-products/${workProduct.id}`), { data: { fields: { sha256: sha(v3Bytes) } } }));
    await json(request.put(at(`/documents/${doc.id}`), { data: { body: "Final from script v3, with the line cut.", summary: "Final from script v3" } }));

    await test.step("version 2 shows the older video under a notice with both short hashes", async () => {
      await page.goto(`/c/${company.slug}/review/${task.identifier}`);
      const box = page.getByTestId("deliverable");
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 2 of 2");
      await expect(box.getByTestId("deliverable-wrong-file")).toHaveText(`This video is not the file this version names. The version names ${sha(v3Bytes).slice(0, 8)}. The video is ${sha(v2Bytes).slice(0, 8)}.`);
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", oldUrl);
    });

    await test.step("version 1 plays its own video with no notice", async () => {
      const box = page.getByTestId("deliverable");
      await box.getByRole("button", { name: "Older version" }).click();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 1 of 2");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", oldUrl);
      await expect(box.getByTestId("deliverable-wrong-file")).toHaveCount(0);
    });

    await test.step("after the named file is uploaded, version 2 plays it with no notice", async () => {
      const newUrl = await uploadVideo(request, task.id, "final-v3.mp4", v3Bytes);
      await page.reload();
      const box = page.getByTestId("deliverable");
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 2 of 2");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", newUrl);
      await expect(box.getByTestId("deliverable-wrong-file")).toHaveCount(0);
    });
  } finally {
    if (companyId) expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  }
});
