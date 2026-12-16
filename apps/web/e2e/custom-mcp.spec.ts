import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("installs reviewed tools from a custom account through organization connectors", async ({ page, request }) => {
  const slug = "procurement-" + randomUUID().slice(0, 8);
  const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
  const response = await request.post(apiUrl + "/api/v1/companies", { data: { name: slug, slug } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto(`/c/${slug}/connectors?section=browse`);
  await page.getByRole("button", { name: "Add custom connection" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("MCP server URL").fill("https://purchasing.example/mcp");
  await dialog.getByRole("button", { name: "Check server" }).click();
  await expect(dialog.getByRole("checkbox", { name: /search_pages/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: /run_code/ }).uncheck();
  await dialog.getByRole("checkbox", { name: /create_page/ }).uncheck();
  await dialog.getByLabel("Account name").fill("Purchasing ledger");
  await dialog.getByRole("checkbox", { name: /Share this account/ }).check();
  await dialog.getByRole("button", { name: "Add connection" }).click();
  await expect(page.getByText("Connection added", { exact: true })).toBeVisible();
  await page.goto(`/c/${slug}/connectors`);
  await expect(page.getByRole("link", { name: "Purchasing ledger" })).toBeVisible();
});
