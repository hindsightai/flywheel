import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Spec §11, as one test: create company → settings memory card shows live bank stats → hire two agents with a
// reporting line → org chart shows the tree → the report's memory scope card lists agent: and team: tags → create
// project and task → comment → thread shows comment and activity → Documents tab: create a document, write a
// second revision → revision history shows the operator as author of both.
const mode = process.env.HOS_HINDSIGHT_MODE ?? "real";
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const hindsightUrl = (process.env.HOS_HINDSIGHT_URL ?? "http://localhost:8888").replace(/\/+$/, "");
const stamp = Date.now().toString(36);
const company = { name: `E2E ${stamp}`, slug: `e2e-${stamp}`, mission: "Ship one great video a week." };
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
  // A failure between the create POST and reading the id back would otherwise leak the company and its bank.
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  const res = await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`);
  // Soft so a cleanup failure never masks the step that actually failed.
  expect.soft([204, 404]).toContain(res.status());
}

test("foundation flow: company, memory card, agents, org chart, scope, project, task, thread, documents", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    await test.step("create the company", async () => {
      await page.goto("/companies/new");
      await page.getByLabel("Name", { exact: true }).fill(company.name);
      await expect(page.getByLabel("Slug")).toHaveValue(company.slug);
      await page.getByLabel("Mission").fill(company.mission);
      await page.getByRole("button", { name: "Create company" }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/overview$`));
      const res = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
      expect(res.ok()).toBe(true);
      const body = (await res.json()) as { id: string; hindsightBankId: string };
      companyId = body.id;
      expect(body.hindsightBankId).toBe(bankId);
    });

    await test.step("settings memory card shows the bank and its stats", async () => {
      await page.goto(`/c/${company.slug}/settings`);
      const card = page.getByTestId("memory-card");
      await expect(card).toContainText(bankId);
      for (const label of ["Memories", "Documents", "Observations", "Mental models"]) await expect(card.getByText(label, { exact: true })).toBeVisible();
      await expect(card.locator('[title="0"]')).toHaveCount(4);
      await expect(card.getByText("0 pending · 0 failed")).toBeVisible();
      await expect(card.getByText("Never", { exact: true })).toHaveCount(2);
      if (mode === "real") {
        await expect(card.getByText(/^Hindsight · \d+ms$/)).toBeVisible();
        await expect(page.getByTestId("hindsight-banner-ok")).toBeAttached();
        const cfg = await request.get(`${hindsightUrl}/v1/default/banks/${bankId}/config`);
        expect(cfg.ok()).toBe(true);
        expect(((await cfg.json()) as { config: Record<string, unknown> }).config.reflect_mission).toBe(company.mission);
      }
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

    await test.step("the report's memory scope card lists its agent and team tags", async () => {
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/agents/[0-9a-f-]+$`));
      const scope = page.getByTestId("memory-scope-card");
      await expect(scope.getByText("Reads", { exact: true })).toBeVisible();
      await expect(scope.getByText("agent:wren-ito", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("team:casey-morgan", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("company", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("Default write tag", { exact: true })).toBeVisible();
      await expect(scope).toContainText(bankId);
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
