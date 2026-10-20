import { defineConfig, devices } from "@playwright/test";

// `pnpm e2e` (scripts/e2e.mjs) is the supported entry point: it loads .env, supplies HOS_DATABASE_URL, the ports, HOS_API_URL,
// and HOS_NEXT_DIST_DIR, and migrates the database before Playwright starts. Running `playwright test` from apps/web alone is
// not supported (the server would boot without HOS_DATABASE_URL); the fallbacks below only keep this file self-describing.
const serverPort = process.env.HOS_E2E_SERVER_PORT ?? "4810";
const webPort = process.env.HOS_E2E_WEB_PORT ?? "3210";
const apiUrl = `http://localhost:${serverPort}`;
const baseURL = `http://localhost:${webPort}`;
const hindsightMode = process.env.HOS_HINDSIGHT_MODE ?? "real";

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    // The browser's clock, fixed: the product renders instants in the reader's zone, so a spec that asserts a
    // rendered time would otherwise depend on where it is run.
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Two private servers on alternate ports, so an operator's `pnpm dev` on :3200/:4800 is never touched.
  webServer: [
    {
      name: "server",
      command: "pnpm --filter @hindsight-os/server start",
      cwd: "../..",
      url: `${apiUrl}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      // HOS_RUNTIME=on so an assignment actually wakes the agent; HOS_FAKE_ADAPTER=1 so the hire lands on the fake
      // harness (which calls back over HTTP like a real one) and no `claude`/`codex` on the machine is ever spawned;
      // HOS_STUB_MCP=1 so a connected tool answers from the in-process stub and never opens a real session.
      env: { HOS_SERVER_PORT: serverPort, HOS_HINDSIGHT_MODE: hindsightMode, HOS_LOG_LEVEL: "warn", HOS_RUNTIME: "on", HOS_FAKE_ADAPTER: "1", HOS_STUB_MCP: "1", HOS_SECRETS_KEY: process.env.HOS_SECRETS_KEY ?? "0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e" },
    },
    {
      name: "web",
      command: "pnpm --filter @hindsight-os/web e2e:web",
      cwd: "../..",
      url: `${baseURL}/companies/new`,
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
      stdout: "pipe",
      stderr: "pipe",
      env: { HOS_WEB_PORT: webPort, PORT: webPort, HOS_API_URL: apiUrl, HOS_NEXT_DIST_DIR: ".next-e2e" },
    },
  ],
});
