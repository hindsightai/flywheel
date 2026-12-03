import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PACING_DEFAULTS, slugify, type WaitingQueue } from "@hindsight-os/shared";
import { endEveryRun, liveRunOf } from "./live-run";

// Part E4: a person removes stops as trust grows. The person approves the same kind of act with no change, as many times as the setting says.
// Then the rule offers to ask less. The person takes the offer, and the next act of that kind does not ask.
// The first flow is a held tool call on the in-process stub (`HOS_STUB_MCP=1`). Every tool of a connection is Allow
// by default, so the person sets `run_code` to Ask me first. One yes sets the tool to Allow, so no count comes first.
// The second flow is a hire by an agent.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E trust ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Sandbox team", slug: `sandbox-${stamp}` };
// A standard guardrail that the rules screen lists. 0098 dropped the delete guardrail, so no new team has it.
const HOLD_TEXT = "Ask me before an agent retires another agent.";
const HIRE_TEXT = "Ask me before any agent hires.";

/** The approvals with no change that earn the offer. The new organization and its function keep the default setting. */
const CLEAN_BEFORE_THE_OFFER = PACING_DEFAULTS.cleanApprovalsBeforeOffer;

/**
 * The fake run sleeps, so a tool call finds a run that is still running. It stays under the watchdog's limit of 5 minutes.
 * A slow runner can take longer than one run, so each call asks `liveRunOf` for a run with time left.
 */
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

/**
 * The same screen in the light theme and in the dark theme. The page follows the system theme. It loads again in
 * each theme, so no color is caught in its transition.
 */
async function shotBothThemes(page: Page, what: string, ready = "Approve once") {
  if (!process.env.HOS_E2E_SHOTS) return;
  await shot(page, `${what}-light`);
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.reload();
    await page.getByRole("button", { name: "Decline" }).waitFor();
    await page.getByRole("button", { name: ready }).waitFor();
    if (colorScheme === "dark") await shot(page, `${what}-dark`);
  }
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
    headers: { Authorization: `Bearer ${ctx.token}`, "x-hos-run-id": ctx.runId },
    data: { arguments: { code } },
  });
  if (!res.ok()) throw new Error(`the tool call answered ${res.status()}: ${await res.text()}`);
  return (await res.json()) as { status: string };
}

/** The lead hires an agent with its own key. The answer says whether a request waits. */
async function hire(request: APIRequestContext, token: string, who: string): Promise<{ agent: { id: string; status: string }; request: { id: string } | null }> {
  return json(request.post(`${apiUrl}/api/v1/agents/me/hires`, { headers: { Authorization: `Bearer ${token}` }, data: { role: "engineer", name: who, rationale: "The work needs another pair of hands." } }));
}

/** The pending request to approve, as Waiting on you lists it. Exactly one waits at each step. */
async function onlyRequest(request: APIRequestContext, companyId: string): Promise<{ id: string; taskIdentifier: string }> {
  const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
  const asked = queue.groups.flatMap((group) => group.questions).filter((question) => question.kind === "approve");
  if (asked.length !== 1) throw new Error(`expected 1 request to approve, found ${asked.length}`);
  return asked[0]!;
}

/** The person approves the request with no change, through the API. */
async function approve(request: APIRequestContext, companyId: string, requestId: string) {
  await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/interactions/${requestId}/accept`, { data: {} }));
}

/** The guardrail row of a function that holds this act. A function made by hand starts with the standard guardrails. */
async function guardrailOf(request: APIRequestContext, companyId: string, functionId: string, act: string): Promise<{ id: string; text: string }> {
  const rules = await json<{ items: { id: string; text: string; act: string | null; source: string; businessFunctionId: string | null }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/rules?businessFunctionId=${functionId}`));
  const found = rules.items.find((rule) => rule.businessFunctionId === functionId && rule.source === "guardrail" && rule.act === act);
  if (!found) throw new Error(`the function has no guardrail of the act ${act}`);
  return found;
}

