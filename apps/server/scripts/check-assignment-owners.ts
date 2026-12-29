// Read-only preflight. Historical corrections belong to the producer, which
// need not be the coordinator or the worker who originally delegated it.
import postgres from "postgres";
import { createDatabase } from "@hindsightai/db";
import { assignmentOwners } from "../src/repos/assignment-origin";

if (!process.env.FLYWHEEL_DATABASE_URL) throw Error("Set FLYWHEEL_DATABASE_URL to the deployment to inspect");
const client = postgres(process.env.FLYWHEEL_DATABASE_URL, { max: 1 });
try {
  const rows = await assignmentOwners(createDatabase(client));
  const blocked = rows.filter(row => Array.isArray(row.reasons) && row.reasons.length);
  console.log(JSON.stringify({ inspected: rows.length, blocked }));
  if (blocked.length) process.exitCode = 1;
} finally {
  await client.end();
}
