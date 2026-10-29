# P11a: what the Boss pays — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A run paid for by a subscription costs nothing, says so, and never stops the company.

**Architecture:** Both CLIs already report how they were billed. Claude's init record carries `apiKeySource`, where `"none"` means the user's login paid. Codex's `login status` prints "Logged in using ChatGPT". Each adapter puts that on `RunUsage.billing`, the run finisher carries it into `priceUsage`, and a subscription run books a new cost status, `included`, at zero cents. `included` means "free, and we know it"; `unpriced` keeps its existing meaning of "we could not price this". Because an included event books zero, every existing budget check passes through unchanged and a subscription company never approaches its cap.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema `hindsight_os`), Vitest (server and packages), Jest (web).

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md` (decisions D6 and D7).

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never use 3100 or 5432-5436.
- Never run `pnpm db:reset`. Never kill a process you did not start.
- `apps/server` runs under `tsx watch --include 'src/**/*.md'`. Editing anything in `apps/server/src` or `packages/shared` restarts the dev server and **orphans any live agent run**. Before editing either, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Wait for `0`.
- Server vitest shards run **sequentially, alone, in the foreground**, with `--maxWorkers=2`. Never pipe a test command when you need its exit code; redirect to a file and read `EXIT=$?` yourself.
- `git add` specific paths, never `-A`. Commit as Chris Latimer:
  ```bash
  git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>
  ```
  Never add a `Co-Authored-By` trailer of any kind.
- Writing style for every comment, test name and commit message: Simplified Technical English at about 80%. Sentences under twenty words. Active voice. No em dashes. No "X, not Y". No metaphor.

## Four things that will catch you out

**`billing` must be optional on `RunUsage`.** `cacheWriteTokens` uses `.default(0)`, which makes it *required* in the inferred output type, and that is why every one of the eleven `RunUsage` literals in the repository names it. Declaring `billing` the same way breaks every one of them, including the annotated fixture at `apps/server/src/test/fixtures.ts:104` and the whole-object `toEqual` assertions at `claude-local/parse.test.ts:15` and `codex-local/parse.test.ts:14`. Declare it `.nullable().optional()` and none of that happens.

**A new enum value cannot be used in the transaction that created it.** Drizzle runs every pending migration in one transaction, and Postgres refuses this:
```
ERROR:  unsafe use of new value "included" of enum type hindsight_os.cost_status
HINT:  New enum values must be committed before they can be used.
```
So nothing that writes `'included'` may live in a migration file that could be pending alongside the one adding it. That is why the restatement in Task 9 is a script and not a migration.

**The snapshot chain was broken, and commit `868aa11` repaired it.** This already happened, and it blocked Task 2
on the first attempt. Read it so you understand why Task 2 insists on the generator.

Migrations 0060 and 0061 were hand-written. Both got journal entries, so both applied. But their snapshots were
copies of `0059_snapshot.json`, so all three files carried the same `id` and the same `prevId`. Drizzle refused
to generate anything at all:
```
Error: [migrations/meta/0059_snapshot.json, migrations/meta/0060_snapshot.json, migrations/meta/0061_snapshot.json]
are pointing to a parent snapshot: migrations/meta/0059_snapshot.json/snapshot.json which is a collision.
```
Worse than the refusal: the chain stopped tracking the schema at 0059, so the next generated migration wanted to
create `key_result_direction` and `key_results.direction` a second time. Both already exist in the database, so
`db:migrate` would have failed on "type already exists".

The lesson is not the one the gotcha above teaches. A hand-written migration with a journal entry does apply. What
it silently breaks is the snapshot after it. `scripts/check-migrations.mjs` does not catch either fault. So use the
generator, and when `generate` reports "No schema changes, nothing to migrate" against an unedited `schema.ts`,
that is the proof the chain is honest.

**A generated journal entry is stamped with the real clock, and the real clock is behind this journal.** This also
already happened, in Task 2. The journal's `when` values are synthetic and spaced exactly 86400000 ms apart from
idx 57 onward, and they run ahead of the real date. Entry 61 holds `1793316048131`, which reads as 2026-10-29,
while the real clock is 2026-10-26.

The migrator at `drizzle-orm/pg-core/dialect.js:62` applies a migration only when the journal's `when` is greater
than the newest `created_at` in `drizzle.__drizzle_migrations`:

```js
if (!lastDbMigration || Number(lastDbMigration.created_at) < migration.folderMillis) {
```

So a freshly generated entry is older than the last applied one, `pnpm db:migrate` reports "migrations applied",
and it silently skips the new migration. The label query then returns the old set, with nothing to say why.

After you generate, set the new entry's `when` to the previous entry's `when` plus 86400000. Keep the repository's
spacing. `scripts/check-migrations.mjs` does not catch this.

## File structure

**Shared contract** — what a billed run is, and what pricing answers.
- Modify `packages/shared/src/api/costs.ts:4` — `CostStatus` gains `included`; `CostSummary` gains `includedEventCount`.
- Modify `packages/shared/src/api/runtime.ts:167-177` — `RunUsage` gains an optional `billing`.
- Modify `packages/shared/src/pricing/price.ts` — a subscription run is `included` at zero.
- Modify `packages/shared/src/api/overview.ts` — `Overview` gains `includedRunsMonth`.

**Database** — the enum the status column accepts.
- Modify `packages/db/src/schema.ts:124`.
- Create `packages/db/migrations/0062_a_subscription_run_is_included.sql`.

**Server** — carrying the billing, counting it, and the resume.
- Modify `apps/server/src/services/costs.ts:101-109` — the load-bearing line. Without it nothing changes in production.
- Modify `apps/server/src/adapters/claude-local/parse.ts:118,161`.
- Modify `apps/server/src/adapters/codex-local/index.ts` and `parse.ts`.
- Modify `apps/server/src/repos/cost-events.ts:64` — the shared `aggregate`.
- Modify `apps/server/src/services/overview.ts`.
- Modify `apps/server/src/services/budgets.ts:258,266`.

**Web** — what the Boss reads.
- Modify `apps/web/src/components/overview/overview-page.tsx`, `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts:984`.

**One-off** — the correction, outside the migration directory on purpose.
- Create `scripts/restate-subscription-spend.mjs`.

---

## Task 1: `included` is a cost status

A subscription run is free and we know it. An unpriced run is one we could not price. The budget treats them differently, so they cannot share a name.

**Files:**
- Modify: `packages/shared/src/api/costs.ts:4`
- Modify: `packages/shared/src/api/runtime.ts:167-177`
- Modify: `packages/shared/src/pricing/price.ts`
- Test: `packages/shared/src/pricing/price.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/shared/src/pricing/price.test.ts`:

```ts
/**
 * A run the Boss's subscription already paid for costs him nothing more. It is zero because it is free, which
 * is a different fact from zero because nothing could price it, and the budget reads the two differently.
 */
describe("a subscription run", () => {
  const tokens = { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 0, cacheWriteTokens: 0 };

  it("is included at zero, whatever the adapter said it would have cost", () => {
    const priced = priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "subscription", reportedCostCents: 243 });
    expect(priced).toEqual({ status: "included", costCents: 0, pricing: null });
  });

  it("is included even when nothing could have priced it", () => {
    expect(priceUsage({ ...tokens, provider: "openai", model: null, billing: "subscription", reportedCostCents: null }).status).toBe("included");
  });

  it("leaves an API-key run priced exactly as before", () => {
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "api", reportedCostCents: 243 })).toMatchObject({ status: "reported", costCents: 243 });
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: "api", reportedCostCents: null }).status).toBe("estimated");
  });

  it("prices a run whose billing nothing reported the way it always did", () => {
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", reportedCostCents: 243 }).status).toBe("reported");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/shared && npx vitest run src/pricing/price.test.ts --maxWorkers=2
```
Expected: FAIL. TypeScript refuses `billing` on `UsageToPrice`.

- [ ] **Step 3: Add the status and the field**

`packages/shared/src/api/costs.ts:4`:
```ts
/** `included`: a subscription already paid for it, so there is no marginal cost. `unpriced`: nothing could price it. */
export const CostStatus = z.enum(["reported", "estimated", "unpriced", "included"]);
```

`packages/shared/src/api/runtime.ts`, inside `RunUsage`. **Optional, never defaulted**, for the reason at the top of this plan:
```ts
    /** How the run was paid for, as its own CLI reported it. Absent when the adapter cannot tell. */
    billing: z.enum(["subscription", "api"]).nullable().optional(),
```

`packages/shared/src/pricing/price.ts`. Alias the wire enum here. Do not repeat the four values: this file and
`api/costs.ts` both held the list by hand, and widening one did not force the other. A review caught it.
```ts
import type { CostStatus } from "../api/costs";

/** The wire enum in `api/costs` holds the one list of statuses. An alias of it cannot diverge from it. */
export type CostStatusValue = CostStatus;

export interface UsageToPrice {
  // ...existing fields...
  /** How the run was paid for. A subscription has already been paid, so the run adds nothing to a budget. */
  billing?: "subscription" | "api" | null | undefined;
}

export function priceUsage(usage: UsageToPrice): PricedUsage {
  /*
   * Asked before anything else, because it settles the question the rest of this function is for. The CLI's own
   * cost is an API list price, and under a subscription the operator is not charged it: counting it stopped a
   * company every twenty minutes on money nobody spent.
   */
  if (usage.billing === "subscription") return { status: "included", costCents: 0, pricing: null };
  if (usage.reportedCostCents !== null) return { status: "reported", costCents: usage.reportedCostCents, pricing: null };
  // ...rest unchanged...
}
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd packages/shared && npx vitest run --maxWorkers=2
cd "$(git rev-parse --show-toplevel)"
npx tsc -p packages/shared/tsconfig.json --noEmit
npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: all tests pass, and `packages/shared` typechecks with no output.

`apps/server` does not typecheck clean after this task, and it must not. It reports exactly one error:

```
apps/server/src/services/costs.ts(74,7): error TS2322: Type 'CostStatusValue' is not assignable to type '"reported" | "estimated" | "unpriced"'.
```

That narrow union is the Drizzle `cost_status` enum at `packages/db/src/schema.ts:124`. Task 2 adds `included` to it and clears this error. Do not widen the column type here, and do not cast the value to silence it: Task 2 owns that file and its generated migration. Any other error is yours. If the typecheck names a `RunUsage` literal, `billing` was declared required. Go back and make it `.nullable().optional()`.

- [ ] **Step 5: Commit**

`/tmp/t1.txt`:
```
feat(pricing): a run a subscription paid for is included, not reported

The CLI reports what a run would cost on the API. Under a subscription the
operator is not charged that, so counting it stopped a company every twenty
minutes on money nobody spent. A subscription run books zero, and books it as
`included`: free and known to be free, which the budget must tell apart from
`unpriced`, where nothing could price it at all.
```
```bash
git add packages/shared/src/api/costs.ts packages/shared/src/api/runtime.ts packages/shared/src/pricing/price.ts packages/shared/src/pricing/price.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/t1.txt
```

---

## Task 2: the database accepts the new status

**Do not hand-write the migration.** Drizzle's `readMigrationFiles` walks `packages/db/migrations/meta/_journal.json`,
so a `.sql` file with no journal entry is never applied. The journal holds 62 entries ending at
`0061_a_count_can_be_exact`, and the precedent commit for it touched three files: the SQL, `meta/0061_snapshot.json`
and `meta/_journal.json`. `scripts/check-migrations.mjs` does not catch a missing journal entry, so the only sign
would be Step 4 reporting three labels instead of four, with nothing to say why.

**Files:**
- Modify: `packages/db/src/schema.ts:124`
- Generate: `packages/db/migrations/0062_a_subscription_run_is_included.sql`, `meta/0062_snapshot.json`, `meta/_journal.json`

- [ ] **Step 1: Change the schema first, because the generator reads it**

`packages/db/src/schema.ts:124`:
```ts
export const costStatus = hos.enum("cost_status", ["reported", "estimated", "unpriced", "included"]);
```

- [ ] **Step 2: Generate the migration**

```bash
pnpm --filter @hindsight-os/db generate
git status --porcelain packages/db/migrations
```
Expected: three paths changed, a new `00NN_*.sql`, a new `meta/00NN_snapshot.json`, and `meta/_journal.json`.

- [ ] **Step 3: Give it the plan's name and read what it wrote**

Rename the generated `.sql` to `0062_a_subscription_run_is_included.sql`, and set the matching entry's `tag` in
`meta/_journal.json` to `0062_a_subscription_run_is_included`. Then read the SQL. It must be only:

```sql
ALTER TYPE "hindsight_os"."cost_status" ADD VALUE 'included';
```

If it holds anything else, the generator picked up an unrelated schema drift. Stop and find out why before
applying it. Add this comment at the top of the file:

```sql
-- Nothing may write 'included' in a migration that could still be pending beside this one. Postgres refuses a
-- new enum value inside the transaction that created it, and Drizzle runs every pending migration in one. That
-- is why the restatement in Task 9 is a script.
```

- [ ] **Step 4: Apply and verify**

```bash
pnpm db:migrate
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='cost_status' order by e.enumsortorder;"
node scripts/check-migrations.mjs
```
Expected: four labels ending in `included`, and the migration check passing. Three labels means the journal entry
is missing or misnamed.

- [ ] **Step 5: Commit all three files**

```bash
git add packages/db/src/schema.ts packages/db/migrations/0062_a_subscription_run_is_included.sql packages/db/migrations/meta/0062_snapshot.json packages/db/migrations/meta/_journal.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(db): cost_status gains included"
```

---

## Task 3: the billing reaches the pricing

**This is the task the whole plan turns on.** `onRunFinished` builds the pricing input field by field (`apps/server/src/services/costs.ts:101-109`), so it drops anything the adapters add to the usage. Without this step Tasks 4 and 5 pass every unit test and every real run still books `reported`.

**Files:**
- Modify: `apps/server/src/services/costs.ts:101-109`
- Test: `apps/server/src/services/costs.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * The finisher copies the usage field by field, so a field the adapters set is dropped unless it is named here.
 * This is the only place the billing can be lost, and losing it means every run still books a price.
 */
it("books a finished subscription run as included at zero", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  const run = await startRun(ctx, company.id, agent.id, null);
  await finishRun(ctx, run.id, {
    costCents: 243,
    usage: { provider: "anthropic", model: "claude-opus-5", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 500, billing: "subscription" },
  });

  const summary = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json()) as { costCents: number; includedEventCount: number; eventCount: number };
  expect(summary).toMatchObject({ costCents: 0, eventCount: 1 });
});

it("still books an API-key run at the price the adapter reported", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  const run = await startRun(ctx, company.id, agent.id, null);
  await finishRun(ctx, run.id, {
    costCents: 243,
    usage: { provider: "anthropic", model: "claude-opus-5", inputTokens: 1000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 500, billing: "api" },
  });
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs/summary`)).json())).toMatchObject({ costCents: 243 });
});
```

Read the top of `apps/server/src/services/costs.test.ts` and match its existing imports and context setup.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/services/costs.test.ts --maxWorkers=2
```
Expected: FAIL. The first test books 243 cents.

