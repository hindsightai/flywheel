import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Plan Task O1: a team that owns an outcome. The person sets the north star and the pacing in the team's settings.
// The lead proposes a goal, and the person approves it from Waiting on you. The person removes the goal guardrail,
// and the next goal is active at once. The lead schedules work, and the work starts at its time. The team page
// shows the north star, the goals, the hypotheses and the decisions. The function page lists the pages Hindsight
// keeps. The lead calls the agent API with its own key and a live run.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E outcome ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Outcome team", slug: `outcome-${stamp}` };
const fnName = "Outcome work";
const GOAL_RULE = "Ask me before the lead sets or changes a goal.";
const STATEMENT = "More people read the site each week.";
const HYPOTHESIS = { title: "Longer pages keep readers", slug: "longer-pages" };

/** The fake run sleeps, so a call to the agent API finds a run that is still running. It stays under the watchdog's limit of 5 minutes. */
const SLEEP_MS = 240_000;
const DAY_MS = 86_400_000;
const dayIn = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
/** The day as the web app writes it. The browser of the e2e run reads UTC. */
const shownDay = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
const calendarDay = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${day}T00:00:00Z`));

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/** The agent's running run. A call to the agent API needs the id of a run that is `running`. */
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

interface Goal {
  id: string;
  status: string;
  target: number;
  endOn: string;
}

test.describe.serial("a team owns an outcome: north star, goals, schedule, and what the team learned", () => {
  let companyId = "";
  let functionId = "";
  let lead: Hired;
  let writer: Hired;
  let runId = "";
  let hypothesisId = "";
  const goals: Goal[] = [];
  const scheduled: { id: string; title: string; startsAt: string }[] = [];
  const settingsScreen = () => `/c/${company.slug}/teams/${team.slug}/settings/functions`;
  const teamScreen = () => `/c/${company.slug}/teams/${team.slug}`;
  const boardScreen = () => `/c/${company.slug}/teams/${team.slug}/board`;
  const asLead = () => ({ Authorization: `Bearer ${lead.apiKey.token}`, "x-hos-run-id": runId });
  const propose = (body: Record<string, unknown>) =>
    request_.post(`${apiUrl}/api/v1/agents/me/goals`, { headers: asLead(), data: { businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 0, shape: "linear", approach: "Two long pages each week.", reason: "Long pages test the hypothesis.", ...body } });
  // The request context of the first hook. Each test reuses it for the agent's calls.
  let request_: APIRequestContext;

  test.beforeAll(async ({ playwright }) => {
    request_ = await playwright.request.newContext();
    const request = request_;
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    lead = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Editor" } }));
    writer = await json<Hired>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${lead.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer does the scheduled work. It is paused, so a task that starts stays in "To do" for the test to read.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${writer.id}/pause`));
    const made = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/teams`, { data: { ...team, leadAgentId: lead.id, agentIds: [lead.id, writer.id] } }));
    functionId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions`, { data: { teamId: made.id, name: fnName, slug: `outcome-work-${stamp}` } }))).id;
    await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${functionId}`, { data: { status: "running" } }));
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${functionId}/measures`, { data: { key: "readers", name: "Readers", source: "agent", from: "An agent of the team" } }));
    // A task of no function keeps a run of the lead live. It is not work of the team, so the team page does not count it.
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Plan the next weeks", assignee: { kind: "agent", id: lead.id } } }));
    runId = await liveRunId(request, companyId, lead.id);
  });

  test.afterAll(async () => {
    const request = request_;
    if (runId) {
      // A wake that waits, such as the answer to a request, starts a new run once this one ends. A paused agent
      // starts none. A run that starts during the delete makes the delete answer 409.
      for (const agent of [lead, writer]) if (agent) await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/pause`);
      expect.soft([200, 409, 404]).toContain((await request.post(`${apiUrl}/api/v1/companies/${companyId}/runs/${runId}/cancel`)).status());
      // A cancel ends the run a moment later. The organization cannot be deleted while any run is live.
      await expect.poll(async () => (await json<{ items: unknown[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`))).items.length, { timeout: 30_000 }).toBe(0);
    }
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
    await request.dispose();
  });

  test("the person sets the north star and the pacing on the function settings screen", async ({ page }) => {
    await page.goto(settingsScreen());
    const northStar = page.getByTestId(`north-star-settings-${functionId}`);
    await expect(northStar.getByText("The function has no north star.")).toBeVisible();
    await northStar.getByRole("button", { name: "Set", exact: true }).click();
    await northStar.getByRole("textbox", { name: "Statement" }).fill(STATEMENT);
    await northStar.getByRole("combobox", { name: "Measure" }).click();
    await page.getByRole("option", { name: "Readers" }).click();
    await northStar.getByRole("spinbutton", { name: "Done value (optional)" }).fill("500");
    await northStar.getByRole("button", { name: "Save" }).click();
    await expect(northStar.getByText(STATEMENT)).toBeVisible();
    await expect(northStar.getByText("Readers · Done at 500")).toBeVisible();
    const north = await json<{ northStar: { statement: string; measureKey: string; doneValue: number } | null }>(request_.get(`${apiUrl}/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, { headers: asLead() }));
    expect(north.northStar).toMatchObject({ statement: STATEMENT, measureKey: "readers", doneValue: 500 });

    // The pacing panel: the person changes one setting. Save sends it, and the value stays after a reload.
    const pacing = page.getByRole("region", { name: `Pacing of ${fnName}` });
    const planAhead = pacing.getByRole("spinbutton", { name: "Days the team plans ahead" });
    await expect(planAhead).toBeVisible();
    await planAhead.fill("10");
    await pacing.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(`Hindsight OS saved the pacing of ${fnName}.`)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("region", { name: `Pacing of ${fnName}` }).getByRole("spinbutton", { name: "Days the team plans ahead" })).toHaveValue("10");
    const fn = await json<{ pacing: { planAheadDays: number } }>(request_.get(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${functionId}`));
    expect(fn.pacing.planAheadDays).toBe(10);
  });

  test("the lead proposes a goal, and the person approves it from Waiting on you; the card names the rule", async ({ page }) => {
    const hypothesis = await json<{ id: string }>(
      request_.post(`${apiUrl}/api/v1/agents/me/hypotheses`, {
        headers: asLead(),
        data: { businessFunctionId: functionId, slug: HYPOTHESIS.slug, title: HYPOTHESIS.title, statement: "Readers stay on pages that answer the whole question, so longer pages bring more readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: dayIn(28) }, scope: "piece" },
      }),
    );
    hypothesisId = hypothesis.id;
    const held = await propose({ target: 200, startOn: dayIn(0), endOn: dayIn(30) });
    expect(held.status(), await held.text()).toBe(202);
    const first = ((await held.json()) as { goal: Goal }).goal;
    expect(first.status).toBe("proposed");

    await page.goto(`/c/${company.slug}/waiting`);
    await page.getByTestId("waiting-card").getByRole("link", { name: new RegExp(`Set a goal: ${fnName}`, "u") }).click();
    const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Decline" }) });
    await expect(card.getByTestId("held-rule-words")).toHaveText(`A rule holds every new goal and every change to a goal by an agent. It says: "${GOAL_RULE}"`);
    const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await accepted).ok()).toBe(true);

    const list = await json<{ items: Goal[] }>(request_.get(`${apiUrl}/api/v1/agents/me/goals?businessFunctionId=${functionId}`, { headers: asLead() }));
    const approved = list.items.find((goal) => goal.id === first.id);
    expect(approved?.status).toBe("active");
    goals.push(approved!);
  });

  test("the person removes the goal guardrail on the rules screen, and the lead's next goal is active with no request", async ({ page }) => {
    await page.goto(`/c/${company.slug}/teams/${team.slug}/settings/rules`);
    const hold = page.getByTestId("rule").filter({ hasText: GOAL_RULE });
    await hold.getByRole("button", { name: `Stop asking: ${GOAL_RULE}` }).click();
    const ask = hold.getByRole("group", { name: new RegExp(`^Stop asking for this in ${fnName}\\?`, "u") });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Stop asking" }).click();
    await expect(page.getByTestId("rule").filter({ hasText: GOAL_RULE })).toHaveCount(0);

    const res = await propose({ target: 300, startOn: dayIn(0), endOn: dayIn(45), approach: "Three long pages each week." });
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as { held: boolean; goal: Goal };
    expect(body.held).toBe(false);
    expect(body.goal.status).toBe("active");
    goals.push(body.goal);
  });

  test("the lead schedules two items: the board shows them in Scheduled, and the team page says when work starts", async ({ page }) => {
    const starts = [new Date(Date.now() + 2 * DAY_MS).toISOString(), new Date(Date.now() + 9 * DAY_MS).toISOString()];
    const res = await request_.post(`${apiUrl}/api/v1/agents/me/schedule`, {
      headers: asLead(),
      data: { businessFunctionId: functionId, items: starts.map((startsAt, n) => ({ title: `Long page ${n + 1} ${stamp}`, description: "One long page on the topic.", assignee: { kind: "agent", id: writer.id }, startsAt, goalId: goals[0]!.id })) },
    });
    expect(res.status(), await res.text()).toBe(201);
    for (const task of ((await res.json()) as { items: { id: string; title: string; startsAt: string; status: string }[] }).items) {
      expect(task.status).toBe("scheduled");
      scheduled.push(task);
    }
    expect(scheduled).toHaveLength(2);

    await page.goto(boardScreen());
    const column = page.locator('[data-board-column="scheduled"]');
    for (const task of scheduled) await expect(column.getByTestId("board-card").filter({ hasText: task.title })).toBeVisible();

    await page.goto(teamScreen());
    await expect(page.getByTestId("next-work-starts")).toHaveText(`Next work starts ${shownDay(scheduled[0]!.startsAt)}.`);
  });

  test("an item whose start comes moves to To do", async ({ page }) => {
    // The scheduled-starts phase runs every 30 seconds. The lead moves the first item a few seconds ahead, and the phase starts it.
    const moved = await request_.patch(`${apiUrl}/api/v1/agents/me/schedule/${scheduled[0]!.id}`, { headers: asLead(), data: { startsAt: new Date(Date.now() + 3_000).toISOString() } });
    expect(moved.status(), await moved.text()).toBe(200);
    await expect
      .poll(async () => (await json<{ status: string }>(request_.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${scheduled[0]!.id}`))).status, { timeout: 90_000, intervals: [2_000] })
      .toBe("todo");
    await page.goto(boardScreen());
    await expect(page.locator('[data-board-column="todo"]').getByTestId("board-card").filter({ hasText: scheduled[0]!.title })).toBeVisible();
    await expect(page.locator('[data-board-column="scheduled"]').getByTestId("board-card").filter({ hasText: scheduled[1]!.title })).toBeVisible();
    await page.goto(teamScreen());
    await expect(page.getByTestId("next-work-starts")).toHaveText(`Next work starts ${shownDay(scheduled[1]!.startsAt)}.`);
  });

  test("the team page shows the north star, the goal tiles, the hypotheses, and the decisions from results", async ({ page }) => {
    // A second hypothesis, dropped by the lead, is a decision from results.
    const second = await json<{ id: string }>(
      request_.post(`${apiUrl}/api/v1/agents/me/hypotheses`, {
        headers: asLead(),
        data: { businessFunctionId: functionId, title: "Short pages bring readers", statement: "Readers want a quick answer, so short pages bring more readers to the site.", measureKey: "readers", expected: { direction: "up", size: "five percent", showsBy: dayIn(28) }, scope: "piece" },
      }),
    );
    const dropped = await request_.patch(`${apiUrl}/api/v1/agents/me/hypotheses/${second.id}`, { headers: asLead(), data: { status: "dropped", decision: "Long pages come first.", reason: "The team tests one length at a time." } });
    expect(dropped.status(), await dropped.text()).toBe(200);

    await page.goto(teamScreen());
    const outcome = page.getByTestId("team-outcome");
    const tile = outcome.getByTestId("north-star-tile");
    await expect(tile.getByText(STATEMENT)).toBeVisible();
    await expect(tile.getByText("Not read yet")).toBeVisible();
    await expect(tile.getByText("Done at 500. At this rate the team does not reach it.")).toBeVisible();

    const tiles = outcome.getByTestId("goal-tile");
    await expect(tiles).toHaveCount(2);
    for (const goal of goals) {
      // A goal's end is a calendar day, which the web app writes as "18 Dec 2026".
      const one = tiles.filter({ hasText: `Ends ${calendarDay(goal.endOn)}` });
      await expect(one.getByText(`0 of ${goal.target}`)).toBeVisible();
      await expect(one.getByTestId("goal-status")).toHaveText("Too few readings");
      await expect(one.getByText(`Hypothesis: ${HYPOTHESIS.title}`)).toBeVisible();
    }

    const hypotheses = outcome.getByTestId("hypotheses");
    // An active goal tests its hypothesis, so the hypothesis is in "Testing".
    await expect(hypotheses.locator('[data-status="testing"]').getByTestId("hypothesis-row").filter({ hasText: HYPOTHESIS.title })).toBeVisible();
    await expect(hypotheses.locator('[data-status="dropped"]').getByTestId("hypothesis-row").filter({ hasText: "Short pages bring readers" })).toContainText("Long pages come first.");

    const decisions = page.getByTestId("decisions-from-results");
    await expect(decisions.getByRole("heading", { name: "Decisions from results" })).toBeVisible();
    const row = decisions.getByTestId("decision-row").filter({ hasText: "Short pages bring readers" });
    await expect(row).toContainText("Hypothesis");
    await expect(row.getByTestId("decision-effect")).toHaveText("Not settled");
    await expect(decisions.getByTestId("decision-counts")).toHaveText("0 of 1 decisions were followed by a gain in the north star.");
  });

  test("the function page lists the north star page, the hypothesis page and the goal pages under What the team learned", async ({ page }) => {
    await page.goto(`/c/${company.slug}/f/outcome-work-${stamp}`);
    const learned = page.getByTestId("team-learned");
    await expect(learned.getByRole("heading", { name: "What the team learned" })).toBeVisible();
    const names = [
      "What moves readers",
      `Evidence on: ${HYPOTHESIS.title} (${HYPOTHESIS.slug})`,
      ...goals.map((goal) => `How readers to ${goal.target} by ${goal.endOn} is going (${goal.id})`),
    ];
    for (const pageName of names) await expect(learned.getByTestId("learned-model").getByRole("heading", { name: pageName, exact: true })).toBeVisible();
  });
});
