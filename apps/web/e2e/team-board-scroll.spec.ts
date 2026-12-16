import { expect, test } from "@playwright/test";

test("team task board keeps short and empty column headings visible at the last card", async ({ page, request }) => {
  const api = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}/api/v1`;
  const slug = `board-scroll-${Date.now()}`;
  async function create(url: string, data: Record<string, unknown>) {
    const response = await request.post(url, { data });
    await expect(response).toBeOK();
    return (await response.json() as { id: string }).id;
  }
  const company = `${api}/companies/${await create(`${api}/companies`, { name: slug, slug })}`;
  const teamId = await create(`${company}/teams`, { name: "Operations", slug: "operations" });
  const businessFunctionId = await create(`${company}/business-functions`, { teamId, name: "Operations", slug: "operations" });
  for (let i = 0; i < 10; i++) {
    await create(`${company}/tasks`, { businessFunctionId, title: `Inspect report ${i}`, status: i === 0 ? "in_review" : "todo" });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/c/${slug}/teams/operations/board`);
  const board = page.getByTestId("task-board");
  await expect(board.locator('[data-board-column="todo"]').getByTestId("board-card")).toHaveCount(9);
  const scrollDistance = await board.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrollDistance).toBeGreaterThan(200);
  const top = (await board.boundingBox())!.y;
  for (const column of ["scheduled", "in_review", "todo"]) {
    const heading = await board.locator(`[data-board-column="${column}"] h3`).boundingBox();
    expect(heading!.y).toBeGreaterThanOrEqual(top);
    expect(heading!.y).toBeLessThan(top + 40);
  }
});
