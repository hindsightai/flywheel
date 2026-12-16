import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify, type WaitingQueue } from "@hindsightai/shared";
import { openNeedsAction } from "./inbox";
import { endEveryRun, liveRunOf } from "./live-run";

// Task C4 of the tool permissions plan. An agent calls a tool that is set to Ask me first. The person sees the card
// with the tool's phrase and its setting, and clicks "Approve and allow this tool". The team's Tools page shows Allow
// and "This team". A second call runs with no card. The person sets the tool to Off, and the agent's next call is
// refused. The connector is the in-process stub (`FLYWHEEL_STUB_MCP=1`). Every tool of a connection is Allow by default,
// so the person first sets `run_code` to Ask me first for every team.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E permissions ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Sandbox team", slug: `sandbox-${stamp}` };

/**
 * The fake run sleeps, so a tool call finds a run that is still running. It stays under the watchdog's limit of 5 minutes.
 * A slow runner can take longer than one run, so each call asks `liveRunOf` for a run with time left.
 */
const SLEEP_MS = 240_000;

/**
 * With `FLYWHEEL_E2E_SHOTS` set to a folder, the screen is saved there at 1280 pixels wide, in the light theme and in the
 * dark theme. The page loads again in each theme, so no color is caught in its transition. `ready` lists the texts
 * that the page shows when each part has loaded.
 */