- [ ] **Step 3: Carry the field**

`apps/server/src/services/costs.ts`, in the `usage` object passed to `book`:
```ts
          // Named here or lost here: this object is built field by field, so the adapters' billing reaches
          // pricing only because this line exists. The manual `book()` call below needs nothing, because
          // `UsageToPrice.billing` is optional and a hand-written event has no CLI to have reported one.
          billing: usage?.billing ?? null,
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/costs.test.ts --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 4: Claude reports how it was billed

The init record already carries `apiKeySource`, captured at `parse.ts:118`. The usage is built in one place, `parse.ts:161`. The fixture `__fixtures__/stream.jsonl` already contains `"apiKeySource":"none"`, so the existing tests will start seeing the new field.

**Files:**
- Modify: `apps/server/src/adapters/claude-local/parse.ts:161`
- Test: `apps/server/src/adapters/claude-local/parse.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * `apiKeySource: "none"` is the CLI saying the user's own login paid for this run. Every run event on the
 * Boss's instance says it, and each was booked at an API list price he was never charged.
 */
it("reads the user's own login as a subscription, from the fixture's own init record", () => {
  expect(fixture).toContain('"apiKeySource":"none"');
  const p = createClaudeStreamParser(() => {});
  for (const line of fixture.split("\n")) p.feed(`${line}\n`);
  expect(p.result().usage).toMatchObject({ billing: "subscription" });
});

