import { expect, test } from "@playwright/test";
import { manualPublicationEvidence, slugify } from "@hindsightai/shared";
import { endEveryRun, liveRunOf } from "./live-run";

/*
 * 1 article of the entry "Automate SEO strategy" goes from an item on the schedule to out, on the fake harness.
 * The entry gives 5 stages, each with its skill. The Editor puts the article on the schedule. The agent that finishes
 * a stage writes the task of the next stage. The person approves the article 1 time, on the review page.
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const ENTRY = "automate-seo-strategy";
const TITLE = "Vector database pricing";
const BODY = `# ${TITLE}\n\nThe page of the flow.\n`;
const STAGES = ["brief", "outline", "draft", "review", "published"];
// The Editor's run sleeps while the flow calls the agent API with its key. A run of the walk does not sleep.
const SLEEP_MS = 240_000;
const stamp = Date.now().toString(36);
const name = `E2E article ${stamp}`;
const company = { name, slug: slugify(name) };

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

interface Installed {
  teamSlug: string;
  businessFunctionId: string;
  pipelineId: string;
  agentIds: string[];
}

interface Article {
  id: string;
  stage: { key: string; name: string } | null;
  sentOutAt: string | null;
  outcome: { status: string; completedAt: string | null };
  flags: { waitingOnYou: boolean };
  tasks: { items: { id: string; identifier: string; status: string; stageId: string | null }[] };
}

interface Stage {
  id: string;
  key: string;
  ownerAgentId: string | null;
  skillId: string | null;
}

interface Waiting {
  groups: { businessFunctionId: string | null; questions: { id: string; kind: string; title: string }[] }[];
}

test("an article of the SEO entry goes from the schedule to out, and the person approves it 1 time", { tag: "@staged-workflow" }, async ({ page, request }) => {
  test.setTimeout(420_000);
  let companyId: string | null = null;
  const agentIds: string[] = [];
  const at = (path: string) => `${apiUrl}/api/v1/companies/${companyId}${path}`;
  const article = async () => json<Article>(request.get(at(`/work-products/${articleId}`)));
  const stagesOf = async (pipelineId: string) => (await json<{ stages: Stage[] }>(request.get(at(`/pipelines/${pipelineId}`)))).stages;
  let articleId = "";
  try {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: company }))).id;
    const made = await json<Installed>(request.post(at(`/solutions/${ENTRY}/instantiate`), { data: { name: "", variables: {} } }));
    const editor = made.agentIds[0]!;
    agentIds.push(editor);
    const fn = made.businessFunctionId;
    // The Editor's runs sleep, so the flow can call the agent API with the Editor's key.
    await json(request.patch(at(`/agents/${editor}`), { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
    const key = await json<{ token: string }>(request.post(at(`/agents/${editor}/api-keys`), { data: { name: "flow" } }));
    let wakes = 0;
    const wake = () => json(request.post(at("/tasks"), { data: { title: `Keep the Editor's run live ${(wakes += 1)}`, assignee: { kind: "agent", id: editor } } }));
    const asEditor = async () => ({ Authorization: `Bearer ${key.token}`, "x-flywheel-run-id": await liveRunOf({ request, apiUrl, companyId: companyId!, agentId: editor, sleepMs: SLEEP_MS, wake }) });

    await test.step("the function starts with 5 stages, each with an owner and a skill", async () => {
      // The function started at install. The person connects the tool the setup offers.
      const connect = (await json<{ items: { id: string; title: string }[] }>(request.get(at("/tasks")))).items.filter((task) => task.title === "Connect search performance");
      expect(connect).toHaveLength(1);
      const setup = (await json<{ items: { id: string; status: string }[] }>(request.get(at(`/tasks/${connect[0]!.id}/interactions`)))).items.filter((item) => item.status === "pending");
      expect(setup).toHaveLength(1);
      await json(request.post(at(`/interactions/${setup[0]!.id}/accept`), { data: { note: "Settled." } }));

      // The server takes a plan only after the boss confirmed a north star. The person sets it.
      await json(request.put(at(`/business-functions/${fn}/north-star`), { data: { statement: "More people find the site from search.", measureKeys: ["clicks-from-search"] } }));

      // The Editor writes the plan, with the content strategy document still unwritten, and asks the person. The person accepts. The Editor hires the team.
      // The install writes no plan, so the plan the person accepts is the Editor's own text.
      expect((await json<{ document: unknown }>(request.get(at(`/business-functions/${fn}/plan`)))).document).toBeNull();
      const definition = await json<{ deliverableTypes: { id: string; key: string }[] }>(request.get(at(`/business-functions/${fn}`)));
      const articleType = definition.deliverableTypes.find(type => type.key === "article")!;
      const finalStage = (await stagesOf(made.pipelineId)).find(stage => stage.key === "published")!;
      await json(request.post(at(`/business-functions/${fn}/evidence-policies`), { data: {
        typeId: articleType.id, stageId: finalStage.id, key: "publication-confirmation", expectedVersion: 1,
        reason: "The owner will publish the article and record its public link.",
        definition: { ...manualPublicationEvidence, delivery: { operation: "manual_handoff", destination: "Company website", account: "Site owner" } },
      } }));
      const plan = "# Plan\n\n## Strategy\n\nThe team writes one page for each term the research supports.\n\n## How the team operates\n\nThe Editor hands the approved article to the site owner. The owner publishes it on the company website and records the date and link.\n";
      await json(request.post(`${apiUrl}/api/v1/agents/me/plan`, { headers: await asEditor(), data: { businessFunctionId: fn, baseRevisionId: null, body: plan, reason: "Written from the research." } }));
      const asked = await json<{ id: string }>(request.post(`${apiUrl}/api/v1/agents/me/plan/approval`, { headers: await asEditor(), data: { businessFunctionId: fn } }));
      await json(request.post(at(`/interactions/${asked.id}/accept`), { data: {} }));
      for (const roleKey of ["researcher", "writer", "reviewer"]) await json(request.post(`${apiUrl}/api/v1/agents/me/hires`, { headers: await asEditor(), data: { roleKey, rationale: `The plan gives the ${roleKey} a stage of each article.` } }));

      const team = (await json<{ items: { id: string; name: string }[] }>(request.get(at("/agents")))).items;
      const researcher = team.find((agent) => agent.name === "Researcher")!.id;
      agentIds.push(...team.map((agent) => agent.id).filter((id) => id !== editor));
      expect(team).toHaveLength(4);
      const stages = await stagesOf(made.pipelineId);
      expect(stages.map((stage) => stage.key)).toEqual(STAGES);
      for (const stage of stages) {
        expect(stage.ownerAgentId, stage.key).not.toBeNull();
        expect(stage.skillId, stage.key).not.toBeNull();
      }

      // The Editor puts 1 article on the schedule. The server starts scheduled work 2 times in each minute.
      const item = { title: TITLE, description: "The ranked list gives 1,900 searches a month for the term. No result on page one compares the prices of 2026.", assignee: { kind: "agent", id: researcher }, deliverableType: "article", fields: { title: TITLE, "search-term": "vector database pricing" }, startsAt: new Date(Date.now() + 5_000).toISOString() };
      await json(request.post(`${apiUrl}/api/v1/agents/me/schedule`, { headers: await asEditor(), data: { businessFunctionId: fn, items: [item] } }));
    });

    await test.step("the item on the schedule creates the article in Brief", async () => {
      const items = (await json<{ items: { id: string; title: string }[] }>(request.get(at("/work-products")))).items;
      expect(items.map((item) => item.title)).toEqual([TITLE]);
      articleId = items[0]!.id;
      expect((await article()).stage?.key).toBe("brief");
      await page.goto(`/c/${company.slug}/teams/${made.teamSlug}/work`);
      await expect(page.getByText(TITLE).first()).toBeVisible();
      await page.goto(`/c/${company.slug}/work/${articleId}`);
      await expect(page.getByTestId("work-properties")).toContainText("Brief");
      // The fake harness writes no deliverable, and the person approves only what the review page shows. The Editor
      // writes 1 version here, as the lead of the team.
      await json(request.put(`${apiUrl}/api/v1/agents/me/deliverable`, { headers: await asEditor(), data: { baseRevisionId: null, operationId: crypto.randomUUID(), workProductId: articleId, title: TITLE, body: BODY, note: "The page of the flow." } }));
    });

    await test.step("each owner writes the task of the next stage, and the article waits for the person in Review", async () => {
      // From here each run of each agent marks its task done. The Editor's sleeping run ends first.
      for (const id of agentIds) await json(request.patch(at(`/agents/${id}`), { data: { harness: { kind: "fake", config: { markDone: true } } } }));
      const live = (await json<{ items: { run: { id: string }; agent: { id: string } }[] }>(request.get(at("/runs/live")))).items.filter((one) => one.agent.id === editor);
      for (const one of live) expect([200, 404, 409]).toContain((await request.post(at(`/runs/${one.run.id}/cancel`))).status());

      await expect.poll(async () => (await article()).flags.waitingOnYou, { timeout: 240_000, intervals: [2_000] }).toBe(true);
      const now = await article();
      expect(now.stage?.key).toBe("review");
      expect(now.sentOutAt).toBeNull();
      const stages = await stagesOf(made.pipelineId);
      const tasks = now.tasks.items.filter((task) => task.stageId !== null);
      expect(tasks.map((task) => stages.find((stage) => stage.id === task.stageId)?.key)).toEqual(STAGES);
      for (const task of tasks) expect((await json<{ createdBy: { kind: string } | null }>(request.get(at(`/tasks/${task.id}`)))).createdBy?.kind, task.identifier).toBe("agent");
      await page.goto(`/c/${company.slug}/work/${articleId}`);
      await expect(page.getByTestId("now-box")).toContainText("Awaiting your approval · Version 1");
    });

    await test.step("the person approves on the review page, and the article goes out", async () => {
      const stages = await stagesOf(made.pipelineId);
      const review = (await article()).tasks.items.find((task) => task.stageId === stages.find((stage) => stage.key === "review")!.id)!;
      const pending = (await json<{ items: { id: string; status: string }[] }>(request.get(at(`/tasks/${review.id}/interactions`)))).items.find((item) => item.status === "pending")!;
      await page.goto(`/c/${company.slug}/review/${review.identifier}?request=${pending.id}`);
      await expect(page.getByText("The page of the flow.", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
      // Keep the delivery actor's assignment open while the fixture carries out its approved transfer.
      await json(request.patch(at(`/agents/${editor}`), { data: { harness: { kind: "fake", config: { sleepMs: SLEEP_MS } } } }));
      await page.getByRole("button", { name: "Approve for manual delivery", exact: true }).click();
      await expect.poll(async () => (await article()).stage?.key).toBe("published");
      const selected = await article();
      expect(selected.sentOutAt).toBeNull();
      const deliver = selected.tasks.items.find(task => task.stageId === stages.find(s => s.key === "published")!.id)!;
      const headers = await asEditor();
      await json(request.post(`${apiUrl}/api/v1/agents/me/artifacts`, { headers, data: { workProductId: articleId, taskId: deliver.id, title: TITLE, body: BODY } }));
      await json(request.patch(at(`/tasks/${deliver.id}`), { headers, data: { status: "done" } }));

      await expect.poll(async () => (await article()).sentOutAt, { timeout: 120_000, intervals: [2_000] }).not.toBeNull();
      const out = await article();
      expect(out.stage?.key).toBe("published");
      expect(out.tasks.items.filter((task) => task.stageId !== null).map((task) => task.status)).toEqual(["done", "done", "done", "done", "done"]);
      await page.goto(`/c/${company.slug}/work/${articleId}`);
      await expect(page.getByTestId("now-box")).toContainText("Handed to you to publish");
      expect(out.outcome.status).toBe("handed_over");
      const published = async () => (await json<{ items: { id: string }[] }>(request.get(at("/work-products?published=true")))).items.map(item => item.id);
      expect(await published()).not.toContain(articleId);
      await page.getByLabel("Publication date and time (local time)").fill(new Date().toISOString().slice(0, 16));
      await page.getByLabel("Publication link or reference (optional)").fill("https://example.com/vector-database-pricing");
      await page.getByRole("button", { name: "Confirm publication" }).click();
      await expect.poll(published).toContain(articleId);
      await expect(page.getByTestId("now-box")).toContainText("Published");
      await expect(page.getByTestId("work-properties")).toContainText("Published");
      // Nothing waits on the person.
      const waiting = await json<Waiting>(request.get(at("/waiting")));
      expect(waiting.groups.flatMap((group) => group.questions.map((question) => question.title))).toEqual([]);
    });
  } finally {
    if (companyId && agentIds.length > 0) await endEveryRun(request, apiUrl, companyId, agentIds);
    if (companyId) expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  }
});
