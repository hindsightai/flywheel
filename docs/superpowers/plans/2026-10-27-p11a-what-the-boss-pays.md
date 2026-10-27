# P11a: what the Boss pays — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A run paid for by a subscription costs nothing, says so, and never stops the company.

**Architecture:** Both CLIs already report how they were billed. Claude's init record carries `apiKeySource`, where `"none"` means the user's login paid. Codex's `login status` prints "Logged in using ChatGPT". Each adapter puts that on `RunUsage.billing`; `priceUsage` turns a subscription run into a new cost status, `included`, with zero cents. `included` means "free, and we know it"; `unpriced` keeps its existing meaning of "we could not price this". Because an included event books zero, every existing budget check passes through unchanged and a subscription company simply never approaches its cap.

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

## File structure

**Shared contract** — what a billed run is, and what pricing answers.
- Modify `packages/shared/src/api/costs.ts` — add `included` to `CostStatus`; add `includedEventCount` to `CostSummary`.
- Modify `packages/shared/src/api/runtime.ts` — add `billing` to `RunUsage`.
- Modify `packages/shared/src/pricing/price.ts` — a subscription run is `included` at zero.
- Modify `packages/shared/src/api/overview.ts` — add `includedRunsMonth`.

**Database** — the enum the status column accepts, and the history correction.
- Modify `packages/db/src/schema.ts:124` — `costStatus` gains `included`.
- Create `packages/db/migrations/0062_a_subscription_run_is_included.sql`.
- Create `packages/db/migrations/0063_restate_subscription_spend.sql`.

**Adapters** — each reports the billing its own CLI names.
- Modify `apps/server/src/adapters/claude-local/parse.ts` — `apiKeySource` becomes `billing` on the usage.
- Modify `apps/server/src/adapters/codex-local/index.ts` — thread the login method into the parser.
- Modify `apps/server/src/adapters/codex-local/parse.ts` — take `billing` beside the `model` added in `978d3b1`.

**Server** — counting, and the resume.
- Modify `apps/server/src/repos/cost-events.ts` — count included events separately from unpriced ones.
- Modify `apps/server/src/services/overview.ts` — carry the included count.
- Modify `apps/server/src/services/budgets.ts` — raising any cap reconsiders every policy in the company.

**Web** — what the Boss reads.
- Modify `apps/web/src/components/overview/overview-page.tsx` — the spend tile says what a subscription covered.
- Modify `apps/web/src/messages/en.json` — the copy.

---

## Task 1: `included` is a cost status

A subscription run is free and we know it. An unpriced run is one we could not price. The budget treats them differently, so they cannot share a name.

**Files:**
- Modify: `packages/shared/src/api/costs.ts:4`
- Modify: `packages/shared/src/pricing/price.ts`
- Modify: `packages/shared/src/api/runtime.ts:167-177`
- Test: `packages/shared/src/pricing/price.test.ts`

- [ ] **Step 1: Write the failing test**

In `packages/shared/src/pricing/price.test.ts`, add:

```ts
/**
 * A run the Boss's subscription already paid for costs him nothing more. It is zero because it is free, which
 * is a different fact from zero because nothing could price it, and the budget reads the two differently.
 */
describe("a subscription run", () => {
  const tokens = { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 0, cacheWriteTokens: 0 };

  it("is included at zero, whatever the adapter reported it would have cost", () => {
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
    expect(priceUsage({ ...tokens, provider: "anthropic", model: "claude-opus-5", billing: null, reportedCostCents: 243 }).status).toBe("reported");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/shared && npx vitest run src/pricing/price.test.ts --maxWorkers=2
```
Expected: FAIL. TypeScript refuses `billing` on `UsageToPrice`.

- [ ] **Step 3: Add the status and the field**

In `packages/shared/src/api/costs.ts:4`:
```ts
/** `included`: a subscription already paid for it, so there is no marginal cost. `unpriced`: nothing could price it. */
export const CostStatus = z.enum(["reported", "estimated", "unpriced", "included"]);
```