it("reads a named key as billed by the API", () => {
  const p = createClaudeStreamParser(() => {});
  for (const line of fixture.replace('"apiKeySource":"none"', '"apiKeySource":"ANTHROPIC_API_KEY"').split("\n")) p.feed(`${line}\n`);
  expect(p.result().usage).toMatchObject({ billing: "api" });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/adapters/claude-local/parse.test.ts --maxWorkers=2
```
Expected: the two new tests fail. **The existing whole-object assertion at `parse.test.ts:15` also fails**, because `toEqual` now sees an extra key. Add `billing: "subscription"` to that expected object; do not loosen it to `toMatchObject`.

- [ ] **Step 3: Carry it onto the usage**

```ts
/** The CLI says `"none"` when the user's login paid. Anything else names the key, which means the API bills it. */
const billingOf = (apiKeySource: string | null): "subscription" | "api" | null =>
  apiKeySource === null ? null : apiKeySource === "none" ? "subscription" : "api";
```
Add `billing: billingOf(state.apiKeySource)` to the object at `parse.ts:161`.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/adapters/claude-local --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 5: Codex reports how it was billed

Codex's stream says nothing about billing, so the adapter must ask. `codexLoginStatus` already parses the method, and it puts it in **`account`**, not `detail`:

```ts
// apps/server/src/adapters/codex-local/index.ts:44
return { state: "ready", account: line.match(/logged in using ([^\n.]+)/i)?.[1]?.trim() ?? null, detail: null };
```

`detail` is null whenever the machine is signed in, so reading `detail` would make every healthy run report nothing. `codexLoginStatus` is also called only from `detect()`; the run path never has it. So `execute()` has to ask for it.

**Files:**
- Modify: `apps/server/src/adapters/codex-local/parse.ts`
- Modify: `apps/server/src/adapters/codex-local/index.ts`
- Test: `apps/server/src/adapters/codex-local/parse.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * Codex's stream never says who pays, any more than it names the model. `codex login status` is the only
 * source, and the adapter hands the answer in the same way it hands the model.
 */
it("takes the billing the adapter learned from the login, because the stream never says", () => {
  expect(fixture).not.toContain("ChatGPT");
  const p = createCodexStreamParser(() => {}, "gpt-5-codex", "subscription");
  for (const line of fixture.split("\n")) p.feed(`${line}\n`);
  expect(p.result().usage).toMatchObject({ model: "gpt-5-codex", billing: "subscription" });
});

it("leaves the billing null when the login method was not established", () => {
  const p = createCodexStreamParser(() => {}, null, null);
  for (const line of fixture.split("\n")) p.feed(`${line}\n`);
  expect(p.result().usage).toMatchObject({ billing: null });
});
```

The existing whole-object assertion at `codex-local/parse.test.ts:14` will also need `billing` added.

- [ ] **Step 2: Run it and watch it fail**

- [ ] **Step 3: Widen the parser, and ask the CLI once per run**

`createCodexStreamParser(emit, model = null, billing = null)`, carried onto the usage beside `model`.

In `index.ts`, read the **account**:
```ts
/** "Logged in using ChatGPT" is the subscription; "Logged in using an API key" is billed per token. */
const billingOf = (account: string | null): "subscription" | "api" | null =>
  account === null ? null : /chatgpt/i.test(account) ? "subscription" : /api key/i.test(account) ? "api" : null;
```
Resolve it in `execute()` before the first `runOnce` and pass it down, so the stale-session retry does not ask twice:
```ts
const login = await codexLoginStatus(path, probeTimeoutMs);
const billing = billingOf(login.account);
```
`codex login status` takes about a tenth of a second, which the comment at `index.ts:21` already records.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/adapters/codex-local --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 6: an included run is not an unpriced one

`unpriced` means nothing could price the run, and under `unpricedUsagePolicy: "block"` that is a reason to stop. `included` is not. The two must be counted apart.

**Files:**
- Modify: `apps/server/src/repos/cost-events.ts:64` (the shared `aggregate`) and `sumCostEvents` at line 77
- Modify: `packages/shared/src/api/costs.ts` — `CostSummary` gains `includedEventCount`
- Modify: `apps/web/src/test/fixtures.ts:984` — the typed `costSummary` fixture
- Test: `apps/server/src/services/costs.test.ts`

- [ ] **Step 1: Write the failing test**

Extend the first test from Task 3:
```ts
  // `unpriced` means nothing could price it, which under `block` stops the work. `included` must never be
  // mistaken for it: a company on a subscription cannot be stopped for want of a price.
  expect(summary).toMatchObject({ includedEventCount: 1, unpricedEventCount: 0 });
```

- [ ] **Step 2: Run it and watch it fail**

- [ ] **Step 3: Count them apart**

In the `aggregate` object at `apps/server/src/repos/cost-events.ts:64`, beside the existing unpriced filter:
```ts
  includedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'included'))::int`,
```
The unpriced filter already names its own status, so it excludes `included` without change. `sumCostEvents` (line 77) and `breakdownCostEvents` (line 122) both select `aggregate`, so carry the new field through `sumCostEvents`'s mapping at lines 84-92. `CostBreakdownRow` and `TaskCost` keep their current shape.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/services/costs.test.ts src/routes/budgets.test.ts --maxWorkers=2
cd ../web && npx jest
```

- [ ] **Step 5: Commit**

---

## Task 7: raising any cap reconsiders every policy

`reconsider()` is only ever called with the policy just upserted (`apps/server/src/services/budgets.ts:258,266`). A company carrying a $25 company cap and two $8 agent caps resumes only partly when the company cap is raised.

**Files:**
- Modify: `apps/server/src/services/budgets.ts:258,266`
- Test: `apps/server/src/routes/budgets.test.ts`

- [ ] **Step 1: Understand what actually reproduces this**

`reconsider` decides from one policy row and never consults the scope's other rows (`budgets.ts:126-139`), and
`pauseScope` and `resumeScope` touch only that row's own scope (`budgets.ts:69-84`). A company pause does not
reach its agents: `app.ts:395` calls `setCompanyPauseReason`, which writes one company row. So raising policy A
lifts a pause held by policy B only when B's own numbers already allow it, and a raise never changes B's numbers.

One state satisfies that, and it is the state Task 9 creates: the spend falls to zero while the pauses are still
set. Then one raise anywhere in the company should bring back everything the company's numbers now allow, and
today only the raised scope comes back. That is the test.

- [ ] **Step 2: Write the failing test**

In `apps/server/src/routes/budgets.test.ts`:

```ts
/**
 * One run can stop two scopes, because every covering policy is evaluated. Lifting them took a raise for each,
 * so the team came back in pieces and nothing said which piece was missing. Task 9 is where this bites: the
 * spend is restated to zero and the pauses stay until somebody raises each scope by hand.
 */
