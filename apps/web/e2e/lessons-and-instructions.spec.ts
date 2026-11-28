import { expect, test } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Part B of the memory plan. The skill page and the agent page show the lessons. With no lesson yet, each says what a
// lesson is.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E lessons ${stamp}`;
const company = { name, slug: slugify(name) };

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test.describe.serial("lessons", () => {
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
});
