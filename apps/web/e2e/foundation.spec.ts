import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Spec §11, as one test: create company (name and description only) → settings: save the mission → hire two agents
// with a reporting line → org chart shows the tree → open the report's page → create project and task → comment →
// thread shows comment and activity → Documents tab: create a document, write a second revision → revision history
// shows the operator as author of both. Memory provisioning is asserted through the API only; the UI never shows it
// (spec §13).
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E ${stamp}`;
// The form derives the slug from the name the same way, so the test and the app agree on the company's URL.
const company = { name, slug: slugify(name), description: "Playwright's company.", mission: "Ship one great video a week." };
const bankId = `hos-${company.slug}`;

async function hire(page: Page, agent: { name: string; title: string; manager?: string }) {
  await page.getByRole("button", { name: "Hire agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Hire agent" });
  await dialog.getByLabel("Name", { exact: true }).fill(agent.name);
  await dialog.getByLabel("Title", { exact: true }).fill(agent.title);
  if (agent.manager) {
    await dialog.getByRole("combobox", { name: "Manager" }).click();
    await page.getByRole("option", { name: new RegExp(agent.manager) }).click();
  }
  await dialog.getByRole("button", { name: "Hire agent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: new RegExp(agent.name) })).toBeVisible();
}

async function removeCompany(request: APIRequestContext, id: string | null) {
  // A failure between the create POST and reading the id back would otherwise leak the company and its memory.
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  const res = await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`);
  // Soft so a cleanup failure never masks the step that actually failed.
  expect.soft([204, 404]).toContain(res.status());
}

