import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Task A4 of the memory plan: a stage names the skill its tasks use. The person picks it on the stage settings. The list
// holds "None", the skills of the organization, and the skills of the function's team. A skill of another team is not
// in it.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E stage skill ${stamp}`;
const company = { name, slug: slugify(name) };

/**
 * With `HOS_E2E_SHOTS` set to a folder, the screen is saved there at 1280 pixels wide, in the light theme and in the
 * dark theme. The page loads again in each theme, so no color is caught in its transition.
 */
async function shotBothThemes(page: Page, what: string, ready: string[]) {
  const folder = process.env.HOS_E2E_SHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.reload();
    for (const text of ready) await page.getByText(text, { exact: true }).first().waitFor();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.screenshot({ path: join(folder, `${what}-${colorScheme}-1280.png`), fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

const skillMd = (slug: string, description: string) => `---\nname: ${slug}\ndescription: ${description}\n---\n\n# ${slug}\n\nDo the work.\n`;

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

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    const base = `${apiUrl}/api/v1/companies/${companyId}`;
    const pipeline = await json<PipelineRead>(
      request.post(`${base}/pipelines`, {
        data: { key: `drafts-${stamp}`, name: "Drafts", stages: [{ key: "draft", name: "Draft", position: 0 }, { key: "done", name: "Done", position: 1, isTerminal: true }] },
      }),
    );
    pipelineId = pipeline.id;
    const writer = await json<Hired>(request.post(`${base}/agents`, { data: { role: "engineer", name: "Writer" } }));
    const seller = await json<Hired>(request.post(`${base}/agents`, { data: { role: "engineer", name: "Seller" } }));
    const team = await json<{ id: string }>(request.post(`${base}/teams`, { data: { name: "Drafting team", slug: `drafting-${stamp}`, agentIds: [writer.id] } }));
    await json(request.post(`${base}/teams`, { data: { name: "Other team", slug: `other-${stamp}`, agentIds: [seller.id] } }));
    // An organization skill, and a skill of each team. An agent writes a skill for its own team.
    await json(request.post(`${base}/skills`, { data: { files: [{ path: "SKILL.md", body: skillMd("plain-writing", "Write in short sentences.") }] } }));
    const write = (agent: Hired, slug: string) =>
      json(request.post(`${apiUrl}/api/v1/agents/me/skills`, { headers: { Authorization: `Bearer ${agent.apiKey.token}` }, data: { slug, reason: "The team needs a skill for this work.", files: [{ path: "SKILL.md", body: skillMd(slug, "Do one piece of the work.") }] } }));
    await write(writer, "drafting-a-piece");
    await write(seller, "selling");
    await json(request.post(`${base}/business-functions`, { data: { teamId: team.id, name: "Drafting", slug: `drafting-work-${stamp}`, pipelineId } }));
  });

  test.afterAll(async ({ request }) => {
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the person picks a skill for a stage, and the stage keeps it", async ({ page, request }) => {
    await page.goto(`/c/${company.slug}/pipelines/${pipelineId}/settings`);
    const trigger = page.getByRole("combobox", { name: "Skill" }).first();
    await expect(trigger).toHaveText("None");
    await trigger.click();
    const options = page.getByRole("option");
    await expect(options).toHaveText(["None", "plain-writing", "drafting-a-piece"]);
    await page.getByRole("option", { name: "drafting-a-piece" }).click();
    await expect(trigger).toHaveText("drafting-a-piece");
    await expect
      .poll(async () => (await json<PipelineRead>(request.get(`${apiUrl}/api/v1/companies/${companyId}/pipelines/${pipelineId}`))).stages.find((stage) => stage.key === "draft")?.skillId ?? null)
      .not.toBeNull();
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Skill" }).first()).toHaveText("drafting-a-piece");
    await shotBothThemes(page, "stage-skill", ["drafting-a-piece", "Stages"]);
  });
});
