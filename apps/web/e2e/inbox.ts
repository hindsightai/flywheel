import { expect, type Page } from "@playwright/test";

/** Open the organization's actionable requests, including requests that don't belong to a team. */
export async function openNeedsAction(page: Page, companySlug: string) {
  await page.goto(`/c/${companySlug}/inbox`);
  const teams = page.getByRole("combobox", { name: "Team", exact: true });
  await teams.click();
  await page.getByRole("option", { name: "All teams", exact: true }).click();
  await expect(teams).toHaveText("All teams");
  await page.getByRole("navigation", { name: "Inbox views" }).getByRole("button", { name: /^Needs action\b/ }).click();
  const list = page.getByRole("complementary", { name: "Needs action", exact: true });
  await expect(list).toBeVisible();
  return list;
}