In `packages/shared/src/api/runtime.ts`, inside `RunUsage`:
```ts
    /** How the run was paid for, as its own CLI reported it. Null when the adapter cannot tell. */
    billing: z.enum(["subscription", "api"]).nullable().default(null),
```

In `packages/shared/src/pricing/price.ts`, add `billing` to `UsageToPrice`, widen `CostStatusValue`, and make it the first question `priceUsage` asks:

```ts
export type CostStatusValue = "reported" | "estimated" | "unpriced" | "included";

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
```
Expected: PASS, all files.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/api/costs.ts packages/shared/src/api/runtime.ts packages/shared/src/pricing/price.ts packages/shared/src/pricing/price.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/t1.txt
```
with `/tmp/t1.txt`:
```
feat(pricing): a run a subscription paid for is included, not reported

The CLI reports what a run would cost on the API. Under a subscription the
operator is not charged that, so counting it stopped a company every twenty
minutes on money nobody spent. A subscription run books zero, and books it as
`included`: free and known to be free, which the budget must tell apart from
`unpriced`, where nothing could price it at all.
```

---

## Task 2: the database accepts the new status

**Files:**
- Modify: `packages/db/src/schema.ts:124`
- Create: `packages/db/migrations/0062_a_subscription_run_is_included.sql`

- [ ] **Step 1: Write the migration**

`packages/db/migrations/0062_a_subscription_run_is_included.sql`:
```sql
-- A run a subscription paid for books zero and says why. `unpriced` keeps its own meaning: nothing could
-- price it. The budget and the spend tile read the two differently, so they are two values.
ALTER TYPE "hindsight_os"."cost_status" ADD VALUE IF NOT EXISTS 'included';
```

- [ ] **Step 2: Match the schema to it**

`packages/db/src/schema.ts:124`:
```ts
export const costStatus = hos.enum("cost_status", ["reported", "estimated", "unpriced", "included"]);
```

- [ ] **Step 3: Apply and verify**

```bash
pnpm db:migrate
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='cost_status' order by e.enumsortorder;"
```
Expected: `reported`, `estimated`, `unpriced`, `included`.

- [ ] **Step 4: Typecheck**

```bash
npx tsc -p packages/db/tsconfig.json --noEmit && npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/schema.ts packages/db/migrations/0062_a_subscription_run_is_included.sql
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -m "feat(db): cost_status gains included"
```

---

## Task 3: Claude reports how it was billed

The init record already carries `apiKeySource`, and `"none"` means the user's own login paid for the run. The parser reads it and drops it.

**Files:**
- Modify: `apps/server/src/adapters/claude-local/parse.ts:118`
- Test: `apps/server/src/adapters/claude-local/parse.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * `apiKeySource: "none"` is the CLI saying the user's login paid for this run. Every run on the Boss's instance
 * says it, and each was booked at an API list price he was never charged.
 */
it("reports a run on the user's own login as paid by a subscription", () => {
  const p = createClaudeStreamParser(() => {});
  p.feed(`${JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5", apiKeySource: "none" })}\n`);
  p.feed(`${JSON.stringify({ type: "result", total_cost_usd: 2.43, usage: { input_tokens: 10, output_tokens: 5 } })}\n`);
  expect(p.result().usage).toMatchObject({ billing: "subscription" });
});

it("reports a run on an API key as paid by the API", () => {
  const p = createClaudeStreamParser(() => {});
  p.feed(`${JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5", apiKeySource: "ANTHROPIC_API_KEY" })}\n`);
  p.feed(`${JSON.stringify({ type: "result", total_cost_usd: 2.43, usage: { input_tokens: 10, output_tokens: 5 } })}\n`);
  expect(p.result().usage).toMatchObject({ billing: "api" });
});
```

Read the fixture in `apps/server/src/adapters/claude-local/__fixtures__/` first and match its real record shape rather than the sketch above.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/adapters/claude-local/parse.test.ts --maxWorkers=2
```