test("foundation flow: company, mission, agents, org chart, project, task, thread, documents", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    await test.step("create the company from a name and a description", async () => {
      await page.goto("/companies/new");
      await expect(page.getByRole("textbox")).toHaveCount(2);
      await page.getByLabel("Name", { exact: true }).fill(company.name);
      await page.getByLabel("Description", { exact: true }).fill(company.description);
      await page.getByRole("button", { name: "Create company" }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/overview$`));
      const res = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
      expect(res.ok()).toBe(true);
      const body = (await res.json()) as { id: string; description: string; hindsightBankId: string };
      companyId = body.id;
      expect(body.description).toBe(company.description);
      // Provisioned silently at creation; the UI never shows it.
      expect(body.hindsightBankId).toBe(bankId);
    });

    await test.step("settings: save the mission; no memory internals on the page", async () => {
      await page.goto(`/c/${company.slug}/settings`);
      await expect(page.getByTestId("memory-card")).toHaveCount(0);
      await expect(page.getByRole("slider")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
      await page.getByLabel("Mission").fill(company.mission);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Company saved")).toBeVisible();
      const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}`);
      expect(res.ok()).toBe(true);
      expect(((await res.json()) as { mission: string }).mission).toBe(company.mission);
    });

    await test.step("hire two agents with a reporting line", async () => {
      await page.goto(`/c/${company.slug}/agents`);
      await hire(page, { name: "Casey Morgan", title: "CMO" });
      await hire(page, { name: "Wren Ito", title: "Staff writer", manager: "Casey Morgan" });
      const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: /Wren Ito/ }) });
      await expect(row).toContainText("Casey Morgan");
    });

    await test.step("org chart shows the tree", async () => {
      await page.goto(`/c/${company.slug}/org`);
      const root = page.getByRole("tree").getByRole("treeitem").first();
      await expect(root.getByRole("link", { name: /Casey Morgan/ })).toBeVisible();
      const reports = root.getByRole("group");
      await expect(reports.getByRole("link", { name: /Wren Ito/ })).toBeVisible();
      await reports.getByRole("link", { name: /Wren Ito/ }).click();
    });

    await test.step("the report's page shows its manager and no memory internals", async () => {
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/agents/[0-9a-f-]+$`));
      await expect(page.getByRole("heading", { name: "Wren Ito" })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Manager" })).toContainText("Casey Morgan");
      await expect(page.getByTestId("memory-scope-card")).toHaveCount(0);
      await expect(page.getByText("agent:wren-ito")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
    });

    await test.step("create a project and a task", async () => {
      await page.goto(`/c/${company.slug}/projects`);
      await page.getByRole("button", { name: "Create project" }).click();
      const projectDialog = page.getByRole("dialog", { name: "Create project" });
      await projectDialog.getByLabel("Name", { exact: true }).fill("Launch");
      await projectDialog.getByLabel("Key").fill("LAU");
      await projectDialog.getByRole("button", { name: "Create project" }).click();
      await expect(projectDialog).toBeHidden();
      await expect(page.getByRole("link", { name: "Launch", exact: true })).toBeVisible();

      await page.goto(`/c/${company.slug}/tasks`);
      await page.getByRole("button", { name: "Create task" }).click();
      const taskDialog = page.getByRole("dialog", { name: "Create task" });
      await taskDialog.getByLabel("Title", { exact: true }).fill("Write the launch script");
      await taskDialog.getByRole("combobox", { name: "Project" }).click();
      // The option's accessible name is its ItemText (the project key); the name shows as a description below it.
      await page.getByRole("option", { name: "LAU", exact: true }).click();
      await taskDialog.getByRole("button", { name: "Create task" }).click();
      await expect(taskDialog).toBeHidden();
      await page.getByRole("link", { name: "LAU-1", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/tasks/LAU-1$`));
    });

    await test.step("comment; the thread shows the comment and the activity", async () => {
      await page.getByRole("tab", { name: "Thread" }).click();
      await page.getByRole("textbox", { name: "Comment" }).fill("First draft is ready for review.");
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      const thread = page.getByRole("list", { name: "Thread" });
      await expect(thread).toContainText("First draft is ready for review.");
      await expect(thread).toContainText("Operator");
      await expect(thread).toContainText("created this task");
      // One `created` activity row plus the comment; `commented` rows are suppressed by the server (spec §5).
      await expect(thread.getByRole("listitem")).toHaveCount(2);
    });

    await test.step("documents: create one, write a second revision, see both authored by the operator", async () => {
      await page.getByRole("tab", { name: "Documents" }).click();
      // With no documents yet the tab shows an empty state whose "New document" button sits outside the panel;
      // the panel (data-testid="documents-panel") renders once the first document exists.
      await page.getByRole("button", { name: "New document" }).click();
      const docDialog = page.getByRole("dialog", { name: "New document" });
      await docDialog.getByLabel("Title", { exact: true }).fill("Script");
      await docDialog.getByLabel("Body").fill("# Script\n\nDraft one.");
      await docDialog.getByRole("button", { name: "Create document" }).click();
      await expect(docDialog).toBeHidden();
      const panel = page.getByTestId("documents-panel");
      // The document view is the panel's <article>: its heading, the rendered markdown body, and the editor live there.
      const doc = panel.getByRole("article");
      // Level 3 is the document title; the body's `# Script` renders one level down as an h2.
      await expect(doc.getByRole("heading", { name: "Script", level: 3 })).toBeVisible();
      await expect(doc.getByText("Draft one.", { exact: true })).toBeVisible();

      await doc.getByRole("button", { name: "Edit" }).click();
      await doc.getByRole("textbox", { name: "Body" }).fill("# Script\n\nDraft two.");
      await doc.getByRole("textbox", { name: "Revision summary" }).fill("Second draft");
      await doc.getByRole("button", { name: "Save revision" }).click();
      await expect(doc.getByText("Draft two.", { exact: true })).toBeVisible();

      await doc.getByRole("button", { name: "History" }).click();
      const items = doc.getByRole("list", { name: "History" }).getByRole("listitem");
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toContainText("Revision 2");
      await expect(items.nth(0)).toContainText("by Operator");
      await expect(items.nth(0)).toContainText("Second draft");
      await expect(items.nth(1)).toContainText("Revision 1");
      await expect(items.nth(1)).toContainText("by Operator");
    });
  } finally {
    await removeCompany(request, companyId);
  }
});
