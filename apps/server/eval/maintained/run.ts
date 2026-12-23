import { verify } from "./verify";
// Isolated operator experiment. Never run against a shared instance.
import { createDatabase } from "@hindsightai/db";
import postgres from "postgres";
import { publish, observe } from "./publish";
const url = process.env.FLYWHEEL_DATABASE_URL!;
const { hostname, pathname } = new URL(url);
if (!["localhost", "127.0.0.1"].includes(hostname) || pathname !== "/ownerlab") throw Error("Requires local ownerlab");
const pg = postgres(url, { max: 1 });
const [action, taskId, manifestId] = process.argv.slice(2);
try {
  if (!taskId || !manifestId) throw Error("Expected action, task/product UUID, manifest/published revision UUID");
  const db = createDatabase(pg);
  if (action === "publish") console.log(await db.transaction((tx) => publish(tx, taskId, manifestId)));
  else if (action === "observe") console.log(await db.transaction((tx) => observe(tx, taskId, manifestId)));
  else if (action === "verify") console.log(await db.transaction((tx) => verify(tx, taskId, manifestId)));
  else throw Error("Unknown action");
} finally {
  await pg.end();
}