it("resumes every scope the company's numbers now allow, from one raise", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 400 });
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
  await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id); // books 500 cents
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).pauseReason).toBe("budget");
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");

  // What Task 9 does to the ledger, done here directly: the money was never spent.
  await ctx.db.update(costEvents).set({ status: "included", costCents: "0" }).where(eq(costEvents.companyId, company.id));

  // One raise, of one policy.
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 500 });
  expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).toMatchObject({ status: "active", pauseReason: null });
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}`)).json()).pauseReason).toBeNull();
});
```

Add `costEvents` to the existing `@hindsight-os/db` import in `budgets.test.ts`, which today imports only
`agentWakeupRequests`; `eq` is already imported. `cost_cents` is numeric, so the update takes a string, and
`budgets.test.ts` already queries `ctx.db` with drizzle at lines 138 and 199. This task needs Task 2 applied
first, because the test database must accept the `included` label. `createCompany` deletes the
policies the create wrote (`test/fixtures.ts:70`), so the two PUTs are the only policies in play.

- [ ] **Step 3: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/budgets.test.ts --maxWorkers=2
```
Expected: the last assertion fails. The agent comes back and the company stays paused.

- [ ] **Step 4: Reconsider the company, and do not resume over a stop**

```ts
  /**
   * Every policy of the company, not only the one just edited. One run can stop two scopes, and lifting them
   * took a raise for each: the team came back in pieces and nothing said which piece was missing.
   *
   * The guard matters because `reconsider` decides from one row. A scope with a day policy in hard stop and a
   * month policy reading ok would be paused by one iteration and resumed by the next, and end active while
   * admission still refuses each of its wakes. One raise anywhere in the company now reaches that state, so the
   * resume asks whether any other active policy for the same scope still stops it.
   */
  async function stillStoppedByAnother(row: policies.PolicyRow, now: Date): Promise<boolean> {
    for (const other of await policies.listPolicies(db, row.companyId, { scopeKind: row.scopeKind, scopeId: row.scopeId })) {
      if (other.id === row.id || !other.isActive || other.amountCents <= 0 || !other.hardStopEnabled) continue;
      const seen = await observe(db, other, now);
      if (stateOf(other, seen.observedCents, seen.heldCents) === "hard_stop") return true;
    }
    return false;
  }

  async function reconsiderCompany(companyId: string, now: Date): Promise<void> {
    for (const policy of await policies.listPolicies(db, companyId, {})) await reconsider(policy, now);
  }
