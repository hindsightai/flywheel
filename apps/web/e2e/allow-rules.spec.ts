import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify, type WaitingQueue } from "@hindsightai/shared";
import { openNeedsAction } from "./inbox";
import { endEveryRun, liveRunOf } from "./live-run";

// Task D5, changed by Task A5 of the tool permissions plan: the tool's permission lets a team use a tool without
// asking. The first flow shows that the team's rules screen links to the Tools page for that. The second flow
// approves a held call, sets its tool to Allow, and the next call runs. The connector is the
// in-process stub (`FLYWHEEL_STUB_MCP=1`). Every tool of a connection is Allow by default, so the second flow first sets
// its `run_code` tool to Ask me first for the team. The function starts with the standard guardrails. The retire guardrail is the rule row the
// flows read. 0098 dropped the delete guardrail, so no new team has it.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E allow ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Sandbox team", slug: `sandbox-${stamp}` };
const HOLD_TEXT = "Ask me before an agent retires another agent.";
// A rule for the agents, with no act. The person changes its stage on the rules screen.
const STAGE_RULE = "Write each summary in short sentences.";

/**
 * The fake run sleeps, so a tool call finds a run that is still running. It stays under the watchdog's limit of 5 minutes.
 * A slow runner can take longer than one run, so each call asks `liveRunOf` for a run with time left.
 */
const SLEEP_MS = 240_000;

