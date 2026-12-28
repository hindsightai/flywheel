import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { endEveryRun, liveRunOf } from "./live-run";

/*
 * 2026-11-22, Short 6. MYORGA-801: the work product named a new final, and the page played the older video.
 * MYORGA-818: the final was attached at 03:23 UTC, and a 10 s working clip at 03:50. The page played the clip, the
 * newest video, for approval. A version now names its one file, and only a hand-over with `deliverable: true` sets
 * it. This flow runs the Editor's whole sequence through the agent API and reads the player's source at each step.
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
// The server reads files from its instance directory, as it does for a real run.
const instanceDir = process.env.FLYWHEEL_INSTANCE_DIR ?? join(homedir(), ".flywheel", "default");
const SLEEP_MS = 240_000;
const stamp = Date.now().toString(36);
const name = `E2E media ${stamp}`;
const company = { name, slug: slugify(name) };

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test("the review page plays the file each version names, through drafts, a later clip, a text change, a re-render and a yes on a stale card", async ({ page, request }) => {
  test.setTimeout(240_000);
  let companyId: string | null = null;
  let editor: Hired | null = null;
  const at = (path: string) => `${apiUrl}/api/v1/companies/${companyId}${path}`;
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    editor = await json<Hired>(request.post(at("/agents"), { data: { role: "designer", name: "Editor" } }));
    const hired = editor;
    await json(request.patch(at(`/agents/${hired.id}`), { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    const team = await json<{ id: string }>(request.post(at("/teams"), { data: { name: "Video", slug: "video", leadAgentId: hired.id, agentIds: [hired.id] } }));
    const fn = await json<{ id: string; deliverableTypes: Array<{ id: string }> }>(
      request.post(at("/business-functions"), {
        data: { teamId: team.id, name: "Video", slug: `video-${stamp}`, traits: { reviewableOutput: true }, deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, deliverableMedia: "video", fields: [{ name: "file", kind: "file" }, { name: "sha256", kind: "text" }] }] },
      }),
    );
    const workProduct = await json<{ id: string }>(request.post(at("/work-products"), { data: { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Short 6", fields: {} } }));
    const wake = () => json(request.post(at("/tasks"), { data: { title: "Build Short 6", workProductId: workProduct.id, assignee: { kind: "agent", id: hired.id } } }));
    // The first call to liveRunOf wakes the Editor. The spec used to wake the Editor first. When the scheduler had not
    // made that run yet, liveRunOf woke the Editor again. The second task had its own run and its own working directory.
    const asEditor = async () => ({ Authorization: `Bearer ${hired.apiKey.token}`, "x-flywheel-run-id": await liveRunOf({ request, apiUrl, companyId: companyId!, agentId: hired.id, sleepMs: SLEEP_MS, wake }) });
    /** The task of the run that the headers name. Its directory is where the run reads a file it hands over. */
    const taskOf = async (headers: Record<string, string>) => (await json<{ taskId: string }>(request.get(`${apiUrl}/api/v1/agents/me`, { headers }))).taskId;
    const runTask = await taskOf(await asEditor());
    const identifier = (await json<{ identifier: string }>(request.get(at(`/tasks/${runTask}`)))).identifier;

    const readRevision = async (headers: Record<string, string>) => {
      const read = await json<{ bodyRevisionId: string | null }>(request.get(`${apiUrl}/api/v1/agents/me/deliverable?workProductId=${workProduct.id}`, { headers }));
      return read.bodyRevisionId;
    };
    const preconditions = async (headers: Record<string, string>) => ({ baseRevisionId: await readRevision(headers), operationId: crypto.randomUUID() });
    const write = async (body: string) => {
      const headers = await asEditor();
      return json(request.put(`${apiUrl}/api/v1/agents/me/deliverable`, { headers, data: { ...await preconditions(headers), workProductId: workProduct.id, body, note: body } }));
    };
    /** Hand over a file. With `deliverable`, it is the file of a new version. Answers the URL the player plays. */
    const handOver = async (filename: string, options: { deliverable?: boolean; text?: string } = {}) => {
      // The file goes in the directory of the run that sends the request. A new run works on a new task.
      const headers = await asEditor();
      const own = join(instanceDir, "workspaces", companyId!, await taskOf(headers));
      await mkdir(own, { recursive: true });
      // Keep each upload byte-distinct without changing the playable media.
      // MP4 readers skip the payload of a free-space box.
      const clip = await readFile(join(__dirname, "fixtures", "inbox-original.mp4"));
      const marker = Buffer.from(filename);
      const boxHeader = Buffer.alloc(8);
      boxHeader.writeUInt32BE(8 + marker.length);
      boxHeader.write("free", 4);
      await writeFile(join(own, filename), Buffer.concat([clip, boxHeader, marker]));
      const data = { title: filename, path: filename, workProductId: workProduct.id, ...(options.deliverable ? { ...await preconditions(headers), deliverable: true, note: `Handed over ${filename}` } : {}), ...(options.text ? { text: options.text } : {}) };
      const made = await json<{ asset: { url: string } | null }>(request.post(`${apiUrl}/api/v1/agents/me/artifacts`, { headers, data }));
      return made.asset!.url;
    };
    const box = page.getByTestId("deliverable");
    const review = async () => {
      await page.goto(`/c/${company.slug}/review/${identifier}`);
      await expect(box).toBeVisible();
    };

    await test.step("drafts without the flag: the version has no video yet", async () => {
      await write("Script v1");
      await handOver("draft-1.mp4");
      await handOver("draft-2.mp4");
      await review();
      await expect(box.getByTestId("deliverable-no-media")).toHaveText("This version has no video yet.");
      await expect(box.getByTestId("deliverable-video")).toHaveCount(0);
    });

    const final = await handOver("short-6-v4-final.mp4", { deliverable: true });
    await test.step("the final with the flag: the page plays it", async () => {
      await review();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 2 of 2");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", final);
    });

    await test.step("a 10 s clip without the flag, after the final: the page still plays the final", async () => {
      await handOver("loop-seam-sample-d14.mp4");
      await review();
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", final);
    });

    await test.step("a change to the text only: the new version plays the final", async () => {
      await write("Script v1, with a new title");
      await review();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 3 of 3");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", final);
    });

    const rerender = await handOver("short-6-v5-final.mp4", { deliverable: true, text: "Script v2" });
    await test.step("a re-render with the flag: the newest version plays it, and older versions keep their file", async () => {
      await review();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 4 of 4");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", rerender);
      await box.getByRole("button", { name: "Older version" }).click();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 3 of 4");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", final);
      await box.getByRole("button", { name: "Older version" }).click();
      await box.getByRole("button", { name: "Older version" }).click();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 1 of 4");
      await expect(box.getByTestId("deliverable-no-media")).toHaveText("This version has no video yet.");
    });

    await test.step("the person opens the card for version 4, the Editor hands over version 5, and the yes is refused", async () => {
      const askForReview = async (summary: string, threadId?: string) => {
        const headers = await asEditor();
        return json<{ requestThreadId: string }>(request.post(`${apiUrl}/api/v1/agents/me/tasks/${runTask}/request-review`, {
          headers, data: { summary, scope: { kind: "product_checkpoint", workProductId: workProduct.id, stageId: null },
            draft: { subject: "Review Short 6", body: summary, deliveryKey: randomUUID(), threadId, revisionId: await readRevision(headers) } },
        }));
      };
      const initial = await askForReview("The new cut of Short 6 is ready to review.");
      expect(initial.requestThreadId).toBeTruthy();
      // The request waits on the run's task.
      const asked = await json<{ identifier: string }>(request.get(at(`/tasks/${runTask}`)));
      const pending = (await json<{ items: Array<{ id: string; status: string }> }>(request.get(at(`/tasks/${runTask}/interactions`)))).items.find((item) => item.status === "pending")!;
      // Open the exact approval that is about to be superseded.
      await page.goto(`/c/${company.slug}/review/${asked.identifier}?request=${pending.id}`);
      await expect(box).toBeVisible();
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", rerender);
      const bar = page.getByTestId("decision-bar");
      await expect(bar.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
      // Deliver the real version-4 click after version 5 lands, independent of when the page receives live updates.
      let newer = "";
      await page.route(`**/interactions/${pending.id}/accept`, async (route) => {
        newer = await handOver("short-6-v6-final.mp4", { deliverable: true, text: "Script v3" });
        await route.continue();
      }, { times: 1 });
      const rejection = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/interactions/${pending.id}/accept`));
      await bar.getByRole("button", { name: "Approve", exact: true }).click();
      expect((await rejection).status()).toBe(409);
      await expect(page.getByRole("alert").filter({ hasText: "This work changed after you opened this request." })).toBeVisible();
      await expect(box.getByTestId("deliverable-version")).toHaveText("Version 5 of 5");
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", newer);
      await expect(bar.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
      expect((await json<{ approved: unknown }>(request.get(at(`/work-products/${workProduct.id}`)))).approved).toBeNull();
      expect((await json<{ status: string }>(request.get(at(`/tasks/${runTask}`)))).status).toBe("in_review");
      const updated = await askForReview("Please review the updated cut of Short 6.", initial.requestThreadId);
      expect(updated.requestThreadId).toBe(initial.requestThreadId);
      await page.reload();
      await expect(box.getByTestId("deliverable-video")).toHaveAttribute("src", newer);
      await bar.getByRole("button", { name: "Approve", exact: true }).click();
      await expect.poll(async () => (await json<{ status: string }>(request.get(at(`/tasks/${runTask}`)))).status).toBe("done");
      const reviewed = await json<{ approved: unknown; deliverable: { revisions: { id: string; number: number }[] } }>(request.get(at(`/work-products/${workProduct.id}`)));
      const newest = reviewed.deliverable.revisions[0]!;
      expect(newest.number).toBe(5);
      const decisions = await json<{ items: { status: string; payload: { revisionId?: string } }[] }>(request.get(at(`/tasks/${runTask}/interactions`)));
      expect(decisions.items).toEqual(expect.arrayContaining([expect.objectContaining({ status: "accepted", payload: expect.objectContaining({ revisionId: newest.id }) })]));
      expect(reviewed.approved).toBeNull();
    });
  } finally {
    if (companyId && editor) await endEveryRun(request, apiUrl, companyId, [editor.id]);
    if (companyId) expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  }
});

