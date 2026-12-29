import { expect, test } from "@playwright/test";
import { PLAN_DOCUMENT, RUN_A_YOUTUBE_CHANNEL as YOUTUBE, slugify } from "@hindsightai/shared";
import { endEveryRun } from "./live-run";

// The Start form of a catalog entry. The entry's name says what the boss wants, so the form asks only for what the
// lead cannot find: a link to what exists, a pick, or a short line for what does not exist yet. The install writes the
// entry and each answer for the team, sets no north star, and holds the start for no account. The lead has its first
// task at once. The browser's timezone reaches the routines.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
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

  test("selects support components, then enables a deferred routine from team settings", async ({page, request}) => {
    await page.goto(`/catalog/${company.slug}/answer-support-tickets`);
    const goal = "Reduce the number of customers who reopen a ticket.";
    await page.getByRole("textbox", {name: /What outcome matters to you/}).fill(goal);
    await page.getByRole("checkbox", {name: "Weekly topic review"}).uncheck();
    await page.getByRole("checkbox", {name: "Email support"}).uncheck();
    await page.getByRole("textbox", {name: "Team name"}).fill("Package support team");
    await page.getByRole("button", {name: "Build this team"}).click();
    await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/tasks/[A-Z]+-1$`));
    await expect(page.getByText(goal, {exact:false}).first()).toBeVisible();
    const companyApi = `${apiUrl}/api/v1/companies/${companyId}`;
    const functions = await json<{items:{id:string; solutionKey:string}[]}>(request.get(companyApi+"/business-functions"));
    const fn = functions.items.find(f => f.solutionKey === "answer-support-tickets")!;
    const weekly = async () => (await json<{items:{businessFunctionId:string; name:string; enabled:boolean}[]}>(request.get(companyApi+"/routines")))
      .items.filter(r => r.businessFunctionId === fn.id && r.name === "Weekly topics" && r.enabled);
    expect(await weekly()).toHaveLength(0);
    await page.goto(`/c/${company.slug}/teams/package-support-team/settings/functions`);
    await page.getByText("Package settings", {exact:true}).click();
    await page.getByRole("checkbox", {name:"Weekly topic review"}).check();
    await page.getByRole("button", {name:"Prepare changes"}).click();
    await page.getByRole("button", {name:"Activate prepared changes"}).click();
    await expect.poll(weekly).toHaveLength(1);
  });

  test("a handle and one pick, then Build: the lead's first task is the discovery, the answers hold the entry's name, the handle and what to do with it, and the team has no north star yet", { tag: "@staged-workflow" }, async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    await page.goto(`/catalog/${company.slug}/run-a-youtube-channel`);
    await page.locator("summary").filter({ hasText: "Channel brief" }).click();
    const form = page.getByTestId("start-form");
    const build = page.getByRole("button", { name: "Build this team" });
    // The form does not ask what the team should do. The entry's name says it, so the button waits for nothing.
    await expect(build).toBeEnabled();
    await expect(form.getByRole("textbox", { name: "What do you want this team to do?" })).toHaveCount(0);

    // With no channel, the form asks for the topic. A handle hides it. One click takes the pick.
    await expect(form.getByTestId("ask-the-topic")).toBeVisible();
    await form.getByRole("textbox", { name: "Your channel, if you have one" }).fill("@woodshop");
    await expect(form.getByTestId("ask-the-topic")).toHaveCount(0);
    await form.getByRole("radio", { name: "Earn money from the channel" }).click();
    await expect(form.getByTestId("ask-something-else")).toHaveCount(0);

    await page.getByRole("textbox", { name: "Team name" }).fill("Woodshop team");
    const started = Date.now();
    await build.click();
    await expect(page).toHaveURL(`/c/${company.slug}/teams/woodshop-team`);
    await expect(page.getByRole("listitem").filter({ hasText: /Write the plan.*Upcoming/ })).toBeVisible();
    await expect(page.getByText(YOUTUBE.gettingStarted[0]!.goal, { exact: true }).first()).toBeVisible();

    const functions = await json<{ items: { id: string; status: string; pipelineId: string | null; solutionKey: string | null }[] }>(request.get(`${api}/business-functions`));
    const fn = functions.items.find((item) => item.solutionKey === "run-a-youtube-channel")!;
    // No account holds the start.
    expect(fn.status).toBe("running");

    // The lead has its first task within a minute: the discovery with the boss. The plan task comes after the boss
    // confirms the north star. Each run of the lead prints the answers document below in full.
    const functionTasks = async () => (await json<{ items: { id: string; title: string; businessFunctionId: string | null; assignee: { kind: string } | null }[] }>(request.get(`${api}/tasks`))).items.filter((task) => task.businessFunctionId === fn.id);
    const discovery = async () => (await functionTasks()).find((task) => task.title === YOUTUBE.gettingStarted[0]!.goal);
    await expect.poll(async () => (await discovery())?.assignee?.kind ?? null, { timeout: 60_000 }).toBe("agent");
    expect(Date.now() - started).toBeLessThan(60_000);
    expect((await functionTasks()).map((task) => task.title)).not.toContain("Write the plan");

    // The entry and each answer are in the answers document, each answer with what the lead does with it. The topic is not: the form did not ask it.
    const documents = await json<{ items: { id: string; key: string }[] }>(request.get(`${api}/documents?ownerKind=pipeline&ownerId=${fn.pipelineId}`));
    const answers = await json<{ currentRevision: { body: string } }>(request.get(`${api}/documents/${documents.items.find((doc) => doc.key === "answers")!.id}`));
    expect(answers.currentRevision.body).toContain(`## What the boss chose\nThe boss picked the entry "Run a YouTube channel" from the catalog.\n\nThe catalog describes the entry like this: "${YOUTUBE.identity.oneLine}" These are the words of the catalog. The boss did not write them.`);
    expect(answers.currentRevision.body).toContain("## Your channel, if you have one\n@woodshop\n\nWhat the lead does with the answer: With a channel, the lead studies the boss's own videos and numbers first.");
    expect(answers.currentRevision.body).not.toContain("already have this account");
    expect(answers.currentRevision.body).toContain("## What do you want from it?\nEarn money from the channel");
    expect(answers.currentRevision.body).toContain("## Channels you'd like yours to be like\nThe boss left this empty.");
    expect(answers.currentRevision.body).not.toContain("What will the channel be about?");
    expect(answers.currentRevision.body).not.toContain("## What the boss wants");

    // Nothing waits on the boss: no question, no account and no north star.
    const queue = await json<{ groups: { businessFunctionId: string }[] }>(request.get(`${api}/waiting`));
    expect(queue.groups.filter((group) => group.businessFunctionId === fn.id)).toEqual([]);

    // The install set no north star. A team that makes videos shows no north-star tile on its page (2026-11-19), so the
    // check reads the function's progress.
    const progress = await json<{ northStar: unknown }>(request.get(`${api}/business-functions/${fn.id}/progress`));
    expect(progress.northStar).toBeNull();

    // The routines read the browser's timezone.
    const routines = await json<{ items: { businessFunctionId: string | null; triggers: { schedule: { kind: string; timeZone?: string } | null }[] }[] }>(request.get(`${api}/routines`));
    const zones = routines.items.filter((routine) => routine.businessFunctionId === fn.id).flatMap((routine) => routine.triggers.map((trigger) => trigger.schedule?.timeZone ?? null));
    expect(zones.length).toBeGreaterThan(0);
    for (const zone of zones) expect(zone).toBe(ZONE);
  });

  test("the page of the function lists its getting-started steps: the discovery open with its task, the others not started, and no plan task", { tag: "@staged-workflow" }, async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    const functions = await json<{ items: { id: string; slug: string; solutionKey: string | null }[] }>(request.get(`${api}/business-functions`));
    const fn = functions.items.find((item) => item.solutionKey === "run-a-youtube-channel")!;
    const tasks = await json<{ items: { identifier: string; title: string; businessFunctionId: string | null }[] }>(request.get(`${api}/tasks`));
    const own = tasks.items.filter((task) => task.businessFunctionId === fn.id);
    expect(own.map((task) => task.title)).not.toContain("Write the plan");
    const discovery = own.find((task) => task.title === YOUTUBE.gettingStarted[0]!.goal)!;

    await page.goto(`/c/${company.slug}/f/${fn.slug}`);
    const list = page.getByTestId("getting-started");
    await expect(list).toBeVisible();
    const steps = list.getByTestId("getting-started-step");
    await expect(steps).toHaveCount(YOUTUBE.gettingStarted.length);
    await expect(list).toContainText(`0 of ${YOUTUBE.gettingStarted.length} done`);
    for (const [index, step] of YOUTUBE.gettingStarted.entries()) {
      await expect(steps.nth(index)).toHaveAttribute("data-step", step.key);
      await expect(steps.nth(index)).toHaveAttribute("data-status", index === 0 ? "open" : "not_started");
      await expect(steps.nth(index)).toContainText(step.goal);
    }
    const link = steps.first().getByRole("link", { name: `Open task ${discovery.identifier}` });
    await expect(link).toHaveAttribute("href", `/c/${company.slug}/tasks/${discovery.identifier}`);
    await expect(steps.nth(1).getByRole("link")).toHaveCount(0);
  });

  test("a person gives a document of the function to a routine and to a new task", { tag: "@staged-workflow" }, async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    const functions = await json<{ items: { id: string; teamId: string; pipelineId: string | null; solutionKey: string | null }[] }>(request.get(`${api}/business-functions`));
    const fn = functions.items.find((item) => item.solutionKey === "run-a-youtube-channel")!;
    expect(fn.pipelineId).not.toBeNull();
    const guide = await json<{ id: string }>(request.post(`${api}/documents`, { data: { ownerKind: "pipeline", ownerId: fn.pipelineId, key: "e2e-style-guide", title: "E2E style guide", body: "a".repeat(1200) } }));

    // The routine page lists the document with its size. The person checks it and saves.
    const routines = await json<{ items: { id: string; businessFunctionId: string | null }[] }>(request.get(`${api}/routines`));
    const routine = routines.items.find((item) => item.businessFunctionId === fn.id)!;
    await page.goto(`/c/${company.slug}/routines/${routine.id}`);
    await page.getByRole("button", { name: "Choose documents" }).click();
    const routineDocuments = page.getByRole("dialog", { name: "Choose documents" });
    const box = routineDocuments.getByRole("checkbox", { name: "E2E style guide" });
    await expect(box).toHaveAccessibleDescription("1,200 characters");
    await box.check();
    await routineDocuments.getByRole("button", { name: "Save", exact: true }).click();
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

  test("an open document and the thread each scroll in their own column, under the pointer", { tag: "@staged-workflow" }, async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    const made = await json<{ id: string; identifier: string }>(request.post(`${api}/tasks`, { data: { title: `Two long columns ${stamp}` } }));
    const body = Array.from({ length: 200 }, (_, line) => `Paragraph ${line + 1} of the long document.`).join("\n\n");
    const doc = await json<{ id: string }>(request.post(`${api}/documents`, { data: { ownerKind: "task", ownerId: made.id, key: "long-document", title: "Long document", body } }));
    for (let n = 1; n <= 40; n += 1) await json(request.post(`${api}/tasks/${made.id}/comments`, { data: { body: `Comment ${n} of the long thread.\n\nA second line.\n\nA third line.` } }));

    await page.goto(`/c/${company.slug}/tasks/${made.identifier}?document=${doc.id}`);
    const side = page.getByTestId("task-side");
    const thread = page.getByTestId("task-thread");
    await expect(side.getByText("Paragraph 1 of the long document.")).toBeVisible();
    await expect(thread.getByText("Comment 40 of the long thread.")).toBeAttached();
    const tops = async () => ({
      side: await side.evaluate((element) => element.scrollTop),
      thread: await thread.evaluate((element) => element.scrollTop),
      page: await page.locator("main").evaluate((element) => element.scrollTop),
    });
    const wheelOver = async (column: typeof side) => {
      const box = (await column.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height, 400) / 2);
      await page.mouse.wheel(0, 600);
    };
    // Each column is taller than the window, and each fits in the window with its own scroll.
    for (const column of [side, thread]) expect(await column.evaluate((element) => element.scrollHeight > element.clientHeight && element.clientHeight <= window.innerHeight)).toBe(true);
    const start = await tops();

    await wheelOver(side);
    await expect.poll(async () => (await tops()).side).toBeGreaterThan(start.side);
    const afterSide = await tops();
    expect(afterSide.thread).toBe(start.thread);
    expect(afterSide.page).toBe(start.page);

    await wheelOver(thread);
    await expect.poll(async () => (await tops()).thread).toBeGreaterThan(afterSide.thread);
    const afterThread = await tops();
    expect(afterThread.side).toBe(afterSide.side);
    expect(afterThread.page).toBe(start.page);
  });

  test("no channel given: the form asks for the topic, and the lead gets it", { tag: "@staged-workflow" }, async ({ page, request }) => {
    const api = `${apiUrl}/api/v1/companies/${companyId}`;
    await page.goto(`/catalog/${company.slug}/run-a-youtube-channel`);
    await page.locator("summary").filter({ hasText: "Channel brief" }).click();
    const form = page.getByTestId("start-form");
    await form.getByRole("textbox", { name: "What will the channel be about?" }).fill("Woodworking for beginners");
    await page.getByRole("textbox", { name: "Team name" }).fill("Beginner woodworking");
    await page.getByRole("button", { name: "Build this team" }).click();
    await expect(page).toHaveURL(`/c/${company.slug}/teams/beginner-woodworking`);
    await expect(page.getByRole("listitem").filter({ hasText: /Write the plan.*Upcoming/ })).toBeVisible();
    await expect(page.getByText(YOUTUBE.gettingStarted[0]!.goal, { exact: true }).first()).toBeVisible();

    // The second team of the entry is the one whose answers hold the topic.
    const functions = await json<{ items: { id: string; pipelineId: string | null; solutionKey: string | null }[] }>(request.get(`${api}/business-functions`));
    const bodies = await Promise.all(
      functions.items
        .filter((item) => item.solutionKey === "run-a-youtube-channel")
        .map(async (item) => {
          const documents = await json<{ items: { id: string; key: string }[] }>(request.get(`${api}/documents?ownerKind=pipeline&ownerId=${item.pipelineId}`));
          return (await json<{ currentRevision: { body: string } }>(request.get(`${api}/documents/${documents.items.find((doc) => doc.key === "answers")!.id}`))).currentRevision.body;
        }),
    );
    expect(bodies).toHaveLength(2);
    const body = bodies.find((candidate) => candidate.includes("Woodworking for beginners"))!;
    expect(body).toContain("## Your channel, if you have one\nThe boss left this empty.");
    expect(body).toContain("## What will the channel be about?\nWoodworking for beginners\n\nWhat the lead does with the answer: The lead researches this topic first");
  });
});
