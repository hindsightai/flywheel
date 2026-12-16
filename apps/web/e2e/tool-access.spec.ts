import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { openNeedsAction } from "./inbox";
import { endEveryRun, liveRunOf } from "./live-run";

// Roadmap P5a as one flow, from the operator's chair and the agent's: store a credential, connect a tool and
// refresh what it can reach, give one agent access and write the two rules, then let the agent read (it just
// works) and write (it stops and the operator reads the call itself). A rule that asks keeps asking after a yes.
// Every tool is Allow by default, so the operator sets the code runner to Ask me first, and a code call asks. A yes
// that says do not ask again sets that tool to
// Allow for the agent's team, and the next code call runs. The flow ends where a reviewed agent finds the fence. The second test is the other
// direction: an agent asks for a credential it has not got, and the operator answers once.
//
// The connector is the in-process stub (`FLYWHEEL_STUB_MCP=1`, wired in `apps/server/src/mcp/stub-connector.ts`), so
// the catalog is the same two tools on every run and nothing on the machine or the network is reached.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E tools ${stamp}`;
const company = { name, slug: slugify(name) };

/**
 * A fake run that neither sleeps nor fails is over in milliseconds, and `POST …/tools/{name}/call` needs a run
 * that is still `running` (the principal resolver checks the status, not just the header). The sleep is the
 * harness's own config, exactly as `runtime.spec.ts` uses it, and it is long enough to cover the three calls and
 * the approval between them — and far short of the watchdog's five-minute suspicion threshold. A slow runner can
 * take longer than one run, so each call asks `liveRunOf` for a run with time left.
 */
const SLEEP_MS = 120_000;

