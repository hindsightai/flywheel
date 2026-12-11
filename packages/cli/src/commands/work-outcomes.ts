import type { Command } from "commander";
import postgres from "postgres";
import { createDatabase } from "@hindsight-os/db";
import { Id } from "@hindsight-os/shared";
import { reconcileHistoricalWork } from "../../../../apps/server/src/services/historical-work-outcomes";
import { databaseUrl, readConfig } from "../config";
import { currentPaths } from "../home";

export function registerWorkOutcomeCommand(program: Command) {
  program.command("work-outcomes").description("Audit historical delivery approvals, published work, counts and lookbacks.")
    .requiredOption("--organization <id>", "organization ID")
    .option("--function <id>", "business function ID")
    .option("--work <id>", "one work product ID")
    .option("--apply", "record corrections and recompute local counts and lookbacks")
    .option("--verify", "return a failing exit status if corrections are pending")
    .action(async options => {
      if (options.apply && options.verify) throw new Error("Choose --apply or --verify.");
      const config = readConfig(currentPaths(program.opts().instance));
      if (!config) throw new Error("Instance configuration missing.");
      const scope = { companyId: Id.parse(options.organization),
        ...(options.function && { functionId: Id.parse(options.function) }), ...(options.work && { workId: Id.parse(options.work) }) };
      const sql = postgres(databaseUrl(config), { max: 1 });
      try {
        const db = createDatabase(sql);
        let after: string | undefined;
        let changes = 0;
        do {
          const result = await reconcileHistoricalWork(db, { ...scope, ...(after && { after }), limit: 100 }, !!options.apply);
          changes += result.rows.filter(row => row.needsCorrection).length + result.functionChanges;
          console.log(JSON.stringify(result));
          after = result.rows.length === 100 ? result.rows.at(-1)?.workProductId : undefined;
        } while (after);
        if (options.verify && changes) process.exitCode = 1;
      } finally {
        await sql.end();
      }
    });
}
