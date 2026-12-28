import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { openNeedsAction } from "./inbox";
import { endEveryRun, liveRunOf } from "./live-run";

// Plan Task O1: a team that owns an outcome. The person sets the north star and the pacing in the team's settings.
// The lead proposes a goal, and the person approves it from Needs action. The person removes the goal guardrail,
// and the next goal is active at once. The lead schedules work, and the work starts at its time. The team page
// shows the north star, the goals, the hypotheses and the decisions. The lead calls the agent API with its own key
// and a live run.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E outcome ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Outcome team", slug: `outcome-${stamp}` };
const fnName = "Outcome work";
const GOAL_RULE = "Ask me before the lead sets or changes a goal.";
const STATEMENT = "More people read the site each week.";
const BODY = "For people who compare tools before they buy.";
const HYPOTHESIS = { title: "Longer pages keep readers", slug: "longer-pages" };

/**
 * The fake run sleeps, so a call to the agent API finds a run that is still running. It stays under the watchdog's
 * limit of 5 minutes. The tests together take longer than one run on a slow runner, so each agent call asks
 * `liveRunOf` for a run with time left.
 */
const SLEEP_MS = 240_000;
const DAY_MS = 86_400_000;
const dayIn = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
/** The day as the web app writes it. The browser of the e2e run reads UTC. */
const shownStart = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso));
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

interface Goal {
  id: string;
  status: string;
  target: number;
  endOn: string;
}