- [ ] **Step 3: Carry it onto the usage**

Where `parse.ts` builds `RunUsage`, set `billing` from the captured `apiKeySource`:
```ts
/** The CLI says `"none"` when the user's login paid. Anything else names the key, which means the API bills it. */
const billingOf = (apiKeySource: string | null): "subscription" | "api" | null =>
  apiKeySource === null ? null : apiKeySource === "none" ? "subscription" : "api";
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/adapters/claude-local --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 4: Codex reports how it was billed

`codexLoginStatus` in `apps/server/src/adapters/codex-local/index.ts:33` already parses "Logged in using ChatGPT" and "Logged in using an API key". The stream itself says nothing, so the adapter threads it in the same way `978d3b1` threaded the model.

**Files:**
- Modify: `apps/server/src/adapters/codex-local/parse.ts`
- Modify: `apps/server/src/adapters/codex-local/index.ts`
- Test: `apps/server/src/adapters/codex-local/parse.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * Codex's stream never says who pays, any more than it names the model. The adapter asks `codex login status`
 * and that answer is the only source.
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

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/adapters/codex-local/parse.test.ts --maxWorkers=2
```

- [ ] **Step 3: Widen the parser and pass it from the adapter**

`createCodexStreamParser(emit, model = null, billing = null)`, carried onto the usage beside `model`.

In `index.ts`, derive it once from `codexLoginStatus`'s `detail` and give it to `runOnce`:
```ts
/** "Logged in using ChatGPT" is the subscription; "Logged in using an API key" is billed per token. */
const billingOf = (detail: string | null): "subscription" | "api" | null =>
  detail === null ? null : /chatgpt/i.test(detail) ? "subscription" : /api key/i.test(detail) ? "api" : null;
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/adapters/codex-local --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 5: an included run is not an unpriced one

`apps/server/src/repos/cost-events.ts:68` counts unpriced events with a SQL filter. An included event must not fall into that count, or a company whose `unpricedUsagePolicy` is `block` stops on runs that are known to be free.

**Files:**
- Modify: `apps/server/src/repos/cost-events.ts:68`
- Modify: `packages/shared/src/api/costs.ts` (`CostSummary` gains `includedEventCount`)
- Modify: `apps/server/src/adapters/fake.ts:71,87,138,155` — the fake harness needs a way to be on a subscription
- Test: `apps/server/src/routes/budgets.test.ts`

**Read this first.** The fake adapter hardcodes its usage at `fake.ts:138` and `fake.ts:155`, and `behave()` takes
a `FakeBehaviour` with no usage in it. So this task starts by giving `FakeBehaviour` a `billing` field and passing
it onto the returned usage. Without that there is no way to write the test at all.

- [ ] **Step 1: Write the failing test**

In `apps/server/src/routes/budgets.test.ts`:

```ts
/**
 * `unpriced` means nothing could price the run, and under `block` that is a reason to stop. `included` means a
 * subscription already paid, which is not. A company on a subscription must never stop for want of a price.
 */
it("never blocks a subscription run under the unpriced policy, and counts it apart", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 1000, unpricedUsagePolicy: "block" });
  ctx.fakeAdapter.behave({ billing: "subscription" });
  await ctx.runtime.tick();
  await ctx.runtime.drain();

  const overview = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/budgets`)).json()) as { policies: { unpricedEventCount: number; state: string }[] };
  expect(overview.policies[0]).toMatchObject({ unpricedEventCount: 0, state: "ok" });
  const summary = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/costs`)).json()) as { includedEventCount: number; costCents: number };
  expect(summary).toMatchObject({ includedEventCount: 1, costCents: 0 });
});
```

