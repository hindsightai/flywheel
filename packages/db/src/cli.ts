import postgres from "postgres";
import { describeError } from "@hindsightai/shared";
import { createDatabase } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

function usage(): never {
  console.error("usage: tsx src/cli.ts <migrate|seed>\nFLYWHEEL_DATABASE_URL must be set (scripts/db.mjs sets it from .env and the defaults).");
  process.exit(2);
}

const command = process.argv[2];
const url = process.env.FLYWHEEL_DATABASE_URL;
if (!url) usage();
if (command !== "migrate" && command !== "seed") usage();

const sql = postgres(url, { max: 1, onnotice: () => {} });
const db = createDatabase(sql);
try {
  if (command === "migrate") {
    await migrate(db);
    console.log("migrations applied");
  }
  const result = await seed(db);
  console.log(result.created ? `seeded operator user ${result.userId}` : `operator user present (${result.userId})`);
} catch (err) {
  console.error(describeError(err));
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 2 });
}