test.describe.serial("trust grows: a person approves the same act until the rule offers to ask less, then takes the offer", () => {
  let companyId = "";
  let functionId = "";
  let connectionId = "";
  let writer: Hired;
  let lead: Hired;
  let wakes = 0;
  // The task wakes the Writer. A later run gets a task of its own.
  const asWriter = async (request: APIRequestContext) => ({
    token: writer.apiKey.token,
    runId: await liveRunOf({ request, apiUrl, companyId, agentId: writer.id, sleepMs: SLEEP_MS, wake: () => json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: (wakes += 1) === 1 ? "Count the rows of the sheet" : `Count the rows of the sheet, part ${wakes}`, assignee: { kind: "agent", id: writer.id } } })) }),
  });

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/trust`, { data: { extraClaims: ["tools:read", "tools:use"] } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer works on a team with one function, so its calls read the rules of that function.
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, agentIds: [writer.id] } }));
    functionId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: "Sandbox work", slug: `sandbox-work-${stamp}` } }))).id;
    // The function starts with the standard guardrails. The server holds the act of its retire guardrail.
    expect((await guardrailOf(request, companyId, functionId, "retire_agent")).text).toBe(HOLD_TEXT);
    // The person's rule that holds every hire by an agent, in every team.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/rules`, { data: { businessFunctionId: null, text: HIRE_TEXT, act: "hire_agent", setting: null, effect: "hold", tool: null } }));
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
    // The lead hires for the organization. Its hires read the hire rule.
    lead = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "ceo", name: "Lead" } }));
  });

  test.afterAll(async ({ request }) => {
    // A wake that waits, such as the answer to a request, starts a new run once a run ends. So every live run ends here.
    if (companyId) await endEveryRun(request, apiUrl, companyId, [writer, lead].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  // The plan of tool permissions: a tool no longer needs the offer of a rule, because one yes sets the tool to Allow.
  test("a held tool call: the person approves it and allows the tool, and the next call runs with no request", async ({ page, request }) => {
    // Every tool of a connection is Allow by default. The person sets the code runner to Ask me first for the team.
    await json(request.put(`${apiUrl}/api/v1/companies/${companyId}/tool-permissions`, { data: { businessFunctionId: functionId, connectionId, toolName: "run_code", permission: "ask" } }));
    expect((await runCode(request, await asWriter(request), 'print("rows", 1)')).status).toBe("awaiting_approval");
    await page.goto(`/c/${company.slug}/waiting`);
    await page.getByRole("complementary",{name:"Needs action"}).getByRole("button", { name: /run code in Sandbox/i }).click();
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) }).last();
    await expect(card.getByRole("button", { name: "Approve once" })).toBeVisible();
    // No offer of a rule shows on the card of a tool call.
    await expect(card.getByTestId("rule-offer")).toHaveCount(0);
    // Part B: the card names the tool's setting, where it comes from, and where to change it.
    const why = card.getByTestId("held-why");
    await expect(why).toContainText('Ask me first is set for "run code" in Sandbox.');
    await expect(why).toContainText("You set this.");
    await expect(why.getByRole("link", { name: "Change it in Tools" })).toHaveAttribute("href", `/c/${company.slug}/teams/${team.slug}/settings/tools`);
    await expect(card.getByTestId("held-allow")).toContainText('Approve and allow this tool: the call runs. "run code" is set to Allow for Sandbox team. You can change it in Tools.');
    await expect(card.getByTestId("form-actions").getByRole("button")).toHaveText(["Decline", "Approve and allow this tool", "Approve once"]);
    await shotBothThemes(page, "card-setting-default", "Approve and allow this tool");

    // A person whose role cannot change Tools gets no allow on the card.
    await page.route("**/api/v1/me", async (route) => {
      const res = await route.fetch();
      const me = (await res.json()) as { memberships: Array<{ companyId: string; role: string }> };
      await route.fulfill({ response: res, json: { ...me, memberships: me.memberships.map((membership) => ({ ...membership, role: "operator" })) } });
    });
    const role = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/v1/me");
    await page.reload();
    await role;
    await expect(card.getByRole("button", { name: "Approve once" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Approve and allow this tool" })).toHaveCount(0);
    await expect(card.getByTestId("held-allow")).toHaveCount(0);
    await shotBothThemes(page, "card-setting-operator");
    await page.unroute("**/api/v1/me");
    await page.reload();

    // One click on the card sets the tool to Allow for the team, and the call runs.
    const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
    await card.getByRole("button", { name: "Approve and allow this tool" }).click();
    const answer = await accepted;
    expect(answer.ok()).toBe(true);
    expect(answer.request().postDataJSON()).toEqual({ allowTool: true });

    // The next call of the same tool runs, and no request waits.
    expect((await runCode(request, await asWriter(request), 'print("rows", 2)')).status).toBe("ok");
    const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
    expect(queue.groups.flatMap((group) => group.questions)).toEqual([]);

    // The rules screen shows no allow rule. The yes set the tool's permission.
    await page.goto(`/c/${company.slug}/teams/${team.slug}/settings/rules`);
    await expect(page.getByTestId("rule").filter({ hasText: HOLD_TEXT })).toBeVisible();
    await expect(page.getByTestId("allowed-tool")).toHaveCount(0);
    await shot(page, "rules-after-allow");

    // The person sets the tool to Ask me first for the team. The next card says that the person set it.
    await json(request.put(`${apiUrl}/api/v1/companies/${companyId}/tool-permissions`, { data: { businessFunctionId: functionId, connectionId, toolName: "run_code", permission: "ask" } }));
    expect((await runCode(request, await asWriter(request), 'print("rows", 3)')).status).toBe("awaiting_approval");
    await page.goto(`/c/${company.slug}/waiting`);
    await page.getByRole("complementary",{name:"Needs action"}).getByRole("button", { name: /run code in Sandbox/i }).click();
    const again = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) }).last();
    await expect(again.getByTestId("held-why")).toContainText("You set this.");
    await expect(again.getByRole("button", { name: "Approve and allow this tool" })).toBeVisible();
    await shotBothThemes(page, "card-setting-person", "Approve and allow this tool");
    await approve(request, companyId, (await onlyRequest(request, companyId)).id);
  });

  test("a held hire: after the default count of clean approvals, the person stops asking on the card of the next hire, and the hire after it starts at once", async ({ page, request }) => {
    // The person approves as many hires as the count, with no change.
    for (let i = 1; i <= CLEAN_BEFORE_THE_OFFER; i += 1) {
      const held = await hire(request, lead.apiKey.token, `Helper ${i}`);
      expect(held.agent.status).toBe("pending_approval");
      await approve(request, companyId, held.request!.id);
    }

    // The next hire waits, and its card shows the offer.
    const heldHire = await hire(request, lead.apiKey.token, `Helper ${CLEAN_BEFORE_THE_OFFER + 1}`);
    expect(heldHire.agent.status).toBe("pending_approval");
    const asked = await onlyRequest(request, companyId);
    await page.goto(`/c/${company.slug}/tasks/${asked.taskIdentifier}`);
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) }).last();
    const offer = card.getByTestId("rule-offer");
    await expect(offer).toContainText(`Approved ${CLEAN_BEFORE_THE_OFFER} in a row with no change.`);
    await shot(page, "card-offer-hire");

    // The same stop confirm as the rules screen. It says this one goes ahead too.
    await offer.getByRole("button", { name: "Stop asking for this" }).click();
    const ask = offer.getByRole("group", { name: "Stop asking for this in every team? This one goes ahead now too." });
    await expect(ask).toBeVisible();
    await shot(page, "card-offer-stop-confirm");
    await ask.getByRole("button", { name: "Stop asking" }).click();
    await expect(page.getByText("From now on, the team does this without asking you.")).toBeVisible();

    // That hire went ahead, and the hire after it starts with no request.
    await expect.poll(async () => (await json<{ status: string }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${heldHire.agent.id}`))).status).toBe("active");
    const nextHire = await hire(request, lead.apiKey.token, `Helper ${CLEAN_BEFORE_THE_OFFER + 2}`);
    expect(nextHire.agent.status).toBe("active");
    expect(nextHire.request).toBeNull();
    const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
    expect(queue.groups.flatMap((group) => group.questions)).toEqual([]);
  });
});