```

Inside `reconsider`, guard both resumes:
```ts
      if (await pausedForBudget(row) && !(await stillStoppedByAnother(row, now))) await resumeScope(row);
```

Replace both `await reconsider(row, now)` calls at lines 258 and 266 with `await reconsiderCompany(row.companyId, now)`.
`listPolicies(db, companyId, scope)` is at `apps/server/src/repos/budget-policies.ts:69`; an empty scope means
every policy of the company.

- [ ] **Step 5: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/budgets.test.ts --maxWorkers=2
```

- [ ] **Step 6: Commit**

---

## Task 8: the spend tile says what the subscription covered

**Files:**
- Modify: `packages/shared/src/api/overview.ts`, `apps/server/src/services/overview.ts`
- Modify: `apps/web/src/components/overview/overview-page.tsx`, `apps/web/src/messages/en.json`, `apps/web/src/test/fixtures.ts`
- Modify: `apps/web/src/components/tasks/task-rail.tsx:33`
- Test: `apps/web/src/components/overview/overview-page.test.tsx`, `apps/server/src/routes/overview.test.ts`

- [ ] **Step 1: Write the failing web test**

```ts
/**
 * A tile reading $0.00 beside a working company looks broken. It is not: a plan the Boss already bought paid
 * for those runs, and the tile says so and says how many.
 */
it("says what the subscription covered instead of reading zero for no reason", async () => {
  mockFetch(routes(overview({ spendMonthCents: 0, includedRunsMonth: 565, unpricedRunsMonth: 0, budgetMonthCents: 250000 })));
  renderWithProviders(<OverviewPage />, { company: company() });
  expect(await screen.findByText("565 runs included in your plan")).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/overview
```

