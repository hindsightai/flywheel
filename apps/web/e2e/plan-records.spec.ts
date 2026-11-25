import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";
import { endEveryRun, liveRunOf } from "./live-run";

// Plan 2026-11-24, Task G3: the Plan page shows the team's records under the plan. A function has one goal, one
// routine and one hypothesis. The person opens its Plan page and sees all three. The routine links to its page.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E plan records ${stamp}`;
const company = { name, slug: slugify(name) };
const team = { name: "Records team", slug: `records-${stamp}` };
const fnSlug = `records-work-${stamp}`;
const ROUTINE = `Trend watch ${stamp}`;
const HYPOTHESIS = { title: "Short hooks keep viewers", statement: "Viewers stay past the first second when the hook is short." };
const APPROACH = "Two videos a day, each with a short hook.";
/** The fake run of the lead sleeps, so its calls to the agent API find a live run. It stays under the watchdog's limit. */
const SLEEP_MS = 240_000;
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

/**
 * With `HOS_E2E_SHOTS` set to a folder, the records are saved there at desktop and at phone width. The page loads
 * again at each width, because the shell lays out its rail when the page loads.
 */
async function shots(page: Page, what: string) {
  const folder = process.env.HOS_E2E_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  for (const [label, width] of [["1280", 1280], ["390", 390]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    const records = page.getByTestId("plan-records");
    await records.getByTestId("plan-records-routines").waitFor();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await records.screenshot({ path: join(folder, `${what}-${label}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
}

test.describe.serial("the Plan page shows the team's records", () => {
  let request_: APIRequestContext;
  let companyId = "";
  let functionId = "";
  let routineId = "";
  let lead: Hired;
  let writer: Hired;
  let wakes = 0;
  // A task of no function keeps a run of the lead live, so the lead can call the agent API.
  const wakeLead = () => json(request_.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: `Keep the lead awake ${(wakes += 1)}`, assignee: { kind: "agent", id: lead.id } } }));
  const asLead = async () => ({ Authorization: `Bearer ${lead.apiKey.token}`, "x-hos-run-id": await liveRunOf({ request: request_, apiUrl, companyId, agentId: lead.id, sleepMs: SLEEP_MS, wake: wakeLead }) });

  test.beforeAll(async ({ playwright }) => {
    request_ = await playwright.request.newContext();
    const request = request_;
    const base = () => `${apiUrl}/api/v1/companies/${companyId}`;
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    lead = await json<Hired>(request.post(`${base()}/agents`, { data: { role: "engineer", name: "Editor" } }));
    writer = await json<Hired>(request.post(`${base()}/agents`, { data: { role: "engineer", name: "Writer" } }));
    await json(request.patch(`${base()}/agents/${lead.id}`, { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    // The Writer does no work in this flow. It is paused, so the routine's task does not start a run.
    await json(request.post(`${base()}/agents/${writer.id}/pause`));
    const pipeline = await json<{ id: string }>(
      request.post(`${base()}/pipelines`, {
        data: {
          key: `records-${stamp}`,
          name: "Steps",
          stages: [
            { key: "script", name: "Script", position: 0, ownerAgentId: writer.id },
            { key: "publish", name: "Publish", position: 1, ownerAgentId: lead.id, isTerminal: true },
          ],
        },
      }),
    );
    const made = await json<{ id: string }>(request.post(`${base()}/teams`, { data: { ...team, leadAgentId: lead.id, agentIds: [lead.id, writer.id] } }));
    functionId = (await json<{ id: string }>(request.post(`${base()}/business-functions`, { data: { teamId: made.id, name: "Records work", slug: fnSlug, pipelineId: pipeline.id } }))).id;
    await json(request.post(`${base()}/business-functions/${functionId}/measures`, { data: { key: "views", name: "Views", source: "agent", from: "An agent of the team" } }));
    // The person drops the rule that holds a goal, so the lead's goal is active at once.
    const rules = await json<{ items: { id: string; act: string | null }[] }>(request.get(`${base()}/rules?businessFunctionId=${functionId}`));
    for (const rule of rules.items.filter((row) => row.act === "set_goal")) await json(request.post(`${base()}/rules/${rule.id}/drop`, { data: {} }));

    const plan = "# Plan\n\n## Who the work is for\n\nPeople who want one clear answer in a minute.\n\n## How we get there\n\nShort videos, each with one claim and its source.";
    await json(request.post(`${apiUrl}/api/v1/agents/me/plan`, { headers: await asLead(), data: { businessFunctionId: functionId, body: plan, reason: "The first plan." } }));
    const hypothesis = await json<{ id: string }>(
      request.post(`${apiUrl}/api/v1/agents/me/hypotheses`, {
        headers: await asLead(),
        data: { businessFunctionId: functionId, slug: `short-hooks-${stamp}`, ...HYPOTHESIS, measureKey: "views", expected: { direction: "up", size: "ten percent", showsBy: dayIn(28) }, scope: "piece" },
      }),
    );
    const goal = await request.post(`${apiUrl}/api/v1/agents/me/goals`, {
      headers: await asLead(),
      data: { businessFunctionId: functionId, hypothesisId: hypothesis.id, measureKey: "views", startValue: 100, target: 5000, startOn: dayIn(0), endOn: dayIn(30), shape: "linear", approach: APPROACH, reason: "Short hooks test the hypothesis." },
    });
    expect(goal.status(), await goal.text()).toBe(201);
    routineId = (
      await json<{ id: string }>(
        request.post(`${base()}/routines`, {
          data: { name: ROUTINE, taskTitle: "Trend watch", agentId: writer.id, businessFunctionId: functionId, trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 7 * * *", timeZone: "America/Denver" } } },
        }),
      )
    ).id;
  });

  test.afterAll(async () => {
    const request = request_;
    if (companyId) await endEveryRun(request, apiUrl, companyId, [lead, writer].filter(Boolean).map((agent) => agent.id));
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
    await request.dispose();
  });

  test("the person sees the goal, the routine and the hypothesis under the plan, and follows the routine to its page", async ({ page }) => {
    await page.goto(`/c/${company.slug}/f/${fnSlug}/plan`);
    await expect(page.getByText("People who want one clear answer in a minute.")).toBeVisible();
    const records = page.getByTestId("plan-records");
    await expect(records.getByRole("heading", { name: "From the team's records" })).toBeVisible();
    await expect(records.getByTestId("plan-records-goals")).toContainText("views to 5,000 by");
    await expect(records.getByTestId("plan-records-goals")).toContainText(APPROACH);
    await expect(records.getByTestId("plan-records-hypotheses")).toContainText(HYPOTHESIS.title);
    await expect(records.getByTestId("plan-records-hypotheses")).toContainText(HYPOTHESIS.statement);
    await expect(records.getByTestId("plan-records-agents")).toContainText("Owns Script");
    const routines = records.getByTestId("plan-records-routines");
    await expect(routines).toContainText("Every day at 07:00 (America/Denver)");
    // The kept routine of every function is a record like any other.
    await expect(routines).toContainText("Plan the schedule");
    await shots(page, "plan-records");

    await routines.getByRole("link", { name: ROUTINE }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/routines/${routineId}`, "u"));
    await expect(page.getByText(ROUTINE).first()).toBeVisible();
  });
});
