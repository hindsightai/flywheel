import { copyFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { endEveryRun, liveRunOf } from "./live-run";

/*
 * Task 2.1: an agent asks the boss which voice to use. Each choice is a sample the agent handed over, and the question
 * shows a picture as well. The flow hands over real files through the agent API, and checks in the browser that each
 * sound loads and the picture draws, then picks a choice.
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
// The server reads a handed-over file from its instance directory, as it does for a real run.
const instanceDir = process.env.FLYWHEEL_INSTANCE_DIR ?? join(homedir(), ".flywheel", "default");
const fixtures = join(__dirname, "fixtures");
const SLEEP_MS = 240_000;
const stamp = Date.now().toString(36);
const name = `E2E files ${stamp}`;
const company = { name, slug: slugify(name) };

interface Hired {
  id: string;
  apiKey: { token: string };
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

test("a question shows a sample above each choice and a picture, each loads in the browser, and the boss picks one", async ({ page, request }) => {
  test.setTimeout(240_000);
  let companyId: string | null = null;
  let producer: Hired | null = null;
  const at = (path: string) => `${apiUrl}/api/v1/companies/${companyId}${path}`;
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    producer = await json<Hired>(request.post(at("/agents"), { data: { role: "designer", name: "Producer" } }));
    const hired = producer;
    await json(request.patch(at(`/agents/${hired.id}`), { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    const team = await json<{ id: string }>(request.post(at("/teams"), { data: { name: "Voices", slug: "voices", leadAgentId: hired.id, agentIds: [hired.id] } }));
    const fn = await json<{ id: string }>(request.post(at("/business-functions"), { data: { teamId: team.id, name: "Voices", slug: `voices-${stamp}` } }));
    const wake = () => json(request.post(at("/tasks"), { data: { title: "Choose the voice", businessFunctionId: fn.id, assignee: { kind: "agent", id: hired.id } } }));
    const headers = { Authorization: `Bearer ${hired.apiKey.token}`, "x-flywheel-run-id": await liveRunOf({ request, apiUrl, companyId, agentId: hired.id, sleepMs: SLEEP_MS, wake }) };
    const taskId = (await json<{ taskId: string }>(request.get(`${apiUrl}/api/v1/agents/me`, { headers }))).taskId;
    const task = await json<{ identifier: string }>(request.get(at(`/tasks/${taskId}`)));

    /** Puts a fixture in the run's own directory and hands it over. Answers the artifact's id and the URL of its bytes. */
    const handOver = async (filename: string, title: string) => {
      const own = join(instanceDir, "workspaces", companyId!, taskId);
      await mkdir(own, { recursive: true });
      await copyFile(join(fixtures, filename), join(own, filename));
      const made = await json<{ id: string; asset: { url: string; contentType: string } | null }>(request.post(`${apiUrl}/api/v1/agents/me/artifacts`, { headers, data: { title, path: filename } }));
      return { id: made.id, url: made.asset!.url, contentType: made.asset!.contentType };
    };
    const voices = [await handOver("voice-calm.wav", "Calm voice"), await handOver("voice-bright.wav", "Bright voice"), await handOver("voice-deep.wav", "Deep voice")];
    const cover = await handOver("cover.png", "Cover");
    expect(voices.map((voice) => voice.contentType)).toEqual(["audio/wav", "audio/wav", "audio/wav"]);
    expect(cover.contentType).toBe("image/png");

    const asked = await request.post(`${apiUrl}/api/v1/agents/me/tasks/${taskId}/interactions`, {
      headers,
      data: {
        kind: "questions",
        title: "Which voice do you like?",
        payload: {
          questions: [{ id: "voice", prompt: "Which voice do you like?", options: ["Calm", "Bright", "Deep"].map((label, index) => ({ id: label.toLowerCase(), label, artifactId: voices[index]!.id })) }],
          attachments: [{ artifactId: cover.id, caption: "The cover the voice goes with" }],
        },
      },
    });
    expect(asked.status(), await asked.text()).toBe(201);
    const interactionId = ((await asked.json()) as { id: string }).id;

    await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
    const card = page.getByRole("article", { name: "Which voice do you like?" });

    await test.step("each choice has its sample above it, and each sample loads", async () => {
      const players = card.locator("audio");
      await expect(players).toHaveCount(3);
      for (const [index, voice] of voices.entries()) {
        const player = players.nth(index);
        await expect(player).toHaveAttribute("src", voice.url);
        // The browser read the file's header: it knows how long the sample is.
        await expect.poll(() => player.evaluate((element: HTMLAudioElement) => (element.readyState >= 1 ? element.duration : 0))).toBeGreaterThan(0);
      }
    });

    await test.step("playing a sample plays it and picks no choice", async () => {
      const first = card.locator("audio").first();
      await expect(first).toHaveAttribute("aria-label", "Calm");
      // The play button sits at the left end of the player's controls.
      await first.click({ position: { x: 16, y: 16 } });
      await expect.poll(() => first.evaluate((element: HTMLAudioElement) => !element.paused || element.currentTime > 0)).toBe(true);
      await expect(card.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    });

    await test.step("the picture draws under its caption", async () => {
      const figure = card.locator("figure").filter({ hasText: "The cover the voice goes with" });
      const image = figure.locator("img");
      await expect(image).toHaveAttribute("src", cover.url);
      // The caption names the picture, so the picture is not read out twice.
      await expect(image).toHaveAttribute("alt", "");
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(24);
      await expect(figure.getByText("The cover the voice goes with", { exact: true })).toBeVisible();
    });

    await test.step("the boss picks a choice and the answer lands", async () => {
      await expect(card.getByRole("radio", { name: "Something else" })).toBeVisible();
      await card.getByRole("radio", { name: "Bright" }).click();
      const answered = page.waitForResponse((res) => res.url().includes(`/interactions/${interactionId}/respond`) && res.request().method() === "POST");
      await card.getByRole("button", { name: "Submit" }).click();
      expect((await answered).ok()).toBe(true);
      const items = (await json<{ items: Array<{ id: string; status: string; result: { answers: Array<{ optionIds: string[] }> } | null }> }>(request.get(at(`/tasks/${taskId}/interactions`)))).items;
      expect(items.find((item) => item.id === interactionId)).toMatchObject({ status: "answered", result: { answers: [{ optionIds: ["bright"] }] } });
    });

    await test.step("a request to approve shows its picture", async () => {
      const approval = await request.post(`${apiUrl}/api/v1/agents/me/approvals`, { headers, data: { title: "Use this cover", taskIds: [taskId], attachments: [{ artifactId: cover.id, caption: "The cover for the post" }] } });
      expect(approval.status(), await approval.text()).toBe(201);
      await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
      const asking = page.getByRole("article", { name: "Use this cover" });
      const image = asking.locator("figure").filter({ hasText: "The cover for the post" }).locator("img");
      await expect(image).toHaveAttribute("src", cover.url);
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(24);
      await expect(asking.getByRole("button", { name: "Approve" })).toBeVisible();
    });
  } finally {
    if (companyId && producer) await endEveryRun(request, apiUrl, companyId, [producer.id]);
    if (companyId) expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  }
});
