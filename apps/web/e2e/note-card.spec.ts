import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";

// A note of the person that goes to the team lead. The person writes a comment on a task. The server opens a task
// for the lead. The lead writes a new version of a skill and changes a stage in the run of that task, and closes the
// task. The card "What the team did with your note" then shows the closing words and each change, on the lead's task,
// under the comment and in the settings of the team.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E note card ${stamp}`;
const company = { name, slug: slugify(name) };
const NOTE = "Each piece must have the link to its preview at the top.";
const CLOSING = "The skill of the stage Draft asks for the link now, and the stage hands it over.";

const shots = process.env.FLYWHEEL_E2E_SHOTS;

/**
 * With `FLYWHEEL_E2E_SHOTS` set to a folder, the screen is saved there at the width of the window, in the theme of the
 * page. The main area scrolls inside the window, so the window gets the height of the content first. The page then
 * waits until each transition is done, so no color is caught in its transition.
 */
async function shot(page: Page, what: string) {
  const size = page.viewportSize();
  if (!shots || !size) return;
  mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, await page.locator("main").evaluate((main) => main.scrollHeight)) });
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const theme = await page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"));
  await page.screenshot({ path: join(shots, `${what}-${theme}-${size.width}.png`) });
  await page.setViewportSize(size);
}

/** The person chooses a theme in the product, and the product keeps the choice under this key. The page loads again in that theme. */
async function loadInTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((chosen) => localStorage.setItem("flywheel-theme", chosen), theme);
  await page.reload();
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

const skillMd = (body: string) => `---\nname: drafting-a-piece\ndescription: Do the Draft stage of a piece.\n---\n\n# drafting-a-piece\n\n${body}\n`;

interface Hired {
  id: string;
  apiKey: { token: string };
}
interface TaskRead {
  id: string;
  identifier: string;
}
interface ThreadRead {
  items: { type: string; comment?: { id: string; body: string } }[];
  notes: { commentId: string; leadTask: TaskRead | null }[];
}

