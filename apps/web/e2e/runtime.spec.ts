import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { endEveryRun } from "./live-run";

// Roadmap P2 (the runtime), as one test against the fake harness the e2e server recommends (FLYWHEEL_FAKE_ADAPTER=1):
// assign a task to an agent → the run shows up live in the thread and the agent's comment lands → then one induced
// stall (the operator pauses the agent) → the task says so in one sentence → resume → the sentence is
// gone and the agent comments again. Nothing here opens a run log, and no coding-agent CLI is ever spawned.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const company = { name: `E2E runtime ${stamp}`, slug: slugify(`E2E runtime ${stamp}`) };

interface Agent {
  id: string;
  name: string;
  role: string;
  harness: { kind: string; config: Record<string, unknown> } | null;
}
interface Task {
  id: string;
  identifier: string;
}
interface Run {
  id: string;
}

/**
 * A fake run that neither sleeps nor fails finishes in milliseconds — too fast for anything to be seen working. The
 * sleep is the harness's own config (the fake reads the agent's config like any adapter reads its own), so the run is
 * observably live for a few seconds and the thread has to flip to the comment on its own when it ends.
 */
const SLEEP_MS = 5000;

async function removeCompany(request: APIRequestContext, id: string | null) {
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  const res = await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`);
  expect.soft([204, 404]).toContain(res.status());
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test("P2 flow: assign to an agent and watch the run, then pause it and read the one sentence", async ({ page, request }) => {
  let companyId: string | null = null;
  let engineerId: string | null = null;
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } }))).id;
    // The company, the engineer, and the two tasks are fixtures here; P0's spec already covers creating them by hand.
    const engineer = await json<Agent>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer" } }));
    engineerId = engineer.id;
    // Nothing picked the harness: FLYWHEEL_FAKE_ADAPTER=1 makes the fake the registry's recommendation, so the hire landed on it.
    expect(engineer.harness?.kind).toBe("fake");
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${engineer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    const first = await json<Task>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Write the launch script" } }));
    const second = await json<Task>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Cut the trailer" } }));

    const taskRuns = () => json<{ items: Run[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${first.id}/runs`));
    const assignEngineer = async () => {
      await page.getByRole("combobox", { name: "Assignee" }).click();
      await page.getByRole("option", { name: new RegExp(engineer.name) }).click();
      await expect(page.getByText("Task updated")).toBeVisible();
    };

    await test.step("assign the task to the engineer; the run appears live and the agent comments", async () => {
      await page.goto(`/c/${company.slug}/tasks/${first.identifier}`);
      await expect(page.getByTestId("task-header")).toContainText("Todo");
      await assignEngineer();
      // The assignment is the wake. The run row is created by the next tick (the enqueue kicks one at once), and the
      // task page only polls once it knows a run is live, so the flow reloads here — and never again below: from this
      // point the page follows the run on its own through the event stream.
      await expect.poll(async () => (await taskRuns()).items.length, { timeout: 30_000 }).toBeGreaterThan(0);
      await page.reload();

      const thread = page.getByRole("list", { name: "Thread" });
      // The run block names itself by what it is doing ("<agent> is working", then "Finished"); a comment by its author.
      await expect(thread.getByRole("article", { name: /is working|is about to start/ })).toBeVisible();
      await expect(thread.getByRole("article", { name: engineer.name, exact: true }).first()).toContainText("Fake agent received", { timeout: 30_000 });
      const finished = thread.getByRole("article", { name: "Finished" }).first();
      await expect(finished).toBeVisible({ timeout: 30_000 });
      // One comment is one comment. This read "1 comments" on a real screen; the catalogue now carries a plural and
      // this is the only place the real formatter renders it, since the jest translator is a stand-in.
      await expect(finished).toContainText("1 comment");
      await expect(finished).not.toContainText("1 comments");
      const header = page.getByTestId("task-header");
      await expect(header).toContainText("In progress");
      // The run advanced the task and scheduled nothing more. The engineer is woken to carry on three times, and then
      // the one sentence says it stopped. No other cause is on screen anywhere (the sentence is the only place one would show).
      await expect(page.locator('[data-blocked-code="awaiting_reply"]').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('[data-blocked-code]:not([data-blocked-code="awaiting_reply"])')).toHaveCount(0);

    });

    await test.step("pause the engineer, assign the second task: one sentence on the task", async () => {
      // A paused agent's runs finish fast once it is resumed; the sleep was only there to be seen working above.
      await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${engineer.id}`, { data: { harness: { kind: "fake", config: {} } } }));
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${engineer.id}/pause`));

      await page.goto(`/c/${company.slug}/tasks/${second.identifier}`);
      await assignEngineer();
      const sentence = `${engineer.name} is paused. Resume the agent to continue.`;
      await expect(page.locator('[data-blocked-code="agent_paused"]')).toContainText(sentence);
      // A paused agent is not a request on a task, so Waiting on you does not list it. The task says it.

      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${engineer.id}/resume`));
      // Resume re-wakes every open task the agent holds, so the second task runs without the operator touching it.
      await page.goto(`/c/${company.slug}/tasks/${second.identifier}`);
      await expect(page.locator('[data-blocked-code="agent_paused"]')).toHaveCount(0);
      await expect
        .poll(
          async () => {
            const thread = await json<{ items: { type: string; comment?: { body: string } }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${second.id}/thread`));
            return thread.items.filter((item) => item.type === "comment" && item.comment?.body.includes("Fake agent received")).length;
          },
          { timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      await page.reload();
      await expect(page.getByRole("list", { name: "Thread" }).getByRole("article", { name: engineer.name, exact: true }).first()).toContainText("Fake agent received");
      // The engineer carries on three times, then stops. The company is removed only once nothing runs.
      const task = () => json<{ blockedReason: { code: string } | null }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${second.id}`));
      await expect.poll(async () => (await task()).blockedReason?.code ?? null, { timeout: 60_000 }).toBe("awaiting_reply");
    });
  } finally {
    if (companyId && engineerId) await endEveryRun(request, apiUrl, companyId, [engineerId]);
    await removeCompany(request, companyId);
  }
});
