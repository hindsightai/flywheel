import type { Command } from "commander";
import postgres from "postgres";
import { createDatabase } from "@hindsight-os/db";
import { Id } from "@hindsight-os/shared";
import { workModelMigration, type MigrationMode } from "../../../../apps/server/src/services/work-model-migration";
import { databaseUrl, readConfig } from "../config";
import { currentPaths } from "../home";

export function registerWorkModelCommand(program: Command) {
  program
    .command("work-model <mode>")
    .description("Inventory, rehearse, apply or verify work history conversion.")
    .requiredOption("--organization <uuid>", "organization ID")
    .option("--digest <digest>", "reviewed inventory digest for apply")
    .action(async (mode: MigrationMode, options: { organization: string; digest?: string }) => {
      if (!["inventory", "dry-run", "apply", "verify"].includes(mode)) throw new Error("Choose inventory, dry-run, apply or verify.");
      const instance = program.opts().instance;
      if (!instance) throw new Error("Select the installation with --instance.");
      const config = readConfig(currentPaths(instance));
      if (!config) throw new Error("Instance configuration missing.");
      const sql = postgres(databaseUrl(config), { max: 1 });
      try {
        const report = await workModelMigration(createDatabase(sql), instance, Id.parse(options.organization), mode, options.digest);
        process.stdout.write(JSON.stringify(report, null, 2) + "\n");
        if (mode === "verify" && report.products.some((p) => /^(verify|legacy observation changed|ready to convert)/.test(p.decision)))
          process.exitCode = 1;
      } finally {
        await sql.end();
      }
    });
}
