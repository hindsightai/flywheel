import { expect, test } from "@playwright/test";
import { slugify } from "@hindsight-os/shared";

// Plan Task G1. The System tab of the audit page shows the memory checks. A new organization has no count yet, so the
// page says when the first one runs. The weekly job plans it a week ahead, so nothing counts at the update.
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E memory checks ${stamp}`;
const company = { name, slug: slugify(name) };

test.describe.serial("memory checks", () => {
  let companyId = "";

  test.beforeAll(async ({ request }) => {
    const res = await request.post(`${apiUrl}/api/v1/companies`, { data: company });
    if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
    companyId = ((await res.json()) as { id: string }).id;
  });

  test.afterAll(async ({ request }) => {
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("the System tab says what the memory checks do and when the first one runs", async ({ page, request }) => {
    await page.goto(`/c/${company.slug}/audit?tab=system`);
    await expect(page.getByRole("navigation", { name: "Audit views" }).getByRole("link", { name: "System" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Memory checks" })).toBeVisible();
    const read = (await (await request.get(`${apiUrl}/api/v1/companies/${companyId}/memory-audit`)).json()) as { latest: unknown; nextAt: string | null };
    expect(read.latest).toBeNull();
    await expect(page.getByTestId("memory-checks-when")).toHaveText(read.nextAt ? /^The first check runs on / : "The server plans the first check within an hour.");
  });
});
