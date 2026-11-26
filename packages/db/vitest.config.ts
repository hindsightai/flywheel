import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.test.ts"],
    // Integration tests share one test database; run files one at a time.
    fileParallelism: false,
    // migrate.test.ts drops, recreates and migrates a database in beforeAll. The default 10 s is enough alone but not
    // while `pnpm check` runs every package's suite at once, where that DDL queues behind the server suite's load.
    hookTimeout: 60_000,
    // The drift checks run drizzle-kit against that database, and they queue behind the same load.
    testTimeout: 30_000,
  },
});
