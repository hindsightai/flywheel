import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test, type APIResponse } from "@playwright/test";
import { endEveryRun, liveRunOf } from "./live-run";
const api = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}/api/v1`;
for (const width of [1280, 390]) {
  test(`the boss can reply to the catalog introduction at ${width}px`, async ({ request, page }) => {
    await page.setViewportSize({ width, height: 900 });
    const slug = "inbox-" + crypto.randomUUID().slice(0, 8);
    const company = await request.post(api + "/companies", { data: { name: slug, slug } });
    expect(company.ok()).toBeTruthy();
    const { id } = await company.json();
    const install = await request.post(api + `/companies/${id}/solutions/run-a-youtube-channel/instantiate`, {
      data: { name: "Studio YouTube", want: "Create videos about woodworking.", variables: { team_name: "Studio" }, team: { kind: "new", name: "Studio" } },
    });
    expect(install.ok(), await install.text()).toBeTruthy();
    const made = await install.json();
    await page.goto(`/c/${slug}/inbox?view=messages&item=${made.introductionTaskId}`);
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Create videos about woodworking.");
    await expect(page.getByLabel("Reply", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Reply", exact: true }).click();
    await page.getByLabel("Reply", { exact: true }).fill("Focus the pilot on founders.");
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Focus the pilot on founders.");
    await page.reload();
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Focus the pilot on founders.");
    await page.getByRole("button", { name: "New message", exact: true }).click();
    await expect(page.getByLabel("Subject", { exact: true })).toBeVisible();
    const recipient = page.getByRole("combobox", { name: "To", exact: true });
    await expect(recipient).toContainText("Studio");
    await recipient.click();
    await expect(page.getByRole("option", { name: /Lead$/, selected: true })).toBeVisible();
  });
}

test("write optional feedback and answer a required question from Inbox", async ({ request, page }) => {
  test.setTimeout(150000);
  const slug = "inbox-actions-" + crypto.randomUUID().slice(0, 8);
  const { id: companyId } = await (await request.post(api + "/companies", { data: { name: slug, slug } })).json();
  const base = api + "/companies/" + companyId;
  const agent = await (await request.post(base + "/agents", { data: { role: "researcher", name: "Research" } })).json();
  const apiUrl = api.replace("/api/v1", "");
  const sleepMs = 240000;
  try {
    await request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } });
    const wake = async () => {
      await request.post(base + "/tasks", { data: { title: "Choose the first audience", assignee: { kind: "agent", id: agent.id } } });
    };
    const runId = await liveRunOf({ request, apiUrl, companyId, agentId: agent.id, sleepMs, wake });
    const headers = { Authorization: "Bearer " + agent.apiKey.token, "x-flywheel-run-id": runId };
    const { taskId } = await (await request.get(api + "/agents/me", { headers })).json();
    const ask = async (stopsTheTask: boolean, title: string) => {
      const res = await request.post(api + `/agents/me/tasks/${taskId}/interactions`, {
        headers,
        data: {
          kind: "questions",
          title,
          payload: {
            stopsTheTask,
            questions: [
              {
                id: "audience",
                prompt: title,
                options: [
                  { id: "founders", label: "Founders" },
                  { id: "editors", label: "Editors" },
                ],
              },
            ],
            ...(!stopsTheTask ? { feedback: { currentCourse: "I’m outlining the pilot for founders." } } : {}),
          },
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      return (await res.json()).id;
    };
    const invitation = await ask(false, "Any feedback on the pilot?");
    await page.goto(`/c/${slug}/inbox?view=feedback&item=${invitation}`);
    const pane = page.getByRole("article", { name: "Inbox message", exact: true });
    await expect(pane).toContainText("I’m outlining the pilot for founders.");
    const writeReply = pane.getByRole("button", { name: "Write a reply" });
    await writeReply.click();
    await expect(pane.getByRole("button", { name: "Answer", exact: true })).toHaveCount(0);
    await pane.getByRole("textbox").fill("Include independent publishers in the pilot.");
    await pane.getByRole("button", { name: "Send reply" }).click();
    await expect(pane).toContainText("Include independent publishers in the pilot.");
    const question = await ask(true, "Who should see the pilot?");
    await page.goto(`/c/${slug}/inbox?view=required&item=question:${question}`);
    await pane.getByText("Founders", { exact: true }).click();
    await pane.getByRole("button", { name: "Answer", exact: true }).click();
    await expect(pane.getByText("Founders", { exact: true })).toBeVisible();
    await page.reload();
    await expect(pane.getByText("Founders", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Resolved", exact: true }).click();
    await expect(page.getByText("Who should see the pilot?", { exact: true }).first()).toBeVisible();

    const followUp = await ask(true, "Which publisher should we contact?");
    await page.goto(`/c/${slug}/inbox?item=question:${followUp}`);
    await pane.getByRole("button", { name: "Write a reply" }).click();
    const answer = "Start with the publisher of the local weekly.";
    await pane.getByRole("textbox").fill(answer);
    await pane.getByRole("button", { name: "Send reply" }).click();
    await expect(pane).toContainText(answer);

    const task = await successful<{ identifier: string }>(request.get(base + "/tasks/" + taskId));
    await page.goto(`/c/${slug}/tasks/${task.identifier}`);
    const history = page.getByRole("article", { name: "Which publisher should we contact?" });
    await expect(history).toContainText(answer);
    await history.getByRole("link", { name: "View reply in Inbox" }).click();
    await expect(pane).toContainText(answer);
  } finally {
    await endEveryRun(request, apiUrl, companyId, [agent.id]);
  }
});

async function successful<T>(response: Promise<APIResponse>): Promise<T> {
  const result = await response;
  expect(result.ok(), await result.text()).toBeTruthy();
  return result.json() as Promise<T>;
}

type HiredAgent = { id: string; apiKey: { token: string } };

test("a fresh review plays both cuts and approves the revised video from Inbox", async ({ request, page }) => {
  const apiUrl = api.replace("/api/v1", "");
  const slug = `inbox-video-${crypto.randomUUID().slice(0, 8)}`;
  const { id: companyId } = await successful<{ id: string }>(request.post(api + "/companies", { data: { name: slug, slug } }));
  const base = `${api}/companies/${companyId}`;
  const editor = await successful<HiredAgent>(request.post(base + "/agents", { data: { role: "designer", name: "Editor" } }));
  const sleepMs = 240000;
  try {
    await successful(request.patch(base + "/agents/" + editor.id, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    const team = await successful<{ id: string }>(request.post(base + "/teams", {
      data: { name: "Video", slug: "video", leadAgentId: editor.id, agentIds: [editor.id] },
    }));
    const fn = await successful<{ id: string; deliverableTypes: { id: string }[] }>(request.post(base + "/business-functions", {
      data: {
        teamId: team.id, name: "Video", slug: "video", traits: { reviewableOutput: true },
        deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, deliverableMedia: "video", fields: [{ name: "file", kind: "file" }] }],
      },
    }));
    const product = await successful<{ id: string }>(request.post(base + "/work-products", {
      data: { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Pilot cut", fields: {} },
    }));
    const runId = await liveRunOf({ request, apiUrl, companyId, agentId: editor.id, sleepMs, wake: () => successful(request.post(base + "/tasks", {
      data: { title: "Edit the pilot", workProductId: product.id, assignee: { kind: "agent", id: editor.id } },
    })) });
    const headers = { Authorization: "Bearer " + editor.apiKey.token, "x-flywheel-run-id": runId };
    const { taskId } = await successful<{ taskId: string }>(request.get(api + "/agents/me", { headers }));
    const readDeliverable = () => successful<{ bodyRevisionId: string | null }>(
      request.get(api + "/agents/me/deliverable?workProductId=" + product.id, { headers }),
    );
    const handOver = async (filename: string) => {
      const instance = process.env.FLYWHEEL_INSTANCE_DIR ?? join(homedir(), ".flywheel", "default");
      const work = join(instance, "workspaces", companyId, taskId);
      await mkdir(work, { recursive: true });
      await writeFile(join(work, filename), await readFile(join(__dirname, "fixtures", filename)));
      const read = await readDeliverable();
      return successful(request.post(api + "/agents/me/artifacts", {
        headers, data: { baseRevisionId: read.bodyRevisionId, operationId: crypto.randomUUID(), title: filename, path: filename, workProductId: product.id, deliverable: true, note: filename },
      }));
    };
    const subject = "Review the pilot cut";
    const review = async (body: string, turn?: { threadId: string; expectedAttemptId: string; expectedOwnerMessageId: string }) => successful<{ requestThreadId: string }>(request.post(api + `/agents/me/tasks/${taskId}/request-review`, {
      headers, data: { summary: body, scope: { kind: "product_checkpoint", workProductId: product.id, stageId: null },
        draft: { body, subject, ...turn, deliveryKey: crypto.randomUUID(), revisionId: (await readDeliverable()).bodyRevisionId } },
    }));
    await handOver("inbox-original.mp4");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(`/companies/${companyId}/mailbox/conversations`) && response.ok()),
      page.goto(`/c/${slug}/overview`),
    ]);
    const { requestThreadId } = await review("The original cut uses the studio recording for the opening voice.");
    const path = base + `/mailbox/conversations/${requestThreadId}`;
    const detail = () => successful<{
      needsAction: boolean; unread: boolean; currentAttemptId: string | null; messages: { attempt: { id: string } | null; review: { revisionId: string } | null; receipt: { revisionId: string | null } | null }[];
    }>(request.get(path));
    expect((await detail()).unread).toBe(true);
    await page.locator("[data-sonner-toast]").filter({ hasText: subject }).getByRole("button", { name: "Open Inbox" }).click();
    await expect(page).toHaveURL(`/c/${slug}/inbox?view=required&team=video&item=${requestThreadId}`);
    const pane = page.getByRole("article", { name: "Inbox message", exact: true });
    await expect(pane).toContainText("The original cut uses the studio recording");
    await expect.poll(async () => (await detail()).unread).toBe(false);
    const reply = async (text: string) => {
      await pane.getByRole("button", { name: /^Reply to / }).click();
      await pane.getByLabel(/^Feedback for the /).fill(text);
      const sending = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/reply"));
      await pane.getByRole("button", { name: "Send feedback", exact: true }).click();
      const receipt = await sending;
      expect(receipt.ok(), await receipt.text()).toBe(true);
      const { attemptId, messageId } = await receipt.json();
      await expect(pane).toContainText(text);
      await expect(pane.getByLabel(/^Feedback for the /)).toHaveCount(0);
      expect(await detail()).toMatchObject({ needsAction: false, currentAttemptId: null });
      return { threadId: requestThreadId, expectedAttemptId: attemptId, expectedOwnerMessageId: messageId };
    };
    const original = (await detail()).messages[0]!.review!.revisionId;
    const question = await reply("Is that the lower voice?");
    expect((await review("Yes, the opening uses the lower studio voice.", question)).requestThreadId).toBe(requestThreadId);
    await page.reload();
    await expect(pane).toContainText("Yes, the opening uses the lower studio voice.");
    const explained = await detail();
    expect(explained.messages.find(({ attempt }) => attempt?.id === explained.currentAttemptId)?.review?.revisionId).toBe(original);
    await page.setViewportSize({ width: 390, height: 844 });
    const feedback = await reply("Keep that voice, trim the 00:01 lead-in, and use that pacing for future pilots.");
    await successful(request.post(api + `/agents/me/request-threads/${requestThreadId}/messages`, {
      headers, data: { subject, body: "Done.", deliveryKey: crypto.randomUUID() },
    }));
    expect(await detail()).toMatchObject({ needsAction: false, currentAttemptId: null });
    await handOver("inbox-revised.mp4");
    expect((await review("I removed the 00:01 lead-in and kept that voice in this shorter cut.", feedback)).requestThreadId).toBe(requestThreadId);
    await page.reload();
    await expect(pane).toContainText("I removed the 00:01 lead-in");
    for (const [file, duration] of [["inbox-original.mp4", 2], ["inbox-revised.mp4", 1]] as const) {
      const video = pane.locator(`video[aria-label="${file}"]`).first();
      await expect(video).toBeVisible();
      await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).duration)).toBe(duration);
      await video.evaluate(async element => {
        const player = element as HTMLVideoElement;
        player.muted = true;
        await player.play();
      });
      await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    }
    const shown = await detail();
    const revised = shown.messages.find(({ attempt }) => attempt?.id === shown.currentAttemptId)?.review?.revisionId;
    expect(revised).toBeTruthy();
    expect(revised).not.toBe(original);
    const approve = pane.getByRole("button", { name: "Approve this version", exact: true });
    await approve.click();
    await expect(approve).toHaveCount(0);
    await expect.poll(async () => (await detail()).currentAttemptId).toBeNull();
    expect((await successful<{ status: string }>(request.get(base + `/tasks/${taskId}`))).status).toBe("done");
    expect((await detail()).messages.at(-1)?.receipt?.revisionId).toBe(revised);
    const work = await successful<{ deliveryDecision: unknown }>(request.get(base + `/work-products/${product.id}`));
    expect(work.deliveryDecision).toBeNull();
  } finally {
    await endEveryRun(request, apiUrl, companyId, [editor.id]);
  }
});

test("an upgraded Gopher request keeps its legacy link and opens typed controls on a phone", async ({ request, page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const apiUrl = api.replace("/api/v1", "");
  const slug = `inbox-upgrade-${crypto.randomUUID().slice(0, 8)}`;
  const { id: companyId } = await successful<{ id: string }>(request.post(api + "/companies", { data: { name: slug, slug } }));
  const base = `${api}/companies/${companyId}`;
  const agent = await successful<HiredAgent>(request.post(base + "/agents", { data: { role: "engineer", name: "Producer" } }));
  const sleepMs = 240000;
  try {
    await successful(request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    await successful(request.patch(base + "/agents/" + agent.id + "/trust", { data: { extraClaims: ["tools:request"] } }));
    const runId = await liveRunOf({ request, apiUrl, companyId, agentId: agent.id, sleepMs, wake: () => successful(request.post(base + "/tasks", {
      data: { title: "Read video retention", assignee: { kind: "agent", id: agent.id } },
    })) });
    const headers = { Authorization: "Bearer " + agent.apiKey.token, "x-flywheel-run-id": runId };
    const { taskId } = await successful<{ taskId: string }>(request.get(api + "/agents/me", { headers }));
    await successful(request.post(api + `/agents/me/tasks/${taskId}/block`, {
      headers, data: { reason: "I need someone to sign in to Gopher in Studio.", needsPerson: true },
    }));
    const { items } = await successful<{ items: { id: string; status: string }[] }>(request.get(base + `/tasks/${taskId}/interactions`));
    const question = items.find((item) => item.status === "pending")!;
    const oldUrl = `/c/${slug}/inbox?view=required&item=question:${question.id}`;
    await page.goto(oldUrl);
    const pane = page.getByRole("article", { name: "Inbox message", exact: true });
    await expect(pane).toContainText("I need someone to sign in to Gopher in Studio.");
    const conversationList = () => successful<{ aliases: Record<string, string> }>(request.get(base + "/mailbox/conversations"));
    const threadId = (await conversationList()).aliases[`question:${question.id}`];
    const copy = "Please connect the Gopher channel, which owns the pilot. I need watch-time and retention data from Studio to compare the short opening with the original.";
    const upgraded = await successful<{ id: string; requestThreadId: string }>(request.post(api + "/agents/me/access-requests", {
      headers, data: {
        account: "Gopher", origins: ["https://studio.youtube.com"], purpose: copy, target: { resourceId: "@gopher", name: "Gopher" },
        draft: { subject: "Connect the Gopher channel", body: copy, threadId, deliveryKey: crypto.randomUUID() },
      },
    }));
    expect(upgraded.requestThreadId).toBe(threadId);
    expect((await conversationList()).aliases[`access_request:${upgraded.id}`]).toBe(threadId);
    await page.goto(oldUrl);
    await expect(pane).toContainText(copy);
    await expect(pane.getByRole("link", { name: /source task/i })).toBeVisible();
    await expect(pane.getByRole("button", { name: /browser/i })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await endEveryRun(request, apiUrl, companyId, [agent.id]);
  }
});

test("reviews a written proposal in the reader and replies from the inbox", async ({ request, page }) => {
  const slug = "proposal-" + crypto.randomUUID().slice(0, 8);
  const { id } = await successful<{ id: string }>(request.post(api + "/companies", { data: { name: slug, slug } }));
  const base = api + "/companies/" + id;
  const agent = await successful<HiredAgent>(request.post(base + "/agents", { data: { role: "researcher", name: "Researcher" } }));
  const sleepMs = 240000;
  const apiUrl = api.replace("/api/v1", "");
  try {
    await successful(request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    const runId = await liveRunOf({ request, apiUrl, companyId: id, agentId: agent.id, sleepMs, wake: () => successful(request.post(base + "/tasks", {
      data: { title: "Review the support proposal", assignee: { kind: "agent", id: agent.id } },
    })) });
    const headers = { Authorization: "Bearer " + agent.apiKey.token, "x-flywheel-run-id": runId };
    const { taskId } = await successful<{ taskId: string }>(request.get(api + "/agents/me", { headers }));
    const { requestThreadId } = await successful<{ requestThreadId: string }>(request.post(api + "/agents/me/approvals", { headers, data: {
      title: "Review the support proposal", taskIds: [taskId],
      subject: { kind: "document", title: "Support pilot", documentType: "proposal", body: "## Schedule\n\nStart with a two-week pilot." },
      draft: { subject: "Review the support proposal", body: "Please approve the pilot or reply with your questions.", deliveryKey: crypto.randomUUID() },
    } }));
    await page.goto(`/c/${slug}/inbox?item=${requestThreadId}`);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.getByRole("button", { name: "Read full proposal" }).click();
      const reader = page.getByRole("dialog", { name: "Support pilot" });
      await expect(reader.getByRole("heading", { name: "Schedule" })).toBeVisible();
      await expect(reader.getByRole("button", { name: "Record agreement" })).toBeInViewport();
      await expect(reader.getByRole("button", { name: "Decline" })).toHaveCount(0);
      if (width === 390) {
        await reader.getByRole("button", { name: "Reply to Researcher" }).click();
        await reader.getByRole("textbox").fill("Who handles the second week?");
      }
      await reader.getByRole("button", { name: "Close", exact: true }).click();
    }
    await expect(page.getByRole("textbox")).toHaveValue("Who handles the second week?");
    // Reopen the reader while the reply from the inbox is still in flight.
    let releaseReply!: () => void;
    const gate = new Promise<void>((resolve) => { releaseReply = resolve; });
    await page.route("**/mailbox/conversations/*/reply", async (route) => {
      await gate;
      await route.continue();
    });
    const sending = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/reply"));
    await page.getByRole("button", { name: "Send" }).click();
    await sending;
    try {
      await page.getByRole("button", { name: "Read full proposal" }).click();
      await expect(page.getByRole("dialog", { name: "Support pilot" })).toBeVisible();
    } finally {
      releaseReply();
    }
    await expect(page.getByText("Who handles the second week?", { exact: true }).and(page.locator("p"))).toBeAttached();
    await expect(page.getByRole("dialog", { name: "Support pilot" }).getByRole("button", { name: "Record agreement" })).toHaveCount(0);
    const waiting = await successful<{ needsAction: boolean; currentAttemptId: string | null }>(request.get(base + "/mailbox/conversations/" + requestThreadId));
    expect(waiting).toMatchObject({ needsAction: false, currentAttemptId: null });
  } finally {
    await endEveryRun(request, apiUrl, id, [agent.id]);
  }
});

test("requesting a cut hands the script back until its revised document is attached", async ({ request, page }) => {
  const slug = "script-turn-" + crypto.randomUUID().slice(0, 8);
  const { id } = await successful<{ id: string }>(request.post(api + "/companies", { data: { name: slug, slug } }));
  const base = api + "/companies/" + id;
  const agent = await successful<HiredAgent>(request.post(base + "/agents", { data: { role: "designer", name: "Producer" } }));
  const apiUrl = api.replace("/api/v1", "");
  const sleepMs = 240000;
  try {
    await successful(request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    const runId = await liveRunOf({ request, apiUrl, companyId: id, agentId: agent.id, sleepMs,
      wake: () => successful(request.post(base + "/tasks", { data: { title: "Review the script", assignee: { kind: "agent", id: agent.id } } })) });
    const headers = { Authorization: "Bearer " + agent.apiKey.token, "x-flywheel-run-id": runId };
    const { taskId } = await successful<{ taskId: string }>(request.get(api + "/agents/me", { headers }));
    const subject = "Review the baby carrots script";
    const shortened = "That’s the baby carrot.";
    const ask = (body: string, documentId?: string, handback?: Record<string, string>) => request.post(api + "/agents/me/approvals", {
      headers, data: { title: subject, taskIds: [taskId], decisionKey: "script",
        subject: { kind: "document", title: "Baby carrots", documentType: "script", body, documentId },
        draft: { subject, body: handback ? "Removed the closing paragraph." : "Review the words before recording.", deliveryKey: crypto.randomUUID(), ...handback } },
    });
    const originalBody = shortened + "\n\nThe ending to remove.";
    const doc = await successful<{ id: string; currentRevision: { id: string } }>(request.post(base + "/documents", { data: {
      ownerKind: "task", ownerId: taskId, title: "Baby carrots", body: originalBody,
    } }));
    const { requestThreadId, id: sourceId } = await successful<{ requestThreadId: string; id: string }>(ask(originalBody));
    const path = base + "/mailbox/conversations/" + requestThreadId;
    const detail = () => successful<{ needsAction: boolean; currentAttemptId: string | null }>(request.get(path));
    await page.goto(`/c/${slug}/inbox?view=all&item=${requestThreadId}`);
    const pane = page.getByRole("article", { name: "Inbox message", exact: true });
    await pane.getByRole("button", { name: "Reply to Producer" }).click();
    await pane.getByRole("textbox").fill("Leave off the last paragraph.");
    const sent = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/reply"));
    await pane.getByRole("button", { name: "Send feedback", exact: true }).click();
    const response = await sent;
    expect(response.ok(), await response.text()).toBe(true);
    const { messageId, attemptId } = await response.json();
    await expect(pane.getByRole("status").filter({ hasText: /Feedback sent to Producer/i })).toBeVisible();
    expect(await detail()).toMatchObject({ currentAttemptId: null, needsAction: false });
    expect((await request.post(base + "/interactions/" + sourceId + "/accept", { data: {} })).status()).toBe(409);
    await successful(request.post(api + "/agents/me/request-threads/" + requestThreadId + "/messages", {
      headers, data: { subject, body: "Done.", deliveryKey: crypto.randomUUID() },
    }));
    expect((await detail()).needsAction).toBe(false);
    const revised = await successful<{ currentRevision: { id: string } }>(request.put(base + "/documents/" + doc.id, { data: {
      baseRevisionId: doc.currentRevision.id, body: shortened,
    } }));
    const returned = await successful<{ requestThreadId: string }>(ask(shortened, doc.id, {
      threadId: requestThreadId, expectedAttemptId: attemptId, expectedOwnerMessageId: messageId, revisionId: revised.currentRevision.id,
    }));
    expect(returned.requestThreadId).toBe(requestThreadId);
    expect((await detail()).needsAction).toBe(true);
    await page.reload();
    await pane.getByRole("article").filter({ hasText: "Removed the closing paragraph." }).getByRole("button", { name: "Review version 2", exact: true }).click();
    const reader = page.getByRole("dialog", { name: "Baby carrots" });
    await expect(reader.getByText(shortened, { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(reader.getByText("The ending to remove.", { exact: true })).toHaveCount(0);
    await reader.getByRole("button", { name: /Record agreement|Approve/i }).click();
    await expect.poll(detail).toMatchObject({ currentAttemptId: null, needsAction: false });
  } finally {
    await endEveryRun(request, apiUrl, id, [agent.id]);
  }
});

for (const width of [1280, 390]) {
  test(`opening an older conversation keeps your place in a long inbox at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 720 });
    const slug = "busy-inbox-" + crypto.randomUUID().slice(0, 8);
    const { id } = await successful<{ id: string }>(request.post(api + "/companies", { data: { name: slug, slug } }));
    const sender = { kind: "agent", id: crypto.randomUUID(), role: "Analyst", team: null };
    const rows = Array.from({ length: 50 }, (_, index) => ({
      kind: "request", id: crypto.randomUUID(), subject: `Report ${index + 1}`, sender,
      ownerAgentId: sender.id, teamSlug: null, sourceTaskId: null, updatedAt: new Date(1700000000000 - index * 1000).toISOString(),
      preview: "The report is ready.", unread: false, needsAction: false,
    }));
    await page.route(`**/companies/${id}/mailbox/conversations`, route => route.fulfill({ json: { items: rows } }));
    await page.route(`**/companies/${id}/mailbox/conversations/*`, route => {
      const row = rows.find(item => route.request().url().endsWith(item.id));
      if (!row) return route.continue();
      const message = { id: row.id, sender, createdAt: row.updatedAt, attachments: [], attempt: null,
        body: Array.from({ length: 50 }, (_, i) => `Finding ${i + 1}.`).join("\n\n") };
      return route.fulfill({ json: { ...row, messages: [message], currentAttemptId: null, actions: [] } });
    });
    await page.goto(`/c/${slug}/inbox`);
    const list = page.getByRole("complementary").filter({ has: page.getByRole("button", { name: /Report 50/ }) });
    const last = list.getByRole("button", { name: /Report 50/ });
    await last.scrollIntoViewIfNeeded();
    await last.click();
    const reader = page.getByRole("article", { name: "Inbox message", exact: true });
    await expect(reader.getByRole("heading", { name: "Report 50", exact: true })).toBeInViewport();
    await expect(reader.getByText("Finding 50.", { exact: true })).toBeAttached();
    await reader.hover();
    await page.mouse.wheel(0, 600);
    await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    if (width < 768) await reader.getByRole("button", { name: /Back to inbox/i }).click();
    await expect(last).toBeInViewport();
    expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.getByRole("main").evaluate(el => el.scrollTop)).toBe(0);
    await list.getByRole("button", { name: /Report 49/ }).click();
    await expect(reader.getByRole("heading", { name: "Report 49", exact: true })).toBeInViewport();
  });
}
