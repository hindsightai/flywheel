import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.test.ts"],
    // Migrates the template every worker copies its own database from. See test/support/global-setup.ts.
    globalSetup: ["./test/support/global-setup.ts"],
    // Files run in parallel, each worker against its own database. Half the cores: Postgres runs on this machine
    // too, and does the work of every reset() and every query. Seven workers on 14 cores also keep the
    // connections (up to eight a worker) well under Postgres's 100 while a dev server holds its own.
    maxWorkers: "50%",
  },
});