/** With `FLYWHEEL_E2E_SHOTS` set to a folder, each screen of the flow is saved there at 1280 and 390 pixels wide. */
async function shot(page: Page, what: string) {
  const folder = process.env.FLYWHEEL_E2E_SHOTS;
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

/** The agent calls the code runner with its own key and its run. */
async function runCode(request: APIRequestContext, ctx: { token: string; runId: string }, code: string): Promise<{ status: string }> {
  const res = await request.post(`${apiUrl}/api/v1/agents/me/tools/sandbox__run_code/call`, {
    headers: { Authorization: `Bearer ${ctx.token}`, "x-flywheel-run-id": ctx.runId },
    data: { arguments: { code } },
  });
  if (!res.ok()) throw new Error(`the tool call answered ${res.status()}: ${await res.text()}`);
  return (await res.json()) as { status: string };
}

/** The pending request to approve, as Waiting on you lists it. Exactly one waits at each step. */
async function onlyRequest(request: APIRequestContext, companyId: string): Promise<{ id: string }> {
  const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
  const asked = queue.groups.flatMap((group) => group.questions).filter((question) => question.kind === "approve");
  if (asked.length !== 1) throw new Error(`expected 1 request to approve, found ${asked.length}`);
  return asked[0]!;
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
  let connectionId = "";
  let writer: Hired;
  let wakes = 0;
  // The task wakes the Writer. A later run gets a task of its own.
  const writerRun = (request: APIRequestContext) =>
    liveRunOf({ request, apiUrl, companyId, agentId: writer.id, sleepMs: SLEEP_MS, wake: () => json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: (wakes += 1) === 1 ? "Count the rows of the sheet" : `Count the rows of the sheet, part ${wakes}`, assignee: { kind: "agent", id: writer.id } } })) });
  const rulesScreen = () => `/c/${company.slug}/teams/${team.slug}/settings/rules`;

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/trust`, { data: { extraClaims: ["tools:read", "tools:use"] } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer works on a team with one function, so its calls read the rules of that function.
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, agentIds: [writer.id] } }));
    // The function has 2 stages, so the change form of a rule has a stage to choose.
    const pipeline = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/pipelines`, {
        data: { key: `sandbox-${stamp}`, name: "Sandbox", stages: [{ key: "draft", name: "Draft", position: 0 }, { key: "done", name: "Done", position: 1, isTerminal: true }] },
      }),
    );
    functionId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: "Sandbox work", slug: `sandbox-work-${stamp}`, pipelineId: pipeline.id } }))).id;
    // The function starts with the standard guardrails. The server holds the act of its retire guardrail.
    const hold = await guardrailOf(request, companyId, functionId, "retire_agent");
    expect(hold.text).toBe(HOLD_TEXT);
    // The sandbox: a connection on the stub, its catalog read, turned on, and given to the Writer.
    const application = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-applications`, { data: { key: "sandbox", name: "Sandbox", type: "mcp_http" } }));
    const connection = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections`, { data: { applicationId: application.id, name: "Sandbox", transport: "mcp_http", config: { url: "https://sandbox.example/mcp" } } }),
    );
    connectionId = connection.id;
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog/refresh`, { data: {} }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}`, { data: { enabled: true, status: "active" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { data: { kind: "agent", agentId: writer.id } }));
    // Task A5: a policy can no longer allow one connection. A profile that allows every tool lets the Writer reach the
    // sandbox, and the tool's permission decides each call.
    const profile = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles`, { data: { key: `sandbox-${stamp}`, name: "The sandbox runs", defaultAction: "allow" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles/${profile.id}/bindings`, { data: { targetType: "company", targetId: null } }));
  });

  test.afterAll(async ({ request }) => {
    // A wake that waits, such as the answer to a request, starts a new run once a run ends. So every live run ends here.
    if (companyId) await endEveryRun(request, apiUrl, companyId, [writer].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the team's rules screen offers no rule that allows a tool, and links to the Tools page", async ({ page }) => {
    await page.goto(rulesScreen());
    const block = page.getByTestId("team-rules");
    await expect(block.getByText(HOLD_TEXT)).toBeVisible();
    await block.getByRole("button", { name: "Add rule" }).click();
    const form = page.getByTestId("add-rule");
    // Task A5: the tool's permission lets the team use a tool without asking. A rule cannot, so the form has two choices.
    const choices = form.getByRole("radiogroup", { name: "What the rule does" });
    await expect(choices.getByRole("radio")).toHaveCount(2);
    await expect(form.getByRole("radio", { name: "Let the team do it" })).toHaveCount(0);
    await expect(form.getByTestId("tools-page-link")).toContainText("To let the team use a tool without asking, set the tool to Allow on the Tools page.");
    await shot(page, "rules-form-tools-link");
    await form.getByRole("link", { name: "Open Tools" }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/settings/tools$`, "u"));
  });

  test("the person changes the stage of a rule in its Change form, and the form and the server show the stage", async ({ page, request }) => {
    const created = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/rules`, { data: { businessFunctionId: functionId, text: STAGE_RULE, act: null } }));
    await page.goto(rulesScreen());
    const row = page.getByTestId("rule").filter({ hasText: STAGE_RULE });
    await row.getByRole("button", { name: `Change the rule: ${STAGE_RULE}` }).click();
    // One change form is open, so the block has one Stage field.
    const stage = page.getByTestId("team-rules").getByRole("combobox", { name: "Stage" });
    await expect(stage).toHaveValue("");
    await stage.selectOption({ label: "Draft" });
    const changed = page.waitForResponse((res) => res.url().endsWith(`/rules/${created.id}`) && res.request().method() === "PATCH");
    await page.getByTestId("team-rules").getByRole("button", { name: "Save" }).click();
    expect((await changed).ok()).toBe(true);

    // The change wrote a new row. The list shows it, and its Change form opens with the stage.
    await expect(stage).toHaveCount(0);
    await row.getByRole("button", { name: `Change the rule: ${STAGE_RULE}` }).click();
    await expect(stage).toHaveValue("draft");
    await shot(page, "rules-change-stage");
    const rules = await json<{ items: { text: string; stageKey: string | null }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/rules?businessFunctionId=${functionId}`));
    expect(rules.items.find((rule) => rule.text === STAGE_RULE)?.stageKey).toBe("draft");
  });

  test("the person approves a held call and allows its tool; the rules screen shows no allow rule, and the next call runs", async ({ page, request }) => {
    // Every tool of a connection is Allow by default. The person sets the code runner to Ask me first for the team.
    await json(request.put(`${apiUrl}/api/v1/companies/${companyId}/tool-permissions`, { data: { businessFunctionId: functionId, connectionId, toolName: "run_code", permission: "ask" } }));
    const held = await runCode(request, { token: writer.apiKey.token, runId: await writerRun(request) }, 'print("rows", 12)');
    expect(held.status).toBe("awaiting_approval");
    // The answer goes through the route the card uses. The flow of trust-grows.spec.ts clicks the card.
    const asked = await onlyRequest(request, companyId);
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, { data: { allowTool: true } }));

    // The yes set the tool to Allow. It wrote no rule, so the rules screen lists none that allows a tool.
    await page.goto(rulesScreen());
    const block = page.getByTestId("team-rules");
    await expect(block.getByText(HOLD_TEXT)).toBeVisible();
    await expect(block.getByTestId("allowed-tool")).toHaveCount(0);
    await shot(page, "rules-after-allow");

    // The next call of the same tool runs, and nothing waits on the person.
    expect((await runCode(request, { token: writer.apiKey.token, runId: await writerRun(request) }, 'print("rows", 13)')).status).toBe("ok");
    const remaining = await openNeedsAction(page, company.slug);
    await expect(remaining.getByText("Your teams have everything they need.", { exact: true })).toBeVisible();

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
