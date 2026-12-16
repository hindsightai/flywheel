import type { Command } from "commander";
import postgres from "postgres";
import { createDatabase, type Database } from "@hindsight-os/db";
import { Id } from "@hindsight-os/shared";
import { retryBlockedReviewHandoff } from "../../../../apps/server/src/services/review-handoff-recovery-budget";
import { repairDiscretionaryReview } from "../../../../apps/server/src/services/repair-discretionary-review";
import { databaseUrl, readConfig } from "../config";
import { currentPaths } from "../home";

export function registerReviewHandoffCommand(program: Command) {
  const group = program.command("review-handoffs").description("Inspect and recover an individual inbox decision.");
  async function withDb<T>(run: (db: Database) => Promise<T>) {
    const config = readConfig(currentPaths(program.opts().instance));
    if (!config) throw new Error("Instance configuration missing.");
    const client = postgres(databaseUrl(config), { max: 1 });
    try { console.log(await run(createDatabase(client))); } finally { await client.end(); }
  }
  group.command("withdraw-obsolete").description("Verify an obsolete direction request and the separate active review before withdrawing it.")
    .requiredOption("--organization <id>").requiredOption("--obsolete-attempt <id>")
    .requiredOption("--retained-attempt <id>").requiredOption("--owner-message <id>").option("--apply", "withdraw the obsolete request")
    .action(async o => withDb(db => repairDiscretionaryReview(db, { companyId: Id.parse(o.organization),
      obsoleteAttempt: Id.parse(o.obsoleteAttempt), retainedAttempt: Id.parse(o.retainedAttempt), ownerMessage: Id.parse(o.ownerMessage) }, !!o.apply)));
  group.command("retry-blocked").description("Check or resume an exhausted review assignment.")
    .requiredOption("--organization <id>").requiredOption("--thread <id>").requiredOption("--attempt <id>")
    .requiredOption("--owner-message <id>").requiredOption("--block <id>", "blockId from the review_handoff_exhausted supervisor action")
    .option("--apply", "resume the checked assignment")
    .action(async o => withDb(async db => {
      const eligible = await retryBlockedReviewHandoff(db, { companyId: Id.parse(o.organization), threadId: Id.parse(o.thread),
        expectedAttemptId: Id.parse(o.attempt), expectedOwnerMessageId: Id.parse(o.ownerMessage), expectedBlockId: Id.parse(o.block) }, !o.apply);
      if (!eligible) return "Assignment already changed";
      return o.apply ? "Assignment resumed" : "Assignment can resume";
    }));
}