- [ ] **Step 3: Carry the count and say it**

Add `includedRunsMonth: Count` to `Overview`, fill it in `apps/server/src/services/overview.ts` beside `unpricedRunsMonth`, add it to the `overview()` fixture, and update `apps/server/src/routes/overview.test.ts`'s all-zeros assertion. Extend the tile's `sub` to prefer, in order: the unpriced warning, then the included line, then the budget line.

`en.json`, under `overview`:
```json
"includedRuns": "{count, plural, one {# run included in your plan} other {# runs included in your plan}}"
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest
cd ../server && npx vitest run src/routes/overview.test.ts --maxWorkers=2
```

- [ ] **Step 5: Say it on the task rail too**

The company tile is not the only place a subscription run reads as a bare zero. `apps/web/src/components/tasks/task-rail.tsx:33` decides whether a task's cost is known:

```ts
const priced = cost.data.costCents > 0 || cost.data.unpricedEventCount === 0;
```

A task whose every run was included has `costCents` 0 and `unpricedEventCount` 0. The rail calls that priced and prints `$0.00`. The number is true, and it tells the Boss nothing. Task 6 put `includedEventCount` on `CostSummary`, so use it: when the cost is zero and `includedEventCount` is above zero, print the included line instead of the money.

The rail's own comment at line 28 says usage that could not be priced never reads as a zero. Hold that same standard here, and update the comment to name both cases.

