import { expect, test } from "@playwright/test";
import { agentTrust, company, harnessList, health, me, writer } from "../test/support/fixtures";
import { functionIds, team } from "../src/components/teams/test-fixtures";

test("a mobile owner can inspect and reverse one agent's service switch using the keyboard", async ({ page }) => {
  const co = company();
  const agent = writer();
  const research = team({ name: "Research", slug: "research", agentIds: [agent.id] });
  const base = `/api/v1/companies/${co.id}`;
  const agentApi = `${base}/agents/${agent.id}`;
  const account = { connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac51", connectionName: "Research login", identity: "browser", name: "Team browser" };
  const routes = new Map<string, unknown>([
    ["/api/v1/health", health()], ["/api/v1/me", me()], ["/api/v1/instance/harnesses", harnessList()],
    ["/api/v1/companies", { items: [co] }], [`/api/v1/companies/by-slug/${co.slug}`, co],
    [`${base}/teams`, { items: [research] }], [`${base}/agents`, { items: [agent] }], [agentApi, agent],
    [`${base}/access-requests`, { items: [], browserConnectionId: null }],
    [`${agentApi}/trust`, agentTrust()], [`${agentApi}/runs`, { items: [], nextCursor: null }],
  ]);
  let on = true;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `${agentApi}/tool-access-inspection`) {
      const action = { toolName: "upload_file", label: "Upload a file", businessFunctionId: functionIds.sre, businessFunctionName: "Fieldwork", teamSlug: research.slug,
        permission: on ? "ask" : "off", reason: on ? "Set by Research" : "Switched off for Wren Ito", source: on ? "team" : "agent" };
      return route.fulfill({ json: { groups: [{ ...account, on, actions: [action] }] } });
    }
    if (route.request().method() === "PUT" && path === `${agentApi}/tool-switches/${account.connectionId}/browser`) {
      on = route.request().postDataJSON().on;
      return route.fulfill({ json: { ...account, on } });
    }
    return route.fulfill({ json: routes.get(path) ?? { items: [] } });
  });

  await page.setViewportSize({ width: 400, height: 835 });
  await page.goto(`/c/${co.slug}/teams/${research.slug}/agents/${agent.id}/tools`);
  const section = page.getByRole("combobox", { name: "Agent section" });
  const service = page.getByRole("button", { name: /^Team browser/ });
  const toggle = page.getByRole("switch", { name: "Use Team browser for Wren Ito" });
  await expect(section).toHaveValue("tools");
  await expect(service).toBeInViewport({ ratio: 1 });
  await section.focus();
  // The introduction links to the team's Tools page before the list.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Tools page." })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(service).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(service).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText("Switched off for Wren Ito")).toBeVisible();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText("Ask me first")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Set by Research" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/settings\/tools\?function=/);
  await page.goBack();
  await expect(service).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Ask me first")).toBeVisible();
  const actions = page.getByRole("button", { name: "Agent actions" });
  await actions.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
});
