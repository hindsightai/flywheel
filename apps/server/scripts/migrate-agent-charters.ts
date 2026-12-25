import { createDatabase } from "@hindsightai/db";
import { Id } from "@hindsightai/shared";
import { createDb } from "../src/db/client";
import { convertCharters } from "./convert-charters";

const [company, fn, flag, revision, ...extra] = process.argv.slice(2);
const url = process.env.FLYWHEEL_DATABASE_URL;
if (!url || extra.length || (flag !== undefined && flag !== "--apply" && flag !== "--rollback") ||
    (flag === "--rollback") !== (revision !== undefined)) {
  throw new Error("Set FLYWHEEL_DATABASE_URL and pass companyId functionId [--apply | --rollback migrationRevisionId]");
}
const companyId = Id.parse(company);
const functionId = Id.parse(fn);
const mode = flag === "--rollback" ? { restore: Id.parse(revision) } : flag === "--apply" ? "apply" : "preview";
const connection = createDb(url);
try {
  const entries = await convertCharters(createDatabase(connection.sql), companyId, functionId, mode);
  const counts: Record<string, number> = {};
  for (const { action } of entries) counts[action] = (counts[action] ?? 0) + 1;
  console.log(JSON.stringify({ companyId, functionId, mode, counts, entries }));
} finally {
  await connection.close();
}