async function shotBothThemes(page: Page, what: string, ready: string[]) {
  const folder = process.env.FLYWHEEL_E2E_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.reload();
    for (const text of ready) await page.getByText(text, { exact: true }).first().waitFor();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.screenshot({ path: join(folder, `${what}-${colorScheme}-1280.png`), fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
}

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/** The agent calls the code runner with its own key and its run. */
async function runCode(request: APIRequestContext, ctx: { token: string; runId: string }, code: string): Promise<{ status: string; message: string }> {
  const res = await request.post(`${apiUrl}/api/v1/agents/me/tools/sandbox__run_code/call`, {
    headers: { Authorization: `Bearer ${ctx.token}`, "x-flywheel-run-id": ctx.runId },
    data: { arguments: { code } },
  });
  if (!res.ok()) throw new Error(`the tool call answered ${res.status()}: ${await res.text()}`);
  return (await res.json()) as { status: string; message: string };
}

/** Every question that waits on the person. */
async function waiting(request: APIRequestContext, companyId: string) {
  const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
  return queue.groups.flatMap((group) => group.questions);
}

test.describe.serial("tool permissions: a person allows a held tool once, and it never asks again", () => {
  let companyId = "";
  let connectionId = "";
  let writer: Hired;
  let wakes = 0;
  // A task wakes the Writer. A later run gets a task of its own.
  const asWriter = async (request: APIRequestContext) => ({
    token: writer.apiKey.token,
    runId: await liveRunOf({ request, apiUrl, companyId, agentId: writer.id, sleepMs: SLEEP_MS, wake: () => json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: (wakes += 1) === 1 ? "Count the rows of the sheet" : `Count the rows of the sheet, part ${wakes}`, assignee: { kind: "agent", id: writer.id } } })) }),
  });

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/trust`, { data: { extraClaims: ["tools:read", "tools:use"] } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer works on a team with one function. A tool's Allow is set for that team.
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, agentIds: [writer.id] } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: "Sandbox work", slug: `sandbox-work-${stamp}` } }));
    // The sandbox: a connection on the stub, its catalog read, turned on, and given to the Writer.
    const application = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-applications`, { data: { key: "sandbox", name: "Sandbox", type: "mcp_http" } }));
    const connection = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections`, { data: { applicationId: application.id, name: "Sandbox", transport: "mcp_http", config: { url: "https://sandbox.example/mcp" } } }),
    );
    connectionId = connection.id;
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog/refresh`, { data: {} }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}`, { data: { enabled: true, status: "active" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { data: { kind: "agent", agentId: writer.id } }));
    // A profile that allows every tool lets the Writer reach the sandbox. The tool's permission decides each call.
    const profile = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles`, { data: { key: `sandbox-${stamp}`, name: "The sandbox runs", defaultAction: "allow" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles/${profile.id}/bindings`, { data: { targetType: "company", targetId: null } }));
  });

  test.afterAll(async ({ request }) => {
    // A wake that waits, such as the answer to a request, starts a new run once a run ends. So every live run ends here.
    if (companyId) await endEveryRun(request, apiUrl, companyId, [writer].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("at 400 × 835 a keyboard user can open a service, change a permission and reset it", async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 835 });
    await page.goto(`/c/${company.slug}/teams/${team.slug}/settings/tools`);
    const service = page.getByRole("button", { name: /Sandbox.*actions/i });
    await expect(service).toBeInViewport();
    await expect(page.getByRole("searchbox")).toBeInViewport();
    await expect(page.getByRole("link", { name: "Tools", exact: true }).first()).toBeInViewport();
    await service.focus();
    await page.keyboard.press("Enter");
    const row = page.locator('[data-testid="permission-row"][data-tool="run_code"]');
    const allow = row.getByRole("radio", { name: "Allow" });
    const ask = row.getByRole("radio", { name: "Ask me first" });
    await allow.focus();
    await page.keyboard.press("ArrowRight");
    await expect(ask).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row).toContainText("This team");
    await expect(page.getByRole("status").filter({ hasText: "Run code saved" })).toHaveCount(1);
    await expect(ask).toHaveAttribute("aria-checked", "true");
    await expect(ask).toBeFocused();
    await row.getByRole("button", { name: /Reset/ }).focus();
    await page.keyboard.press("Enter");
    await expect(allow).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText("Organization default");
    await expect(allow).toBeFocused();
  });

  test("the person sets the risky action to Ask me first in one step, and Undo puts the organization default back", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/c/${company.slug}/teams/${team.slug}/settings/tools`);
    await page.getByRole("button", { name: /Sandbox.*actions/i }).click();
    const row = page.locator('[data-testid="permission-row"][data-tool="run_code"]');
    await expect(row.getByText("Can delete", { exact: true })).toBeVisible();
    await expect(page.getByTestId("tools-summary")).toContainText("action that can delete, spend or publish runs without asking");
    await shotBothThemes(page, "team-tools", ["Run code", "Can delete"]);

    const put = page.waitForResponse((res) => res.url().includes("/tool-permissions") && res.request().method() === "PUT");
    await page.getByRole("button", { name: /risky action.* to Ask me first/ }).click();
    expect((await put).ok()).toBe(true);
    await expect(row.getByRole("radio", { name: "Ask me first" })).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText("This team");

    const removed = page.waitForResponse((res) => res.url().includes("/tool-permissions") && res.request().method() === "DELETE");
    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    expect((await removed).ok()).toBe(true);
    await expect(row.getByRole("radio", { name: "Allow" })).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText("Organization default");
  });

  test("the person approves and allows a held tool, the next call runs with no card, and Off refuses the call after it", async ({ page, request }) => {
    const toolsPage = `/c/${company.slug}/teams/${team.slug}/settings/tools`;
    const row = () => page.locator('[data-testid="permission-row"][data-tool="run_code"]');

    await test.step("the person sets the tool to Ask me first for every team, and the connector page shows it", async () => {
      await page.goto(`/c/${company.slug}/settings/tools`);
      const everyTeam = page.getByTestId("every-team-permissions");
      await expect(everyTeam.getByRole("heading", { name: "Every team" })).toBeVisible();
      const everyTeamMenu = everyTeam.locator('[data-testid="permission-row"][data-tool="run_code"]').getByRole("combobox", { name: "Permission of Run code" });
      // Every tool of a connection is Allow by default.
      await expect(everyTeamMenu).toHaveText("Allow");
      const asked = page.waitForResponse((res) => res.url().includes("/tool-permissions") && res.request().method() === "PUT");
      await everyTeamMenu.click();
      await page.getByRole("option", { name: "Ask me first", exact: true }).click();
      const put = await asked;
      expect(put.ok()).toBe(true);
      expect(put.request().postDataJSON()).toMatchObject({ businessFunctionId: null, connectionId, toolName: "run_code", permission: "ask" });
      await expect(everyTeamMenu).toHaveText("Ask me first");
      await expect(page.getByTestId("limits").getByRole("heading", { name: "Limits" })).toBeVisible();
      await expect(page.getByText("Remembered permissions")).toHaveCount(0);
      await shotBothThemes(page, "organization-tools", ["Run code", "No limits yet."]);

      await page.goto(`/c/${company.slug}/connectors/${connectionId}`);
      const code = page.locator('[data-testid="catalog-row"][data-tool="run_code"]');
      await expect(code.getByText("Deletes", { exact: true })).toBeVisible();
      await expect(code.getByText("Ask me first", { exact: true })).toBeVisible();
      await expect(code.getByRole("combobox")).toHaveCount(0);
      await shotBothThemes(page, "connector", ["Run code in the sandbox", "Ask me first"]);
    });

    await test.step("the agent calls a tool set to Ask me first, and the card names the tool and its setting", async () => {
      expect((await runCode(request, await asWriter(request), 'print("rows", 1)')).status).toBe("awaiting_approval");
      const list = await openNeedsAction(page, company.slug);
      await list.getByRole("button", { name: /run code in Sandbox/i }).click();
      const card = page.getByRole("article", { name: "Inbox message" });
      const why = card.getByTestId("held-why");
      await expect(why).toContainText('Ask me first is set for "run code" in Sandbox.');
      await expect(why.getByRole("link", { name: "Change it in Tools" })).toHaveAttribute("href", toolsPage);

      const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
      await card.getByRole("button", { name: "Approve and allow this tool" }).click();
      const answer = await accepted;
      expect(answer.ok()).toBe(true);
      expect(answer.request().postDataJSON()).toEqual({ allowTool: true });
    });

    await test.step("the team's Tools page shows Allow and This team", async () => {
      await page.goto(toolsPage);
      await page.getByRole("button", { name: /Sandbox.*actions/i }).click();
      await expect(row().getByRole("radiogroup", { name: "Permission of Run code on Sandbox" }).getByRole("radio", { name: "Allow" })).toHaveAttribute("aria-checked", "true");
      await expect(row().getByText("This team", { exact: true })).toBeVisible();
    });

    await test.step("a second call runs with no card", async () => {
      expect((await runCode(request, await asWriter(request), 'print("rows", 2)')).status).toBe("ok");
      expect(await waiting(request, companyId)).toEqual([]);
      const remaining = await openNeedsAction(page, company.slug);
      await expect(remaining.getByText("Your teams have everything they need.", { exact: true })).toBeVisible();
    });

    await test.step("the person sets the tool to Off, and the agent's next call is refused", async () => {
      await page.goto(toolsPage);
      await page.getByRole("button", { name: /Sandbox.*actions/i }).click();
      const choice = row().getByRole("radiogroup", { name: "Permission of Run code on Sandbox" });
      await expect(choice.getByRole("radio", { name: "Allow" })).toHaveAttribute("aria-checked", "true");
      const saved = page.waitForResponse((res) => res.url().includes("/tool-permissions") && res.request().method() === "PUT");
      await choice.getByRole("radio", { name: "Off", exact: true }).click();
      const put = await saved;
      expect(put.ok()).toBe(true);
      expect(put.request().postDataJSON()).toMatchObject({ connectionId, toolName: "run_code", permission: "off" });
      await expect(choice.getByRole("radio", { name: "Off", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(row().getByText("This team", { exact: true })).toBeVisible();

      const refused = await runCode(request, await asWriter(request), 'print("rows", 3)');
      expect(refused.status).toBe("denied");
      expect(await waiting(request, companyId)).toEqual([]);
    });
  });
});
