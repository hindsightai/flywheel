import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Task D5: a person lets a team use a tool without asking. The first flow writes the rule on the team's rules
// screen. The second flow approves a held call from its card and stops the asking there. The connector is the
// in-process stub (`HOS_STUB_MCP=1`). Its `run_code` tool runs code and reads as destructive, so the delete rule
// holds every call of it. The function starts with the standard guardrails, so guardrail 3 is that delete rule. The
// tool setting allows the sandbox, so guardrail 6 does not hold the first call.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E allow ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Sandbox team", slug: `sandbox-${stamp}` };
const HOLD_TEXT = "Ask me before you delete or overwrite anything outside Hindsight OS.";

/** The fake run sleeps, so a tool call finds a run that is still running. It stays under the watchdog's limit of 5 minutes. */
const SLEEP_MS = 240_000;

/** With `HOS_E2E_SHOTS` set to a folder, each screen of the flow is saved there at 1280 and 390 pixels wide. */
async function shot(page: Page, what: string) {
  const folder = process.env.HOS_E2E_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // The page lays out again at the new width. Two frames pass before the shot, so it shows the new layout.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.screenshot({ path: join(folder, `${what}-${width}.png`), fullPage: true });
  }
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

/** The agent's running run. A tool call needs the id of a run that is `running`. */
async function liveRunId(request: APIRequestContext, companyId: string, agentId: string): Promise<string> {
  const find = async () => {
    const live = await json<{ items: { run: { id: string; status: string }; agent: { id: string } }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`));
    return live.items.find((r) => r.agent.id === agentId && r.run.status === "running")?.run.id ?? null;
  };
  await expect.poll(find, { timeout: 60_000 }).not.toBeNull();
  const id = await find();
  if (!id) throw new Error("the run went away between the poll and the read");
  return id;
}

/** The agent calls the code runner with its own key and its run. */
async function runCode(request: APIRequestContext, ctx: { token: string; runId: string }, code: string): Promise<{ status: string }> {
  const res = await request.post(`${apiUrl}/api/v1/agents/me/tools/sandbox__run_code/call`, {
    headers: { Authorization: `Bearer ${ctx.token}`, "x-hos-run-id": ctx.runId },
    data: { arguments: { code } },
  });
  if (!res.ok()) throw new Error(`the tool call answered ${res.status()}: ${await res.text()}`);
  return (await res.json()) as { status: string };
}

/** The guardrail row of a function that holds this act. A function made by hand starts with the standard guardrails. */
async function guardrailOf(request: APIRequestContext, companyId: string, functionId: string, act: string): Promise<{ id: string; text: string }> {
  const rules = await json<{ items: { id: string; text: string; act: string | null; source: string; businessFunctionId: string | null }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/rules?businessFunctionId=${functionId}`));
  const found = rules.items.find((rule) => rule.businessFunctionId === functionId && rule.source === "guardrail" && rule.act === act);
  if (!found) throw new Error(`the function has no guardrail of the act ${act}`);
  return found;
}

