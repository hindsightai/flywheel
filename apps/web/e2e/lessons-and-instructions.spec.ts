import { expect, test } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Part B of the memory plan. The skill page and the agent page show the lessons. With no lesson yet, each says what a
// lesson is. The team's settings hold its instructions: the person adds, edits and removes a line. The texts are
// placeholders. They say nothing about how any team works.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E lessons ${stamp}`;
const company = { name, slug: slugify(name) };

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test.describe.serial("lessons and team instructions", () => {
  let companyId = "";
  let skillId = "";
  let agentId = "";
  let teamSlug = "";

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    const base = `${apiUrl}/api/v1/companies/${companyId}`;
    agentId = (await json<{ id: string }>(request.post(`${base}/agents`, { data: { role: "engineer", name: "Writer" } }))).id;
    teamSlug = (await json<{ slug: string }>(request.post(`${base}/teams`, { data: { name: "Drafting", slug: `drafting-${stamp}`, agentIds: [agentId] } }))).slug;
    skillId = (await json<{ id: string }>(request.post(`${base}/skills`, { data: { files: [{ path: "SKILL.md", body: "---\nname: doing-a-thing\ndescription: x\n---\n\n# doing-a-thing\n" }] } }))).id;
  });

  test.afterAll(async ({ request }) => {
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the skill page and the agent page show the lessons", async ({ page }) => {
    await page.goto(`/c/${company.slug}/skills/studio/${skillId}`);
    const skillLessons = page.getByTestId("lessons");
    await expect(skillLessons.getByRole("heading", { name: "Lessons" })).toBeVisible();
    await expect(skillLessons.getByText("No lessons yet")).toBeVisible();

    await page.goto(`/c/${company.slug}/teams/${teamSlug}/agents/${agentId}/skills`);
    const agentLessons = page.getByTestId("lessons");
    await expect(agentLessons.getByText("Writer reads these lessons on every run, the most repeated first, until 2,000 characters are full. The lessons of each skill of Writer reach it with the skill.")).toBeVisible();
    await expect(agentLessons.getByText("No lessons yet")).toBeVisible();
  });

  test("the person adds, edits and removes a team instruction", async ({ page, request }) => {
    await page.goto(`/c/${company.slug}/teams/${teamSlug}/settings/instructions`);
    const section = page.getByTestId("team-instructions");
    await expect(section.getByText("No instructions yet")).toBeVisible();
    await section.getByLabel("Add an instruction").fill("Line one");
    await section.getByRole("button", { name: "Add" }).click();
    const row = section.getByTestId("team-instruction").filter({ hasText: "Line one" });
    await expect(row).toBeVisible();
    await expect(row.getByText(/added it on/)).toBeVisible();
    // Plan Task F3: the run prompt holds the line, and the line says so.
    await expect(row.getByText("An agent reads this line on every run of this team's work.")).toBeVisible();

    await row.getByRole("button", { name: "Edit the instruction: Line one" }).click();
    await row.getByLabel("Instruction").fill("Line one, changed");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(section.getByText("Line one, changed")).toBeVisible();

    await page.reload();
    await section.getByRole("button", { name: "Remove the instruction: Line one, changed" }).click();
    await expect(section.getByText("No instructions yet")).toBeVisible();
    const teams = await json<{ items: { id: string; slug: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/teams`));
    const teamId = teams.items.find((team) => team.slug === teamSlug)!.id;
    expect((await json<{ items: unknown[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/teams/${teamId}/instructions`))).items).toEqual([]);
  });
});