test.describe.serial("what the team did with a note", () => {
  let companyId = "";
  let noted: TaskRead;
  let other: TaskRead;
  let leadTask: TaskRead;
  let teamSlug = "";
  const base = () => `${apiUrl}/api/v1/companies/${companyId}`;
  const taskUrl = (task: TaskRead) => `/c/${company.slug}/tasks/${task.identifier}`;
  const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const insideMain = (page: Page) => page.locator("main").evaluate((element) => element.scrollWidth - element.clientWidth);

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    // The run of the lead stays open for some seconds, so the test can write as the lead in that run.
    const editor = await json<Hired>(request.post(`${base()}/agents`, { data: { role: "engineer", name: "Editor", harness: { kind: "fake", config: { sleepMs: 12_000 } } } }));
    const writer = await json<Hired>(request.post(`${base()}/agents`, { data: { role: "engineer", name: "Writer" } }));
    const pipeline = await json<{ id: string; stages: { id: string }[] }>(
      request.post(`${base()}/pipelines`, {
        data: {
          key: `pieces-${stamp}`,
          name: "Pieces",
          stages: [
            { key: "draft", name: "Draft", position: 0, ownerAgentId: writer.id, description: "The piece, written against the outline." },
            { key: "done", name: "Done", position: 1, isTerminal: true },
          ],
        },
      }),
    );
    const [draft, done] = pipeline.stages;
    await json(request.put(`${base()}/pipelines/${pipeline.id}/transitions`, { data: { transitions: [{ fromStageId: draft!.id, toStageId: done!.id }] } }));
    teamSlug = `pieces-team-${stamp}`;
    const team = await json<{ id: string }>(request.post(`${base()}/teams`, { data: { name: "Pieces team", slug: teamSlug, agentIds: [editor.id, writer.id], leadAgentId: editor.id } }));
    const asAgent = (agent: Hired, runId?: string) => ({ Authorization: `Bearer ${agent.apiKey.token}`, ...(runId ? { "x-flywheel-run-id": runId } : {}) });
    const writeSkill = (headers: Record<string, string>, reason: string, body: string) =>
      json(request.post(`${apiUrl}/api/v1/agents/me/skills`, { headers, data: { slug: "drafting-a-piece", reason, files: [{ path: "SKILL.md", body: skillMd(body) }] } }));
    await writeSkill(asAgent(writer), "The team needs a skill for this work.", "Read the outline first.\n\n## Write the piece\n\nWrite the piece in short sentences.");
    const skill = (await json<{ items: { id: string; slug: string }[] }>(request.get(`${base()}/skills`))).items.find((item) => item.slug === "drafting-a-piece")!;
    const fn = await json<{ id: string }>(request.post(`${base()}/business-functions`, { data: { teamId: team.id, name: "Pieces", slug: `pieces-${stamp}`, pipelineId: pipeline.id } }));
    await json(request.patch(`${base()}/pipelines/${pipeline.id}/stages/${draft!.id}`, { data: { skillId: skill.id } }));

    const threadOf = (task: TaskRead) => json<ThreadRead>(request.get(`${base()}/tasks/${task.id}/thread`));
    noted = await json<TaskRead>(request.post(`${base()}/tasks`, { data: { title: "Write the launch piece", assignee: { kind: "agent", id: writer.id }, businessFunctionId: fn.id } }));
    // This task has no assignee, so no agent adds to its thread.
    other = await json<TaskRead>(request.post(`${base()}/tasks`, { data: { title: "Write the second piece", businessFunctionId: fn.id } }));
    await json(request.post(`${base()}/tasks/${noted.id}/comments`, { data: { body: NOTE } }));
    // The server sorts the note, then opens the task of the lead. The thread of the task with the note gives that task.
    await expect.poll(async () => (await threadOf(noted)).notes.length, { timeout: 30_000 }).toBe(1);
    leadTask = (await threadOf(noted)).notes[0]!.leadTask!;

    const runsOf = async () => (await json<{ items: { id: string; status: string }[] }>(request.get(`${base()}/tasks/${leadTask.id}/runs`))).items;
    await expect.poll(async () => (await runsOf()).some((run) => run.status === "running"), { timeout: 30_000 }).toBe(true);
    const run = (await runsOf()).find((item) => item.status === "running")!;
    await writeSkill(asAgent(editor, run.id), "The note asks for the link to the preview.", "Read the outline first.\n\n## Write the piece\n\nWrite the piece in short sentences.\n\n## Add the link\n\nPut the link to the preview at the top of the piece.");
    await json(request.patch(`${apiUrl}/api/v1/agents/me/stages`, { headers: asAgent(editor, run.id), data: { stageKey: "draft", description: "The piece, written against the outline, with the link to its preview at the top." } }));
    const followup = await json<TaskRead>(request.post(`${base()}/tasks`, { data: { title: "Add the link to the open pieces", assignee: { kind: "agent", id: writer.id }, businessFunctionId: fn.id, parentTaskId: leadTask.id } }));
    await json(request.patch(`${base()}/tasks/${followup.id}`, { data: { status: "done", resolution: "Added the link." } }));
    // The lead closes its task after its run. The fake agent closes no task, so the test closes it with the words of the lead.
    await expect.poll(async () => (await runsOf()).every((item) => item.status !== "running" && item.status !== "queued"), { timeout: 60_000 }).toBe(true);
    await json(request.patch(`${base()}/tasks/${leadTask.id}`, { data: { status: "done", resolution: CLOSING } }));
  });

  test.afterAll(async ({ request }) => {
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the task of the lead shows the closing words of the lead and each change, and the person compares 2 versions", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(taskUrl(leadTask));
    const card = page.getByTestId("reason-card");
    await expect(card.getByRole("heading", { level: 2, name: "What the team did with your note" })).toBeVisible();
    await expect(card.getByRole("blockquote")).toHaveText(NOTE);
    await expect(card.getByRole("link", { name: "Write the launch piece" })).toBeVisible();
    await expect(card.getByText("What Editor wrote when it closed the task")).toBeVisible();
    await expect(card.getByText(CLOSING)).toBeVisible();
    await expect(card.getByText("The team made 3 changes.")).toBeVisible();

    const version = card.locator('li[data-kind="skill_version"]');
    await expect(version.getByRole("link", { name: "Pieces, stage Draft" })).toBeVisible();
    await expect(version).toContainText("The skill drafting-a-piece, version 2. Added 1 part.");
    await expect(version.getByRole("button", { name: "Go back to version 1" })).toBeVisible();
    const stage = card.locator('li[data-kind="stage_change"]');
    await expect(stage).toContainText("What this stage hands over changed.");
    await expect(stage).toContainText("The piece, written against the outline, with the link to its preview at the top.");
    const given = card.locator('li[data-kind="subtask"]');
    await expect(given).toContainText("Add the link to the open pieces");
    await expect(given).toContainText("Writer has this task.");
    await shot(page, "lead-task-card");

    await version.getByRole("button", { name: "Compare with version 1" }).click();
    const compare = page.getByRole("dialog", { name: "Version 1 and version 2 of drafting-a-piece" });
    await expect(compare.getByRole("listitem").filter({ hasText: "Add the link" })).toContainText("Added");
    await page.keyboard.press("Escape");

    await version.getByRole("link", { name: "Pieces, stage Draft" }).click();
    await expect(page.getByTestId(/^stage-/).getByRole("heading", { level: 2, name: "Draft" })).toBeVisible();

    if (!shots) return;
    await page.goto(taskUrl(leadTask));
    await loadInTheme(page, "dark");
    await expect(page.getByTestId("reason-card").getByText("The team made 3 changes.")).toBeVisible();
    await shot(page, "lead-task-card");
    await loadInTheme(page, "light");
  });

  test("the comment that is the note says where the note went, and opens the card", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(taskUrl(noted));
    const line = page.getByRole("article").filter({ hasText: NOTE }).getByTestId("note-outcome");
    await expect(line).toContainText("This note went to the team lead.");
    await expect(line.getByRole("link", { name: leadTask.identifier })).toBeVisible();
    await expect(line.getByText("Done", { exact: true })).toBeVisible();
    await shot(page, "note-line");
    await line.getByRole("button", { name: "What the team did" }).click();
    await expect(line.getByText(CLOSING)).toBeVisible();
    await expect(line.getByText("The team made 3 changes.")).toBeVisible();
    await expect(line.getByRole("link", { name: `Open the task ${leadTask.identifier}` })).toBeVisible();
    await shot(page, "note-line-open");
  });

  test("the settings of the team list the task of the lead, and the row opens the card", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/c/${company.slug}/teams/${teamSlug}/settings/rules`);
    const row = page.getByTestId("setup-change").filter({ hasText: CLOSING });
    await expect(row).toContainText("From a note");
    await row.getByRole("button", { name: "What the team did" }).click();
    await expect(row.getByRole("heading", { name: "What the team did with your note" })).toBeVisible();
    await expect(row.getByText("The team made 3 changes.")).toBeVisible();
    await shot(page, "team-settings-row");
  });

  test("at phone width the card has no sideways scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(taskUrl(leadTask));
    const card = page.getByTestId("reason-card");
    await expect(card.getByText("The team made 3 changes.")).toBeVisible();
    await expect(card.getByRole("button", { name: "Compare with version 1" })).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect(await insideMain(page)).toBeLessThanOrEqual(0);
    await shot(page, "lead-task-card");

    if (!shots) return;
    await loadInTheme(page, "dark");
    await expect(page.getByTestId("reason-card").getByText("The team made 3 changes.")).toBeVisible();
    await shot(page, "lead-task-card");
    await loadInTheme(page, "light");
  });

  // The server of this run has no sorting model, so no note gets the answer "only about this work". The thread then
  // gives no entry for the note. Only for the screenshots, the test adds that entry to the answer of the thread. The
  // card under it is the answer of the server for a note with no task of the lead.
  test("a note that stayed on its task shows the card of a note that changed nothing", async ({ page, request }) => {
    test.skip(!shots, "This test only takes screenshots.");
    const comment = await json<{ id: string }>(request.post(`${base()}/tasks/${other.id}/comments`, { data: { body: "Why does this piece have no link to its preview?" } }));
    await page.route(`**/tasks/${other.id}/thread`, async (route) => {
      const answer = await route.fetch();
      const body = (await answer.json()) as ThreadRead;
      await route.fulfill({ response: answer, json: { ...body, notes: [{ commentId: comment.id, leadTask: null }] } });
    });
    await page.route("**/reason-changes?noteSourceId=*", async (route) => {
      const answer = await route.fetch();
      const body = (await answer.json()) as { leadTask: unknown };
      await route.fulfill({ response: answer, json: { ...body, stayedOnItsTask: true, leadTask: null, changes: [] } });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(taskUrl(other));
    const line = page.getByRole("article").filter({ hasText: "Why does this piece have no link" }).getByTestId("note-outcome");
    await expect(line).toContainText("This note stayed on this task.");
    await line.getByRole("button", { name: "What the team did" }).click();
    await expect(line.getByText("Nothing changed for later work.")).toBeVisible();
    await shot(page, "note-stayed");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
