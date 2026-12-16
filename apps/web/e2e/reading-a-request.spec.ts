import { expect, test, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { endEveryRun, liveRunOf } from "./live-run";

/*
 * Issue 4: the boss read a long script that waited for his approval while the agent kept working on the same task,
 * and the page moved under him. The flow opens a task with a long request and a live run, scrolls into the request
 * the way a scrollbar drag does, and has the agent comment and then withdraw the request. The request must stay
 * where it is on the screen through both. Then the agent asks again, and the boss answers that request from another
 * tab while this one shows it. It too stays where it is, marked as answered.
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const SLEEP_MS = 240_000;
const stamp = Date.now().toString(36);
const name = `E2E reading ${stamp}`;
const company = { name, slug: slugify(name) };
const TITLE = "Approve the script: How your card stops a thief";
const SECOND = "Approve the thumbnail: A card in a coffee shop";
const SCRIPT = Array.from({ length: 40 }, (_, n) => `Scene ${n + 1}. The card holder buys a coffee, and the bank checks the payment before it goes through.`).join("\n\n");

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/** Where the request card is on the screen, and how far the page has scrolled. */
const position = (page: Page, of = TITLE) =>
  page.evaluate((title) => {
    const card = document.querySelector(`article[aria-label="${title}"]`);
    return { top: Math.round(card?.getBoundingClientRect().top ?? NaN), scrollTop: Math.round(document.querySelector("main")?.scrollTop ?? NaN) };
  }, of);

test("a request the boss reads stays where it is while the agent comments and then withdraws it", async ({ page, request }) => {
  test.setTimeout(240_000);
  let companyId: string | null = null;
  let producer: Hired | null = null;
  const at = (path: string) => `${apiUrl}/api/v1/companies/${companyId}${path}`;
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    producer = await json<Hired>(request.post(at("/agents"), { data: { role: "designer", name: "Producer" } }));
    const hired = producer;
    await json(request.patch(at(`/agents/${hired.id}`), { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    const team = await json<{ id: string }>(request.post(at("/teams"), { data: { name: "Scripts", slug: "scripts", leadAgentId: hired.id, agentIds: [hired.id] } }));
    const fn = await json<{ id: string }>(request.post(at("/business-functions"), { data: { teamId: team.id, name: "Scripts", slug: `scripts-${stamp}` } }));
    const wake = () => json(request.post(at("/tasks"), { data: { title: "Review the script", businessFunctionId: fn.id, assignee: { kind: "agent", id: hired.id } } }));
    const headers = { Authorization: `Bearer ${hired.apiKey.token}`, "x-flywheel-run-id": await liveRunOf({ request, apiUrl, companyId, agentId: hired.id, sleepMs: SLEEP_MS, wake }) };
    const taskId = (await json<{ taskId: string }>(request.get(`${apiUrl}/api/v1/agents/me`, { headers }))).taskId;
    const task = await json<{ identifier: string }>(request.get(at(`/tasks/${taskId}`)));
    const say = (body: string) => json(request.post(at(`/tasks/${taskId}/comments`), { headers, data: { body } }));

    // A thread longer than the window, then the request with a script longer than the window.
    for (let n = 1; n <= 6; n += 1) await say(`Draft ${n} notes.\n\nThe second scene is too long.\n\nThe ending needs a call to action.`);
    const asked = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/interactions`, { headers, data: { kind: "confirmation", title: TITLE, payload: { prompt: SCRIPT, acceptLabel: "Approve the script", rejectLabel: "Send it back" } } }));

    await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
    const card = page.getByRole("article", { name: TITLE });
    await expect(card.getByRole("button", { name: "Approve the script" })).toBeVisible();

    await test.step("the page opens on the top of the request, once", async () => {
      await expect.poll(async () => (await position(page)).top).toBeLessThan(200);
      await expect.poll(async () => (await position(page)).scrollTop).toBeGreaterThan(0);
    });

    // The boss reads down into the script. A scrollbar drag moves the scroll with no wheel or key event.
    await page.locator("main").evaluate((main) => main.scrollBy(0, 400));
    await page.waitForTimeout(300);
    const reading = await position(page);

    await test.step("a comment that arrives above the request does not move it, and the page says something arrived", async () => {
      await say("I am checking the facts in scene 3.");
      await expect(page.getByText("I am checking the facts in scene 3.")).toBeAttached({ timeout: 30_000 });
      await page.waitForTimeout(500);
      expect((await position(page)).top).toBe(reading.top);
      await expect(page.getByRole("button", { name: "New activity" })).toBeVisible();
    });

    await test.step("a request the agent withdraws stays where it is, marked as withdrawn", async () => {
      await json(request.post(`${apiUrl}/api/v1/agents/me/interactions/${asked.id}/withdraw`, { headers }));
      await expect(page.getByRole("status").filter({ hasText: "The agent took this back. Nothing waits on you here." })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(500);
      expect((await position(page)).top).toBe(reading.top);
      await expect(card.getByRole("button", { name: "Approve the script" })).toBeDisabled();
    });

    await test.step("the notice takes the boss to what arrived", async () => {
      await page.getByRole("button", { name: "New activity" }).click();
      await expect(page.getByText("I am checking the facts in scene 3.")).toBeInViewport();
      await expect(page.getByRole("button", { name: "New activity" })).toBeHidden();
    });

    await test.step("a request the boss answers in another tab stays where it is, marked as answered", async () => {
      const again = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/interactions`, { headers, data: { kind: "confirmation", title: SECOND, payload: { prompt: "The thumbnail shows a card on a coffee shop counter.", acceptLabel: "Approve the thumbnail", rejectLabel: "Send it back" } } }));
      const second = page.getByRole("article", { name: SECOND });
      await expect(second.getByRole("button", { name: "Approve the thumbnail" })).toBeVisible({ timeout: 30_000 });
      // The boss reads the new request with it at the top of the window.
      await second.evaluate((card) => card.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      const before = await position(page, SECOND);
      await json(request.post(at(`/interactions/${again.id}/accept`), { data: {} }));
      await expect(page.getByRole("status").filter({ hasText: "You answered this somewhere else. Nothing waits on you here." })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(500);
      expect((await position(page, SECOND)).top).toBe(before.top);
      await expect(second.getByRole("button", { name: "Approve the thumbnail" })).toBeDisabled();
      await page.getByTestId("kept-request").filter({ has: second }).getByRole("button", { name: "Dismiss" }).click();
      await expect(page.getByTestId("kept-request").filter({ has: second })).toHaveCount(0);
    });
  } finally {
    if (companyId && producer) await endEveryRun(request, apiUrl, companyId, [producer.id]);
    if (companyId) expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  }
});
