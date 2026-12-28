import { defineConfig } from "@playwright/test";

// Run the fixture against a separately built checkout of the pinned develop dashboard.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "team-dashboard-parity.spec.ts",
  grep: /@dashboard-reference/,
  workers: 2,
  use: { baseURL: "http://localhost:4231" },
  projects: [{ name: "chromium" }],
});
