#!/usr/bin/env node
// The product booked an API list price for every run the operator's own subscription had already paid for, and
// two companies stopped on that money. Each run's own init record says who paid: an `apiKeySource` of "none" is
// the user's login. Those events are restated as `included` at zero. A run billed to an API key keeps its price.
//
// This is safe to re-derive. `usage_receipts` keeps every adapter receipt verbatim, so the evidence does not
// change; only the derived ledger row does. The invariant that matters is that the ledger never drifts from the
// runs it bills, and restating a run's own event does not break it.
//
// Without `--apply` this only counts and prints.
import { createRequire } from "node:module";
import { loadDotEnv, withDefaults } from "./env.mjs";

const postgres = createRequire(new URL("../packages/db/package.json", import.meta.url))("postgres");

loadDotEnv();
const env = withDefaults(process.env);
const apply = process.argv.includes("--apply");
const sql = postgres(env.HOS_DATABASE_URL, { max: 1 });

/** A `reported` event whose run's init record says the user's own login paid for it. */
const subscriptionReported = sql`
  e.status = 'reported'
  and exists (
    select 1 from hindsight_os.run_events v
    where v.run_id = e.run_id and v.data->>'apiKeySource' = 'none'
  )`;

try {
  const before = await sql`
    select c.slug, count(*)::int as events, round(sum(e.cost_cents) / 100.0, 2)::text as usd
    from hindsight_os.cost_events e
    join hindsight_os.companies c on c.id = e.company_id
    where ${subscriptionReported}
    group by c.slug
    order by sum(e.cost_cents) desc`;

  if (before.length === 0) {
    console.log("Nothing to restate.");
    process.exit(0);
  }

  const events = before.reduce((n, r) => n + r.events, 0);
  const usd = before.reduce((n, r) => n + Number(r.usd), 0);
  for (const row of before) console.log(`  ${row.slug.padEnd(30)} ${String(row.events).padStart(4)} events  $${row.usd}`);
  console.log(`  ${"total".padEnd(30)} ${String(events).padStart(4)} events  $${usd.toFixed(2)}`);

  if (!apply) {
    console.log("\nCounted only. Re-run with --apply to restate these events as included at zero.");
    process.exit(0);
  }

  // One statement, so a failure leaves the ledger as it was. `pricing` and `pricing_version` go too: they
  // described a rate that was never charged, and an included event rests on the login, not on a rate card.
  const updated = await sql`
    update hindsight_os.cost_events e
    set status = 'included', cost_cents = 0, pricing = null, pricing_version = null
    where ${subscriptionReported}
    returning e.id`;
  console.log(`\nRestated ${updated.length} events as included at zero.`);
} finally {
  await sql.end({ timeout: 5 });
}