Write the test first, in `apps/web/src/components/tasks/task-rail.test.tsx` if it exists, otherwise beside the component's existing tests. Drive it with a `taskCost` fixture of `costCents` 0, `unpricedEventCount` 0 and `includedEventCount` above zero. Watch it print `$0.00` and fail, then change the component.

- [ ] **Step 6: Commit**

---

## Task 9: restate the spend that was never spent

**Tell the Boss before running this, because it rewrites his data.** There is no rule against restating the ledger: an earlier version of this plan claimed one and the claim was false. The repository says the opposite. `usage-receipts.ts:10` keeps every adapter receipt verbatim and calls the ledger derived, so the ledger can be re-derived from evidence that does not change. The invariant that does exist is that the ledger never drifts from the runs it bills, and restating a run's own event does not break it.

What stays true: this writes to real rows, so run the count first and show him the number.

It is a script and not a migration, because Postgres refuses a new enum value inside the transaction that created it, and Drizzle runs every pending migration in one. A migration writing `'included'` would fail on any database that had not already applied Task 2.

**Files:**
- Create: `scripts/restate-subscription-spend.mjs`

- [ ] **Step 1: Count what it would touch, changing nothing**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "
select r.harness, count(*) as events, round(sum(e.cost_cents)/100.0,2) as usd
from hindsight_os.cost_events e
join hindsight_os.runs r on r.id = e.run_id
where e.status = 'reported'
  and exists (select 1 from hindsight_os.run_events v where v.run_id = r.id and v.data->>'apiKeySource' = 'none')