test.describe.serial("allow rules: a person lets a team use a tool without asking", () => {
  let companyId = "";
  let functionId = "";
  let writer: Hired;
  let runId = "";
  let holdRuleId = "";
  const rulesScreen = () => `/c/${company.slug}/teams/${team.slug}/settings/rules`;

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/trust`, { data: { extraClaims: ["tools:read", "tools:use"] } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer works on a team with one function, so its calls read the rules of that function.
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, agentIds: [writer.id] } }));
    functionId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: "Sandbox work", slug: `sandbox-work-${stamp}` } }))).id;
    // The function starts with the standard guardrails. Guardrail 3 holds every call of a tool that can delete or overwrite data.
    const hold = await guardrailOf(request, companyId, functionId, "delete_outside");
    expect(hold.text).toBe(HOLD_TEXT);
    holdRuleId = hold.id;
    // The sandbox: a connection on the stub, its catalog read, turned on, and given to the Writer.
    const application = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-applications`, { data: { key: "sandbox", name: "Sandbox", type: "mcp_http" } }));
    const connection = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections`, { data: { applicationId: application.id, name: "Sandbox", transport: "mcp_http", config: { url: "https://sandbox.example/mcp" } } }),
    );
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog/refresh`, { data: {} }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}`, { data: { enabled: true, status: "active" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { data: { kind: "agent", agentId: writer.id } }));
    // A tool setting lets the sandbox's calls run. Only the delete rule asks, so a yes can allow the tool.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-policies`, { data: { name: "The sandbox runs", policyType: "allow", selector: { connectionId: connection.id } } }));
  });

  test.afterAll(async ({ request }) => {
    if (runId) {
      // A wake that waits, such as the answer to a request, starts a new run once this one ends. A paused agent
      // starts none. A run that starts during the delete makes the delete answer 409.
      for (const agent of [writer]) if (agent) await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/pause`);
      expect.soft([200, 409, 404]).toContain((await request.post(`${apiUrl}/api/v1/companies/${companyId}/runs/${runId}/cancel`)).status());
      // A cancel ends the run a moment later. The organization cannot be deleted while any run is live.
      await expect.poll(async () => (await json<{ items: unknown[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`))).items.length, { timeout: 30_000 }).toBe(0);
    }
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the person adds an allow rule for one tool on the team's rules screen, then removes it", async ({ page }) => {
    await page.goto(rulesScreen());
    const block = page.getByTestId("team-rules");
    await expect(block.getByText(HOLD_TEXT)).toBeVisible();
    await block.getByRole("button", { name: "Add rule" }).click();
    const form = page.getByTestId("add-rule");
    // The person chooses what the rule does first. The form writes the sentence from the tool and the connection.
    await form.getByRole("radio", { name: "Let the team do it" }).click();
    await form.getByRole("combobox", { name: "The connection" }).selectOption({ label: "Sandbox" });
    await form.getByRole("combobox", { name: "The tool" }).selectOption("run_code");
    const sentence = form.getByRole("textbox", { name: "The rule" });
    await expect(sentence).toHaveValue(/^The team may use .+ on Sandbox without asking\.$/u);
    await shot(page, "rules-allow-form");
    await sentence.fill("The team may run code in the sandbox.");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toHaveCount(0);

    const row = block.getByTestId("rule").filter({ hasText: "The team may run code in the sandbox." });
    await expect(row.getByText("Hindsight OS lets it run without asking")).toBeVisible();
    await expect(row.getByTestId("allowed-tool")).toContainText("Tool: Sandbox, run_code, on Sandbox");
    await shot(page, "rules-allow-added");

    // The second flow needs the hold, so the person removes the allow rule here. The row asks once.
    await row.getByRole("button", { name: "Remove the rule: The team may run code in the sandbox." }).click();
    await expect(row.getByText("Remove this rule? Calls of this tool can wait for your approval again.")).toBeVisible();
    await row.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(block.getByTestId("rule").filter({ hasText: "The team may run code in the sandbox." })).toHaveCount(0);
  });

  test("the person approves a held call and stops the asking for that tool, from the card", async ({ page, request }) => {
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Count the rows of the sheet", assignee: { kind: "agent", id: writer.id } } }));
    runId = await liveRunId(request, companyId, writer.id);
    const held = await runCode(request, { token: writer.apiKey.token, runId }, 'print("rows", 12)');
    expect(held.status).toBe("awaiting_approval");

    await page.goto(`/c/${company.slug}/waiting`);
    await page.getByTestId("waiting-card").getByRole("link", { name: "Writer wants to run code in Sandbox" }).click();
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) });
    // The card names the kind of rule, quotes it, and links to it on the team's rules screen.
    // A standard guardrail holds the call, so the card says "A rule", where a rule the person wrote says "Your rule".
    await expect(card.getByTestId("held-rule-words")).toHaveText(`A rule holds every call of a tool that can delete or overwrite data. It says: "${HOLD_TEXT}"`);
    await expect(card.getByRole("link", { name: "See the rule" })).toHaveAttribute("href", new RegExp(`/teams/${team.slug}/settings/rules#rule-${holdRuleId}$`, "u"));
    await expect(card.getByTestId("held-allow")).toContainText("Hindsight OS adds a rule that lets the team run code in Sandbox without asking. You can remove it in the team's rules.");
    await expect(card.getByRole("button", { name: "Approve once" })).toBeVisible();
    await shot(page, "card-held-call");

    // The link opens the team's rules screen at the rule, and the row is marked.
    const cardUrl = page.url();
    await card.getByRole("link", { name: "See the rule" }).click();
    await expect(page.getByTestId("rule").filter({ hasText: HOLD_TEXT })).toHaveAttribute("data-linked", "true");
    await shot(page, "rules-linked-row");
    await page.goto(cardUrl);

    const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
    await card.getByRole("button", { name: "Approve and stop asking for this tool" }).click();
    const answer = await accepted;
    expect(answer.ok()).toBe(true);
    expect(answer.request().postDataJSON()).toEqual({ allowTool: true });

    await page.goto(rulesScreen());
    const row = page.getByTestId("rule").filter({ hasText: "The team may run code in Sandbox without asking." });
    await expect(row.getByText("Hindsight OS lets it run without asking")).toBeVisible();
    await expect(row.getByTestId("allowed-tool")).toContainText("Tool: Sandbox, run_code, on Sandbox");
    await shot(page, "rules-allow-from-card");

    // The next call of the same tool runs, and nothing waits on the person.
    expect((await runCode(request, { token: writer.apiKey.token, runId }, 'print("rows", 13)')).status).toBe("ok");
    await page.goto(`/c/${company.slug}/waiting`);
    await expect(page.getByRole("heading", { name: "Nothing waits on you" })).toBeVisible();

    // The hold row stops asking with the same confirm as the card. It counts what goes ahead, then drops the rule.
    await page.goto(rulesScreen());
    const hold = page.getByTestId("rule").filter({ hasText: HOLD_TEXT });
    await hold.getByRole("button", { name: `Stop asking: ${HOLD_TEXT}` }).click();
    const ask = hold.getByRole("group", { name: "Stop asking for this in Sandbox work? Nothing waits on this rule now." });
    await expect(ask).toBeVisible();
    await shot(page, "rules-stop-confirm");
    await ask.getByRole("button", { name: "Stop asking" }).click();
    await expect(page.getByTestId("rule").filter({ hasText: HOLD_TEXT })).toHaveCount(0);
  });
});
