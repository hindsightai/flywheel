import type { Command } from "commander";
import postgres from "postgres";
import { createDatabase } from "@hindsight-os/db";
import { Id } from "@hindsight-os/shared";
import { repairWorkMemory, workMemoryInventory } from "../../../../apps/server/src/services/work-memory-inventory";
import { databaseUrl, readConfig } from "../config";
import { currentPaths } from "../home";

export function registerWorkMemoryCommand(program: Command) {
  program.command("work-memory").description("Inspect finished-work accounts, or repair a scoped batch.")
    .requiredOption("--organization <id>", "organization ID")
    .option("--function <id>", "business function ID")
    .option("--work <id>", "one work product ID")
    .option("--from <date>", "include closures from this UTC date")
    .option("--until <date>", "exclude closures from this UTC date")
    .option("--after <id>", "resume after this work product ID")
    .option("--limit <count>", "maximum records", "25")
    .option("--apply", "refresh local accounts for the selected batch")
    .option("--reviews", "also enqueue missing historical lookbacks")
    .action(async options => {
      if (options.apply && !options.function && !options.work) throw new Error("Select a function or work product to repair.");
      if (options.reviews && !options.apply) throw new Error("Historical reviews require --apply.");
      const limit = Number(options.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Choose a batch size from 1 to 100.");
      const date = (value: string) => {
        const parsed = new Date(value);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value)
          throw new Error("Use an ISO date (YYYY-MM-DD).");
        return parsed;
      };
      if (options.from && options.until && date(options.from) >= date(options.until)) throw new Error("The end must follow the start.");
      const scope = {
        companyId: Id.parse(options.organization),
        limit,
        ...(options.from && { from: date(options.from) }),
        ...(options.until && { until: date(options.until) }),
        ...(options.function && { functionId: Id.parse(options.function) }),
        ...(options.work && { workId: Id.parse(options.work) }),
        ...(options.after && { after: Id.parse(options.after) }),
      };
      const instance = program.opts().instance;
      if (!instance) throw new Error("Select the installation with --instance.");
      const config = readConfig(currentPaths(instance));
      if (!config) throw new Error("Instance configuration missing.");
      const sql = postgres(databaseUrl(config), { max: 1 });
      try {
        const db = createDatabase(sql);
        const rows = options.apply ? await repairWorkMemory(db, scope, !!options.reviews) : await workMemoryInventory(db, scope);
        const counts: Record<string, number> = {};
        for (const row of rows) counts[row.quality] = (counts[row.quality] ?? 0) + 1;
        console.log(JSON.stringify({ counts, rows, nextAfter: rows.length === limit ? rows.at(-1)?.workProductId : null }, null, 2));
      } finally { await sql.end(); }
    });
}