group by 1;"
```
Expected on the Boss's instance: `claude_local`, about 103 events, about $243. Show him this before going on.

- [ ] **Step 2: Write the script**

`scripts/restate-subscription-spend.mjs`, following the shape of `scripts/db.mjs`. It takes `--apply`; without it, it only counts and prints.

```js
// The product booked an API list price for every run the Boss's own subscription had already paid for, and two
// of his companies stopped on that money. Each run's own init record says who paid: an `apiKeySource` of "none"
// is the user's login. Those events are restated as included at zero. A run billed to an API key keeps its
// price. This is a one-off correction of a category error and it is deliberately not a migration.
const RESTATE = `
  UPDATE hindsight_os.cost_events e
  SET status = 'included', cost_cents = 0, pricing = NULL, pricing_version = NULL
  WHERE e.status = 'reported'
    AND EXISTS (
      SELECT 1 FROM hindsight_os.run_events v
      WHERE v.run_id = e.run_id AND v.data->>'apiKeySource' = 'none'
    )`;
```

- [ ] **Step 3: Run it dry, then for real**

```bash
node scripts/restate-subscription-spend.mjs
node scripts/restate-subscription-spend.mjs --apply
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select status, count(*), round(sum(cost_cents)/100.0,2) as usd from hindsight_os.cost_events group by 1 order by 2 desc;"
```
Expected: no `reported` rows left on this instance, and the `included` count matching Step 1.

- [ ] **Step 4: Lift the pauses that spend caused**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select slug, pause_reason from hindsight_os.companies where pause_reason is not null;"
```
For each, PUT its budget again through the API so Task 7's `reconsiderCompany` runs. Then:
```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.companies where pause_reason = 'budget';"
```
Expected: `0`.

- [ ] **Step 5: Commit the script**

---

## Task 10: watch it on a live company

The tests prove the arithmetic. This proves the product.

- [ ] **Step 1: Run every suite**

```bash
cd packages/shared && npx vitest run --maxWorkers=2
cd ../../apps/web && npx jest
cd ../server && npx vitest run --maxWorkers=2 --shard=1/3   # then 2/3, then 3/3, one at a time
```
Read each exit code yourself. All green before going on.

- [ ] **Step 2: Make a company and give it real work**

Through the UI at `http://localhost:3200`, with Claude Code as the harness. Give the Chief an objective that takes several runs. Then make a second one on Codex, so both adapters are exercised.

- [ ] **Step 3: Read the ledger after twenty minutes**

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select status, count(*), round(sum(cost_cents)/100.0,2) as usd from hindsight_os.cost_events where company_id='$C' group by 1;"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select coalesce(pause_reason,'running') from hindsight_os.companies where id='$C';"
```
Expected: every event `included` at $0.00, and the company not paused. Before this change the same company reached $41.67 in twenty minutes and stopped.

- [ ] **Step 4: Read the Overview page**

Expected: the spend tile reads $0.00 with "N runs included in your plan", and no budget incident in the Inbox.

- [ ] **Step 5: Record what you saw**

Append the numbers to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what you did not verify.

---

## What this plan does not do

- **No OpenAI rate card.** Codex on a ChatGPT login is `included`, so the rows are not needed to stop this bug. An operator on an OpenAI API key still gets `unpriced` and the tile still says so. Those rows need real prices from the Boss and are their own small task.
- **No per-harness override in settings.** Detection is the whole of it here. If a CLI ever reports its billing wrongly, add the override then, with the evidence.
- **No change to the $25 default.** An included run books zero, so a subscription company never approaches the cap, and the rail stays intact for an operator on an API key. Changing the number would hide the mechanism rather than fix it.

- **No fix for a watch-only cap that stops a task.** Found during Task 7 and left alone on purpose. `evaluate` opens
  a **hard** incident for a policy whose `hardStopEnabled` is false, once that policy passes its limit. `provider`
  then stamps `budget_blocked` on every covering task, while `checkAdmission` allows those same runs. So a cap the
  operator set to watch only reports a stop it cannot enforce, and the task says the budget blocked it while the
  work proceeds. Task 7's issue-5 test pins the current behaviour and asserts nothing about it. This needs its own
  task, because the fix has to decide what a watch-only cap is allowed to say, and that is a product question.
