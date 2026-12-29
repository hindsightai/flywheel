import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse } from "@playwright/test";
import { endEveryRun, liveRunOf } from "./live-run";

const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
async function json<T>(pending: Promise<APIResponse>): Promise<T> {
  const response = await pending;
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("a reviewer edits and annotates the pinned task document in the inbox", async ({ page, request }) => {
  const slug = "review-" + randomUUID().slice(0, 8);
  const company = await json<{ id: string }>(request.post(apiUrl + "/api/v1/companies", { data: { name: slug, slug } }));
  const base = `${apiUrl}/api/v1/companies/${company.id}`;
  const agent = await json<{ id: string; apiKey: { token: string } }>(request.post(base + "/agents", { data: { role: "researcher", name: "Analyst" } }));
  try {
    const sleepMs = 180000;
    await json(request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    const run = await liveRunOf({ request, apiUrl, companyId: company.id, agentId: agent.id, sleepMs,
      wake: () => json(request.post(base + "/tasks", { data: { title: "Review the estimates", requireAcceptance: true, assignee: { kind: "agent", id: agent.id } } })) });
    const headers = { Authorization: `Bearer ${agent.apiKey.token}`, "x-flywheel-run-id": run };
    const { taskId } = await json<{ taskId: string }>(request.get(apiUrl + "/api/v1/agents/me", { headers }));
    const doc = await json<{ id: string; currentRevision: { id: string } }>(request.post(base + "/documents", { data: {
      ownerKind: "task", ownerId: taskId, title: "Forecast", body: "The estimate is final.\n\nReview the assumptions.",
    } }));
    const { requestThreadId } = await json<{ requestThreadId: string }>(request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/request-review`, {
      headers, data: { summary: "Ready for review.", draft: { subject: "Review the forecast", body: "The estimate is ready.", deliveryKey: randomUUID() } },
    }));
    const path = base + "/mailbox/conversations/" + requestThreadId;
    const first = await json<{ currentAttemptId: string }>(request.get(path));
    const question = await json<{ messageId: string }>(request.post(path + "/reply", { data: { expectedAttemptId: first.currentAttemptId,
      intent: "feedback", shownRevisionId: doc.currentRevision.id, deliveryKey: randomUUID(), body: "Which forecast is this?" } }));
    expect(await json(request.get(path))).toMatchObject({ needsAction: false, currentAttemptId: null });
    const clarified = await json<{ requestThreadId: string }>(request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/request-review`, {
      headers, data: { summary: "This is the operating forecast.", draft: { subject: "Review the forecast", body: "This is the operating forecast.",
        deliveryKey: randomUUID(), threadId: requestThreadId, expectedAttemptId: first.currentAttemptId, expectedOwnerMessageId: question.messageId,
        revisionId: doc.currentRevision.id } },
    }));
    expect(clarified.requestThreadId).toBe(requestThreadId);
    expect(await json(request.get(path))).toMatchObject({ needsAction: true });
    await page.goto(`/c/${slug}/inbox?view=all&item=${requestThreadId}`);
    await page.getByRole("button", { name: "Review version 1", exact: true }).click();
    const reader = page.getByRole("dialog", { name: "Forecast" });
    await reader.getByRole("button", { name: "Edit", exact: true }).click();
    const edited = ["The estimate is provisional.", "Review the assumptions.", ...Array.from({ length: 45 }, (_, i) => "Forecast assumption " + (i + 1))].join("\n\n");
    await reader.getByRole("textbox", { name: "Edit document text" }).fill(edited);
    await reader.getByRole("button", { name: "Read", exact: true }).click();
    const passage = reader.getByText("Review the assumptions.", { exact: true }).filter({ visible: true });
    await passage.evaluate(node => {
      const range = document.createRange();
      const text = node.firstChild!;
      range.setStart(text, 11);
      range.setEnd(text, 22);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await reader.getByRole("button", { name: "Comment", exact: true }).click();
    const composer = reader.getByRole("textbox", { name: "Passage comment" });
    await expect(composer).toBeInViewport();
    await expect(reader.getByRole("button", { name: "Request revision" })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(composer).toBeInViewport();
    await expect(reader.getByRole("button", { name: "Add comment" })).toBeInViewport();
    await composer.fill("Which inputs are provisional?");
    await reader.getByRole("button", { name: "Add comment" }).click();
    await reader.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Review version 1", exact: true }).click();
    await expect(reader.getByRole("complementary", { name: "Comments on this passage" }).getByText("Which inputs are provisional?")).toBeVisible();
    await expect(reader.getByRole("button", { name: "Request revision" })).toHaveCount(0);
    const note = "Which inputs are provisional? Keep my edits and check the estimate.";
    await reader.getByRole("button", { name: /^Reply to / }).click();
    await reader.getByRole("textbox", { name: /Additional note for Analyst/ }).fill(note);
    const submitted = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/reply"));
    await reader.getByRole("button", { name: "Send feedback", exact: true }).click();
    const response = await submitted;
    expect(response.status(), await response.text()).toBe(200);
    const after = await json<{ needsAction: boolean; currentAttemptId: string | null; waitingReason: string;
      messages: { body: string; receipt?: { kind: string; revisionId: string } | null }[] }>(request.get(path));
    expect(after).toMatchObject({ needsAction: false, currentAttemptId: null, waitingReason: "feedback" });
    expect(after.messages.filter(m => m.body === note)).toMatchObject([{ receipt: { kind: "feedback", revisionId: doc.currentRevision.id } }]);
    expect(after.messages.filter(m => m.receipt?.kind === "approval")).toHaveLength(0);
    const saved = await json<{ currentRevision: { body: string } }>(request.get(base + "/documents/" + doc.id));
    expect(saved.currentRevision.body).toBe(edited);
    const feedback = await json<{ items: unknown[] }>(request.get(base + "/documents/" + doc.id + "/annotations"));
    expect(feedback.items).toMatchObject([{ quote: "assumptions", comments: [{ body: "Which inputs are provisional?" }] }]);
  } finally {
    await endEveryRun(request, apiUrl, company.id, [agent.id]);
    expect([204, 404]).toContain((await request.delete(base + "?deleteBank=true")).status());
  }
});
