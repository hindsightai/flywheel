import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsightai/shared";
import { openNeedsAction } from "./inbox";
import { endEveryRun } from "./live-run";

// Roadmap P3 as one flow: hire an agent, take its key from the 201, have it ask for an approval over the agent door
// and a question on its task, answer both in the UI, and watch the task's sentence appear and clear — then let one
// real run cross a budget and answer the hard stop the way the operator would. The agent API is driven directly
// (Playwright is the operator, not the agent), so no run is needed except where a run is the thing being tested.
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E gov ${stamp}`;
const company = { name, slug: slugify(name) };

async function removeCompany(request: APIRequestContext, id: string | null) {
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  // A 409 is a lock conflict, and the server says to send the same request again. A run that ends at the same time
  // still writes its last rows.
  let status = 409;
  for (let attempt = 0; attempt < 3 && status === 409; attempt += 1) status = (await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`)).status();
  // Soft so a cleanup failure never masks the step that actually failed.
  expect.soft([204, 404]).toContain(status);
}

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

interface BudgetPolicyJson {
  amountCents: number;
  observedCents: number;
  state: "ok" | "warning" | "hard_stop";
}

test("P3 flow: an approval, a question, and a budget hard stop, asked by an agent and answered by the operator", async ({ page, request }) => {
  let companyId: string | null = null;
  let agentId: string | null = null;
  try {
    // The company, the agent, and the task are set up through the API: the UI paths for all three are the P0 flow's job.
    const created = await request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } });
    expect(created.ok()).toBe(true);
    companyId = ((await created.json()) as { id: string }).id;

    const hired = await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } });
    expect(hired.status()).toBe(201);
    // The plaintext key is in the hire's 201 body, this once (Task 1 of P2).
    const agent = (await hired.json()) as { id: string; apiKey: { token: string } };
    agentId = agent.id;
    const token = agent.apiKey.token;
    expect(token).toBeTruthy();
    const asAgent = { Authorization: `Bearer ${token}` };

    const task = await json<{ id: string; identifier: string }>(
      request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Launch the site", assignee: { kind: "agent", id: agent.id } } }),
    );

    /** No run of this agent is in flight. The budget step needs a known spend, and a run in flight would move it. */
    const quiet = async () => {
      await expect
        .poll(async () => (await json<{ items: unknown[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`))).items.length, { timeout: 60_000 })
        .toBe(0);
    };

    await test.step("the agent asks for an approval with the thing it wants approved", async () => {
      // The governance door takes a key and no run: no x-flywheel-run-id header here.
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/approvals`, {
        headers: asAgent,
        data: {
          title: "Publish the launch post",
          rationale: "The copy is final.",
          subject: { kind: "post", body: "The new site is live.", account: "linkedin:acme", scheduledAt: null },
          taskIds: [task.id],
        },
      });
      expect(asked.status()).toBe(201);
    });

    await test.step("Needs action lists one request to approve, and the message links to its task", async () => {
      const list = await openNeedsAction(page, company.slug);
      const row = list.getByRole("button", { name: /Publish the launch post/ });
      await expect(row).toHaveCount(1);
      await row.click();
      await expect(page.getByRole("article", { name: "Inbox message" })).toContainText("The new site is live.");
    });

    await test.step("the task opens on the request card, which shows the post and the reason", async () => {
      await page.getByRole("link", { name: `View source task · ${task.identifier}` }).click();
      const card = page.getByRole("article", { name: "Publish the launch post" });
      // Allowed enhancement 2: the thing itself, not an identifier.
      // The act line quotes the post too, so the post's own text is matched exactly.
      await expect(card.getByText("The new site is live.", { exact: true })).toBeVisible();
      await expect(card.getByText("The copy is final.")).toBeVisible();
      for (const button of ["Approve", "Ask for a change"]) await expect(card.getByRole("button", { name: button })).toBeVisible();
      await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    });

    await test.step("approving on the card clears the sentence and the row", async () => {
      // The answer has to land before the page changes, or the navigation cancels it.
      const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
      await page.getByRole("article", { name: "Publish the launch post" }).getByRole("button", { name: "Approve" }).click();
      expect((await accepted).ok()).toBe(true);
      await expect(page.getByRole("article", { name: "Publish the launch post" }).getByRole("button", { name: "Approve" })).toHaveCount(0);
      await expect(page.locator('[data-blocked-code="approval_pending"]')).toHaveCount(0);
      const list = await openNeedsAction(page, company.slug);
      await expect(list.getByRole("button", { name: /Publish the launch post/ })).toHaveCount(0);
    });

    /**
     * Allowed enhancement 2 again, for the subject an operator sees most: a hire. The charter is markdown, and it
     * used to be dropped into a paragraph — every heading and bullet run together into one wall. This is the only
     * place that can prove it is parsed: jest maps react-markdown to a stub that renders its source as text, so the
     * unit test can only prove the renderer is reached. Here the real one runs.
     */
    await test.step("a hire's charter is rendered as the document it is", async () => {
      const hireTask = await json<{ id: string; identifier: string }>(
        request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Staff the launch", assignee: { kind: "agent", id: agent.id } } }),
      );
      const charter = "# Chief Marketing Officer\n\nYou are the CMO of this company.\n\n## What you own\n\n- Positioning and messaging\n- Channels and campaigns\n";
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/approvals`, {
        headers: asAgent,
        data: { title: "Hire a Chief Marketing Officer", subject: { kind: "hire", name: "Casey Lin", role: "marketing", title: "Chief Marketing Officer", charter }, taskIds: [hireTask.id] },
      });
      expect(asked.status()).toBe(201);

      await page.goto(`/c/${company.slug}/tasks/${hireTask.identifier}`);
      const card = page.getByRole("article", { name: "Hire a Chief Marketing Officer" });
      await expect(card.getByRole("heading", { name: "What you own" })).toBeVisible();
      await expect(card.getByRole("listitem").filter({ hasText: "Positioning and messaging" }).first()).toBeVisible();
      // The giveaway of the old rendering: the markup itself, on screen.
      await expect(page.getByText("## What you own")).toHaveCount(0);
      await expect(card.getByText("Casey Lin", { exact: true })).toBeVisible();
      const accepted = page.waitForResponse((res) => res.url().includes("/accept") && res.request().method() === "POST");
      await card.getByRole("button", { name: "Approve" }).click();
      expect((await accepted).ok()).toBe(true);
      await expect(page.locator('[data-blocked-code="approval_pending"]')).toHaveCount(0);
    });

    await test.step("the agent asks a question on the task and the operator answers it on the card", async () => {
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/tasks/${task.id}/interactions`, {
        headers: asAgent,
        data: {
          kind: "questions",
          title: "Which headline?",
          payload: { questions: [{ id: "q1", prompt: "Which headline?", options: [{ id: "a", label: "We are live" }, { id: "b", label: "Hello world" }] }] },
        },
      });
      expect(asked.status()).toBe(201);

      await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
      // The question waits on the task as its own card. The task strip leaves the sentence out, because the card says it.
      await expect(page.getByRole("region", { name: "Waiting on you" }).getByRole("article", { name: "Which headline?" })).toBeVisible();
      await page.getByRole("radio", { name: "We are live" }).click();
      await page.getByRole("button", { name: "Submit" }).click();
      await expect(page.locator('[data-blocked-code="question_pending"]')).toHaveCount(0);
      // The thread is the record of what was asked and what was answered; the live form is gone.
      await expect(page.getByRole("list", { name: "Thread" }).getByRole("article", { name: "Which headline?" })).toContainText("We are live");
      // There is no operator cancel and no dismiss on a question.
      await expect(page.getByRole("button", { name: "Cancel question" })).toHaveCount(0);
    });

    await test.step("the agent is woken for each answer: the approval it waited on and the question it asked", async () => {
      // An approve request and a question are both requests, and each answer wakes the agent with question_answered.
      await expect
        .poll(
          async () => (await json<{ items: { reason: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/wakes`))).items.filter((w) => w.reason === "question_answered").length,
          { timeout: 30_000 },
        )
        .toBeGreaterThanOrEqual(1);
    });

    await test.step("a budget hard stop asks one question with two answers", async () => {
      await quiet();
      const setBudget = (amountCents: number) =>
        json<BudgetPolicyJson>(request.put(`${apiUrl}/api/v1/companies/${companyId}/budgets`, { data: { scopeKind: "agent", scopeId: agent.id, amountCents } }));
      // A limit a cent above what the agent has already spent this month: the next run is admitted, and crosses it when
      // it finishes. (A limit at or under the spend would be refused at admission instead, which opens no incident.)
      const probe = await setBudget(1_000_000);
      let policy = await setBudget(Math.ceil(probe.observedCents) + 1);
      // A run that finished between the two writes makes the probe stale; read what the policy itself observed and retry.
      for (let attempt = 0; attempt < 5 && policy.state === "hard_stop"; attempt += 1) policy = await setBudget(Math.ceil(policy.observedCents) + 1);
      expect(policy.state).not.toBe("hard_stop");

      // One real run on the fake harness books a cost, which crosses the budget. A check-in (no task) is enough: the
      // policy covers the agent, so what the run was for does not matter.
      const woken = await json<{ refused: unknown }>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, { data: { reason: "manual" } }));
      expect(woken.refused).toBeNull();

      // The run has to finish before the incident exists, and the budget page does not poll: wait for the incident, then open it.
      await expect
        .poll(
          async () => (await json<{ incidents: { thresholdKind: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/budgets`))).incidents.filter((i) => i.thresholdKind === "hard").length,
          { timeout: 60_000 },
        )
        .toBe(1);

      // A budget stop is not a request on a task, so it is not in Waiting on you. The agent's budget page asks it.
      await page.goto(`/c/${company.slug}/agents/${agent.id}/budget`);
      // The header names the stop too, so the request's own sentence is matched exactly.
      await expect(page.getByText("Writer has spent its budget for the month and is paused.", { exact: true }).first()).toBeVisible();
      const raise = page.getByRole("button", { name: /Raise to .* and resume/ });
      await expect(raise).toBeVisible();
      await expect(page.getByRole("button", { name: "Keep paused" })).toBeVisible();
      await raise.click();
      await expect(page.getByText("Writer has spent its budget")).toHaveCount(0);
      expect((await json<{ status: string; pauseReason: string | null }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}`))).status).toBe("active");
    });

    await test.step("the costs page shows what the runs cost", async () => {
      // Costs is a tab of the audit page now. The old address forwards there.
      await page.goto(`/c/${company.slug}/costs`);
      await expect(page).toHaveURL(/\/audit\?tab=costs$/);
      await expect(page.getByRole("table").getByText("Writer")).toBeVisible();
    });
  } finally {
    // Each answer wakes the agent, so a run can be live at the end. A delete of the company while a run writes met a
    // deadlock and answered 409. So every live run ends first, as in the other flows.
    if (companyId && agentId) await endEveryRun(request, apiUrl, companyId, [agentId]);
    await removeCompany(request, companyId);
  }
});
