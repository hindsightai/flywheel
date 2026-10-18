import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["src/**/*.test.ts"],
    // Integration tests share the compose Postgres; run files one at a time.
    fileParallelism: false,
  },
});
