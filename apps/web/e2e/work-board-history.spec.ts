import { expect, test, type APIResponse } from "@playwright/test";

async function json<T>(response: Promise<APIResponse>): Promise<T> {
  const result = await response;
  expect(result.ok(), await result.text()).toBe(true);
  return result.json() as Promise<T>;
}

test("a stop and a normal close move work from an open board to a live history view", async ({ page, request, browser }) => {
  const api = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}/api/v1`;
  const slug = `history-${Date.now()}`;
  const org = await json<{ id: string }>(request.post(`${api}/companies`, { data: { slug, name: slug } }));
  const company = `${api}/companies/${org.id}`;
  const team = await json<{ id: string }>(request.post(`${company}/teams`, { data: { name: "Operations", slug: "operations" } }));
  const fn = await json<{ id: string }>(request.post(`${company}/business-functions`, { data: { teamId: team.id, name: "Operations", slug: "operations" } }));
  const types = await json<{ deliverableTypes: { id: string; key: string }[] }>(request.post(`${company}/business-functions/${fn.id}/deliverable-types`, {
    data: { key: "incident", label: "Incident", isDeliverable: false },
  }));
  const typeId = types.deliverableTypes.find(type => type.key === "incident")!.id;
  async function create(title: string) {
    return json<{ id: string }>(request.post(`${company}/work-products`, { data: { functionId: fn.id, typeId, title } }));
  }
  const duplicate = await create("Duplicate incident");
  const outage = await create("Resolved outage");
  const board = `/c/${slug}/teams/operations/work`;
  await page.goto(board);
  const cards = page.getByTestId("work-card");
  await expect(cards).toHaveCount(2);
  const reader = await browser.newPage();
  try {
    await reader.goto(new URL(`${board}?view=history&type=${typeId}`, page.url()).href);
    // Wait for the first history read, so the following assertions cover a live update.
    await expect(reader.getByText("No finished work yet.")).toBeVisible();
    const reason = "The original incident already tracks this outage.";
    await json(request.post(`${company}/work-products/${duplicate.id}/stop`, { data: { reason } }));
    await expect(cards).toHaveCount(1);
    await expect(reader.getByText(reason, { exact: true })).toBeVisible();
    await json(request.post(`${company}/work-products/${outage.id}/move`, { data: { stageKey: "done" } }));
    await expect(cards).toHaveCount(0);
    await expect(reader.getByRole("link", { name: "Resolved outage" })).toBeVisible();
    await reader.getByRole("button", { name: "Stopped", exact: true }).click();
    await expect(reader.getByRole("link", { name: "Resolved outage" })).toHaveCount(0);
    await reader.reload();
    await expect(reader.getByText(reason, { exact: true })).toBeVisible();
    await expect(reader.getByRole("link", { name: "Resolved outage" })).toHaveCount(0);
    await reader.goBack();
    await expect(reader.getByRole("link", { name: "Resolved outage" })).toBeVisible();

    const declared = await json<typeof types>(request.post(`${company}/business-functions/${fn.id}/deliverable-types`, {
      data: { key: "report", label: "Report", isDeliverable: true },
    }));
    const reportType = declared.deliverableTypes.find(type => type.key === "report")!.id;
    const report = await json<{ id: string }>(request.post(`${company}/work-products`, {
      data: { functionId: fn.id, typeId: reportType, title: "Outage report" },
    }));
    await page.goto(`${board}?type=${reportType}`);
    await expect(cards.getByText("Outage report", { exact: true })).toBeVisible();
    await reader.goto(new URL(`${board}?view=history&type=${reportType}&outcome=completed`, page.url()).href);
    await expect(reader.getByText("No completed work yet.")).toBeVisible();
    const sent = await json<{ sentOutAt: string | null }>(request.post(`${company}/work-products/${report.id}/move`, { data: { stageKey: "done" } }));
    expect(sent.sentOutAt).toBeTruthy();
    await expect(cards).toHaveCount(0);
    await expect(reader.getByRole("link", { name: "Outage report" })).toBeVisible();
    await json(request.post(`${company}/tasks`, { data: { title: "Measure the report's reach", workProductId: report.id } }));
    await page.reload();
    await expect(page.getByTestId("work-board")).toBeVisible();
    await expect(cards).toHaveCount(0);
  } finally {
    await reader.close();
  }
});