`behave({ billing })` is the knob this task adds. `FakeBehaviour` lives in `apps/server/src/adapters/fake.ts`.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/budgets.test.ts --maxWorkers=2
```

- [ ] **Step 3: Count them apart**

`apps/server/src/repos/cost-events.ts`, beside the existing filter:
```ts
  includedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'included'))::int`,
```
The `unpriced` filter already names its own status, so it excludes `included` with no change. Confirm that by reading it rather than assuming. Carry `includedEventCount` through `CostSummary` and every `toCostSummary` mapping in that file.

- [ ] **Step 4: Run it and watch it pass**

- [ ] **Step 5: Commit**

---

## Task 6: raising any cap reconsiders every policy

`reconsider()` is only ever called with the policy just upserted (`apps/server/src/services/budgets.ts:258,266`). A company carrying a $25 company cap and two $8 agent caps resumes only partly when the company cap is raised.

**Files:**
- Modify: `apps/server/src/services/budgets.ts:258,266`
- Test: `apps/server/src/routes/budgets.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/**
 * A company carries a company cap and a cap for each agent. Raising the company's own cap resumed the company
 * and left every agent over its own cap paused, so the team came back in pieces and nothing said which.
 */
it("resumes an agent over its own cap when the company's cap is raised", async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 400 });
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 400 });
  await finishRun(ctx, (await startRun(ctx, company.id, agent.id, null)).id);
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()).status).toBe("paused");

  // One raise, of one policy. Everything the raise unblocks comes back.
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "agent", scopeId: agent.id, amountCents: 500_000 });
  await ctx.request("PUT", `/api/v1/companies/${company.id}/budgets`, { scopeKind: "company", scopeId: company.id, amountCents: 500_000 });
  expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json())).toMatchObject({ status: "active", pauseReason: null });
});
```

- [ ] **Step 2: Run it and watch it fail**

- [ ] **Step 3: Reconsider the company, not the row**

Replace both `await reconsider(row, now)` calls with a pass over every active policy of that company:

```ts
  /*
   * Every policy of the company, not only the one just edited. A company carries its own cap and a cap for each
   * agent, and raising one left the others stopped: the team came back in pieces and nothing said which piece
   * was missing. Reconsidering a policy that has not changed costs one read and decides nothing new.
   */
  async function reconsiderCompany(companyId: string, now: Date): Promise<void> {
    for (const policy of await policies.listPolicies(db, companyId, {})) await reconsider(policy, now);
  }
```

`listPolicies(db, companyId, scope)` is at `apps/server/src/repos/budget-policies.ts:69` and takes an empty scope
to mean every policy of the company. No new repo function is needed.

- [ ] **Step 4: Run it and watch it pass**

- [ ] **Step 5: Commit**

---

## Task 7: the spend tile says what the subscription covered

**Files:**
- Modify: `packages/shared/src/api/overview.ts`
- Modify: `apps/server/src/services/overview.ts`
- Modify: `apps/web/src/components/overview/overview-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/overview/overview-page.test.tsx`
- Test: `apps/server/src/routes/overview.test.ts`

- [ ] **Step 1: Write the failing web test**

```ts
/**
 * A tile reading $0.00 beside a working company looks broken. It is not: the runs were paid for by a plan the
 * Boss already bought, and the tile says so and says how many.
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

Add `includedRunsMonth: Count` to `Overview`, fill it in `apps/server/src/services/overview.ts` beside `unpricedRunsMonth`, add the fixture field in `apps/web/src/test/fixtures.ts`, and extend the tile's `sub` so it prefers, in order: the unpriced warning, then the included line, then the budget line.

Copy under `overview` in `en.json`:
```json
"includedRuns": "{count, plural, one {# run included in your plan} other {# runs included in your plan}}"
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest && cd ../server && npx vitest run src/routes/overview.test.ts --maxWorkers=2
```

- [ ] **Step 5: Commit**

---

## Task 8: restate the spend that was never spent

History is normally never re-priced, because a rate-card change must not rewrite the past. This is a different case: the product recorded money the Boss was never charged, and two of his companies are paused because of it. The correction is deliberate and it is one migration.

**Stop and read this before running it.** This rewrites `cost_events`. Confirm with the Boss that he wants it before you apply it.

**Files:**
- Create: `packages/db/migrations/0063_restate_subscription_spend.sql`

- [ ] **Step 1: Count what it will touch, before writing anything**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "
select r.harness, count(*) as events, round(sum(e.cost_cents)/100.0,2) as usd
from hindsight_os.cost_events e
join hindsight_os.runs r on r.id = e.run_id
where e.status = 'reported'
  and exists (select 1 from hindsight_os.run_events v where v.run_id = r.id and v.data->>'apiKeySource' = 'none')
group by 1;"
```
Expected on the Boss's instance: `claude_local`, about 103 events, about $243.

