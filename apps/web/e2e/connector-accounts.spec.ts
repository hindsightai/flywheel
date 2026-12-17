import { expect, test } from "@playwright/test";
import { accessRequest, company, harnessList, health, ids, me, toolConnection } from "../test/support/fixtures";
import { team } from "../src/components/teams/test-fixtures";

test("a resource review keeps the selected account and team return path on a phone", async ({ page }) => {
  const co = company();
  const research = team({ name: "Field research", slug: "research" });
  const gateway = toolConnection({ name: "Composio", applicationKey: "composio" });
  const base = `/api/v1/companies/${co.id}`;
  const checkedAt = "2026-12-15T18:00:00.000Z";
  const account = (id: string) => ({ id, alias: null, status: "ACTIVE", isDefault: id === "primary" });
  const request = accessRequest({
    account: "Google Analytics", identity: "googleanalytics", teamId: research.id,
    target: { name: "Field notes", resourceId: "notes.example" }, seenInBrowser: null,
    lastCheck: { connectionId: gateway.id, service: "googleanalytics", accountId: "field-research", status: "mismatch",
      checkedAt, observed: "Other property", evidence: "Property list contained only the store." },
  });
  const fixtures = new Map<string, unknown>([
    ["/api/v1/health", health()], ["/api/v1/me", me()], ["/api/v1/instance/harnesses", harnessList()],
    ["/api/v1/companies", { items: [co] }], [`/api/v1/companies/by-slug/${co.slug}`, co],
    [`${base}/teams`, { items: [research] }], [`${base}/tool-connections`, { items: [gateway] }],
    [`${base}/tool-connections/${gateway.id}`, gateway],
    [`${base}/connectors/accounts`, { items: ["primary", "field-research"].map(id => ({
      connectionId: gateway.id, identity: "googleanalytics", name: "Google Analytics", provider: "composio", account: account(id), checkedAt,
    })) }],
    [`${base}/access-requests`, { items: [request], browserConnectionId: null }],
  ]);
  await page.route("**/api/**", route => route.fulfill({ json: fixtures.get(new URL(route.request().url()).pathname) ?? { items: [] } }));
  await page.setViewportSize({ width: 400, height: 835 });
  const returnTo = `/c/${co.slug}/teams/research/settings/tools?function=${ids.company}&action=read`;
  await page.goto(`/c/${co.slug}/connectors?returnTo=${encodeURIComponent(returnTo)}`);
  await expect(page.getByRole("combobox", { name: "Connectors" })).toHaveValue("connections");
  await expect(page.getByRole("link", { name: "Google Analytics primary" })).toBeInViewport();
  const review = page.getByRole("link", { name: /Review access to Field notes/ });
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/account=field-research/);
  await expect(page.getByText("Field notes · notes.example")).toBeVisible();
  await expect(page.getByText(/Property list contained only the store/)).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Field research", exact: true }).last()).toHaveAttribute("href", "/c/acme/teams/research");
  await expect(page.getByRole("link", { name: "Back to tools" })).toHaveAttribute("href", returnTo);
});
