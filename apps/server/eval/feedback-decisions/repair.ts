import { createDatabase } from "@hindsightai/db";
import { Id } from "@hindsightai/shared";
import { createDb } from "../../src/db/client";
import { repairFeedbackDelivery } from "../../src/services/feedback-decision-delivery";
import { createPersonNotes } from "../../src/services/person-notes";

const [company, team, fn, flag, ...extra] = process.argv.slice(2);
const url = process.env.FLYWHEEL_DATABASE_URL;
if (!url || extra.length || (flag !== undefined && flag !== "--apply")) {
  throw new Error("Set FLYWHEEL_DATABASE_URL and pass companyId teamId functionId [--apply]");
}
const scope = { companyId: Id.parse(company), teamId: Id.parse(team), functionId: Id.parse(fn) };
const connection = createDb(url);
try {
  const db = createDatabase(connection.sql);
  const apply = flag === "--apply";
  const ids = await repairFeedbackDelivery(db, createPersonNotes({ db }), scope, apply);
  console.log(JSON.stringify({ mode: apply ? "queued" : "dry-run", ...scope, ids }));
} finally {
  await connection.close();
}