- [ ] **Step 2: Write the migration**

```sql
-- The product booked an API list price for every run the Boss's own subscription had already paid for. Two of
-- his companies stopped on that money. Each run's own init record says who paid: `apiKeySource` of "none" is
-- the user's login. Those events are restated as included at zero. Nothing else is touched, and a run billed
-- to an API key keeps the price it was given.
UPDATE hindsight_os.cost_events e
SET status = 'included', cost_cents = 0, pricing = NULL, pricing_version = NULL
WHERE e.status = 'reported'
  AND EXISTS (
    SELECT 1 FROM hindsight_os.run_events v
    WHERE v.run_id = e.run_id AND v.data->>'apiKeySource' = 'none'
  );
```

- [ ] **Step 3: Apply it and read the result**

```bash
pnpm db:migrate
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select status, count(*), round(sum(cost_cents)/100.0,2) as usd from hindsight_os.cost_events group by 1 order by 2 desc;"
```
Expected: no `reported` rows left on this instance, and the `included` count matching step 1.

- [ ] **Step 4: Lift the pauses the restated spend caused**

For each company still showing `pause_reason = 'budget'`, raise and restore its cap through the API so `reconsiderCompany` runs:
```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select slug, pause_reason from hindsight_os.companies where pause_reason is not null;"
```
Then resolve each open incident in the Inbox, or PUT the same cap again. Verify:
```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.companies where pause_reason = 'budget';"
```
Expected: `0`.

- [ ] **Step 5: Commit**

---

## Task 9: watch it on a live company

The tests prove the arithmetic. This proves the product.

- [ ] **Step 1: Run every suite**

```bash
cd packages/shared && npx vitest run --maxWorkers=2
cd ../../apps/web && npx jest
cd ../server && npx vitest run --maxWorkers=2 --shard=1/3   # then 2/3, then 3/3, one at a time
```
Read each exit code yourself. All green before going on.

- [ ] **Step 2: Make a company and give it real work**

Through the UI at `http://localhost:3200`, with Claude Code as the harness. Give the Chief an objective that takes several runs.

- [ ] **Step 3: Check the ledger after twenty minutes**

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "select status, count(*), round(sum(cost_cents)/100.0,2) as usd from hindsight_os.cost_events where company_id='$C' group by 1;"
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select coalesce(pause_reason,'running') from hindsight_os.companies where id='$C';"
```
Expected: every event `included` at $0.00, and the company not paused. Before this change the same company reached $41.67 and stopped.

- [ ] **Step 4: Read the Overview page**

Expected: the spend tile reads $0.00 with "N runs included in your plan", and no budget incident in the Inbox.

- [ ] **Step 5: Record what you saw**

Append the numbers to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Say what you did not verify.

---

## What this plan does not do

- **No OpenAI rate card.** Codex on a ChatGPT login is `included`, so the rows are not needed to stop this bug. An operator on an OpenAI API key still gets `unpriced` and the tile still says so. Those rows need real prices from the Boss and are their own small task.
- **No per-harness override in settings.** Detection is the whole of it here. If a CLI ever reports its billing wrongly, add the override then, with the evidence.
- **No change to the $25 default.** An included run books zero, so a subscription company never approaches the cap, and the rail stays intact for an operator on an API key. Changing the number would hide the mechanism rather than fix it.
