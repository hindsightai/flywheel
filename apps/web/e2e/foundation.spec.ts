import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { deriveTaskKey, slugify } from "@hindsight-os/shared";

// Roadmap P0, as one test: create company (name only; description behind More) → settings: mission, slug and task key
// behind Advanced → hire a CEO from the role alone and an engineer by name whose manager defaults to the CEO → org chart →
// the engineer's page (role badge, seeded charter, no copy about runs) → project and task (project picked behind More,
// task starts in Todo) → comment → documents → inbox (unread, read on open, dismiss, sidebar count). Memory provisioning
// is asserted through the API only; the UI never shows it (spec §13).
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E ${stamp}`;
// The form derives the slug from the name the same way, so the test and the app agree on the company's URL.
const company = { name, slug: slugify(name), description: "Playwright's company.", mission: "Ship one great video a week." };
const bankId = `hos-${company.slug}`;

interface AgentJson {
  id: string;
  role: string;
  name: string;
  title: string;
  charter: string;
  status: string;
  reportsToAgentId: string | null;
}

/** Picks the role tile, types the name only when given, chooses a manager behind More only when given. */
async function hire(page: Page, agent: { role: string; name?: string; manager?: string }) {
  await page.getByRole("button", { name: "Hire agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Hire agent" });
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveCount(0);
  await dialog.getByRole("radio", { name: agent.role, exact: true }).click();
  if (agent.name) await dialog.getByLabel("Name", { exact: true }).fill(agent.name);
  if (agent.manager) {
    await dialog.getByRole("button", { name: "More" }).click();
    await dialog.getByRole("combobox", { name: "Manager" }).click();
    await page.getByRole("option", { name: new RegExp(agent.manager) }).click();
  }
  await dialog.getByRole("button", { name: "Hire agent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: agent.name ?? agent.role, exact: true })).toBeVisible();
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

test("P0 flow: company, settings, agents by role, org chart, project, task, thread, documents, inbox", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    await test.step("create the company from a name; the description waits behind More", async () => {
      await page.goto("/companies/new");
      await expect(page.getByRole("textbox")).toHaveCount(1);
      await page.getByLabel("Name", { exact: true }).fill(company.name);
      await page.getByRole("button", { name: "More" }).click();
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

    await test.step("settings: save the mission; slug and task key behind Advanced; no memory internals", async () => {
      await page.goto(`/c/${company.slug}/settings`);
      await expect(page.getByTestId("memory-card")).toHaveCount(0);
      await expect(page.getByRole("slider")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
      await expect(page.getByLabel("Slug")).toHaveCount(0);
      await page.getByRole("button", { name: "Advanced" }).click();
      await expect(page.getByLabel("Slug")).toHaveValue(company.slug);
      await expect(page.getByLabel("Task key")).toHaveValue(deriveTaskKey(company.slug));
      await page.getByLabel("Mission").fill(company.mission);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Company saved")).toBeVisible();
      const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}`);
      expect(res.ok()).toBe(true);
      expect(((await res.json()) as { mission: string }).mission).toBe(company.mission);
    });

    await test.step("hire a CEO from the role alone, then an engineer by name whose manager defaults to the CEO", async () => {
      await page.goto(`/c/${company.slug}/agents`);
      await hire(page, { role: "CEO" });
      await hire(page, { role: "Engineer", name: "Wren Ito" });
      const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: /Wren Ito/ }) });
      await expect(row).toContainText("CEO");
      await expect(row).toContainText("Software Engineer");
      const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}/agents`);
      const agents = ((await res.json()) as { items: AgentJson[] }).items;
      const ceo = agents.find((a) => a.role === "ceo");
      const wren = agents.find((a) => a.name === "Wren Ito");
      expect(ceo).toMatchObject({ name: "CEO", title: "Chief Executive Officer", status: "active", reportsToAgentId: null });
      expect(ceo?.charter).toContain("# Chief Executive Officer");
      expect(wren).toMatchObject({ role: "engineer", title: "Software Engineer", status: "active", reportsToAgentId: ceo?.id });
      expect(wren?.charter).toContain("# Software Engineer");
    });

    await test.step("org chart shows the tree", async () => {
      await page.goto(`/c/${company.slug}/org`);
      const root = page.getByRole("tree").getByRole("treeitem").first();
      await expect(root.getByRole("link", { name: /CEO/ })).toBeVisible();
      const reports = root.getByRole("group");
      await expect(reports.getByRole("link", { name: /Wren Ito/ })).toBeVisible();
      await reports.getByRole("link", { name: /Wren Ito/ }).click();
    });

    await test.step("the engineer's page shows the role, the seeded charter, its manager, and no memory internals", async () => {
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/agents/[0-9a-f-]+$`));
      await expect(page.getByRole("heading", { name: "Wren Ito" })).toBeVisible();
      await expect(page.getByText("Engineer", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Charter" })).toHaveValue(/# Software Engineer/);
      await expect(page.getByText(/once runs arrive/)).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "Manager" })).toContainText("CEO");
      await expect(page.getByTestId("memory-scope-card")).toHaveCount(0);
      await expect(page.getByText("agent:wren-ito")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
    });

    await test.step("create a project and a task; the task starts in Todo", async () => {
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
      await expect(taskDialog.getByRole("textbox")).toHaveCount(2);
      await taskDialog.getByLabel("Title", { exact: true }).fill("Write the launch script");
      await taskDialog.getByRole("button", { name: "More" }).click();
      await taskDialog.getByRole("combobox", { name: "Project" }).click();
      // The option's accessible name is its ItemText (the project key); the name shows as a description below it.
      await page.getByRole("option", { name: "LAU", exact: true }).click();
      await taskDialog.getByRole("button", { name: "Create task" }).click();
      await expect(taskDialog).toBeHidden();
      const created = await request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/by-identifier/LAU-1`);
      expect(((await created.json()) as { status: string }).status).toBe("todo");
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
      const doc = panel.getByRole("article");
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

    await test.step("inbox: assigned work is unread, read on open, dismissable, and counted in the sidebar", async () => {
      // Still on LAU-1. Assigning it to the operator is activity after the page's read mark, so the inbox shows it unread.
      await page.getByRole("combobox", { name: "Assignee" }).click();
      await page.getByRole("option", { name: "Operator" }).click();
      await expect(page.getByText("Task updated")).toBeVisible();
      await page.goto(`/c/${company.slug}/inbox`);
      const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /LAU-1/ }) });
      await expect(row).toContainText("Unread");
      await expect(page.getByRole("link", { name: /Inbox/ })).toContainText("1");
      // The read mark fires in an effect after the by-identifier fetch; wait for it before leaving, or the inbox races it.
      const read = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/read") && r.status() === 204);
      await row.getByRole("link", { name: /LAU-1/ }).click();
      await expect(page).toHaveURL(new RegExp(`/tasks/LAU-1$`));
      await read;
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Unread");
      await expect(page.getByRole("link", { name: /Inbox/ })).toHaveText(/^Inbox$/);
      await row.getByRole("button", { name: "Dismiss LAU-1" }).click();
      await expect(page.getByText("Nothing needs you")).toBeVisible();
    });
  } finally {
    await removeCompany(request, companyId);
  }
});

/**
 * The shell is one viewport tall and `main` does the scrolling. Two things broke that, and neither was visible to
 * any unit test because both are about measured layout rather than markup.
 *
 * Tailwind's `sr-only` is `position: absolute`. With no positioned ancestor, a hidden label far down a long thread
 * was laid out in *document* coordinates — y=2973 — outside the scroller's clip, so the document grew to about
 * three thousand pixels for a label nobody can see. That is a second scrollbar, and dragging it drags the whole
 * shell up and leaves bare background underneath.
 *
 * And the sidebar's nav is a fixed height that neither shrank nor scrolled, so on a short window it hung out of its
 * own column: at 620px the collapse control sat 293 pixels below the sidebar, on the page background.
 *
 * Short viewports are where both show, so this checks one that is genuinely short.
 */
test.describe("the shell is exactly one viewport tall", () => {
  for (const height of [900, 620]) {
    test(`at ${height}px: the window does not scroll and the sidebar stays inside itself`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height });
      await page.goto(`/c/${company.slug}/tasks`);
      await expect(page.locator("aside").first()).toBeVisible();

      const measured = await page.evaluate(() => {
        window.scrollTo(0, 5000);
        const aside = document.querySelector("aside")!;
        const main = document.querySelector("main")!;
        return {
          windowScrolled: window.scrollY,
          documentHeight: document.documentElement.scrollHeight,
          viewport: window.innerHeight,
          footerBelowSidebar: Math.round(aside.lastElementChild!.getBoundingClientRect().bottom - aside.getBoundingClientRect().bottom),
          mainIsTheScroller: main.scrollHeight >= main.clientHeight,
        };
      });

      // Nothing outgrows the page: one scrollbar, and it belongs to `main`.
      expect(measured.windowScrolled).toBe(0);
      expect(measured.documentHeight).toBe(measured.viewport);
      // Nothing hangs out of the sidebar onto the page background.
      expect(measured.footerBelowSidebar).toBeLessThanOrEqual(0);
      expect(measured.mainIsTheScroller).toBe(true);
    });
  }
});
