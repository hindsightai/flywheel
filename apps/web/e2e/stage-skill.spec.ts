import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";

// The stages page of a function. A stage shows the skill that its owner follows, in full, and the history of the
// skill. The person picks the skill of a stage from "None", the skills of the organization and the skills of the
// team of the function. The person compares 2 versions of the skill part by part.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E stage skill ${stamp}`;
const company = { name, slug: slugify(name) };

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

const skillMd = (slug: string, description: string, body = "Do the work.") => `---\nname: ${slug}\ndescription: ${description}\n---\n\n# ${slug}\n\n${body}\n`;

interface Hired {
  id: string;
  apiKey: { token: string };
}

interface PipelineRead {
  id: string;
  stages: { id: string; key: string; skillId: string | null }[];
}

test.describe.serial("the skill of a stage", () => {
  let companyId = "";
  let pipelineId = "";
  let writer: Hired;
  const stagesUrl = () => `/c/${company.slug}/pipelines/${pipelineId}/settings`;
  const write = (agent: Hired, request: APIRequestContext, slug: string, reason: string, body?: string) =>
    json(request.post(`${apiUrl}/api/v1/agents/me/skills`, { headers: { Authorization: `Bearer ${agent.apiKey.token}` }, data: { slug, reason, files: [{ path: "SKILL.md", body: skillMd(slug, "Do one piece of the work.", body) }] } }));

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    const base = `${apiUrl}/api/v1/companies/${companyId}`;
    writer = await json<Hired>(request.post(`${base}/agents`, { data: { role: "engineer", name: "Writer" } }));
    const seller = await json<Hired>(request.post(`${base}/agents`, { data: { role: "engineer", name: "Seller" } }));
    const pipeline = await json<PipelineRead>(
      request.post(`${base}/pipelines`, {
        data: {
          key: `drafts-${stamp}`,
          name: "Drafts",
          stages: [
            { key: "draft", name: "Draft", position: 0, ownerAgentId: writer.id, description: "The piece, written against the outline, with a link to its preview." },
            { key: "done", name: "Done", position: 1, isTerminal: true },
          ],
        },
      }),
    );
    pipelineId = pipeline.id;
    const [draft, done] = pipeline.stages;
    await json(request.put(`${base}/pipelines/${pipelineId}/transitions`, { data: { transitions: [{ fromStageId: draft!.id, toStageId: done!.id }] } }));
    const team = await json<{ id: string }>(request.post(`${base}/teams`, { data: { name: "Drafting team", slug: `drafting-${stamp}`, agentIds: [writer.id] } }));
    await json(request.post(`${base}/teams`, { data: { name: "Other team", slug: `other-${stamp}`, agentIds: [seller.id] } }));
    // An organization skill, and a skill of each team. An agent writes a skill for its own team.
    await json(request.post(`${base}/skills`, { data: { files: [{ path: "SKILL.md", body: skillMd("plain-writing", "Write in short sentences.") }] } }));
    await write(writer, request, "drafting-a-piece", "The team needs a skill for this work.", "Read the outline first.\n\n## Write the piece\n\nWrite the piece in short sentences.");
    await write(seller, request, "selling", "The team needs a skill for this work.");
    const fn = await json<{ id: string }>(request.post(`${base}/business-functions`, { data: { teamId: team.id, name: "Drafting", slug: `drafting-work-${stamp}`, pipelineId } }));
    await json(request.post(`${base}/rules`, { data: { businessFunctionId: fn.id, text: "Hold every piece for my approval before it goes out.", act: "send_out_deliverable" } }));
  });

  test.afterAll(async ({ request }) => {
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the person picks a skill for a stage, and the stage keeps it", async ({ page, request }) => {
    await page.goto(stagesUrl());
    const stage = page.getByTestId(/^stage-/);
    await expect(stage.getByRole("heading", { level: 2, name: "Draft" })).toBeVisible();
    await expect(stage.getByText("This stage has no skill. The owner gets no method for this stage.")).toBeVisible();
    await stage.getByRole("button", { name: "Choose a skill" }).click();
    await expect(page.getByRole("menuitemradio")).toHaveText(["None", "plain-writing", "drafting-a-piece"]);
    await page.getByRole("menuitemradio", { name: "drafting-a-piece" }).click();
    await expect(stage.getByTestId("skill-text")).toContainText("Write the piece in short sentences.");
    await expect
      .poll(async () => (await json<PipelineRead>(request.get(`${apiUrl}/api/v1/companies/${companyId}/pipelines/${pipelineId}`))).stages.find((entry) => entry.key === "draft")?.skillId ?? null)
      .not.toBeNull();
    await page.reload();
    await expect(page.getByTestId(/^stage-/).getByTestId("skill-text")).toContainText("Write the piece in short sentences.");
    await expect(page.getByRole("button", { name: "Use another skill" })).toBeVisible();
  });

  test("the person opens a stage, reads its skill and its history, and compares 2 versions", async ({ page, request }) => {
    await write(writer, request, "drafting-a-piece", "The person asked for a check of each link.", "Read the outline first.\n\n## Write the piece\n\nWrite the piece in short sentences, in the voice of the style guide.\n\n## Check the links\n\nOpen each link and confirm that it loads.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(stagesUrl());
    await page.getByRole("button", { name: /^Done/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Done" })).toBeVisible();
    await page.getByRole("button", { name: /^Draft/ }).click();

    const stage = page.getByTestId(/^stage-/);
    await expect(stage.getByRole("heading", { level: 2, name: "Draft" })).toBeVisible();
    await expect(stage.getByText("The piece, written against the outline, with a link to its preview.")).toBeVisible();
    await expect(stage.getByTestId("skill-text")).toContainText("Open each link and confirm that it loads.");
    await expect(stage.getByText("Version 2. Writer wrote it on")).toBeVisible();

    const row = stage.getByRole("listitem").filter({ hasText: "Writer wrote version 2 of the skill." });
    await expect(row).toContainText("Added 1 part. Changed 1 of 2 parts.");
    await expect(row).toContainText("The reason that Writer gave: The person asked for a check of each link.");
    await expect(row.getByRole("button", { name: "Go back to version 1" })).toBeVisible();
    await expect(stage.getByText("Stage 1 of 2. The work goes to Done next.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Your approval" })).toBeVisible();
    await shot(page, "stage-open");

    await row.getByRole("button", { name: "Compare with version 1" }).click();
    const compare = page.getByRole("dialog", { name: "Version 1 and version 2 of drafting-a-piece" });
    await expect(compare.getByText("1 changed, 1 added, 0 removed, 1 same.")).toBeVisible();
    const changed = compare.getByRole("listitem").filter({ hasText: "Write the piece" });
    await expect(changed).toContainText("Changed");
    await expect(changed).toContainText("Write the piece in short sentences.");
    await expect(changed).toContainText("Write the piece in short sentences, in the voice of the style guide.");
    await expect(compare.getByRole("listitem").filter({ hasText: "Check the links" })).toContainText("Added");
    await shot(page, "compare");

    if (!shots) return;
    await loadInTheme(page, "dark");
    await expect(page.getByTestId("skill-text")).toBeVisible();
    await shot(page, "stage-open");
    await page.getByRole("button", { name: "Compare with version 1" }).click();
    await expect(page.getByRole("dialog").getByText("1 changed, 1 added, 0 removed, 1 same.")).toBeVisible();
    await shot(page, "compare");
  });

  test("at phone width the order is the first screen, a stage is the second screen, and nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(stagesUrl());
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const main = page.locator("main");
    const insideMain = () => main.evaluate((element) => element.scrollWidth - element.clientWidth);
    await expect(page.getByRole("heading", { level: 2, name: "Order" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Draft" })).toBeHidden();
    expect(await sideways()).toBeLessThanOrEqual(0);
    expect(await insideMain()).toBeLessThanOrEqual(0);
    await shot(page, "order");

    await page.getByRole("button", { name: /^Draft/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Draft" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Order" })).toBeHidden();
    await expect(page.getByTestId("skill-text")).toBeVisible();
    expect(await sideways()).toBeLessThanOrEqual(0);
    expect(await insideMain()).toBeLessThanOrEqual(0);
    await shot(page, "stage-open");
    await page.getByRole("button", { name: "Compare with version 1" }).click();
    await expect(page.getByRole("dialog").getByText("1 changed, 1 added, 0 removed, 1 same.")).toBeVisible();
    await shot(page, "compare");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Stages", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Order" })).toBeVisible();

    if (!shots) return;
    await loadInTheme(page, "dark");
    await page.getByRole("button", { name: /^Draft/ }).click();
    await expect(page.getByTestId("skill-text")).toBeVisible();
    await shot(page, "stage-open");
  });
});
