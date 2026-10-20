import { expect, test, type APIRequestContext } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Roadmap P3 as one flow: hire an agent, take its key from the 201, have it ask for an approval over the agent door
// and a question on its task, answer both in the UI, and watch the task's sentence appear and clear — then let one
// real run cross a budget and answer the hard stop the way the operator would. The agent API is driven directly
// (Playwright is the operator, not the agent), so no run is needed except where a run is the thing being tested.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E gov ${stamp}`;
const company = { name, slug: slugify(name) };

async function removeCompany(request: APIRequestContext, id: string | null) {
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  // Soft so a cleanup failure never masks the step that actually failed.
  expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`)).status());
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
  try {
    // The company, the agent, and the task are set up through the API: the UI paths for all three are the P0 flow's job.
    const created = await request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } });
    expect(created.ok()).toBe(true);
    companyId = ((await created.json()) as { id: string }).id;

    const hired = await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Writer" } });
    expect(hired.status()).toBe(201);
    // The plaintext key is in the hire's 201 body, this once (Task 1 of P2).
    const agent = (await hired.json()) as { id: string; apiKey: { token: string } };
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
      // The governance door takes a key and no run: no x-hos-run-id header here.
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

    await test.step("the inbox shows one decision, with the post on the row", async () => {
      await page.goto(`/c/${company.slug}/inbox`);
      const decisions = page.getByRole("region", { name: "Decisions" });
      await expect(decisions.getByText("Writer is asking you to approve: Publish the launch post.")).toBeVisible();
      // Allowed enhancement 2: the thing itself, not an identifier.
      await expect(decisions.getByText("The new site is live.")).toBeVisible();
      await expect(decisions.getByRole("button", { name: "Approve" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    });

    await test.step("the task says it is waiting for the approval", async () => {
      await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
      // The sentence lives once, in en.json, and the code is on the element that renders it.
      await expect(page.locator('[data-blocked-code="approval_pending"]').first()).toContainText("Writer is waiting for you to approve: Publish the launch post.");
    });

    await test.step("the approval detail shows the post, the reason, the task it holds up, and no Resubmit", async () => {
      await page.goto(`/c/${company.slug}/approvals`);
      await page.getByRole("link", { name: "Publish the launch post" }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/approvals/[0-9a-f-]+$`));
      await expect(page.getByRole("heading", { name: "Publish the launch post", level: 1 })).toBeVisible();
      await expect(page.getByText("The new site is live.")).toBeVisible();
      await expect(page.getByText("The copy is final.")).toBeVisible();
      await expect(page.getByRole("link", { name: task.identifier })).toBeVisible();
      for (const button of ["Approve", "Decline", "Ask for a revision"]) await expect(page.getByRole("button", { name: button })).toBeVisible();
      await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    });

    await test.step("approving clears the sentence and the row", async () => {
      await page.goto(`/c/${company.slug}/approvals`);
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Publish the launch post")).toHaveCount(0);
      await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
      await expect(page.locator('[data-blocked-code="approval_pending"]')).toHaveCount(0);
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(page.getByText("Writer is asking you to approve")).toHaveCount(0);
    });

    /**
     * Allowed enhancement 2 again, for the subject an operator sees most: a hire. The charter is markdown, and it
     * used to be dropped into a paragraph — every heading and bullet run together into one wall. This is the only
     * place that can prove it is parsed: jest maps react-markdown to a stub that renders its source as text, so the
     * unit test can only prove the renderer is reached. Here the real one runs.
     */
    await test.step("a hire's charter is rendered as the document it is", async () => {
      const charter = "# Chief Marketing Officer\n\nYou are the CMO of this company.\n\n## What you own\n\n- Positioning and messaging\n- Channels and campaigns\n";
      const asked = await request.post(`${apiUrl}/api/v1/agents/me/approvals`, {
        headers: asAgent,
        data: { title: "Hire a Chief Marketing Officer", subject: { kind: "hire", name: "Casey Lin", role: "marketing", title: "Chief Marketing Officer", charter } },
      });
      expect(asked.status()).toBe(201);

      await page.goto(`/c/${company.slug}/approvals`);
      await expect(page.getByRole("heading", { name: "What you own" })).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: "Positioning and messaging" }).first()).toBeVisible();
      // The giveaway of the old rendering: the markup itself, on screen.
      await expect(page.getByText("## What you own")).toHaveCount(0);
      await expect(page.getByText("Casey Lin")).toBeVisible();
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
      await expect(page.locator('[data-blocked-code="question_pending"]').first()).toContainText("Writer is waiting for an answer: Which headline?");
      await page.getByRole("radio", { name: "We are live" }).click();
      await page.getByRole("button", { name: "Submit" }).click();
      await expect(page.locator('[data-blocked-code="question_pending"]')).toHaveCount(0);
      // The thread is the record of what was asked and what was answered; the live form is gone.
      await expect(page.getByRole("list", { name: "Thread" }).getByRole("article", { name: "Which headline?" })).toContainText("We are live");
      // There is no operator cancel and no dismiss on a question.
      await expect(page.getByRole("button", { name: "Cancel question" })).toHaveCount(0);
    });

    await test.step("the agent is woken for both: the decision it waited on and the answer it asked for", async () => {
      await expect
        .poll(
          async () => (await json<{ items: { reason: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}/wakes`))).items.map((w) => w.reason),
          { timeout: 30_000 },
        )
        .toEqual(expect.arrayContaining(["approval_approved", "question_answered"]));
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

      // The run has to finish before the incident exists, and the inbox page does not poll: wait for the incident, then open it.
      await expect
        .poll(
          async () => (await json<{ incidents: { thresholdKind: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/budgets`))).incidents.filter((i) => i.thresholdKind === "hard").length,
          { timeout: 60_000 },
        )
        .toBe(1);

      await page.goto(`/c/${company.slug}/inbox`);
      // The row is the question; the agent's stopped task says the same thing in Needs you, which is why this is scoped.
      const decisions = page.getByRole("region", { name: "Decisions" });
      await expect(decisions.getByText("Writer has spent its budget for the month and is paused.")).toBeVisible();
      const raise = decisions.getByRole("button", { name: /Raise to .* and resume/ });
      await expect(raise).toBeVisible();
      await expect(decisions.getByRole("button", { name: "Keep paused" })).toBeVisible();
      await raise.click();
      await expect(decisions.getByText("Writer has spent its budget")).toHaveCount(0);
      expect((await json<{ status: string; pauseReason: string | null }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${agent.id}`))).status).toBe("active");
    });

    await test.step("the costs page shows what the runs cost", async () => {
      await page.goto(`/c/${company.slug}/costs`);
      await expect(page.getByRole("heading", { name: "Costs" })).toBeVisible();
      await expect(page.getByRole("table").getByText("Writer")).toBeVisible();
    });
  } finally {
    await removeCompany(request, companyId);
  }
});
