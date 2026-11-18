import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PACING_DEFAULTS, slugify, type WaitingQueue } from "@hindsight-os/shared";

// Part E4: a person removes stops as trust grows. The person approves the same kind of act with no change, as many times as the setting says.
// Then the rule offers to ask less. The person takes the offer, and the next act of that kind does not ask.
// The first flow is a held tool call on the in-process stub (`HOS_STUB_MCP=1`). Its `run_code` tool reads as
// destructive, so the delete rule holds every call of it. The function starts with the standard guardrails, so
// guardrail 3 is that delete rule. The tool setting allows the sandbox, so guardrail 6 does not hold the first call. The second flow is a hire by an agent.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E trust ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Sandbox team", slug: `sandbox-${stamp}` };
const HOLD_TEXT = "Ask me before you delete or overwrite anything outside Hindsight OS.";
const HIRE_TEXT = "Ask me before any agent hires.";

/** The approvals with no change that earn the offer. The new organization and its function keep the default setting. */
const CLEAN_BEFORE_THE_OFFER = PACING_DEFAULTS.cleanApprovalsBeforeOffer;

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
  let writer: Hired;
  let lead: Hired;
  let runId = "";

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/trust`, { data: { extraClaims: ["tools:read", "tools:use"] } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer works on a team with one function, so its calls read the rules of that function.
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, agentIds: [writer.id] } }));
    const functionId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: "Sandbox work", slug: `sandbox-work-${stamp}` } }))).id;
    // The function starts with the standard guardrails. Guardrail 3 holds every call of a tool that can delete or overwrite data.
    expect((await guardrailOf(request, companyId, functionId, "delete_outside")).text).toBe(HOLD_TEXT);
    // The person's rule that holds every hire by an agent, in every team.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/rules`, { data: { businessFunctionId: null, text: HIRE_TEXT, act: "hire_agent", setting: null, effect: "hold", tool: null } }));
    // The sandbox: a connection on the stub, its catalog read, turned on, and given to the Writer.
    const application = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-applications`, { data: { key: "sandbox", name: "Sandbox", type: "mcp_http" } }));
    const connection = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections`, { data: { applicationId: application.id, name: "Sandbox", transport: "mcp_http", config: { url: "https://sandbox.example/mcp" } } }),
    );
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog/refresh`, { data: {} }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}`, { data: { enabled: true, status: "active" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { data: { kind: "agent", agentId: writer.id } }));
    // A tool setting lets the sandbox's calls run. Only the delete rule asks.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-policies`, { data: { name: "The sandbox runs", policyType: "allow", selector: { connectionId: connection.id } } }));
    // The lead hires for the organization. Its hires read the hire rule.
    lead = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "ceo", name: "Lead" } }));
  });

  test.afterAll(async ({ request }) => {
    if (runId) {
      // A wake that waits, such as the answer to a request, starts a new run once this one ends. A paused agent
      // starts none. A run that starts during the delete makes the delete answer 409.
      for (const agent of [writer, lead]) if (agent) await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/pause`);
      expect.soft([200, 409, 404]).toContain((await request.post(`${apiUrl}/api/v1/companies/${companyId}/runs/${runId}/cancel`)).status());
      // A cancel ends the run a moment later. The organization cannot be deleted while any run is live.
      await expect.poll(async () => (await json<{ items: unknown[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`))).items.length, { timeout: 30_000 }).toBe(0);
    }
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("a held tool call: after the default count of clean approvals, the person allows the tool from Waiting on you, and the next call runs", async ({ page, request }) => {
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Count the rows of the sheet", assignee: { kind: "agent", id: writer.id } } }));
    runId = await liveRunId(request, companyId, writer.id);
    const ctx = { token: writer.apiKey.token, runId };

    // The person approves one call fewer than the count, with no change.
    for (let i = 1; i < CLEAN_BEFORE_THE_OFFER; i += 1) {
      expect((await runCode(request, ctx, `print("rows", ${i})`)).status).toBe("awaiting_approval");
      await approve(request, companyId, (await onlyRequest(request, companyId)).id);
    }

    // The last call of the count: the card counts nothing yet, and the person approves it once.
    expect((await runCode(request, ctx, `print("rows", ${CLEAN_BEFORE_THE_OFFER})`)).status).toBe("awaiting_approval");
    await page.goto(`/c/${company.slug}/waiting`);
    await page.getByTestId("waiting-card").getByRole("link", { name: "Writer wants to run code in Sandbox" }).click();
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) });
    await expect(card.getByTestId("rule-offer")).toHaveCount(0);
    await card.getByRole("button", { name: "Approve once" }).click();
    await expect(card).toHaveCount(0);

    // Waiting on you now holds the offer, with the count it rests on.
    await page.goto(`/c/${company.slug}/waiting`);
    const offer = page.getByTestId("waiting-offer").filter({ hasText: HOLD_TEXT });
    await expect(offer.getByTestId("rule-offer")).toContainText(`Approved ${CLEAN_BEFORE_THE_OFFER} in a row with no change.`);
    await expect(offer.getByRole("button", { name: "Stop asking for this" })).toBeVisible();
    await shot(page, "waiting-offer-tool");

    // The person allows the tool. The offer says the rule it adds before it adds it.
    await offer.getByRole("button", { name: "Allow this tool" }).click();
    const ask = offer.getByRole("group", { name: /^Add this rule\? ".+" Calls of this tool no longer wait for your approval\.$/u });
    await expect(ask).toBeVisible();
    await shot(page, "waiting-offer-allow-confirm");
    const created = page.waitForResponse((res) => res.url().endsWith(`/companies/${companyId}/rules`) && res.request().method() === "POST");
    await ask.getByRole("button", { name: "Add the rule" }).click();
    expect((await created).status()).toBe(201);
    // The allow is taken. The hold still offers to stop asking.
    await expect(offer.getByRole("button", { name: "Allow this tool" })).toHaveCount(0);
    await expect(offer.getByRole("button", { name: "Stop asking for this" })).toBeVisible();

    // The next call of the same tool runs, and no request waits.
    expect((await runCode(request, ctx, `print("rows", ${CLEAN_BEFORE_THE_OFFER + 1})`)).status).toBe("ok");
    const queue = await json<WaitingQueue>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
    expect(queue.groups.flatMap((group) => group.questions)).toEqual([]);

    // The rules screen shows the allow rule, and the hold row counts the approvals.
    await page.goto(`/c/${company.slug}/teams/${team.slug}/settings/rules`);
    await expect(page.getByTestId("rule").filter({ hasText: HOLD_TEXT }).getByTestId("rule-clean-count")).toHaveText(`Approved ${CLEAN_BEFORE_THE_OFFER} in a row with no change.`);
    await expect(page.getByTestId("rule").filter({ hasText: "Hindsight OS lets it run without asking" })).toHaveCount(1);
    await shot(page, "rules-after-allow");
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
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) });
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