interface Hired {
  id: string;
  name: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/** Call a tool as the agent would: its own key, the run it is bound to, and the arguments it chose. */
async function runAgentTool(
  request: APIRequestContext,
  ctx: { token: string; runId: string },
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ status: string; message: string; result: unknown }> {
  const res = await request.post(`${apiUrl}/api/v1/agents/me/tools/${toolName}/call`, {
    headers: { Authorization: `Bearer ${ctx.token}`, "x-flywheel-run-id": ctx.runId },
    data: { arguments: args },
  });
  if (!res.ok()) throw new Error(`the tool call answered ${res.status()}: ${await res.text()}`);
  return (await res.json()) as { status: string; message: string; result: unknown };
}

/** Move an agent to a preset, granting the two tool claims so the fence is what decides and not the claim check. */
async function setTrust(request: APIRequestContext, companyId: string, agentId: string, preset: "standard" | "low_trust_review") {
  const body =
    preset === "low_trust_review"
      ? { preset, extraClaims: ["tools:read", "tools:use"], boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } }
      : { preset };
  const res = await request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${agentId}/trust`, { data: body });
  expect(res.status()).toBe(200);
}

test.describe.serial("P5a flow: secrets, a connected tool, the rules, and what an agent may do with them", () => {
  let companyId = "";
  let cto: Hired;
  let intern: Hired;
  let connectionId = "";
  let wakes = 0;
  // A task wakes the CTO. `POST …/tools/{name}/call` needs the key and the id of a running run. A later run gets a
  // task of its own.
  const asCto = async (request: APIRequestContext) => ({
    token: cto.apiKey.token,
    runId: await liveRunOf({ request, apiUrl, companyId, agentId: cto.id, sleepMs: SLEEP_MS, wake: () => json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: (wakes += 1) === 1 ? "Write the Q4 plan" : `Write the Q4 plan, part ${wakes}`, assignee: { kind: "agent", id: cto.id } } })) }),
  });

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } }))).id;
    cto = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "CTO" } }));
    intern = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Intern" } }));
    // `PRESET_CLAIMS.standard` carries `tools:read` and `tools:use`; `tools:request` and `secrets:metadata:read`
    // are granted per agent by design, so without this patch the second test's agent door answers 403.
    await json(
      request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${cto.id}/trust`, {
        data: { extraClaims: ["tools:read", "tools:use", "tools:request", "secrets:metadata:read"] },
      }),
    );
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${cto.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The CTO works on a team with one function. A tool's Allow is set for a team, so a call of no known team
    // gets no Allow row.
    const team = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { name: "Planning team", slug: `planning-${stamp}`, agentIds: [cto.id] } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: team.id, name: "Planning", slug: `planning-work-${stamp}` } }));
  });

  test.afterAll(async ({ request }) => {
    // The sleeping run would otherwise hold the company open; both cleanups are soft so neither masks a failure.
    // A wake that waits, such as the answer to a request, starts a new run once a run ends. So every live run ends here.
    if (companyId) await endEveryRun(request, apiUrl, companyId, [cto, intern].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("a credential, a connection, a rule, an approval, and a call", async ({ page, request }) => {
    await test.step("the operator stores a credential, and the page never shows it again", async () => {
      await page.goto(`/c/${company.slug}/secrets`);
      await page.getByRole("button", { name: "Add a secret" }).click();
      await page.getByLabel("Key").fill("NOTION_TOKEN");
      await page.getByLabel("Value").fill("notion-secret-value");
      await page.getByRole("button", { name: "Save" }).click();
      // The dialog has to be gone before the list is read: its key hint names NOTION_TOKEN too, so an assertion
      // that passed with the dialog still open would be passing on the placeholder.
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("NOTION_TOKEN", { exact: true })).toBeVisible();
      await expect(page.getByText("notion-secret-value")).toHaveCount(0);
    });

    await test.step("they connect a tool and refresh what it can reach", async () => {
      // The Connectors page connects a tool through the catalog or an aggregator. It has no form for a bare MCP
      // address any more, so the connection is made over the API, as a draft, and the page takes it from there.
      const application = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-applications`, { data: { key: "notion", name: "Notion", type: "mcp_http" } }));
      const connection = await json<{ id: string }>(
        request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-connections`, {
          data: { applicationId: application.id, name: "Notion", transport: "mcp_http", config: { url: "https://notion.example/mcp" }, credentialKeys: ["NOTION_TOKEN"] },
        }),
      );
      connectionId = connection.id;
      await page.goto(`/c/${company.slug}/connectors/${connectionId}`);

      await page.getByRole("button", { name: "Refresh tools" }).click();
      // A read tool, a write tool and a code runner, from the same catalog, so every badge comes from the same refresh.
      await expect(page.getByText("3 added, 0 changed, 0 gone.")).toBeVisible();
      // The table names each tool as its server does. The agent calls it as notion__<name>.
      await expect(page.getByText("search_pages", { exact: true })).toBeVisible();
      await expect(page.getByText("create_page", { exact: true })).toBeVisible();

      // A connection is created as a draft and disabled on purpose: nothing may call it before its catalog has
      // been read and the operator has looked at it. Turning it on is the last step of connecting one.
      // `click`, not `check`: the switch is controlled by the server's answer, so its state arrives one round trip
      // after the click and `check`'s immediate re-read would call that a failure.
      await page.getByRole("switch", { name: "On" }).click();
      await expect(page.getByText("Notion is on. The agents you have given access can use it.")).toBeVisible();
      await expect(page.getByRole("switch", { name: "On" })).toBeChecked();
    });

    await test.step("they give one agent access, and ask to be asked before anything writes", async () => {
      await page.getByRole("link", { name: "Available to", exact: true }).click();
      await page.locator("summary").filter({ hasText: "Explicit grants" }).click();
      await page.getByRole("combobox", { name: "Give an agent access" }).click();
      await page.getByRole("option", { name: "CTO" }).click();
      await expect(page.getByText("CTO only")).toBeVisible();

      await page.goto(`/c/${company.slug}/tools`);
      // An allow must name an agent: an allow by effect alone changes no permission.
      await addRule(page, "Reads are fine", "Allow", "reads", "CTO");
      await addRule(page, "Ask before writes", "Ask me first", "writes");
      await expect(page.getByText("Lets CTO use anything that reads")).toBeVisible();
      await expect(page.getByText("Asks you first for anything that writes")).toBeVisible();
    });

    await test.step("a task starts the agent's run, which is what a tool call is audited against", async () => {
      await asCto(request);
    });

    await test.step("the agent reads, and it just works: no approval, one audit row", async () => {
      const read = await runAgentTool(request, await asCto(request), "notion__search_pages", { q: "roadmap" });
      expect(read.status).toBe("ok");
      await page.goto(`/c/${company.slug}/connectors/${connectionId}`);
      await page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Activity" }).click();
      await expect(page.getByText("Allowed")).toBeVisible();
    });

    await test.step("the agent writes, and it stops; the request on its own task shows the call itself", async () => {
      const write = await runAgentTool(request, await asCto(request), "notion__create_page", { title: "Q4 plan" });
      expect(write.status).toBe("awaiting_approval");

      // Task 3.16: the held call waits on a task of its own, "Approve <tool> for <team>", with an approve request.
      const list = await openNeedsAction(page, company.slug);
      // WORKPR-46: the row names who wants what, in words, and links to the call itself.
      const row = list.getByRole("button", { name: /create page in Notion/i });
      await row.click();
      const card = page.getByRole("article", { name: "Inbox message" });
      // Allowed enhancement 2: the thing itself, on the card, with nothing to navigate to before deciding.
      await expect(card.getByText("Q4 plan", { exact: true })).toBeVisible();
      // The call is sealed, so the person approves it or declines it. Nobody can change it.
      await expect(card.getByRole("button", { name: "Decline" })).toBeVisible();
      const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
      // A tool setting asks about this call, so a yes runs it once. Only the setting stops the asking.
      await card.getByRole("button", { name: "Approve once", exact: true }).click();
      expect((await accepted).ok()).toBe(true);
      const remaining = await openNeedsAction(page, company.slug);
      await expect(remaining.getByText("Your teams have everything they need.", { exact: true })).toBeVisible();
    });

    /** The one request that waits on the person. */
    const onlyHeld = async () => {
      const waiting = await json<{ groups: { questions: { id: string; verb: string; taskTitle: string }[] }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
      const held = waiting.groups.flatMap((group) => group.questions).filter((question) => question.verb === "approve");
      expect(held).toHaveLength(1);
      return held[0]!;
    };

    await test.step("the same write again waits, because the rule that asks before writes still asks after a yes", async () => {
      const again = await runAgentTool(request, await asCto(request), "notion__create_page", { title: "Q1 plan" });
      expect(again.status).toBe("awaiting_approval");
      // The tool's Allow does not pass a rule that asks. So a yes that says do not ask again writes the Allow, and
      // the next write still waits on the rule.
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/interactions/${(await onlyHeld()).id}/accept`, { data: { rememberForThisTool: true } }));
      expect((await runAgentTool(request, await asCto(request), "notion__create_page", { title: "Q2 plan" })).status).toBe("awaiting_approval");
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/interactions/${(await onlyHeld()).id}/accept`, { data: {} }));
    });

    await test.step("a code call set to Ask me first waits, and a yes that says do not ask again lets the next one through", async () => {
      // No rule names the code runner. A profile that allows every tool lets the CTO reach it, as allow-rules.spec.ts
      // does. Every tool is Allow by default, so the operator sets the code runner to Ask me first for every team.
      const profile = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles`, { data: { key: `every-tool-${stamp}`, name: "Every tool", defaultAction: "allow" } }));
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tool-profiles/${profile.id}/bindings`, { data: { targetType: "company", targetId: null } }));
      await json(request.put(`${apiUrl}/api/v1/companies/${companyId}/tool-permissions`, { data: { businessFunctionId: null, connectionId, toolName: "run_code", permission: "ask" } }));
      const code = await runAgentTool(request, await asCto(request), "notion__run_code", { code: 'print("rows", 1)' });
      expect(code.status).toBe("awaiting_approval");
      // The request card has no "do not ask again" choice. The API takes it, so the yes goes through the API.
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/interactions/${(await onlyHeld()).id}/accept`, { data: { rememberForThisTool: true } }));

      // The yes set the code runner to Allow for the CTO's team. The next code call runs, and nothing waits.
      const next = await runAgentTool(request, await asCto(request), "notion__run_code", { code: 'print("rows", 2)' });
      expect(next.status).toBe("ok");
      const remaining = await openNeedsAction(page, company.slug);
      await expect(remaining.getByText("Your teams have everything they need.", { exact: true })).toBeVisible();
    });

    await test.step("an agent under review reaches none of it, and the page says so in a sentence", async () => {
      await setTrust(request, companyId, intern.id, "low_trust_review");
      // Tools is a section of the agent page, with its own address.
      await page.goto(`/c/${company.slug}/agents/${intern.id}/tools`);
      await expect(page.getByText("While this agent's work is being reviewed, it cannot use connected tools.")).toBeVisible();
    });
  });

  test("an agent asks for a credential it has not got, and the operator answers once", async ({ page, request }) => {
    // The agent door, not the MCP tool name: `flywheel_request_credential` is what a harness sees, and it posts here.
    // No run header: raising a proposal is a governance call, and the claim is the whole fence.
    const raised = await request.post(`${apiUrl}/api/v1/agents/me/secret-proposals`, {
      headers: { Authorization: `Bearer ${cto.apiKey.token}` },
      data: { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs it." },
    });
    expect(raised.status()).toBe(201);

    // A credential request is not a request on a task, so Waiting on you does not list it. No screen answers it
    // since the inbox went. The operator's API answers it, and the vault shows the key without its value.
    const proposal = (await raised.json()) as { id: string };
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/secret-proposals/${proposal.id}/approve`, { data: { value: "fig-live" } }));

    await page.goto(`/c/${company.slug}/secrets`);
    await expect(page.getByText("FIGMA_TOKEN")).toBeVisible();
    await expect(page.getByText("fig-live")).toHaveCount(0);
  });
});

/** One limit, written the way the person writes it: what it does, and what it matches. A new limit goes last. */
async function addRule(page: Page, ruleName: string, does: string, effect: string, agent?: string) {
  await page.getByRole("button", { name: "Add a limit" }).click();
  await page.getByLabel("Name").fill(ruleName);
  await page.getByRole("combobox", { name: "What it does" }).click();
  await page.getByRole("option", { name: does, exact: true }).click();
  if (agent) {
    await page.getByRole("combobox", { name: "Agent" }).click();
    await page.getByRole("option", { name: agent, exact: true }).click();
  }
  await page.getByRole("combobox", { name: "Effect" }).click();
  await page.getByRole("option", { name: effect, exact: true }).click();
  await page.getByRole("button", { name: "Add the limit" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
