import { expect, test } from "@playwright/test";

// Run against a seeded team with a saved result. No writes or harness activity.
const url = process.env.DELIVERY_TEAM_URL;
test.skip(!url, "Requires a seeded team URL and result");
for (const width of [1280, 390]) {
  test(`delivery navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route("**/dashboard-lifecycle*", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      if (data.businessFunctionId === process.env.DELIVERY_FUNCTION_ID) {
        data.delivery = {
          title: "Field references",
          identifier: process.env.DELIVERY_IDENTIFIER,
          phase: "working",
          outputs: [
            { key: "map", title: "North entrance map", workProductId: process.env.DELIVERY_PRODUCT_ID },
            { key: "gear", title: "Equipment checklist", workProductId: null },
          ],
        };
      }
      await route.fulfill({ response, json: data });
    });
    for (const suffix of ["", "/work"]) {
      await page.goto(url! + suffix);
      const region = page.getByRole("region", { name: "Field references" });
      await expect(region).toHaveCount(1);
      await expect(region.getByText("Planned")).toBeVisible();
      await region.getByRole("link", { name: /View task/ }).focus();
      await page.keyboard.press("Tab");
      await expect(region.getByRole("link", { name: /North entrance/ })).toBeFocused();
      await expect.poll(() => region.evaluate((el) => el.clientWidth >= el.scrollWidth && el.clientWidth > 250)).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp("/work/" + process.env.DELIVERY_PRODUCT_ID));
      await expect(page.getByText("Work product not found")).toHaveCount(0);
    }
  });
}
