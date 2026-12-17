import { expect, test, type Locator, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";

/**
 * Roadmap P4a as one sitting: the operator opens Environments, sees the `Local` one they never made, adds a
 * sandbox, tests it before saving it, saves it, points an agent at it, gives that agent work, and reads the lease
 * the run took and gave back.
 *
 * The fake provider stands in for Modal (`FLYWHEEL_FAKE_ADAPTER=1` registers both the fake harness and the fake sandbox
 * provider), so this runs on CI with no vendor account and opens no network connection to anybody.
 *
 * The last step is the one only a browser against a real server can make cheaply: the same `process` agent, with
 * the same command, run in two places. The command does not exist on this machine, so in the sandbox it exits 0
 * and in `Local` it is refused by name — which is the execution seam proving it really left this machine, not a
 * mock agreeing with itself.
 *
 * What is deliberately not here: breaking the provider. That needs a switch inside the server process, and the
 * only way to reach one from Playwright would be an endpoint that exists to make the product fail. The stall
 * sentence is proven in `apps/server/test/runtime/executor-environment.test.ts` (the code, the retry and the
 * params), `apps/web/test/lib/blocked-reason.test.ts` (the rendering) and
 * `apps/web/test/components/environments/environments-page.test.tsx` (the disclosure).
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E env ${stamp}`;
const company = { name, slug: slugify(name) };

/** The vault key the fake provider derives for its one credential field. Nobody types it, here or in the product. */
const TOKEN_KEY = "FAKE_TOKEN";
/** Typed once into the create dialog, and then never allowed to appear anywhere again. */
const TOKEN_VALUE = "paste-me-once";
/**
 * A command no machine has. On a remote backend the `process` adapter sends it through unresolved — the remote
 * PATH is the remote owner's business — and the fake sandbox answers 0. Locally it is refused by name. One string,
 * two answers, and the difference between them is the seam.
 */
const COMMAND = "count-to-one";

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

interface AgentJson {
  id: string;
  name: string;
  environmentId: string | null;
  harness: { kind: string; config: Record<string, unknown> } | null;
}
interface EnvironmentJson {
  id: string;
  name: string;
  driver: string;
  isDefault: boolean;
}
interface LeaseJson {
  status: string;
  providerLeaseId: string | null;
  runId: string | null;
}
interface RunJson {
  id: string;
  status: string;
  exitCode: number | null;
  failureCode: string | null;
  failureMessage: string | null;
}

/**
 * Every picker in this product is `packages/ui`'s `Select`, which is `@radix-ui/react-select`: a button with
 * `role="combobox"` and a listbox in a portal on `document.body`. Playwright's own `selectOption` drives a native
 * `<select>` and does nothing here. So the trigger is looked up inside whichever region owns it and the option on
 * the page — the portal sits outside the dialog in the DOM even when the trigger is inside it.
 */
async function pick(page: Page, within: Page | Locator, label: string, option: string) {
  await within.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test.describe.serial("P4a flow: somewhere for work to run, and a run that takes a lease in it", () => {
  let companyId = "";
  let cloudId = "";

  test.beforeAll(async ({ request }) => {
    companyId = (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug } }))).id;
  });

  test.afterAll(async ({ request }) => {
    // Soft so a cleanup failure never masks the step that actually failed.
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${companyId}?deleteBank=true`)).status());
  });

  test("an operator adds a sandbox, runs work in it, and never sees the token again", async ({ page, request }) => {
    await test.step("the company already has somewhere for its agents to run, and nobody made it", async () => {
      await page.goto(`/c/${company.slug}/environments`);
      await expect(page.getByRole("heading", { name: "Environments" })).toBeVisible();
      const list = page.getByRole("list", { name: "Environments" });
      await expect(list.getByRole("listitem")).toHaveCount(1);
      await expect(list).toContainText("Local");
      await expect(page.getByText("Default — agents with no environment of their own run here")).toBeVisible();
      // And nothing to configure, because it is the machine the server runs on.
      await expect(page.getByText("There is nothing to configure: this is the machine the server runs on.")).toBeVisible();
    });

    await test.step("they add a sandbox, and test it before anything is stored", async () => {
      await page.getByRole("button", { name: "Add environment" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();

      // Driver, then provider, then the name. The name box is **prefilled** from whichever of the two was chosen
      // last (`suggestName`), so a name typed before those picks is overwritten by the provider's own label.
      await pick(page, dialog, "Driver", "Sandbox");
      await pick(page, dialog, "Provider", "Fake sandbox");
      await dialog.getByLabel("Name", { exact: true }).fill("Cloud");

      // A credential is a picker over the keys the vault already holds, plus one option that reveals a password
      // box. The key underneath is derived from the provider and the field; the operator never invents one.
      await pick(page, dialog, "Token", "Paste a new one");
      await dialog.getByLabel(`New value for Token`).fill(TOKEN_VALUE);

      await dialog.getByRole("button", { name: "Test connection" }).click();
      await expect(dialog.getByText(/Cloud answered in/)).toBeVisible();

      await dialog.getByRole("button", { name: "Create", exact: true }).click();
      await expect(page.getByText("Cloud is ready.")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    await test.step("the value was stored once and is never shown again — not here, not on the Secrets page, not by the API", async () => {
      // The new environment is the selected one, so its configuration is on screen: the vault key, in a badge.
      await expect(page.getByRole("heading", { name: "Cloud", level: 2 })).toBeVisible();
      await expect(page.getByText(TOKEN_KEY, { exact: true })).toBeVisible();
      await expect(page.getByText(TOKEN_VALUE)).toHaveCount(0);

      await page.goto(`/c/${company.slug}/secrets`);
      await expect(page.getByText(TOKEN_KEY, { exact: true })).toBeVisible();
      await expect(page.getByText(TOKEN_VALUE)).toHaveCount(0);

      const environments = (await json<{ items: EnvironmentJson[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/environments`))).items;
      const cloud = environments.find((environment) => environment.name === "Cloud");
      expect(cloud).toMatchObject({ driver: "sandbox", isDefault: false });
      cloudId = cloud?.id ?? "";
      // The stored configuration is the key and never the value, and no endpoint anywhere returns what is behind it.
      const body = await (await request.get(`${apiUrl}/api/v1/companies/${companyId}/environments/${cloudId}`)).text();
      expect(body).toContain(TOKEN_KEY);
      expect(body).not.toContain(TOKEN_VALUE);
    });

    await test.step("they point an agent at it and give it work; the run happens there and the thread says so", async () => {
      // Hiring asks for a role and nothing else, and `FLYWHEEL_FAKE_ADAPTER=1` lands it on the fake harness — which
      // calls the agent API over HTTP exactly as a real one does, so the task actually moves.
      const runner = await json<AgentJson>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Runner" } }));
      expect(runner.harness?.kind).toBe("fake");

      // "Where it runs" sits under the harness picker, on the Harness section of the agent page.
      await page.goto(`/c/${company.slug}/agents/${runner.id}/harness`);
      await pick(page, page, "Where it runs", "Cloud");
      await expect(page.getByText("Where it runs is saved")).toBeVisible();
      expect((await json<AgentJson>(request.get(`${apiUrl}/api/v1/companies/${companyId}/agents/${runner.id}`))).environmentId).toBe(cloudId);

      const task = await json<{ id: string; identifier: string }>(
        request.post(`${apiUrl}/api/v1/companies/${companyId}/tasks`, { data: { title: "Count to one", assignee: { kind: "agent", id: runner.id } } }),
      );
      // The assignment is the wake. The run is waited for over the API, because what is being proved is where it
      // ran; the page is read once it is over.
      const taskRuns = () => json<{ items: RunJson[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/${task.id}/runs`));
      // The run moved the work and stopped, so the agent is woken to carry on three times: four runs in all.
      await expect.poll(async () => (await taskRuns()).items.filter((run) => run.status === "completed").length, { timeout: 60_000 }).toBe(4);
      expect((await taskRuns()).items[0]).toMatchObject({ failureCode: null });

      await page.goto(`/c/${company.slug}/tasks/${task.identifier}`);
      const thread = page.getByRole("list", { name: "Thread" });
      // A finished run folds into one "Worked" line. Opening it shows the run's block.
      await thread.getByRole("button", { name: /Worked/ }).first().click();
      await expect(thread.getByRole("article", { name: "Finished" }).first()).toBeVisible();
      await expect(thread.getByRole("article", { name: "Runner", exact: true }).first()).toContainText("Fake agent received");
      // Nothing stalled. The one sentence there is the one the last carry-on leaves: the work moved and nothing
      // else is scheduled, so the next move is the operator's. Asserted by name rather than by absence, because
      // "no sentence at all" is exactly the silence that made a first company's task look like it was still working.
      await expect(page.locator('[data-blocked-code]:not([data-blocked-code="awaiting_reply"])')).toHaveCount(0);
      await expect(page.locator('[data-blocked-code="awaiting_reply"]').first()).toContainText("nothing else is scheduled");
    });

    await test.step("the lease is on the environment page, and it is closed", async () => {
      const leases = (await json<{ items: LeaseJson[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/environments/${cloudId}/leases`))).items;
      // One lease for each of the four runs.
      expect(leases).toHaveLength(4);
      expect(leases.every((lease) => lease.status === "released")).toBe(true);
      expect(leases[0]?.runId).not.toBeNull();
      // The provider's own id for the thing it made, which is what an operator reading this table came for.
      const providerLeaseId = leases[0]?.providerLeaseId ?? "";
      expect(providerLeaseId).toMatch(/^fake-lease-\d+$/);

      await page.goto(`/c/${company.slug}/environments`);
      await page.getByRole("list", { name: "Environments" }).getByRole("button").filter({ hasText: "Cloud" }).click();
      const row = page.getByRole("row").filter({ hasText: providerLeaseId });
      await expect(row).toContainText("Released");
      // A closed lease offers no action: there is nothing left to end.
      await expect(row.getByRole("button", { name: "End it" })).toHaveCount(0);
    });

    await test.step("the seam really left this machine: one command, two places, two answers", async () => {
      // A `process` agent is the only P4a harness that goes through `ctx.exec`, and this is what that buys. No
      // task is involved: this is about where a command runs, not about work moving.
      const probe = await json<AgentJson>(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents`, { data: { role: "engineer", name: "Probe" } }));
      await json(
        request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${probe.id}`, {
          data: { harness: { kind: "process", config: { command: COMMAND } }, environmentId: cloudId },
        }),
      );
      const runs = () => json<{ items: RunJson[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/runs?agentId=${probe.id}&limit=20`));
      const settled = async () => (await runs()).items.filter((run) => run.status === "completed" || run.status === "failed");

      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${probe.id}/wakeup`, { data: { reason: "manual" } }));
      await expect.poll(async () => (await settled()).length, { timeout: 60_000 }).toBe(1);
      // In the sandbox the command is never resolved against this machine's PATH, and the sandbox answered 0.
      expect((await settled())[0]).toMatchObject({ status: "completed", exitCode: 0, failureCode: null });

      // The same agent, the same command, in the company's default place — which is this machine.
      await json(request.patch(`${apiUrl}/api/v1/companies/${companyId}/agents/${probe.id}`, { data: { environmentId: null } }));
      await json(request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${probe.id}/wakeup`, { data: { reason: "manual" } }));
      await expect.poll(async () => (await settled()).length, { timeout: 60_000 }).toBe(2);
      const local = (await settled()).find((run) => run.status === "failed");
      expect(local).toMatchObject({ failureCode: "configuration", failureMessage: `Command not found: ${COMMAND}` });

      // Five leases on the sandbox now, all closed: four for the task's runs and one for the probe. The run that
      // failed on `Local` took none there.
      const cloudLeases = (await json<{ items: LeaseJson[] }>(request.get(`${apiUrl}/api/v1/companies/${companyId}/environments/${cloudId}/leases`))).items;
      expect(cloudLeases).toHaveLength(5);
      expect(cloudLeases.every((lease) => lease.status === "released")).toBe(true);
    });
  });

  test("the environments page works at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/c/${company.slug}/environments`);
    await expect(page.getByRole("heading", { name: "Environments" })).toBeVisible();

    const overflow = async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    // The list stacks above the detail panel instead of sitting beside it, and nothing pushes the page sideways.
    expect(await overflow()).toBeLessThanOrEqual(1);
    await expect(page.getByRole("list", { name: "Environments" }).getByRole("listitem")).toHaveCount(2);

    // The dialog is the one region on this page that is not part of the stacking grid, so it is measured too.
    await page.getByRole("button", { name: "Add environment" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await pick(page, dialog, "Driver", "Sandbox");
    await pick(page, dialog, "Provider", "Fake sandbox");
    await expect(dialog.getByLabel("Token")).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(1);
    expect((await dialog.boundingBox())?.width ?? 0).toBeLessThanOrEqual(390);
  });
});
