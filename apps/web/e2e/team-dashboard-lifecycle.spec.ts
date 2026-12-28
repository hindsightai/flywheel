import { expect, test, type APIResponse } from "@playwright/test";
import type { BusinessFunction, DashboardLayout, FunctionDashboardLifecycle, SolutionInstantiated } from "@hindsightai/shared";
import { endEveryRun } from "./live-run";

const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
async function read<T>(response: Promise<APIResponse>): Promise<T> {
  const res = await response;
  if (!res.ok()) throw new Error(`${res.url()} returned ${res.status()}: ${await res.text()}`);
  return res.json() as Promise<T>;
}

test("the lead's plan moves the team from kickoff to a configurable dashboard", { tag: "@staged-workflow" }, async ({ page, request }) => {
  const slug = "dashboard-" + crypto.randomUUID().slice(0, 8);
  const { id: companyId } = await read<{ id: string }>(request.post(apiUrl + "/api/v1/companies", { data: { name: slug, slug } }));
  const api = apiUrl + "/api/v1/companies/" + companyId;
  const made = await read<SolutionInstantiated>(
    request.post(api + "/solutions/run-a-youtube-channel/instantiate", {
      data: { name: "Studio", variables: { team_name: "Studio" }, team: { kind: "new", name: "Studio" } },
    }),
  );
  const fnPath = api + "/business-functions/" + made.businessFunctionId;
  const fn = await read<BusinessFunction>(request.get(fnPath));
  const agentId = fn.leadAgentId!;
  const home = `/c/${slug}/teams/${made.teamSlug}`;
  const sleepMs = 240_000;
  try {
    await page.goto(home);
    await expect(page.getByRole("listitem").filter({ hasText: /Write the plan.*Upcoming/ })).toBeVisible();
    await read(request.patch(api + "/agents/" + agentId, { data: { harness: { kind: "fake", config: { sleepMs } } } }));
    await endEveryRun(request, apiUrl, companyId, [agentId]);
    await read(
      request.put(fnPath + "/north-star", { data: { statement: "Reach more readers.", body: null, measureKeys: ["channel-daily-views"] } }),
    );
    await read(request.post(api + "/agents/" + agentId + "/resume"));
    const { token } = await read<{ token: string }>(request.post(api + "/agents/" + agentId + "/api-keys", { data: { name: "Lead run" } }));
    // The discovery run can still be exiting after confirmation opens the plan task.
    // Ask for approval from the run assigned to the open plan step.
    let runId: string | undefined;
    await expect.poll(async () => {
      const lifecycle = await read<FunctionDashboardLifecycle>(request.get(fnPath + "/dashboard-lifecycle"));
      const taskId = lifecycle.steps.find(step => step.key === "plan" && step.status === "open")?.taskId;
      if (!taskId) return false;
      const { items } = await read<{ items: { id: string; agentId: string; status: string }[] }>(request.get(api + "/tasks/" + taskId + "/runs"));
      runId = items.find(run => run.agentId === agentId && run.status === "running")?.id;
      return !!runId;
    }, { timeout: 60_000 }).toBe(true);
    if (!runId) throw new Error("The plan task has no running lead agent");
    const headers = { Authorization: "Bearer " + token, "x-flywheel-run-id": runId };
    const agentApi = apiUrl + "/api/v1/agents/me";
    await read(
      request.post(agentApi + "/plan", {
        headers,
        data: { businessFunctionId: fn.id, baseRevisionId: null, body: "Publish a short guide and review audience results.", reason: "Start the agreed pilot." },
      }),
    );
    await read(request.post(agentApi + "/plan/approval", { headers, data: { businessFunctionId: fn.id } }));
    await page.reload();
    await expect(page.getByText("Review the plan for Studio", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Review", exact: true }).click();
    const approve = page.getByRole("button", { name: /^(accept the plan|approve plan|approve proposal|approve)$/i }).first();
    await approve.click();
    await expect.poll(async () => (await read<{ acceptedAt: string | null }>(request.get(fnPath + "/plan"))).acceptedAt).not.toBeNull();
    await page.goto(home);
    await expect(page.getByText("Plan approved.", { exact: true })).toBeVisible();

    const item = await read<{ id: string }>(
      request.post(api + "/work-products", {
        data: {
          functionId: fn.id,
          typeId: fn.deliverableTypes.find((t) => t.key === "short-video")!.id,
          title: "The pilot",
          fields: { title: "The pilot", "duration-seconds": 30, resolution: "1080p", topic: "Home repairs", "thumbnail-style": "Photograph" },
        },
      }),
    );
    await read(request.patch(api + "/work-products/" + item.id, { data: { fields: { hook: "Open with the finished repair" } } }));
    await page.reload();
    await expect(page.getByRole("heading", { name: "Daily views" })).toBeVisible();
    await expect(page.getByRole("link", { name: "The pilot" })).toBeVisible();
    const layout = await read<DashboardLayout>(request.get(fnPath + "/dashboard-layout", { headers }));
    await read(
      request.put(fnPath + "/dashboard-layout", {
        headers,
        data: {
          expectedRevision: layout.revision,
          reason: "Show audience growth on a line.",
          definition: {
            ...layout.definition,
            widgets: layout.definition.widgets.map((widget) =>
              widget.kind === "trend" ? { ...widget, title: "Audience growth", chart: "line" } : widget,
            ),
          },
        },
      }),
    );
    await page.reload();
    await expect(page.getByRole("heading", { name: "Audience growth" })).toBeVisible();
    const sibling = await read<BusinessFunction>(
      request.post(api + "/business-functions", {
        data: {
          teamId: made.teamId,
          name: "Reader support",
          slug: "reader-support",
          deliverableTypes: [{ key: "reader-case", label: "Reader case", isDeliverable: false }],
        },
      }),
    );
    await page.goto(home + "?function=" + sibling.id);
    await expect(page.getByRole("tab", { name: sibling.name })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: sibling.name })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Audience growth" })).toHaveCount(0);
    await page.getByRole("tab", { name: fn.name }).click();
    await expect(page).toHaveURL(home + "?function=" + fn.id);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Audience growth" })).toBeVisible();
  } finally {
    await endEveryRun(request, apiUrl, companyId, [agentId]);
    expect((await request.delete(api + "?deleteBank=true")).ok()).toBeTruthy();
  }
});