test.describe.serial("a team owns an outcome: north star, goals, schedule and decisions", () => {
  let companyId = "";
  let functionId = "";
  let lead: Hired;
  let writer: Hired;
  let wakes = 0;
  let hypothesisId = "";
  const goals: Goal[] = [];
  const scheduled: { id: string; title: string; startsAt: string }[] = [];
  const settingsScreen = () => `/c/${company.slug}/teams/${team.slug}/settings/functions`;
  const teamScreen = () => `/c/${company.slug}/teams/${team.slug}`;
  const boardScreen = () => `/c/${company.slug}/teams/${team.slug}/board`;
  // A task assigned to the lead keeps a run of the lead live. It takes the lead's function, so it is work of the team
  // while it is open: a test that reads the team page as a quiet team closes these first (closeWakes).
  const wakeTaskIds: string[] = [];
  const wakeLead = async () => {
    const task = await json<{ id: string }>(request_.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: `Plan the next weeks ${(wakes += 1)}`, assignee: { kind: "agent", id: lead.id } } }));
    wakeTaskIds.push(task.id);
    return task;
  };
  const closeWakes = async () => {
    // A finished task revokes its claim before the fake process exits. Drain it before reusing the lead.
    await endEveryRun(request_, apiUrl, companyId, [lead.id]);
    for (const id of wakeTaskIds.splice(0)) await json(request_.patch(`${apiUrl}/api/v1/companies/${companyId}/tasks/${id}`, { data: { status: "done" } }));
    await json(request_.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${lead.id}/resume`));
  };
  const asLead = async () => ({ Authorization: `Bearer ${lead.apiKey.token}`, "x-flywheel-run-id": await liveRunOf({ request: request_, apiUrl, companyId, agentId: lead.id, sleepMs: SLEEP_MS, wake: wakeLead }) });
  const propose = async (body: Record<string, unknown>) =>
    request_.post(`${apiUrl}/api/v1/agents/me/goals`, { headers: await asLead(), data: { businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 0, shape: "linear", approach: "Two long pages each week.", reason: "Long pages test the hypothesis.", ...body } });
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
    await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${functionId}/measures`, { data: { key: "sign-ups", name: "Sign-ups", source: "agent", from: "An agent of the team" } }));
    // The first call wakes the lead and waits for its run.
    await asLead();
  });

  test.afterAll(async () => {
    const request = request_;
    // A wake that waits, such as the answer to a request, starts a new run once a run ends. So every live run ends here.
    if (companyId) await endEveryRun(request, apiUrl, companyId, [lead, writer].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
    await request.dispose();
  });

  test("the person sets the north star and the pacing on the function settings screen", async ({ page }) => {
    await page.goto(settingsScreen());
    const northStar = page.getByTestId(`north-star-settings-${functionId}`);
    await expect(northStar.getByText("No north star yet. The lead proposes one for you to approve, or you can set it here.")).toBeVisible();
    await northStar.getByRole("button", { name: "Set", exact: true }).click();
    await northStar.getByRole("textbox", { name: "Statement" }).fill(STATEMENT);
    await northStar.getByRole("textbox", { name: "The full picture" }).fill(BODY);
    await northStar.getByRole("combobox", { name: "Main measure" }).click();
    await page.getByRole("option", { name: "Readers" }).click();
    await northStar.getByRole("checkbox", { name: "Sign-ups" }).click();
    await northStar.getByRole("button", { name: "Save" }).click();
    await expect(northStar.getByText(STATEMENT)).toBeVisible();
    await expect(northStar.getByText(BODY)).toBeVisible();
    // Each measure in order, with its value and its trend.
    await expect(northStar.getByTestId("north-star-measure")).toHaveCount(2);
    await expect(northStar.getByTestId("north-star-measure").nth(0)).toContainText("Readers");
    await expect(northStar.getByTestId("north-star-measure").nth(1)).toContainText("Sign-ups");
    const north = await json<{ northStar: { statement: string; body: string | null; measureKeys: string[]; confirmedByUserId: string | null } | null }>(request_.get(`${apiUrl}/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, { headers: await asLead() }));
    expect(north.northStar).toMatchObject({ statement: STATEMENT, body: BODY, measureKeys: ["readers", "sign-ups"] });
    // The person who saved the form is who confirmed the north star.
    expect(north.northStar!.confirmedByUserId).not.toBeNull();

    // The pacing panel: the person changes one setting. Save sends it, and the value stays after a reload.
    const pacing = page.getByRole("region", { name: `Pacing of ${fnName}` });
    const planAhead = pacing.getByRole("spinbutton", { name: "Days the team plans ahead" });
    await expect(planAhead).toBeVisible();
    await planAhead.fill("10");
    // The lead reviews the strategy 2 times a week. The boss sets another number here.
    const reviews = pacing.getByRole("spinbutton", { name: "Times a week the lead reviews the strategy" });
    await expect(reviews).toHaveValue("2");
    await reviews.fill("3");
    await pacing.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(`Flywheel saved the pacing of ${fnName}.`)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("region", { name: `Pacing of ${fnName}` }).getByRole("spinbutton", { name: "Days the team plans ahead" })).toHaveValue("10");
    await expect(page.getByRole("region", { name: `Pacing of ${fnName}` }).getByRole("spinbutton", { name: "Times a week the lead reviews the strategy" })).toHaveValue("3");
    const fn = await json<{ pacing: { planAheadDays: number; reviewsPerWeek: number } }>(request_.get(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${functionId}`));
    expect(fn.pacing).toMatchObject({ planAheadDays: 10, reviewsPerWeek: 3 });
  });

  test("the lead proposes a goal, and the person approves it from Needs action; the card names the rule", async ({ page }) => {
    const hypothesis = await json<{ id: string }>(
      request_.post(`${apiUrl}/api/v1/agents/me/hypotheses`, {
        headers: await asLead(),
        data: { businessFunctionId: functionId, slug: HYPOTHESIS.slug, title: HYPOTHESIS.title, statement: "Readers stay on pages that answer the whole question, so longer pages bring more readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: dayIn(28) }, scope: "piece" },
      }),
    );
    hypothesisId = hypothesis.id;
    const held = await propose({ target: 200, startOn: dayIn(0), endOn: dayIn(30) });
    expect(held.status(), await held.text()).toBe(202);
    const first = ((await held.json()) as { goal: Goal }).goal;
    expect(first.status).toBe("proposed");

    const inbox = await openNeedsAction(page, company.slug);
    await inbox.getByRole("button", { name: new RegExp(`Readers · 200 by ${first.endOn}`, "u") }).click();
    const card = page.getByRole("article", { name: "Inbox message" });
    await expect(card.getByRole("link", { name: "See the rule" })).toHaveAttribute("href", /rules/);
    const accepted = page.waitForResponse((res) => res.url().endsWith("/act") && res.request().method() === "POST");
    await card.getByRole("button", { name: "Approve target", exact: true }).click();
    expect((await accepted).ok()).toBe(true);

    const list = await json<{ items: Goal[] }>(request_.get(`${apiUrl}/api/v1/agents/me/goals?businessFunctionId=${functionId}`, { headers: await asLead() }));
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
      headers: await asLead(),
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

    // The line shows only while nothing is in progress, and the lead's wake tasks are in progress.
    await closeWakes();
    await page.goto(teamScreen());
    await expect(page.getByTestId("next-work-starts")).toHaveText(`Next work starts ${shownStart(scheduled[0]!.startsAt)}.`);
  });

  test("an item whose start comes moves to To do", async ({ page }) => {
    // The scheduled-starts phase runs every 30 seconds. The lead moves the first item a few seconds ahead, and the phase starts it.
    const moved = await request_.patch(`${apiUrl}/api/v1/agents/me/schedule/${scheduled[0]!.id}`, { headers: await asLead(), data: { startsAt: new Date(Date.now() + 3_000).toISOString() } });
    expect(moved.status(), await moved.text()).toBe(200);
    await expect
      .poll(async () => (await json<{ status: string }>(request_.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${scheduled[0]!.id}`))).status, { timeout: 90_000, intervals: [2_000] })
      .toBe("todo");
    await page.goto(boardScreen());
    await expect(page.locator('[data-board-column="todo"]').getByTestId("board-card").filter({ hasText: scheduled[0]!.title })).toBeVisible();
    await expect(page.locator('[data-board-column="scheduled"]').getByTestId("board-card").filter({ hasText: scheduled[1]!.title })).toBeVisible();
    await closeWakes();
    await page.goto(teamScreen());
    await expect(page.getByTestId("next-work-starts")).toHaveText(`Next work starts ${shownStart(scheduled[1]!.startsAt)}.`);
    await expect(page.getByRole("link", { name: scheduled[1]!.title, exact: true }).first()).toBeVisible();
  });

  test("the team page shows the north star, the goal tiles, the hypotheses, and the decisions from results", async ({ page }) => {
    // Its scheduled date made the first assignment available. Starting that work opens the ongoing dashboard.
    await json(request_.patch(`${apiUrl}/api/v1/companies/${companyId}/tasks/${scheduled[0]!.id}`, { data: {status:"in_progress"} }));
    // A second hypothesis, dropped by the lead, is a decision from results.
    const second = await json<{ id: string }>(
      request_.post(`${apiUrl}/api/v1/agents/me/hypotheses`, {
        headers: await asLead(),
        data: { businessFunctionId: functionId, title: "Short pages bring readers", statement: "Readers want a quick answer, so short pages bring more readers to the site.", measureKey: "readers", expected: { direction: "up", size: "five percent", showsBy: dayIn(28) }, scope: "piece" },
      }),
    );
    const dropped = await request_.patch(`${apiUrl}/api/v1/agents/me/hypotheses/${second.id}`, { headers: await asLead(), data: { status: "dropped", decision: "Long pages come first.", reason: "The team tests one length at a time." } });
    expect(dropped.status(), await dropped.text()).toBe(200);

    await page.goto(teamScreen());
    await page.getByText("Goals, experiments and decisions", { exact: true }).click();
    const outcome = page.getByTestId("team-outcome");
    const tile = outcome.getByTestId("north-star-tile");
    await expect(tile.getByText(STATEMENT)).toBeVisible();
    // The tile leaves the body to the settings of the function.
    await expect(tile.getByText(BODY)).toHaveCount(0);
    // One row for each measure, in order, each with its own value.
    const rows = tile.getByTestId("north-star-measure");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Readers");
    await expect(rows.nth(1)).toContainText("Sign-ups");
    await expect(rows.nth(1)).toContainText("Not read yet");

    const tiles = outcome.getByTestId("goal-tile");
    await expect(tiles).toHaveCount(2);
    for (const goal of goals) {
      // A goal's end is a calendar day, which the web app writes as "18 Dec 2026".
      const one = tiles.filter({ hasText: `Ends ${calendarDay(goal.endOn)}` });
      await expect(one.getByText(`— of ${goal.target}`)).toBeVisible();
      // The tile gives the numbers and does not judge the goal.
      await expect(one.getByTestId("goal-latest-reading")).toHaveText("No reading yet");
      await expect(one.getByTestId("goal-status")).toHaveCount(0);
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
});
