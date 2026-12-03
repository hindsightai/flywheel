import { expect, test } from "@playwright/test";
const api = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}/api/v1`;
for (const width of [1280, 390]) {
  test(`the boss can reply to the catalog introduction at ${width}px`, async ({ request, page }) => {
    await page.setViewportSize({ width, height: 900 });
    const slug = "inbox-" + crypto.randomUUID().slice(0, 8);
    const company = await request.post(api + "/companies", { data: { name: slug, slug } });
    expect(company.ok()).toBeTruthy();
    const { id } = await company.json();
    const install = await request.post(api + `/companies/${id}/solutions/run-a-youtube-channel/instantiate`, {
      data: { name: "Studio YouTube", variables: { team_name: "Studio" }, team: { kind: "new", name: "Studio" } },
    });
    expect(install.ok(), await install.text()).toBeTruthy();
    const made = await install.json();
    await page.goto(`/c/${slug}/inbox?view=messages&item=${made.introductionTaskId}`);
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Hi boss, I’m your team lead for Studio");
    await page.getByLabel("Reply", { exact: true }).fill("Focus the pilot on founders.");
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Focus the pilot on founders.");
    await page.reload();
    await expect(page.getByRole("article", { name: "Inbox message", exact: true })).toContainText("Focus the pilot on founders.");
    await page.getByRole("button", { name: "New message", exact: true }).click();
    await expect(page.getByLabel("Subject", { exact: true })).toBeVisible();
  });
}

test("respond to a required question and dismiss optional feedback from Inbox", async ({ request, page }) => {
  test.setTimeout(150000);
  const { liveRunOf, endEveryRun } = await import("./live-run");
  const slug = "inbox-actions-" + crypto.randomUUID().slice(0, 8);
  const { id: companyId } = await (await request.post(api + "/companies", { data: { name: slug, slug } })).json();
  const base = api + "/companies/" + companyId;
  const agent = await (await request.post(base + "/agents", { data: { role: "researcher", name: "Research" } })).json();
  const apiUrl = api.replace("/api/v1", "");
  const sleepMs = 240000;
  try {
    await request.patch(base + "/agents/" + agent.id, { data: { harness: { kind: "fake", config: { sleepMs } } } });
    const wake = async () => {
      await request.post(base + "/tasks", { data: { title: "Choose the first audience", assignee: { kind: "agent", id: agent.id } } });
    };
    const runId = await liveRunOf({ request, apiUrl, companyId, agentId: agent.id, sleepMs, wake });
    const headers = { Authorization: "Bearer " + agent.apiKey.token, "x-hos-run-id": runId };
    const { taskId } = await (await request.get(api + "/agents/me", { headers })).json();
    const ask = async (stopsTheTask: boolean, title: string) => {
      const res = await request.post(api + `/agents/me/tasks/${taskId}/interactions`, {
        headers,
        data: {
          kind: "questions",
          title,
          payload: {
            stopsTheTask,
            questions: [
              {
                id: "audience",
                prompt: title,
                options: [
                  { id: "founders", label: "Founders" },
                  { id: "editors", label: "Editors" },
                ],
              },
            ],
            ...(!stopsTheTask ? { feedback: { currentCourse: "I’m outlining the pilot for founders." } } : {}),
          },
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
      return (await res.json()).id;
    };
    const invitation = await ask(false, "Any feedback on the pilot?");
    await page.goto(`/c/${slug}/inbox?view=feedback&item=${invitation}`);
    const pane = page.getByRole("article", { name: "Inbox message", exact: true });
    await expect(pane).toContainText("I’m outlining the pilot for founders.");
    await pane.getByRole("button", { name: "Dismiss" }).click();
    await expect(pane).toContainText("dismissed");
    const question = await ask(true, "Who should see the pilot?");
    await page.goto(`/c/${slug}/inbox?view=required&item=question:${question}`);
    await pane.getByText("Founders", { exact: true }).click();
    await pane.getByRole("button", { name: "Submit" }).click();
    await expect(pane).toContainText("answered");
    await page.getByRole("button", { name: "Resolved", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Resolved" })).toContainText("Who should see the pilot?");
  } finally {
    await endEveryRun(request, apiUrl, companyId, [agent.id]);
  }
});
