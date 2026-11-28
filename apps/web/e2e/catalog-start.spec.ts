import { expect, test } from "@playwright/test";
import { PLAN_DOCUMENT, slugify } from "@hindsight-os/shared";
import { endEveryRun } from "./live-run";

// The Start form of a catalog entry. The person picks what they are trying to do and presses Start. The install sets
// the north star from the goal, writes the answers and the defaults for the team, and asks the person only for the
// account no agent has. The browser's timezone reaches the routines.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E start ${stamp}`;
const company = { name, slug: slugify(name) };
const ZONE = "Europe/Lisbon";

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test.use({ timezoneId: ZONE });

test.describe.serial("the Start form of a catalog entry", () => {
  let companyId = "";

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
  });

  test.afterAll(async ({ request }) => {
    if (!companyId) return;
    // The new task wakes its assignee, so a run can be live. The organization cannot be deleted while a run is live.
    const agents = await json<{ items: { id: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents`));
    await endEveryRun(
      request,
      apiUrl,
      companyId,
      agents.items.map((agent) => agent.id),
    );
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("a goal and one field, then Start: the north star comes from the goal and only the account is asked for", async ({ page, request }) => {
    await page.goto(`/catalog/${company.slug}/run-a-youtube-channel`);
    const form = page.getByTestId("start-form");
    await expect(form.getByRole("radio", { name: /Grow a channel so I can monetize/ })).toBeChecked();
    // The field for the offer belongs to the goal to sell. It is not on the form for the first goal.
    await expect(form.getByTestId("ask-what-you-sell")).toHaveCount(0);
    await form.getByRole("radio", { name: /Make interesting content about a topic I like/ }).click();
    const topic = form.getByTestId("ask-what-the-channel-is-about");
    await expect(topic.getByText("Optional")).toBeVisible();
    await topic.getByRole("textbox").fill("Woodworking for beginners");
    // The north star of the goal waits behind Change the defaults, prefilled.
    await form.getByText("Change the defaults").click();
    await expect(form.getByRole("combobox", { name: "The measure" })).toHaveValue("watch-time");
    await expect(form.getByTestId("ask-how-often-the-channel-publishes").getByText(`Empty: One video a day, at a time the team picks, in the timezone ${ZONE}.`)).toBeVisible();

    await page.getByRole("button", { name: "Build this team" }).click();
    await expect(page).toHaveURL(/\/teams\/[^/]+\/waiting/);

    const functions = await json<{ items: { id: string; solutionKey: string | null }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/business-functions`));
    const fn = functions.items.find((item) => item.solutionKey === "run-a-youtube-channel")!;
    const progress = await json<{ northStar: { statement: string; measureKey: string; doneValue: number | null } | null }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/business-functions/${fn.id}/progress`));
    expect(progress.northStar).toMatchObject({ measureKey: "watch-time", doneValue: 50 });

    // One thing waits on the person: the account. No question and no north star is a task.
    const queue = await json<{ groups: { businessFunctionId: string; questions: { title: string }[] }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/waiting`));
    expect(queue.groups.find((group) => group.businessFunctionId === fn.id)?.questions.map((question) => question.title)).toEqual(["Connect video hosting"]);

    // The routines read the browser's timezone.
    const routines = await json<{ items: { businessFunctionId: string | null; triggers: { schedule: { kind: string; timeZone?: string } | null }[] }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/routines`));
    const zones = routines.items.filter((routine) => routine.businessFunctionId === fn.id).flatMap((routine) => routine.triggers.map((trigger) => trigger.schedule?.timeZone ?? null));
    expect(zones.length).toBeGreaterThan(0);
    for (const zone of zones) expect(zone).toBe(ZONE);
  });

  test("a person gives a document of the function to a routine and to a new task", async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    const functions = await json<{ items: { id: string; teamId: string; pipelineId: string | null; solutionKey: string | null }[] }>(request.get(`${api}/business-functions`));
    const fn = functions.items.find((item) => item.solutionKey === "run-a-youtube-channel")!;
    expect(fn.pipelineId).not.toBeNull();
    const guide = await json<{ id: string }>(request.post(`${api}/documents`, { data: { ownerKind: "pipeline", ownerId: fn.pipelineId, key: "e2e-style-guide", title: "E2E style guide", body: "a".repeat(1200) } }));

    // The routine page lists the document with its size. The person checks it and saves.
    const routines = await json<{ items: { id: string; businessFunctionId: string | null }[] }>(request.get(`${api}/routines`));
    const routine = routines.items.find((item) => item.businessFunctionId === fn.id)!;
    await page.goto(`/c/${company.slug}/routines/${routine.id}`);
    const routineDocuments = page.getByTestId("routine-documents");
    const box = routineDocuments.getByRole("checkbox", { name: "E2E style guide" });
    await expect(box).toHaveAccessibleDescription("1,200 characters");
    await box.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await json<{ documentIds: string[] }>(request.get(`${api}/routines/${routine.id}`))).documentIds).toEqual([guide.id]);

    // The dialog lists the documents of the function of the assignee. The person checks one and creates the task.
    const teams = await json<{ items: { id: string; agentIds: string[] }[] }>(request.get(`${api}/teams`));
    const agents = await json<{ items: { id: string; name: string }[] }>(request.get(`${api}/agents`));
    const members = teams.items.find((team) => team.id === fn.teamId)!.agentIds;
    const assignee = agents.items.find((agent) => members.includes(agent.id))!;
    await page.goto(`/c/${company.slug}/tasks`);
    await page.getByRole("button", { name: "Create task" }).click();
    const dialog = page.getByRole("dialog", { name: "Create task" });
    const title = `Read the guide ${stamp}`;
    await dialog.getByLabel("Title", { exact: true }).fill(title);
    await dialog.getByRole("button", { name: "More" }).click();
    await dialog.getByRole("combobox", { name: "Assignee" }).click();
    await page.getByRole("option", { name: assignee.name }).first().click();
    await dialog.getByRole("group", { name: "Documents" }).getByRole("checkbox", { name: "E2E style guide" }).click();
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(dialog).toBeHidden();
    const tasks = await json<{ items: { id: string; identifier: string; title: string }[] }>(request.get(`${api}/tasks`));
    const made = tasks.items.find((task) => task.title === title)!;
    const detail = await json<{ attachedDocuments: { id: string; chars: number }[] }>(request.get(`${api}/tasks/${made.id}`));
    expect(detail.attachedDocuments).toMatchObject([{ id: guide.id, chars: 1200 }]);

    // The task page shows the attached document with its label.
    await page.goto(`/c/${company.slug}/tasks/${made.identifier}?tab=documents`);
    await expect(page.getByTestId("task-document-panel").getByRole("button", { name: "E2E style guide Attached" })).toBeVisible();
    // The body is 1 word of 1,200 characters. The word wraps inside the card.
    const card = page.getByTestId("task-document-panel").getByTestId("documents-panel");
    await expect(card.getByText("a".repeat(1200))).toBeVisible();
    expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

    // The person removes the document in the dialog of the task page.
    await page.getByTestId("task-document-panel").getByRole("button", { name: "Attach documents" }).click();
    const attached = page.getByRole("dialog", { name: "Attached documents" });
    await attached.getByRole("checkbox", { name: "E2E style guide" }).click();
    await attached.getByRole("button", { name: "Save", exact: true }).click();
    await expect(attached).toBeHidden();
    await expect.poll(async () => (await json<{ attachedDocuments: unknown[] }>(request.get(`${api}/tasks/${made.id}`))).attachedDocuments).toEqual([]);

    // The task has no function of its own. The dialog still lists the documents of the function of the assignee.
    await page.getByTestId("task-document-panel").getByRole("button", { name: "Attach documents" }).click();
    const listed = await json<{ items: { key: string }[] }>(request.get(`${api}/documents?ownerKind=pipeline&ownerId=${fn.pipelineId}`));
    await expect(attached.getByRole("checkbox")).toHaveCount(listed.items.filter((doc) => doc.key !== PLAN_DOCUMENT.key).length);
    await expect(attached.getByRole("checkbox", { name: "E2E style guide" })).not.toBeChecked();
    await attached.getByRole("checkbox", { name: "E2E style guide" }).click();
    await attached.getByRole("button", { name: "Save", exact: true }).click();
    await expect(attached).toBeHidden();
    await expect.poll(async () => (await json<{ attachedDocuments: { id: string }[] }>(request.get(`${api}/tasks/${made.id}`))).attachedDocuments.map((doc) => doc.id)).toEqual([guide.id]);
  });
});
