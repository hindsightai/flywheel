import { defineConfig } from "drizzle-kit";

// `generate` reads the TypeScript schema and writes SQL; no database connection is needed.
// Migrations are applied by src/migrate.ts (drizzle-orm's migrator), not by drizzle-kit,
// so the dev script, the CLI, and the tests all run the same code path.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  schemaFilter: ["hindsight_os"],
});
