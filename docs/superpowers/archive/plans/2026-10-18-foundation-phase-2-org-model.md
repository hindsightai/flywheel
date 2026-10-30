# Foundation Phase 2: Shared Schemas, Drizzle Schema and Migrations, Seed, Companies, Agents, Org Chart — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `foundation-phase-2`; merged to main.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Hindsight-OS its org model end to end: every table of spec §5 as a Drizzle schema with committed SQL migrations in a new `packages/db`, a migration runner and operator seed wired into `pnpm dev`, Zod schemas in `packages/shared` for users, companies, agents, org chart, and memory responses, and Hono routes in `apps/server` for `/me`, companies, agents, org chart, agent memory, and company memory, all tested against the compose Postgres with a fake Hindsight.

**Architecture:** `packages/shared` (Zod schemas, pure `deriveTaskKey`, `slugify`, `deriveAgentScope`) → `packages/db` (Drizzle schema in Postgres schema `hindsight_os`, drizzle-kit migrations, `migrate()`, `seed()`, `newId()`, a test-database helper) → `apps/server` (repositories over Drizzle → services → `OpenAPIHono<AppEnv>` route modules). `packages/hindsight-client` gains the `HindsightBanks` interface and an in-memory fake; the server boots with the fake until phase 6 ships the real client. Drizzle is layered on the same postgres.js `sql` instance that `createDb` already owns for health pings.

**Tech stack additions (versions verified against npm on 2026-10-18):** `drizzle-orm` 0.45.4, `drizzle-kit` 0.31.11, `uuid` 14.0.3. Already installed and unchanged: `zod` 4.6.7, `hono` 4.13.13, `@hono/zod-openapi` 1.6.3, `postgres` 3.4.9, `vitest` 5.0.5, `tsx` 4.23.15, TypeScript 5.9.3, Node 22.19.0, pnpm 10.16.0.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md`, "Suggested implementation phases" item 2. Governing sections: §5 (data model), §6 (API), §7 (Hindsight integration), §7a (scope tags), §9 (`pnpm dev` step 2 and the `db:*` scripts), §10 (errors), §11 (testing).

**Out of scope for this plan (later phases):** goals, projects, tasks, relations, comments, activity, documents, inbox, and overview *routes and services* (phase 3; their *tables* are created by this phase's migration so phase 3 needs no schema change to start), any web UI (phases 4–5), the real Hindsight client over the sibling checkout, bank stats from a live Hindsight, and the end-to-end flow (phase 6). The pre-commit hook for the lint gates that phase 1 deferred "to phase 2" is not in this plan's scope statement and stays deferred; add it in whichever later plan touches CI next.

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it.
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit.
- Route modules bind `OpenAPIHono<AppEnv>`; failures throw the `DomainError` classes from `apps/server/src/errors.ts` (or a `HindsightError`) and reach the client through `toErrorResponse` as `{ error: { code, message, details?, requestId } }`.
- Response schemas carry `.meta({ id })` so `/openapi.json` names them as components, matching `HealthResponse`.
- Type-only imports use `import type` (`verbatimModuleSyntax` and the `consistent-type-imports` lint rule are on). Optional response fields are added with a conditional spread, never set to `undefined` (`exactOptionalPropertyTypes` is on).
- Integration tests need Postgres: `pnpm db:up` first. `HOS_DATABASE_URL` defaults to `postgresql://hos:hos@localhost:5440/hindsight_os`; tests derive their own database from it (see "Test isolation").

---

## Library facts verified before writing

These were checked by installing the pinned versions in a scratch directory and running them, not from memory:

- `drizzle-kit generate --name init` with `dialect: "postgresql"` emits `migrations/0000_init.sql`, `migrations/meta/_journal.json`, and `migrations/meta/0000_snapshot.json`. It needs no database connection and no `dbCredentials`.
- `pgSchema("hindsight_os")` gives `.table()` and `.enum()`; the generated SQL starts with `CREATE SCHEMA "hindsight_os";`, emits `CREATE TYPE "hindsight_os"."agent_status" AS ENUM(...)`, and qualifies every table, foreign key, and check-constraint column with the schema name. `check(name, sql\`...\`)` in the table's extra-config array becomes a `CONSTRAINT ... CHECK (...)`. `unique(name).on(...)`, `index(name).on(...)`, `primaryKey({ columns })`, and self-references via `references((): AnyPgColumn => table.id, { onDelete })` all generate as expected.
- `drizzle-kit`'s `Config` type has `schemaFilter?: string | string[]`, `migrations?: { table?, schema? }`, `casing`, `strict`, `verbose`.
- `drizzle-orm/postgres-js` exports `drizzle(sql, { schema })` and `drizzle.mock({ schema })` (a typed database that throws on any query; used by the pure app test). `drizzle-orm/postgres-js/migrator` exports `migrate(db, { migrationsFolder, migrationsTable?, migrationsSchema? })`; the journal table defaults to `drizzle.__drizzle_migrations`.
- Driver errors are wrapped: `pg-core/session.js` throws `DrizzleQueryError` with the postgres.js `PostgresError` as `cause`. A unique-violation check must walk the `cause` chain for `code === "23505"`.
- `uuid` 14.0.3 exports `v7()` producing RFC 9562 version-7 ids that are monotonic within a millisecond, ships its own TypeScript types, and declares no `engines` restriction.
- Zod 4.6.7: `z.uuid()` accepts versions 1–8 (so v7 ids pass), `z.iso.datetime()` accepts `Date.prototype.toISOString()` output, `z.email().nullable()` accepts `null`, and the recursive-getter pattern `get reports(): z.ZodArray<typeof OrgChartNode> { return z.array(OrgChartNode); }` followed by `.meta({ id })` typechecks under the repo's `tsconfig.base.json` and parses nested input.
- `@hono/zod-openapi` 1.6.3 re-exports the same `z` module instance as `zod` (so `.meta({ id })` set in `packages/shared` is seen by the generator), renders a recursive schema with `.meta({ id: "OrgChartNode" })` as a `$ref: "#/components/schemas/OrgChartNode"` component, validates `request.params` built from `z.object({ id: z.uuid() })` (a non-UUID path segment yields 400 through the app's `defaultHook`), accepts `request.query` with `.default()`, and allows `c.body(null, 204)` for a route that declares a `204` response.

## Decisions

**UUID v7 via the `uuid` package.** Spec §5 wants UUID v7 primary keys minted by the server. Node 22.19 has no built-in v7 (`crypto.randomUUID()` is v4). `uuid` 14 implements RFC 9562 §6.2 monotonic v7 with a per-millisecond sequence counter, is tested across runtimes, and has first-party types; a hand-rolled implementation in `packages/shared` would need its own counter, its own tests, and `crypto.getRandomValues` typing that `packages/shared` (no DOM lib, no `@types/node`) does not have. `newId()` lives in `packages/db` (`src/ids.ts`), the only place ids are minted (repositories and the seed).

**Test isolation: a dedicated `hindsight_os_test` database, migrated once per test file, truncated and re-seeded before every test.** Spec §11 says "each test file in its own schema created from migrations and dropped after". That cannot be done with drizzle-kit's output: the generated SQL hard-codes `"hindsight_os"` on every statement (verified above), so a migration cannot be replayed into a differently named schema without rewriting the SQL, which would mean testing something other than what ships. Running tests in the development database is also wrong: truncation would wipe the operator's data and unique slugs would collide with it. The chosen design: `createTestDatabase()` (in `packages/db/src/testing.ts`) derives `<database>_test` from `HOS_DATABASE_URL`, creates it through the `postgres` maintenance database if it does not exist (the compose and CI `hos` user is the Postgres superuser, so `CREATE DATABASE` is allowed), runs `migrate()` (a no-op after the first file), and exposes `reset()`, which `TRUNCATE ... RESTART IDENTITY CASCADE`s every table in `hindsight_os` and re-runs `seed()`. With `fileParallelism: false` already set in `apps/server/vitest.config.ts` (and set the same way in `packages/db`), files never overlap; `pnpm -r test` cannot run `packages/db` and `apps/server` concurrently because the server depends on db. A per-file database (`CREATE DATABASE hos_test_<n>` ... `DROP DATABASE`) was the alternative closest to the spec's wording; it was rejected because it leaves orphan databases behind when a run is killed, costs a full migration per file, and buys nothing over truncation once files run serially.

**Hindsight in phase 2 is an interface plus a fake.** `packages/hindsight-client` gets `HindsightBanks` with exactly the five operations §7 names for provisioning and counts (`ensureBank`, `deleteBank`, `getBankStats`, `countMentalModels`, `countDocuments`) and `createFakeHindsight()`. The real implementation over the sibling checkout's generated SDK (the `link:` dependency, `getBankConfig`, bank stats from `sdk.getAgentStats`) is **phase 6**. Until then `apps/server/src/index.ts` boots with the fake and logs one warning line.

**Current user.** `AppDeps.currentUser` is a resolver function; the local implementation returns the seeded operator. Authentication later swaps the resolver, as §5 intends.

---

## File structure for this phase

```
hindsight-os/
  package.json                          + db:generate, db:migrate, db:seed scripts
  README.md                             + "Database" section
  scripts/
    env.mjs                             loadDotEnv() and withDefaults() shared by dev.mjs and db.mjs
    env.test.mjs                        node:test for the defaults
    db.mjs                              runs packages/db commands with the same env as pnpm dev
    dev.mjs                             step 2: migrate + seed (uses env.mjs)
  packages/shared/src/
    domain/slug.ts                      Slug, slugify, TaskKey, deriveTaskKey, Id
    domain/scope.ts                     deriveAgentScope (§7a)
    api/users.ts                        User, MemberRole, Membership, MeResponse
    api/companies.ts                    Disposition, CompanySettings, Company, CompanyCreate, CompanyPatch, CompanyList, CompanyMemory
    api/agents.ts                       AgentStatus, AgentHarness, Agent, AgentHire, AgentPatch, AgentList, OrgChartNode, OrgChart, AgentScope, AgentMemory
    index.ts                            re-exports
  packages/db/
    package.json, tsconfig.json, vitest.config.ts, drizzle.config.ts
    migrations/0000_init.sql            generated by drizzle-kit, committed
    migrations/meta/_journal.json, meta/0000_snapshot.json
    src/schema.ts                       every §5 table, enum, check, unique, FK in schema hindsight_os
    src/client.ts                       createDatabase(sql), Database, Tx, Executor types
    src/ids.ts                          newId() (UUID v7)
    src/migrate.ts                      migrate(db), MIGRATIONS_DIR
    src/seed.ts                         seed(db): the local operator user
    src/testing.ts                      createTestDatabase(): dedicated test database, reset(), close()
    src/cli.ts                          `migrate` and `seed` commands
    src/index.ts                        re-exports
  packages/hindsight-client/src/
    banks.ts                            HindsightBanks, EnsureBankInput, BankStats, Disposition
    fake.ts                             createFakeHindsight()
    index.ts                            + exports
  apps/server/src/
    app.ts                              AppDeps += db, hindsight, currentUser; mounts me, companies, agents
    index.ts                            Drizzle on the shared sql, fake Hindsight with a boot warning, operator resolver
    auth/current-user.ts                CurrentUserResolver, localOperatorResolver
    db/errors.ts                        isUniqueViolation
    repos/users.ts, companies.ts, agents.ts
    services/companies.ts, agents.ts
    routes/me.ts, companies.ts, agents.ts
    routes/params.ts                    shared path/query param schemas
    test/harness.ts                     createTestContext(): app + test db + fake Hindsight + operator
    *.test.ts                           me, companies, agents, org chart and memory
```

---

### Task 1: `packages/shared` vocabulary: slugs, task keys, ids

**Files:**
- Create: `packages/shared/src/domain/slug.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/domain/slug.test.ts`

- [x] **Step 1: Write the failing test `packages/shared/src/domain/slug.test.ts`**

```ts
import { deriveTaskKey, Id, Slug, slugify, TaskKey } from "./slug";

describe("Slug", () => {
  it("accepts lowercase words joined by single hyphens", () => {
    expect(Slug.parse("acme")).toBe("acme");
    expect(Slug.parse("acme-video-2")).toBe("acme-video-2");
  });

  it("rejects uppercase, leading or trailing hyphens, doubled hyphens, and short values", () => {
    for (const bad of ["Acme", "-acme", "acme-", "acme--video", "a", "acme video", ""]) {
      expect(Slug.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("slugify", () => {
  it("lowercases, strips accents, and collapses non-alphanumerics to single hyphens", () => {
    expect(slugify("Acme Video Co.")).toBe("acme-video-co");
    expect(slugify("  Content  Lead ")).toBe("content-lead");
    expect(slugify("Émilie's Café")).toBe("emilie-s-cafe");
  });

  it("returns an empty string when nothing usable remains", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("TaskKey", () => {
  it("accepts 2 to 6 uppercase letters only", () => {
    expect(TaskKey.parse("OPS")).toBe("OPS");
    expect(TaskKey.parse("ACMEVI")).toBe("ACMEVI");
    for (const bad of ["A", "ABCDEFG", "abc", "OP1", ""]) expect(TaskKey.safeParse(bad).success, bad).toBe(false);
  });
});

describe("deriveTaskKey", () => {
  it("takes the letters of the slug, uppercased, truncated to six", () => {
    expect(deriveTaskKey("acme-video-2")).toBe("ACMEVI");
    expect(deriveTaskKey("ops")).toBe("OPS");
    expect(deriveTaskKey("ab")).toBe("AB");
  });

  it("falls back to HOS when fewer than two letters remain", () => {
    expect(deriveTaskKey("x1")).toBe("HOS");
    expect(deriveTaskKey("2024")).toBe("HOS");
  });
});

describe("Id", () => {
  it("accepts a UUID v7 and rejects other strings", () => {
    expect(Id.safeParse("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50").success).toBe(true);
    expect(Id.safeParse("not-an-id").success).toBe(false);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/shared test`
Expected: FAIL with `Cannot find module './slug'`.

- [x] **Step 3: Create `packages/shared/src/domain/slug.ts`**

```ts
import { z } from "zod";

/** Lowercase words joined by single hyphens. Used by companies, agents, and (phase 3) goals. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const Slug = z
  .string()
  .min(2)
  .max(64)
  .regex(SLUG_PATTERN, "Use lowercase letters, digits, and single hyphens");
export type Slug = z.infer<typeof Slug>;

/** Derives a slug from free text. Returns "" when nothing usable remains; callers decide what to do then. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Task identifier prefix: the `OPS` in `OPS-12`. Shared by companies (`task_key`) and, in phase 3, projects (`key`). */
export const TaskKey = z.string().regex(/^[A-Z]{2,6}$/, "Use 2 to 6 uppercase letters");
export type TaskKey = z.infer<typeof TaskKey>;

export const FALLBACK_TASK_KEY = "HOS";

/** Spec §5: letters of the slug (digits and hyphens dropped), uppercased, truncated to 6; `HOS` when fewer than 2 remain. */
export function deriveTaskKey(slug: string): string {
  const letters = slug.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 6);
  return letters.length >= 2 ? letters : FALLBACK_TASK_KEY;
}

/** Entity ids are UUID v7 minted by the server (packages/db `newId()`); the schema only checks the format. */
export const Id = z.uuid();
export type Id = z.infer<typeof Id>;
```

- [x] **Step 4: Export from `packages/shared/src/index.ts`**

```ts
export * from "./api/health";
export * from "./api/errors";
export * from "./errors/describe";
export * from "./domain/slug";
```

- [x] **Step 5: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: 12 tests pass across 3 files (health 2, describe 2, slug 8); typecheck exits 0.

- [x] **Step 6: Commit**

```bash
git add packages/shared/src
git commit -m "feat(shared): add slug, task key, and id vocabulary"
```

---

### Task 2: `packages/shared` API schemas for users, companies, agents, org chart, and memory

**Files:**
- Create: `packages/shared/src/api/users.ts`, `packages/shared/src/api/companies.ts`, `packages/shared/src/api/agents.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/api/companies.test.ts`, `packages/shared/src/api/agents.test.ts`

- [x] **Step 1: Write the failing tests**

`packages/shared/src/api/companies.test.ts`:
```ts
import { CompanyCreate, CompanyMemory, CompanyPatch, DEFAULT_DISPOSITION } from "./companies";

describe("CompanyCreate", () => {
  it("applies defaults for description, mission, and settings", () => {
    const c = CompanyCreate.parse({ name: "Acme", slug: "acme" });
    expect(c).toEqual({ name: "Acme", slug: "acme", description: "", mission: "", settings: { disposition: DEFAULT_DISPOSITION } });
  });

  it("trims the name and accepts an explicit task key", () => {
    const c = CompanyCreate.parse({ name: "  Acme ", slug: "acme", taskKey: "ACM" });
    expect(c.name).toBe("Acme");
    expect(c.taskKey).toBe("ACM");
  });

  it("rejects a bad slug, a bad task key, and a disposition outside 1-5", () => {
    expect(CompanyCreate.safeParse({ name: "Acme", slug: "Acme" }).success).toBe(false);
    expect(CompanyCreate.safeParse({ name: "Acme", slug: "acme", taskKey: "acm" }).success).toBe(false);
    expect(
      CompanyCreate.safeParse({ name: "Acme", slug: "acme", settings: { disposition: { skepticism: 0, literalism: 3, empathy: 3 } } }).success,
    ).toBe(false);
  });
});

describe("CompanyPatch", () => {
  it("requires at least one field and rejects unknown or immutable ones", () => {
    expect(CompanyPatch.safeParse({}).success).toBe(false);
    expect(CompanyPatch.safeParse({ slug: "other" }).success).toBe(false);
    expect(CompanyPatch.safeParse({ taskKey: "OPS" }).success).toBe(false);
    expect(CompanyPatch.parse({ mission: "Ship videos" })).toEqual({ mission: "Ship videos" });
  });
});

describe("CompanyMemory", () => {
  it("round-trips the §7 shape with nullable timestamps and an optional link", () => {
    const m = CompanyMemory.parse({
      bankId: "hos-acme",
      memories: 0,
      documents: 0,
      observations: 0,
      mentalModels: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
    expect(m.hindsightUrl).toBeUndefined();
  });
});
```

`packages/shared/src/api/agents.test.ts`:
```ts
import { AgentHire, AgentMemory, AgentPatch, OrgChart } from "./agents";

describe("AgentHire", () => {
  it("defaults charter, status, and manager", () => {
    expect(AgentHire.parse({ name: "Writer", title: "Staff writer" })).toEqual({
      name: "Writer",
      title: "Staff writer",
      charter: "",
      status: "active",
      reportsToAgentId: null,
    });
  });

  it("cannot hire straight into retired", () => {
    expect(AgentHire.safeParse({ name: "W", title: "T", status: "retired" }).success).toBe(false);
  });
});

describe("AgentPatch", () => {
  it("requires at least one field, forbids slug, and forbids status retired", () => {
    expect(AgentPatch.safeParse({}).success).toBe(false);
    expect(AgentPatch.safeParse({ slug: "x" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentPatch.parse({ reportsToAgentId: null })).toEqual({ reportsToAgentId: null });
  });
});

describe("OrgChart", () => {
  it("parses nested nodes", () => {
    const node = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", slug: "cmo", name: "CMO", title: "CMO", status: "active" };
    const tree = OrgChart.parse({ roots: [{ ...node, reports: [{ ...node, slug: "lead", reports: [] }] }] });
    expect(tree.roots[0]?.reports[0]?.slug).toBe("lead");
  });
});

describe("AgentMemory", () => {
  it("round-trips the §7 shape", () => {
    const m = AgentMemory.parse({
      bankId: "hos-acme",
      scope: { readTags: ["agent:w", "company"], writeTargets: ["agent:w", "company"], defaultWriteTag: "agent:w" },
      documents: 0,
    });
    expect(m.scope.defaultWriteTag).toBe("agent:w");
  });
});
```

- [x] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/shared test`
Expected: FAIL with `Cannot find module './companies'` and `Cannot find module './agents'`.

- [x] **Step 3: Create `packages/shared/src/api/users.ts`**

```ts
import { z } from "zod";
import { Id, Slug } from "../domain/slug";

export const MemberRole = z.enum(["owner", "admin", "member"]);
export type MemberRole = z.infer<typeof MemberRole>;

export const User = z
  .object({
    id: Id,
    displayName: z.string().min(1),
    email: z.email().nullable(),
    avatarSeed: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "User" });
export type User = z.infer<typeof User>;

export const Membership = z
  .object({ companyId: Id, companySlug: Slug, companyName: z.string(), role: MemberRole })
  .meta({ id: "Membership" });
export type Membership = z.infer<typeof Membership>;

export const MeResponse = z.object({ user: User, memberships: z.array(Membership) }).meta({ id: "MeResponse" });
export type MeResponse = z.infer<typeof MeResponse>;
```

- [x] **Step 4: Create `packages/shared/src/api/companies.ts`**

```ts
import { z } from "zod";
import { Id, Slug, TaskKey } from "../domain/slug";

const DispositionLevel = z.number().int().min(1).max(5);

/** Hindsight bank traits (§7): mapped to disposition_skepticism / _literalism / _empathy on the company bank. */
export const Disposition = z
  .object({ skepticism: DispositionLevel, literalism: DispositionLevel, empathy: DispositionLevel })
  .meta({ id: "Disposition" });
export type Disposition = z.infer<typeof Disposition>;

export const DEFAULT_DISPOSITION: Disposition = { skepticism: 3, literalism: 3, empathy: 3 };

export const CompanySettings = z.object({ disposition: Disposition }).meta({ id: "CompanySettings" });
export type CompanySettings = z.infer<typeof CompanySettings>;

const CompanyName = z.string().trim().min(1).max(120);
const Description = z.string().max(2000);
const Mission = z.string().max(20000);

export const Company = z
  .object({
    id: Id,
    slug: Slug,
    name: CompanyName,
    description: Description,
    mission: Mission,
    settings: CompanySettings,
    taskKey: TaskKey,
    nextTaskNumber: z.number().int().min(1),
    hindsightBankId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Company" });
export type Company = z.infer<typeof Company>;

export const CompanyCreate = z
  .object({
    name: CompanyName,
    slug: Slug,
    description: Description.default(""),
    mission: Mission.default(""),
    /** Derived from the slug by the server when omitted (spec §5); the form shows the derived value and lets the operator override it. */
    taskKey: TaskKey.optional(),
    settings: CompanySettings.default({ disposition: DEFAULT_DISPOSITION }),
  })
  .meta({ id: "CompanyCreate" });
export type CompanyCreate = z.infer<typeof CompanyCreate>;
export type CompanyCreateInput = z.input<typeof CompanyCreate>;

/** slug and taskKey are immutable after creation; `.strict()` turns an attempt into a 400. */
export const CompanyPatch = z
  .object({
    name: CompanyName.optional(),
    description: Description.optional(),
    mission: Mission.optional(),
    settings: CompanySettings.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "CompanyPatch" });
export type CompanyPatch = z.infer<typeof CompanyPatch>;

export const CompanyList = z.object({ items: z.array(Company) }).meta({ id: "CompanyList" });
export type CompanyList = z.infer<typeof CompanyList>;

/** §7 `GET .../memory`: bank stats plus mental-model count, with the control-plane link when HOS_HINDSIGHT_UI_URL is set. */
export const CompanyMemory = z
  .object({
    bankId: z.string(),
    memories: z.number().int().nonnegative(),
    documents: z.number().int().nonnegative(),
    observations: z.number().int().nonnegative(),
    mentalModels: z.number().int().nonnegative(),
    lastMemoryWriteAt: z.iso.datetime().nullable(),
    lastConsolidatedAt: z.iso.datetime().nullable(),
    pendingOperations: z.number().int().nonnegative(),
    failedOperations: z.number().int().nonnegative(),
    hindsightUrl: z.url().optional(),
  })
  .meta({ id: "CompanyMemory" });
export type CompanyMemory = z.infer<typeof CompanyMemory>;
```

- [x] **Step 5: Create `packages/shared/src/api/agents.ts`**

```ts
import { z } from "zod";
import { Id, Slug } from "../domain/slug";

export const AgentStatus = z.enum(["draft", "active", "paused", "retired"]);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** Statuses an operator may set directly; `retired` only through POST .../retire. */
export const SettableAgentStatus = z.enum(["draft", "active", "paused"]);

/** Reserved for sub-project C; no route writes it in the foundation. */
export const AgentHarness = z
  .object({ kind: z.string(), config: z.record(z.string(), z.unknown()) })
  .meta({ id: "AgentHarness" });
export type AgentHarness = z.infer<typeof AgentHarness>;

const AgentName = z.string().trim().min(1).max(120);
const AgentTitle = z.string().trim().min(1).max(120);
const Charter = z.string().max(20000);

export const Agent = z
  .object({
    id: Id,
    companyId: Id,
    slug: Slug,
    name: AgentName,
    title: AgentTitle,
    charter: Charter,
    status: AgentStatus,
    reportsToAgentId: Id.nullable(),
    harness: AgentHarness.nullable(),
    avatarSeed: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Agent" });
export type Agent = z.infer<typeof Agent>;

export const AgentHire = z
  .object({
    name: AgentName,
    /** Derived from the name with `slugify` when omitted. */
    slug: Slug.optional(),
    title: AgentTitle,
    charter: Charter.default(""),
    status: SettableAgentStatus.default("active"),
    reportsToAgentId: Id.nullable().default(null),
  })
  .meta({ id: "AgentHire" });
export type AgentHire = z.infer<typeof AgentHire>;
export type AgentHireInput = z.input<typeof AgentHire>;

export const AgentPatch = z
  .object({
    name: AgentName.optional(),
    title: AgentTitle.optional(),
    charter: Charter.optional(),
    status: SettableAgentStatus.optional(),
    reportsToAgentId: Id.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "AgentPatch" });
export type AgentPatch = z.infer<typeof AgentPatch>;

export const AgentList = z.object({ items: z.array(Agent) }).meta({ id: "AgentList" });
export type AgentList = z.infer<typeof AgentList>;

export const OrgChartNode = z
  .object({
    id: Id,
    slug: Slug,
    name: AgentName,
    title: AgentTitle,
    status: AgentStatus,
    get reports(): z.ZodArray<typeof OrgChartNode> {
      return z.array(OrgChartNode);
    },
  })
  .meta({ id: "OrgChartNode" });
export type OrgChartNode = z.infer<typeof OrgChartNode>;

export const OrgChart = z.object({ roots: z.array(OrgChartNode) }).meta({ id: "OrgChart" });
export type OrgChart = z.infer<typeof OrgChart>;

/** §7a: read scope, permitted write targets (the same set), and the default write target `agent:<slug>`. */
export const AgentScope = z
  .object({ readTags: z.array(z.string()), writeTargets: z.array(z.string()), defaultWriteTag: z.string() })
  .meta({ id: "AgentScope" });
export type AgentScope = z.infer<typeof AgentScope>;

export const AgentMemory = z
  .object({
    bankId: z.string(),
    hindsightUrl: z.url().optional(),
    scope: AgentScope,
    documents: z.number().int().nonnegative(),
  })
  .meta({ id: "AgentMemory" });
export type AgentMemory = z.infer<typeof AgentMemory>;
```

- [x] **Step 6: Export from `packages/shared/src/index.ts`**

```ts
export * from "./api/health";
export * from "./api/errors";
export * from "./api/users";
export * from "./api/companies";
export * from "./api/agents";
export * from "./errors/describe";
export * from "./domain/slug";
```

- [x] **Step 7: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: 22 tests pass across 5 files (health 2, describe 2, slug 8, companies 5, agents 5); typecheck exits 0.

- [x] **Step 8: Commit**

```bash
git add packages/shared/src
git commit -m "feat(shared): add user, company, agent, org chart, and memory schemas"
```

---

### Task 3: `packages/shared` scope derivation (§7a)

**Files:**
- Create: `packages/shared/src/domain/scope.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/domain/scope.test.ts`

- [x] **Step 1: Write the failing test `packages/shared/src/domain/scope.test.ts`**

```ts
import { deriveAgentScope, type OrgAgentRef } from "./scope";

const a = (id: string, slug: string, reportsToAgentId: string | null, status: OrgAgentRef["status"] = "active"): OrgAgentRef => ({
  id,
  slug,
  reportsToAgentId,
  status,
});

// cmo ← content-lead ← writer-1, writer-2; solo reports to nobody and has no reports.
const org: OrgAgentRef[] = [
  a("cmo", "cmo", null),
  a("lead", "content-lead", "cmo"),
  a("w1", "writer-1", "lead"),
  a("w2", "writer-2", "lead"),
  a("solo", "solo", null),
];

describe("deriveAgentScope", () => {
  it("gives a leaf its own tag, one team tag per ancestor (nearest first), and company", () => {
    expect(deriveAgentScope("w1", org)).toEqual({
      readTags: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
      writeTargets: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
      defaultWriteTag: "agent:writer-1",
    });
  });

  it("adds team:<own-slug> only when the agent has direct reports", () => {
    expect(deriveAgentScope("lead", org).readTags).toEqual(["agent:content-lead", "team:content-lead", "team:cmo", "company"]);
    expect(deriveAgentScope("cmo", org).readTags).toEqual(["agent:cmo", "team:cmo", "company"]);
    expect(deriveAgentScope("solo", org).readTags).toEqual(["agent:solo", "company"]);
  });

  it("ignores retired reports when deciding whether the agent leads a team", () => {
    const withRetired = [...org, a("r", "retired-one", "solo", "retired")];
    expect(deriveAgentScope("solo", withRetired).readTags).toEqual(["agent:solo", "company"]);
  });

  it("stops on a cycle instead of looping", () => {
    const cyclic = [a("x", "x", "y"), a("y", "y", "x")];
    expect(deriveAgentScope("x", cyclic).readTags).toEqual(["agent:x", "team:x", "team:y", "company"]);
  });

  it("throws for an agent that is not in the chart", () => {
    expect(() => deriveAgentScope("nope", org)).toThrow(/not in the org chart/);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/shared test src/domain/scope`
Expected: FAIL with `Cannot find module './scope'`.

- [x] **Step 3: Create `packages/shared/src/domain/scope.ts`**

```ts
import type { AgentScope, AgentStatus } from "../api/agents";

/** The slice of an agent row the derivation needs; the server maps its rows to this. */
export interface OrgAgentRef {
  id: string;
  slug: string;
  reportsToAgentId: string | null;
  status: AgentStatus;
}

/**
 * Spec §7a. Read scope = agent:self ∪ team:self (when the agent has direct reports)
 * ∪ team:<each ancestor> ∪ company. Write targets are the same set; the default write
 * target is agent:self. Never persisted: derived from the org chart on every read.
 * Retired agents have no manager and no reports (retire re-parents them), so they
 * neither lead a team nor appear as an ancestor.
 */
export function deriveAgentScope(agentId: string, agents: readonly OrgAgentRef[]): AgentScope {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const self = byId.get(agentId);
  if (!self) throw new Error(`Agent ${agentId} is not in the org chart`);

  const tags = [`agent:${self.slug}`];
  const leadsTeam = agents.some((agent) => agent.reportsToAgentId === self.id && agent.status !== "retired");
  if (leadsTeam) tags.push(`team:${self.slug}`);

  const seen = new Set<string>([self.id]);
  let managerId = self.reportsToAgentId;
  while (managerId && !seen.has(managerId)) {
    seen.add(managerId);
    const manager = byId.get(managerId);
    if (!manager) break;
    tags.push(`team:${manager.slug}`);
    managerId = manager.reportsToAgentId;
  }

  tags.push("company");
  return { readTags: tags, writeTargets: [...tags], defaultWriteTag: `agent:${self.slug}` };
}
```

- [x] **Step 4: Export from `packages/shared/src/index.ts`**

Append `export * from "./domain/scope";` after the `./domain/slug` line.

- [x] **Step 5: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: 27 tests pass across 6 files; typecheck exits 0.

- [x] **Step 6: Commit**

```bash
git add packages/shared/src
git commit -m "feat(shared): derive agent memory scope from the org chart"
```

---

### Task 4: `packages/db`: Drizzle schema, generated migration, migrate, seed, ids, test database

**Files:**
- Create: `packages/db/package.json`, `tsconfig.json`, `vitest.config.ts`, `drizzle.config.ts`, `src/schema.ts`, `src/client.ts`, `src/ids.ts`, `src/migrate.ts`, `src/seed.ts`, `src/testing.ts`, `src/index.ts`
- Generated and committed: `packages/db/migrations/0000_init.sql`, `packages/db/migrations/meta/_journal.json`, `packages/db/migrations/meta/0000_snapshot.json`
- Test: `packages/db/src/ids.test.ts`, `packages/db/src/migrate.test.ts` (integration; requires `pnpm db:up`)

- [x] **Step 1: Create the package files**

`packages/db/package.json`:
```json
{
  "name": "@hindsight-os/db",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts",
    "./testing": "./src/testing.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "generate": "drizzle-kit generate",
    "migrate": "tsx src/cli.ts migrate",
    "seed": "tsx src/cli.ts seed"
  },
  "dependencies": {
    "@hindsight-os/shared": "workspace:*",
    "drizzle-orm": "^0.45.4",
    "postgres": "^3.4.9",
    "uuid": "^14.0.3"
  },
  "devDependencies": {
    "@types/node": "^24.10.0",
    "drizzle-kit": "^0.31.11",
    "tsx": "^4.23.15",
    "vitest": "^5.0.5"
  }
}
```

`packages/db/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["node", "vitest/globals"] },
  "include": ["src", "drizzle.config.ts"]
}
```

`packages/db/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["src/**/*.test.ts"],
    // Integration tests share one test database; run files one at a time.
    fileParallelism: false,
  },
});
```

`packages/db/drizzle.config.ts`:
```ts
import { defineConfig } from "drizzle-kit";

// `generate` reads the TypeScript schema and writes SQL; no database connection is needed.
// Migrations are applied by src/migrate.ts (drizzle-orm's migrator), not by drizzle-kit,
// so the dev script, the CLI, and the tests all run the same code path.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  schemaFilter: ["hindsight_os"],
});
```

- [x] **Step 2: Write the failing tests**

`packages/db/src/ids.test.ts`:
```ts
import { newId } from "./ids";

describe("newId", () => {
  it("mints RFC 9562 version 7 ids", () => {
    const id = newId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("is monotonic, so primary keys sort by creation order", () => {
    const ids = Array.from({ length: 200 }, () => newId());
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(200);
  });
});
```

`packages/db/src/migrate.test.ts`:
```ts
import { sql as raw } from "drizzle-orm";
import { agents, companies, goals, users } from "./schema";
import { migrate } from "./migrate";
import { seed, OPERATOR_DISPLAY_NAME } from "./seed";
import { newId } from "./ids";
import { createTestDatabase, type TestDatabase } from "./testing";

const EXPECTED_TABLES = [
  "agents",
  "companies",
  "company_members",
  "document_revisions",
  "documents",
  "goals",
  "hindsight_links",
  "projects",
  "task_activity",
  "task_comments",
  "task_relations",
  "tasks",
  "users",
];

function pgCode(err: unknown): string | undefined {
  let cursor: unknown = err;
  while (cursor instanceof Error) {
    const code = (cursor as Error & { code?: string }).code;
    if (code) return code;
    cursor = (cursor as Error & { cause?: unknown }).cause;
  }
  return undefined;
}

let t: TestDatabase;

beforeAll(async () => {
  // fresh: drop and recreate, so this file proves the migration applies to an empty database.
  t = await createTestDatabase({ fresh: true });
});

afterAll(async () => {
  await t.close();
});

describe("migrate", () => {
  it("creates every §5 table in schema hindsight_os", async () => {
    const rows = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'hindsight_os' and table_type = 'BASE TABLE' order by table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(EXPECTED_TABLES);
  });

  it("is idempotent", async () => {
    await expect(migrate(t.db)).resolves.toBeUndefined();
  });

  it("seeds exactly one operator user and leaves it alone afterwards", async () => {
    const first = await seed(t.db);
    expect(first.created).toBe(false); // createTestDatabase already seeded
    expect(first.userId).toBe(t.operatorId);
    const all = await t.db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0]?.displayName).toBe(OPERATOR_DISPLAY_NAME);
  });
});

describe("constraints", () => {
  const company = () => ({
    id: newId(),
    slug: `acme-${newId().slice(-6)}`,
    name: "Acme",
    settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    taskKey: "ACME",
  });

  beforeEach(async () => {
    await t.reset();
  });

  it("enforces the actor pair (both set or both null)", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    const half = { id: newId(), companyId: c.id, slug: "video-1", title: "Video 1", ownerKind: "user" as const, ownerId: null };
    await expect(t.db.insert(goals).values(half)).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.db.insert(goals).values({ ...half, ownerId: t.operatorId })).resolves.toBeDefined();
    await expect(t.db.insert(goals).values({ ...half, id: newId(), slug: "video-2", ownerKind: null, ownerId: null })).resolves.toBeDefined();
  });

  it("enforces unique company slugs and unique agent slugs per company", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    await expect(t.db.insert(companies).values({ ...c, id: newId() })).rejects.toSatisfy((err) => pgCode(err) === "23505");
    const agent = { id: newId(), companyId: c.id, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" };
    await t.db.insert(agents).values(agent);
    await expect(t.db.insert(agents).values({ ...agent, id: newId() })).rejects.toSatisfy((err) => pgCode(err) === "23505");
  });

  it("rejects a malformed task key", async () => {
    await expect(t.db.insert(companies).values({ ...company(), taskKey: "ab" })).rejects.toSatisfy((err) => pgCode(err) === "23514");
  });

  it("cascades a company delete to its agents", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    await t.db.insert(agents).values({ id: newId(), companyId: c.id, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" });
    await t.db.delete(companies).where(raw`${companies.id} = ${c.id}`);
    expect(await t.db.select().from(agents)).toHaveLength(0);
  });
});
```

- [x] **Step 3: Run them to verify they fail**

Run: `pnpm install && pnpm --filter @hindsight-os/db test`
Expected: FAIL with `Cannot find module './ids'` and `Cannot find module './schema'`.

- [x] **Step 4: Create `packages/db/src/schema.ts`**

Every table from spec §5. Column names are snake_case in SQL and camelCase in TypeScript. Every actor pair carries the both-or-neither check. Cross-table rules (same-company manager, project key ≠ company task key, parent-task cycles) are service-level, as the spec says.

```ts
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { AgentHarness, CompanySettings } from "@hindsight-os/shared";

export const hos = pgSchema("hindsight_os");

// Enums (one Postgres type each, inside the schema).
export const actorKind = hos.enum("actor_kind", ["agent", "user"]);
export const memberRole = hos.enum("member_role", ["owner", "admin", "member"]);
export const agentStatus = hos.enum("agent_status", ["draft", "active", "paused", "retired"]);
export const goalStatus = hos.enum("goal_status", ["active", "achieved", "abandoned"]);
export const documentOwnerKind = hos.enum("document_owner_kind", ["company", "agent", "goal", "task"]);
export const documentFormat = hos.enum("document_format", ["markdown"]);
export const projectStatus = hos.enum("project_status", ["planned", "active", "completed", "cancelled"]);
export const taskStatus = hos.enum("task_status", ["triage", "backlog", "todo", "in_progress", "in_review", "done", "cancelled"]);
export const taskRelationKind = hos.enum("task_relation_kind", ["blocks", "relates_to", "duplicates"]);
export const taskActivityKind = hos.enum("task_activity_kind", [
  "created",
  "status_changed",
  "assigned",
  "priority_changed",
  "relation_added",
  "relation_removed",
  "parent_changed",
  "project_changed",
  "commented",
]);
export const hindsightEntityKind = hos.enum("hindsight_entity_kind", ["company", "agent", "task", "comment", "project", "goal", "document"]);
export const hindsightKind = hos.enum("hindsight_kind", ["document", "memory", "operation", "attachment", "mental_model", "directive", "knowledge_page"]);

// Builders are functions so every table gets its own instance.
const tz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tz("created_at").notNull().defaultNow();
const updatedAt = () => tz("updated_at").notNull().defaultNow();
const companyId = () =>
  uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });
/** Spec §5 actor pattern: `<name>_kind` and `<name>_id` are both set or both null; existence is validated by the service. */
const actorPair = (constraint: string, kind: AnyPgColumn, id: AnyPgColumn) => check(constraint, sql`(${kind} IS NULL) = (${id} IS NULL)`);

export const users = hos.table("users", {
  id: uuid("id").primaryKey(),
  displayName: text("display_name").notNull(),
  email: text("email"),
  avatarSeed: text("avatar_seed").notNull(),
  createdAt: createdAt(),
});

export const companies = hos.table(
  "companies",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    mission: text("mission").notNull().default(""),
    settings: jsonb("settings").$type<CompanySettings>().notNull(),
    taskKey: text("task_key").notNull(),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    hindsightBankId: text("hindsight_bank_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("companies_task_key_format", sql`${t.taskKey} ~ '^[A-Z]{2,6}$'`)],
);

export const companyMembers = hos.table(
  "company_members",
  {
    companyId: companyId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

export const agents = hos.table(
  "agents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    title: text("title").notNull(),
    charter: text("charter").notNull().default(""),
    status: agentStatus("status").notNull().default("draft"),
    reportsToAgentId: uuid("reports_to_agent_id").references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    harness: jsonb("harness").$type<AgentHarness>(),
    avatarSeed: text("avatar_seed").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("agents_company_slug_unique").on(t.companyId, t.slug),
    index("agents_company_id_idx").on(t.companyId),
    index("agents_reports_to_idx").on(t.reportsToAgentId),
  ],
);

export const goals = hos.table(
  "goals",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: goalStatus("status").notNull().default("active"),
    parentGoalId: uuid("parent_goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    ownerKind: actorKind("owner_kind"),
    ownerId: uuid("owner_id"),
    targetDate: date("target_date"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("goals_company_slug_unique").on(t.companyId, t.slug),
    index("goals_company_id_idx").on(t.companyId),
    actorPair("goals_owner_pair", t.ownerKind, t.ownerId),
  ],
);

export const documents = hos.table(
  "documents",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    ownerKind: documentOwnerKind("owner_kind").notNull(),
    ownerId: uuid("owner_id").notNull(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    format: documentFormat("format").notNull().default("markdown"),
    // Nullable: set in the same transaction that inserts revision 1 (spec §5).
    currentRevisionId: uuid("current_revision_id").references((): AnyPgColumn => documentRevisions.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("documents_owner_key_unique").on(t.ownerKind, t.ownerId, t.key),
    index("documents_company_owner_idx").on(t.companyId, t.ownerKind, t.ownerId),
  ],
);

export const documentRevisions = hos.table(
  "document_revisions",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    body: text("body").notNull(),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    summary: text("summary"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_revisions_document_number_unique").on(t.documentId, t.revisionNumber),
    check("document_revisions_number_positive", sql`${t.revisionNumber} >= 1`),
    actorPair("document_revisions_author_pair", t.authorKind, t.authorId),
  ],
);

export const projects = hos.table(
  "projects",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull().default(""),
    status: projectStatus("status").notNull().default("planned"),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    leadKind: actorKind("lead_kind"),
    leadId: uuid("lead_id"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("projects_company_key_unique").on(t.companyId, t.key),
    index("projects_company_id_idx").on(t.companyId),
    check("projects_key_format", sql`${t.key} ~ '^[A-Z]{2,6}$'`),
    actorPair("projects_lead_pair", t.leadKind, t.leadId),
  ],
);

export const tasks = hos.table(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    identifier: text("identifier").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("triage"),
    priority: integer("priority").notNull().default(0),
    assigneeKind: actorKind("assignee_kind"),
    assigneeId: uuid("assignee_id"),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    createdByKind: actorKind("created_by_kind"),
    createdById: uuid("created_by_id"),
    completedAt: tz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("tasks_company_identifier_unique").on(t.companyId, t.identifier),
    index("tasks_company_status_idx").on(t.companyId, t.status),
    index("tasks_company_project_idx").on(t.companyId, t.projectId),
    index("tasks_company_goal_idx").on(t.companyId, t.goalId),
    index("tasks_parent_idx").on(t.parentTaskId),
    check("tasks_priority_range", sql`${t.priority} BETWEEN 0 AND 4`),
    actorPair("tasks_assignee_pair", t.assigneeKind, t.assigneeId),
    actorPair("tasks_created_by_pair", t.createdByKind, t.createdById),
  ],
);

export const taskRelations = hos.table(
  "task_relations",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    relatedTaskId: uuid("related_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    kind: taskRelationKind("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("task_relations_unique").on(t.taskId, t.relatedTaskId, t.kind),
    check("task_relations_not_self", sql`${t.taskId} <> ${t.relatedTaskId}`),
    index("task_relations_related_idx").on(t.relatedTaskId),
  ],
);

export const taskComments = hos.table(
  "task_comments",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorKind: actorKind("author_kind"),
    authorId: uuid("author_id"),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    editedAt: tz("edited_at"),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt), actorPair("task_comments_author_pair", t.authorKind, t.authorId)],
);

export const taskActivity = hos.table(
  "task_activity",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorKind: actorKind("actor_kind"),
    actorId: uuid("actor_id"),
    kind: taskActivityKind("kind").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    index("task_activity_task_idx").on(t.taskId, t.createdAt),
    index("task_activity_company_recent_idx").on(t.companyId, t.createdAt),
    actorPair("task_activity_actor_pair", t.actorKind, t.actorId),
  ],
);

export const hindsightLinks = hos.table(
  "hindsight_links",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    entityKind: hindsightEntityKind("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    bankId: text("bank_id").notNull(),
    hindsightKind: hindsightKind("hindsight_kind").notNull(),
    hindsightId: text("hindsight_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("hindsight_links_unique").on(t.entityKind, t.entityId, t.hindsightKind, t.hindsightId),
    index("hindsight_links_company_idx").on(t.companyId),
  ],
);
```

- [x] **Step 5: Generate the migration**

Run: `pnpm --filter @hindsight-os/db generate --name init`
Expected: output listing 13 tables and `[✓] Your SQL migration file ➜ migrations/0000_init.sql`.

Run: `cd packages/db && grep -c 'CREATE TABLE "hindsight_os"' migrations/0000_init.sql && grep -c 'CREATE TYPE "hindsight_os"' migrations/0000_init.sql && grep -c 'IS NULL) = (' migrations/0000_init.sql && head -1 migrations/0000_init.sql && ls migrations/meta; cd ../..`
Expected: `13`, `12`, `7`, `CREATE SCHEMA "hindsight_os";`, and `0000_snapshot.json  _journal.json`. The 7 actor-pair checks are goals.owner, projects.lead, tasks.assignee, tasks.created_by, task_comments.author, task_activity.actor, document_revisions.author. Commit the generated files exactly as emitted; never hand-edit them (regenerate instead).

- [x] **Step 6: Create `src/client.ts`, `src/ids.ts`, `src/migrate.ts`, `src/seed.ts`**

`src/client.ts`:
```ts
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import * as schema from "./schema";

/** Drizzle over the postgres.js client the server already owns; `createDb` keeps using the same `sql` for pings. */
export type Database = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Repositories accept either, so a service can compose them inside one transaction. */
export type Executor = Database | Tx;

export function createDatabase(sql: postgres.Sql): Database {
  return drizzle(sql, { schema });
}
```

`src/ids.ts`:
```ts
import { v7 as uuidv7 } from "uuid";

/** RFC 9562 UUID v7, minted by the application (spec §5): time-ordered, so primary keys cluster by insertion time. */
export function newId(): string {
  return uuidv7();
}
```

`src/migrate.ts`:
```ts
import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import type { Database } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

/** Applies every pending migration in packages/db/migrations. Drizzle keeps its journal in `drizzle.__drizzle_migrations`. */
export async function migrate(db: Database): Promise<void> {
  await runMigrations(db, { migrationsFolder: MIGRATIONS_DIR });
}
```

`src/seed.ts`:
```ts
import { asc } from "drizzle-orm";
import type { Database } from "./client";
import { newId } from "./ids";
import { users } from "./schema";

export const OPERATOR_DISPLAY_NAME = "Operator";

/** Local mode (spec §5): exactly one operator user, inserted at first boot and never again. */
export async function seed(db: Database): Promise<{ created: boolean; userId: string }> {
  const [existing] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt)).limit(1);
  if (existing) return { created: false, userId: existing.id };
  const id = newId();
  await db.insert(users).values({ id, displayName: OPERATOR_DISPLAY_NAME, email: null, avatarSeed: id });
  return { created: true, userId: id };
}
```

- [x] **Step 7: Create `src/testing.ts` and `src/index.ts`**

`src/testing.ts` (the test-isolation design from "Decisions"):
```ts
import postgres from "postgres";
import { createDatabase, type Database } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

export const DEFAULT_DATABASE_URL = "postgresql://hos:hos@localhost:5440/hindsight_os";

export interface TestDatabase {
  db: Database;
  sql: postgres.Sql;
  name: string;
  /** The seeded operator's id; refreshed by every reset(). */
  operatorId: string;
  /** Truncates every hindsight_os table and re-seeds the operator. Call it in beforeEach. */
  reset(): Promise<string>;
  close(): Promise<void>;
}

export interface TestDatabaseOptions {
  /** Base URL; the test database name is derived from it. Defaults to HOS_DATABASE_URL, then the compose default. */
  url?: string;
  /** Drop and recreate first, to prove the migration applies to an empty database. */
  fresh?: boolean;
}

/** `hindsight_os` → `hindsight_os_test`, so tests never touch the development data. */
export function testDatabaseName(url: string): string {
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Cannot derive a test database name from "${name}"`);
  return `${name}_test`;
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const baseUrl = options.url ?? process.env.HOS_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const name = testDatabaseName(baseUrl);

  // CREATE DATABASE cannot run inside a transaction and needs a connection to another database.
  const maintenance = postgres(withDatabase(baseUrl, "postgres"), { max: 1, onnotice: () => {} });
  try {
    if (options.fresh) await maintenance.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    const [exists] = await maintenance`select 1 as one from pg_database where datname = ${name}`;
    if (!exists) await maintenance.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await maintenance.end({ timeout: 2 });
  }

  const sql = postgres(withDatabase(baseUrl, name), { max: 4, onnotice: () => {} });
  const db = createDatabase(sql);
  await migrate(db);

  const t: TestDatabase = {
    db,
    sql,
    name,
    operatorId: "",
    async reset() {
      const tables = await sql<{ table_name: string }[]>`
        select table_name from information_schema.tables
        where table_schema = 'hindsight_os' and table_type = 'BASE TABLE'`;
      if (tables.length > 0) {
        await sql.unsafe(`TRUNCATE ${tables.map((row) => `"hindsight_os"."${row.table_name}"`).join(", ")} RESTART IDENTITY CASCADE`);
      }
      const { userId } = await seed(db);
      t.operatorId = userId;
      return userId;
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
  await t.reset();
  return t;
}
```

`src/index.ts`:
```ts
export * from "./schema";
export * as schema from "./schema";
export { createDatabase } from "./client";
export type { Database, Executor, Tx } from "./client";
export { newId } from "./ids";
export { migrate, MIGRATIONS_DIR } from "./migrate";
export { seed, OPERATOR_DISPLAY_NAME } from "./seed";
```

- [x] **Step 8: Run tests, typecheck, lint**

Run: `pnpm db:up && pnpm --filter @hindsight-os/db test && pnpm --filter @hindsight-os/db typecheck && pnpm lint`
Expected: 9 tests pass across 2 files (ids 2, migrate 7); typecheck exits 0; lint exits 0.

Run: `docker compose -f docker/compose.yaml exec -T postgres psql -U hos -d postgres -tAc "select datname from pg_database where datname like 'hindsight_os%' order by 1"`
Expected:
```
hindsight_os
hindsight_os_test
```

- [x] **Step 9: Commit**

```bash
git add packages/db pnpm-lock.yaml
git commit -m "feat(db): add Drizzle schema, initial migration, seed, and test database helper"
```

---

### Task 5: Migration CLI, `db:*` scripts, `pnpm dev` step 2, README

**Files:**
- Create: `packages/db/src/cli.ts`, `scripts/env.mjs`, `scripts/db.mjs`
- Modify: `scripts/dev.mjs`, `package.json`, `README.md`
- Test: `scripts/env.test.mjs`

- [x] **Step 1: Write the failing test `scripts/env.test.mjs`**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv, withDefaults } from "./env.mjs";

test("derives HOS_DATABASE_URL from HOS_PG_PORT", () => {
  assert.equal(withDefaults({}).HOS_DATABASE_URL, "postgresql://hos:hos@localhost:5440/hindsight_os");
  assert.equal(withDefaults({ HOS_PG_PORT: "5555" }).HOS_DATABASE_URL, "postgresql://hos:hos@localhost:5555/hindsight_os");
});

test("an explicit value wins over a default", () => {
  assert.equal(withDefaults({ HOS_DATABASE_URL: "postgresql://x/y" }).HOS_DATABASE_URL, "postgresql://x/y");
  assert.equal(withDefaults({ HOS_SERVER_PORT: "5000" }).HOS_SERVER_PORT, "5000");
});

test("loadDotEnv fills only keys that are not already set", () => {
  const file = join(mkdtempSync(join(tmpdir(), "hos-env-")), ".env");
  writeFileSync(file, "HOS_PG_PORT=5555\nHOS_LOG_LEVEL=debug\n# a comment\n");
  const env = loadDotEnv(file, { HOS_PG_PORT: "5440" });
  assert.equal(env.HOS_PG_PORT, "5440");
  assert.equal(env.HOS_LOG_LEVEL, "debug");
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm test:scripts`
Expected: FAIL (cannot find `./env.mjs`); the token-lint tests still pass.

- [x] **Step 3: Create `scripts/env.mjs`**

```js
// Environment handling shared by dev.mjs and db.mjs, so the two can never disagree about defaults.
import { existsSync, readFileSync } from "node:fs";

/**
 * Minimal .env loader: KEY=value lines only, no quotes, no inline comments, no `export`.
 * Values already present win. hindsight-dev.sh sources the same file with bash, so keep
 * .env to that simple dialect.
 */
export function loadDotEnv(file = ".env", env = process.env) {
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2];
  }
  return env;
}

/** Defaults for every HOS_* variable the scripts need. HOS_DATABASE_URL follows HOS_PG_PORT unless set explicitly. */
export function withDefaults(env = process.env) {
  const pgPort = env.HOS_PG_PORT ?? "5440";
  return {
    HOS_SERVER_PORT: "4800",
    HOS_WEB_PORT: "3200",
    HOS_PG_PORT: pgPort,
    HOS_DATABASE_URL: `postgresql://hos:hos@localhost:${pgPort}/hindsight_os`,
    HOS_HINDSIGHT_URL: "http://localhost:8888",
    ...env,
  };
}
```

- [x] **Step 4: Create `packages/db/src/cli.ts` and `scripts/db.mjs`**

`packages/db/src/cli.ts` (run through `tsx`; `migrate` also seeds, which is what `pnpm dev` step 2 needs in one call):
```ts
import postgres from "postgres";
import { createDatabase } from "./client";
import { migrate } from "./migrate";
import { seed } from "./seed";

function usage(): never {
  console.error("usage: tsx src/cli.ts <migrate|seed>\nHOS_DATABASE_URL must be set (scripts/db.mjs sets it from .env and the defaults).");
  process.exit(2);
}

const command = process.argv[2];
const url = process.env.HOS_DATABASE_URL;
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
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 2 });
}
```

`scripts/db.mjs`:
```js
#!/usr/bin/env node
// Runs a packages/db command with the same environment pnpm dev uses (.env plus defaults).
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

const command = process.argv[2] ?? "migrate";
if (!["migrate", "seed"].includes(command)) {
  console.error(`usage: node scripts/db.mjs <migrate|seed> (got "${command}")`);
  process.exit(2);
}
loadDotEnv();
const result = spawnSync("pnpm", ["--filter", "@hindsight-os/db", "run", command], { stdio: "inherit", env: withDefaults(process.env) });
process.exit(result.status ?? 1);
```

- [x] **Step 5: Rewrite `scripts/dev.mjs` to use `env.mjs` and add step 2**

Full file (the only changes: the imports and env block at the top, and the new "Migrating" block after Postgres is ready):
```js
#!/usr/bin/env node
// One command for local development: Postgres (compose), migrations and seed, Hindsight check, API server, web app.
import { spawn, execSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const env = withDefaults(process.env);

function sh(cmd, opts = {}) {
  return execSync(cmd, { stdio: "inherit", env, ...opts });
}

console.log("▸ Starting Postgres (docker compose)");
try {
  sh("docker compose -f docker/compose.yaml up -d");
} catch {
  console.error("Could not start Postgres with docker compose. Is Docker running? (`docker info` should succeed.)");
  process.exit(1);
}

console.log("▸ Waiting for Postgres");
let ready = false;
for (let i = 0; i < 60 && !ready; i++) {
  try {
    sh("docker compose -f docker/compose.yaml exec -T postgres pg_isready -U hos -d postgres", { stdio: "ignore", timeout: 5000 });
    ready = true;
  } catch {
    await new Promise((r) => setTimeout(r, 1000));
  }
}
if (!ready) {
  console.error("Postgres did not become ready within 60 seconds. Check `docker compose -f docker/compose.yaml logs postgres`.");
  process.exit(1);
}

console.log("▸ Migrating hindsight_os and seeding the operator user");
try {
  sh("node scripts/db.mjs migrate");
} catch {
  console.error("Migrations failed; see the output above. `pnpm db:reset` recreates the volume if the schema is beyond repair.");
  process.exit(1);
}

console.log("▸ Checking Hindsight");
sh("node scripts/check-hindsight.mjs");

console.log(`▸ Starting server on :${env.HOS_SERVER_PORT} and web on :${env.HOS_WEB_PORT}`);
// Each child leads its own process group so a signal reaches tsx/next grandchildren too.
function run(args, extraEnv = {}) {
  return spawn("pnpm", args, { stdio: "inherit", env: { ...env, ...extraEnv }, detached: true });
}
const children = [
  run(["--filter", "@hindsight-os/server", "dev"]),
  run(["--filter", "@hindsight-os/web", "dev"], { PORT: env.HOS_WEB_PORT }),
];

let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n▸ Stopping (${signal})`);
  const exits = children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    try { process.kill(-child.pid, "SIGINT"); } catch { resolve(); }
  }));
  const force = setTimeout(() => {
    for (const child of children) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
  }, 5000);
  await Promise.all(exits);
  clearTimeout(force);
  process.exit(0);
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
for (const child of children) {
  child.on("exit", (code) => { if (!stopping && code !== 0) { console.error(`▸ A dev process exited with code ${code}`); void stop("child-exit"); } });
}
```

- [x] **Step 6: Add the root scripts in `package.json`**

In `"scripts"`, after `"db:reset"`, add:
```json
    "db:generate": "pnpm --filter @hindsight-os/db generate",
    "db:migrate": "node scripts/db.mjs migrate",
    "db:seed": "node scripts/db.mjs seed",
```
(`db:reset` keeps its phase 1 meaning: destroy the compose volume and restart Postgres; `pnpm db:migrate` afterwards recreates the schema.)

- [x] **Step 7: Add a "Database" section to `README.md`**

Insert after the "Run locally" section:

````markdown
## Database

Control-plane tables live in Postgres schema `hindsight_os`, defined with Drizzle in `packages/db/src/schema.ts` and applied from the SQL migrations committed under `packages/db/migrations`.

```bash
pnpm db:up                  # start Postgres (compose, host port 5440)
pnpm db:migrate             # apply pending migrations and seed the local operator user; pnpm dev does this on every start
pnpm db:seed                # seed only
pnpm db:generate --name x   # after editing packages/db/src/schema.ts: write migration packages/db/migrations/000N_x.sql
pnpm db:reset               # destroy the compose volume and start over; run pnpm db:migrate afterwards
```

Server and `packages/db` tests use a separate `hindsight_os_test` database derived from `HOS_DATABASE_URL`. It is created on first run, migrated once per test file, and truncated between tests, so the development database is never touched.
````

- [x] **Step 8: Verify the scripts end to end**

Run: `pnpm test:scripts`
Expected: 6 tests pass (token lint 3, env 3).

Run: `pnpm db:migrate`
Expected: the `pnpm --filter` banner, then `migrations applied` and `seeded operator user 019…` (or `operator user present (…)` if Task 4's manual runs already seeded the dev database).

Run: `pnpm db:seed && docker compose -f docker/compose.yaml exec -T postgres psql -U hos -d hindsight_os -tAc "select count(*) from hindsight_os.users; select count(*) from drizzle.__drizzle_migrations"`
Expected: `operator user present (…)`, then `1` and `1`.

Run: `node scripts/db.mjs nope; echo "exit $?"`
Expected: the usage line and `exit 2`.

Run: `pnpm lint`
Expected: exits 0 (the `.mjs` files are covered by the house-style block).

- [x] **Step 9: Commit**

```bash
git add packages/db/src/cli.ts scripts/env.mjs scripts/env.test.mjs scripts/db.mjs scripts/dev.mjs package.json README.md
git commit -m "feat(db): add migrate and seed CLI, db scripts, and dev step 2"
```

---

### Task 6: `packages/hindsight-client`: `HindsightBanks` interface and in-memory fake

The real implementation (sibling `link:` dependency, generated SDK, `getBankConfig`, `sdk.getAgentStats`) is **phase 6**. This task fixes the seam the server codes against and provides the fake that server tests and, until phase 6, the server binary use.

**Files:**
- Create: `packages/hindsight-client/src/banks.ts`, `packages/hindsight-client/src/fake.ts`
- Modify: `packages/hindsight-client/src/index.ts`
- Test: `packages/hindsight-client/src/fake.test.ts`

- [x] **Step 1: Write the failing test `packages/hindsight-client/src/fake.test.ts`**

```ts
import { HindsightError } from "./errors";
import { createFakeHindsight } from "./fake";

const disposition = { skepticism: 2, literalism: 4, empathy: 3 };

describe("createFakeHindsight", () => {
  it("ensureBank creates a bank and a second call resyncs it", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(hs.banks.get("hos-acme")).toMatchObject({ reflectMission: "Ship videos", disposition });
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship better videos", disposition: { ...disposition, empathy: 5 } });
    expect(hs.banks.get("hos-acme")?.reflectMission).toBe("Ship better videos");
    expect(hs.banks.get("hos-acme")?.disposition.empathy).toBe(5);
    expect(hs.calls).toEqual([
      { operation: "ensureBank", bankId: "hos-acme" },
      { operation: "ensureBank", bankId: "hos-acme" },
    ]);
  });

  it("fails every operation with a HindsightError while unreachable, then recovers", async () => {
    const hs = createFakeHindsight();
    hs.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const err = await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "hos-acme" });
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect(hs.banks.size).toBe(0);
    hs.setUnreachable(null);
    await expect(hs.getBankStats("hos-acme")).resolves.toMatchObject({ totalDocuments: 0 });
  });

  it("counts documents that carry all of the requested tags", async () => {
    const hs = createFakeHindsight();
    hs.addDocument("hos-acme", ["agent:writer-1", "team:content-lead", "company"]);
    hs.addDocument("hos-acme", ["agent:writer-2", "team:content-lead", "company"]);
    expect(await hs.countDocuments("hos-acme", ["agent:writer-1"])).toBe(1);
    expect(await hs.countDocuments("hos-acme", ["team:content-lead"])).toBe(2);
    expect(await hs.countDocuments("hos-acme", ["agent:writer-1", "team:cmo"])).toBe(0);
    expect(await hs.countDocuments("hos-nope", ["company"])).toBe(0);
  });

  it("reports zero stats for an unknown bank and live stats for a known one", async () => {
    const hs = createFakeHindsight();
    expect(await hs.getBankStats("hos-nope")).toEqual({
      totalNodes: 0,
      totalDocuments: 0,
      totalObservations: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
    hs.addDocument("hos-acme", ["company"]);
    hs.setMentalModels("hos-acme", 2);
    expect((await hs.getBankStats("hos-acme")).totalDocuments).toBe(1);
    expect(await hs.countMentalModels("hos-acme")).toBe(2);
  });

  it("deleteBank is idempotent", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "", disposition });
    await hs.deleteBank("hos-acme");
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    expect(hs.banks.has("hos-acme")).toBe(false);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/hindsight-client test`
Expected: FAIL with `Cannot find module './fake'`.

- [x] **Step 3: Create `src/banks.ts`**

```ts
import type { Disposition } from "@hindsight-os/shared";

export interface EnsureBankInput {
  bankId: string;
  /** Becomes the bank's `reflect_mission` (spec §7). */
  reflectMission: string;
  /** Becomes `disposition_skepticism`, `disposition_literalism`, `disposition_empathy`. */
  disposition: Disposition;
}

/** `GET /v1/default/banks/{bankId}/stats`, camel-cased. */
export interface BankStats {
  totalNodes: number;
  totalDocuments: number;
  totalObservations: number;
  lastMemoryWriteAt: string | null;
  lastConsolidatedAt: string | null;
  pendingOperations: number;
  failedOperations: number;
}

/**
 * The provisioning and counting surface the server uses (spec §7). Implementations throw
 * `HindsightError { operation, bankId }` for transport and HTTP failures, which the server
 * maps to 502 `hindsight_unavailable`. The real client over the sibling checkout lands in
 * phase 6; phase 2 ships `createFakeHindsight()`.
 */
export interface HindsightBanks {
  /** createBank (PUT, create-or-update) then updateBankConfig; idempotent, so no existence probe. */
  ensureBank(input: EnsureBankInput): Promise<void>;
  deleteBank(bankId: string): Promise<void>;
  getBankStats(bankId: string): Promise<BankStats>;
  /** listMentalModels with limit 1, reading `total`. */
  countMentalModels(bankId: string): Promise<number>;
  /** Documents carrying every tag in `tags` (`tags_match: "all_strict"`, limit 1, reading `total`). */
  countDocuments(bankId: string, tags: readonly string[]): Promise<number>;
}
```

- [x] **Step 4: Create `src/fake.ts`**

```ts
import type { Disposition } from "@hindsight-os/shared";
import type { BankStats, EnsureBankInput, HindsightBanks } from "./banks";
import { HindsightError } from "./errors";

export interface FakeBank {
  reflectMission: string;
  disposition: Disposition;
  /** One entry per document: its tags. */
  documents: string[][];
  mentalModels: number;
  stats: BankStats;
}

export interface FakeCall {
  operation: keyof HindsightBanks;
  bankId: string;
}

export interface FakeHindsight extends HindsightBanks {
  readonly banks: Map<string, FakeBank>;
  readonly calls: FakeCall[];
  /** While set, every operation throws HindsightError as if Hindsight were down; `null` restores it. */
  setUnreachable(reason: string | null): void;
  /** Test helper: a document with these tags exists in the bank (creating the bank if needed). */
  addDocument(bankId: string, tags: readonly string[]): void;
  setMentalModels(bankId: string, count: number): void;
}

const emptyStats = (): BankStats => ({
  totalNodes: 0,
  totalDocuments: 0,
  totalObservations: 0,
  lastMemoryWriteAt: null,
  lastConsolidatedAt: null,
  pendingOperations: 0,
  failedOperations: 0,
});

/**
 * In-memory stand-in for Hindsight bank provisioning and counts. Unknown banks answer with
 * zeros rather than 404 so that, while the server boots with this fake (until phase 6),
 * a restart does not turn every memory card into a 502.
 */
export function createFakeHindsight(): FakeHindsight {
  const banks = new Map<string, FakeBank>();
  const calls: FakeCall[] = [];
  let unreachable: string | null = null;

  const touch = (operation: keyof HindsightBanks, bankId: string) => {
    calls.push({ operation, bankId });
    if (unreachable !== null) {
      throw new HindsightError({ operation, bankId, message: `Hindsight unreachable: ${unreachable}` });
    }
  };
  const bankOrNew = (bankId: string): FakeBank =>
    banks.get(bankId) ?? {
      reflectMission: "",
      disposition: { skepticism: 3, literalism: 3, empathy: 3 },
      documents: [],
      mentalModels: 0,
      stats: emptyStats(),
    };

  return {
    banks,
    calls,
    setUnreachable(reason) {
      unreachable = reason;
    },
    addDocument(bankId, tags) {
      const bank = bankOrNew(bankId);
      bank.documents.push([...tags]);
      bank.stats.totalDocuments = bank.documents.length;
      banks.set(bankId, bank);
    },
    setMentalModels(bankId, count) {
      const bank = bankOrNew(bankId);
      bank.mentalModels = count;
      banks.set(bankId, bank);
    },
    async ensureBank(input: EnsureBankInput) {
      touch("ensureBank", input.bankId);
      const bank = bankOrNew(input.bankId);
      bank.reflectMission = input.reflectMission;
      bank.disposition = { ...input.disposition };
      banks.set(input.bankId, bank);
    },
    async deleteBank(bankId) {
      touch("deleteBank", bankId);
      banks.delete(bankId);
    },
    async getBankStats(bankId) {
      touch("getBankStats", bankId);
      return { ...(banks.get(bankId)?.stats ?? emptyStats()) };
    },
    async countMentalModels(bankId) {
      touch("countMentalModels", bankId);
      return banks.get(bankId)?.mentalModels ?? 0;
    },
    async countDocuments(bankId, tags) {
      touch("countDocuments", bankId);
      const bank = banks.get(bankId);
      if (!bank) return 0;
      return bank.documents.filter((doc) => tags.every((tag) => doc.includes(tag))).length;
    },
  };
}
```

- [x] **Step 5: Export from `src/index.ts`**

```ts
export { HindsightError } from "./errors";
export { health } from "./health";
export type { HealthResult, HealthOptions } from "./health";
export type { HindsightBanks, EnsureBankInput, BankStats } from "./banks";
export { createFakeHindsight } from "./fake";
export type { FakeHindsight, FakeBank, FakeCall } from "./fake";
// Re-exported for compatibility: describeError now lives in @hindsight-os/shared.
export { describeError } from "@hindsight-os/shared";
```

- [x] **Step 6: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/hindsight-client test && pnpm --filter @hindsight-os/hindsight-client typecheck`
Expected: 11 tests pass across 2 files (health 6, fake 5); typecheck exits 0.

- [x] **Step 7: Commit**

```bash
git add packages/hindsight-client/src
git commit -m "feat(hindsight-client): add HindsightBanks interface and in-memory fake"
```

---

### Task 7: `apps/server` wiring: Drizzle on the shared client, injected deps, current-user resolver, `GET /api/v1/me`, test harness

**Files:**
- Create: `apps/server/src/auth/current-user.ts`, `apps/server/src/repos/users.ts`, `apps/server/src/routes/me.ts`, `apps/server/src/routes/params.ts`, `apps/server/src/test/harness.ts`
- Modify: `apps/server/package.json`, `apps/server/src/app.ts`, `apps/server/src/index.ts`, `apps/server/src/app.test.ts`
- Test: `apps/server/src/routes/me.test.ts` (integration; requires `pnpm db:up`)

- [x] **Step 1: Add dependencies to `apps/server/package.json`**

In `"dependencies"` add (keep alphabetical order):
```json
    "@hindsight-os/db": "workspace:*",
    "drizzle-orm": "^0.45.4",
```
Run: `pnpm install`
Expected: completes; `pnpm-lock.yaml` gains the server → db link.

- [x] **Step 2: Write the failing test `apps/server/src/routes/me.test.ts`**

```ts
import { users } from "@hindsight-os/db";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("GET /api/v1/me", () => {
  it("returns the seeded operator with no memberships on a fresh database", async () => {
    const res = await ctx.request("GET", "/api/v1/me");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toEqual(ctx.operator);
    expect(body.user.displayName).toBe("Operator");
    expect(body.memberships).toEqual([]);
  });

  it("is documented as MeResponse", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    expect(doc.paths["/api/v1/me"].get.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/MeResponse",
    });
    expect(doc.components.schemas.User).toBeDefined();
  });

  it("maps a missing operator to 500 internal without leaking the reason", async () => {
    await ctx.db.delete(users);
    const res = await ctx.request("GET", "/api/v1/me");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(JSON.stringify(body)).not.toContain("db:migrate");
  });
});
```

- [x] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/me`
Expected: FAIL with `Cannot find module '../test/harness'`.

- [x] **Step 4: Create `src/auth/current-user.ts` and `src/repos/users.ts`**

`src/auth/current-user.ts`:
```ts
import type { Database } from "@hindsight-os/db";
import type { User } from "@hindsight-os/shared";
import { findOperator } from "../repos/users";

/**
 * Resolves the acting user for a request. Local mode (spec §5) returns the seeded operator;
 * an authenticated mode later swaps this function for one that reads the session. Nothing
 * else in the server knows the difference.
 */
export type CurrentUserResolver = () => Promise<User>;

export function localOperatorResolver(db: Database): CurrentUserResolver {
  return async () => {
    const user = await findOperator(db);
    // A plain Error: this is a deployment fault (500), not a client error.
    if (!user) throw new Error("No operator user exists. Run `pnpm db:migrate` to seed it.");
    return user;
  };
}
```

`src/repos/users.ts`:
```ts
import { asc, eq } from "drizzle-orm";
import { companies, companyMembers, users, type Executor } from "@hindsight-os/db";
import type { Membership, User } from "@hindsight-os/shared";

type UserRow = typeof users.$inferSelect;

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    avatarSeed: row.avatarSeed,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The earliest user is the operator; local mode seeds exactly one. */
export async function findOperator(db: Executor): Promise<User | null> {
  const [row] = await db.select().from(users).orderBy(asc(users.createdAt)).limit(1);
  return row ? toUser(row) : null;
}

export async function listMemberships(db: Executor, userId: string): Promise<Membership[]> {
  return db
    .select({
      companyId: companyMembers.companyId,
      companySlug: companies.slug,
      companyName: companies.name,
      role: companyMembers.role,
    })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, userId))
    .orderBy(asc(companies.name));
}
```

- [x] **Step 5: Create `src/routes/params.ts` and `src/routes/me.ts`**

`src/routes/params.ts` (path and query schemas every route module shares; built from `@hono/zod-openapi`'s `z`, which is the same `zod` instance):
```ts
import { z } from "@hono/zod-openapi";

export const IdParam = z.object({ id: z.uuid() });
export const SlugParam = z.object({ slug: z.string().min(1) });
export const CompanyIdParam = z.object({ companyId: z.uuid() });
export const CompanyScopedIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });
```

`src/routes/me.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { MeResponse } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { listMemberships } from "../repos/users";
import { errorResponse } from "./responses";

export interface MeDeps {
  db: Database;
  currentUser: CurrentUserResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/me",
  tags: ["Me"],
  summary: "The current user and their company memberships",
  responses: {
    200: { description: "Current user", content: { "application/json": { schema: MeResponse } } },
    500: errorResponse("Unexpected failure"),
  },
});

export function meRoutes(deps: MeDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const user = await deps.currentUser();
    const memberships = await listMemberships(deps.db, user.id);
    return c.json({ user, memberships }, 200);
  });
  return app;
}
```

- [x] **Step 6: Extend `src/app.ts`**

```ts
import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Database } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import type { CurrentUserResolver } from "./auth/current-user";
import type { Config } from "./config";
import type { AppEnv } from "./env";
import { errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { healthRoutes, type HealthDeps } from "./routes/health";
import { meRoutes } from "./routes/me";

export type AppDeps = HealthDeps & {
  log: Logger;
  db: Database;
  hindsight: HindsightBanks;
  currentUser: CurrentUserResolver;
};

export function createApp({ config, deps }: { config: Config; deps: AppDeps }) {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const fields = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
        return c.json(errorBody("validation_failed", "Request validation failed", c.get("requestId"), { fields }), 400);
      }
      return undefined;
    },
  });

  // Register before any route: every error body and response header carries the request id,
  // and handlers reach the logger through `c.get("log")`.
  app.use("*", async (c, next) => {
    c.set("requestId", c.req.header("x-request-id") ?? randomUUID());
    c.set("log", deps.log);
    await next();
    c.header("x-request-id", c.get("requestId"));
  });

  app.route("/", healthRoutes(config, deps));
  app.route("/", meRoutes(deps));

  app.doc("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Hindsight-OS API", version: "0.0.0" },
  });

  app.notFound((c) => c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`, c.get("requestId")), 404));
  app.onError((err, c) => toErrorResponse(err, c));

  return app;
}

export type App = ReturnType<typeof createApp>;
```

- [x] **Step 7: Update `src/index.ts` to boot with Drizzle, the fake Hindsight, and the operator resolver**

Replace the `main()` body from `const log = ...` through the `createApp` call with:
```ts
  const log = createLogger(config.logLevel);
  const db = createDb(config.databaseUrl);
  const database = createDatabase(db.sql);
  // Phase 6 replaces this with the real client over the sibling Hindsight checkout.
  const hindsight = createFakeHindsight();
  log.warn("Hindsight bank provisioning is simulated in memory until phase 6 ships the real client; no banks are created in Hindsight");
  const app = createApp({
    config,
    deps: {
      log,
      db: database,
      hindsight,
      currentUser: localOperatorResolver(database),
      pingPostgres: () => db.ping(),
      pingHindsight: () => hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }),
    },
  });
```
and add the imports:
```ts
import { createDatabase } from "@hindsight-os/db";
import { createFakeHindsight, health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { localOperatorResolver } from "./auth/current-user";
```
(replacing the existing `health as hindsightHealth` import line). The shutdown code is unchanged: closing `db` closes the one postgres.js pool Drizzle shares.

- [x] **Step 8: Create `src/test/harness.ts`**

```ts
import { createTestDatabase, type TestDatabase } from "@hindsight-os/db/testing";
import { createFakeHindsight, type FakeHindsight } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createApp, type App } from "../app";
import { localOperatorResolver } from "../auth/current-user";
import type { Config } from "../config";
import type { Logger } from "../log";

export const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

export interface TestContext {
  app: App;
  db: TestDatabase["db"];
  hindsight: FakeHindsight;
  /** The seeded operator as the API returns it; refreshed by reset(). */
  operator: User;
  /** Truncate every table, re-seed the operator, and clear the fake Hindsight. Call in beforeEach. */
  reset(): Promise<void>;
  close(): Promise<void>;
  /** JSON request against the in-process app. */
  request(method: string, path: string, body?: unknown): Promise<Response>;
}

export async function createTestContext(configOverrides: Partial<Config> = {}): Promise<TestContext> {
  const t = await createTestDatabase();
  const config: Config = {
    serverPort: 0,
    databaseUrl: "postgresql://unused",
    hindsightUrl: "http://hs.test",
    hindsightApiKey: undefined,
    hindsightUiUrl: undefined,
    logLevel: "error",
    ...configOverrides,
  };
  const hindsight = createFakeHindsight();
  const currentUser = localOperatorResolver(t.db);
  const app = createApp({
    config,
    deps: {
      log: silentLog,
      db: t.db,
      hindsight,
      currentUser,
      pingPostgres: async () => ({ ok: true as const, latencyMs: 1 }),
      pingHindsight: async () => ({ ok: true as const, latencyMs: 1 }),
    },
  });

  const ctx: TestContext = {
    app,
    db: t.db,
    hindsight,
    operator: await currentUser(),
    async reset() {
      await t.reset();
      hindsight.banks.clear();
      hindsight.calls.length = 0;
      hindsight.setUnreachable(null);
      ctx.operator = await currentUser();
    },
    async close() {
      await t.close();
    },
    request(method, path, body) {
      const init: RequestInit = { method };
      if (body !== undefined) {
        init.headers = { "content-type": "application/json" };
        init.body = JSON.stringify(body);
      }
      return app.request(path, init);
    },
  };
  return ctx;
}
```

- [x] **Step 9: Update `src/app.test.ts` for the new deps**

Replace the imports and the `deps()` helper at the top of the file with:
```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { drizzle } from "drizzle-orm/postgres-js";
import { HTTPException } from "hono/http-exception";
import { schema } from "@hindsight-os/db";
import { createFakeHindsight } from "@hindsight-os/hindsight-client";
import type { User } from "@hindsight-os/shared";
import { createApp } from "./app";
import type { Config } from "./config";
import type { AppEnv } from "./env";
import { NotFoundError } from "./errors";
import type { Logger } from "./log";

const config: Config = {
  serverPort: 0,
  databaseUrl: "postgresql://x",
  hindsightUrl: "http://hs.test",
  hindsightApiKey: undefined,
  hindsightUiUrl: undefined,
  logLevel: "error",
};

const silentLog: Logger = { debug() {}, info() {}, warn() {}, error() {} };

const operator: User = {
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  displayName: "Operator",
  email: null,
  avatarSeed: "op",
  createdAt: "2026-10-18T00:00:00.000Z",
};

function deps(overrides: Partial<Parameters<typeof createApp>[0]["deps"]> = {}) {
  return {
    pingPostgres: async () => ({ ok: true as const, latencyMs: 2 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 9 }),
    log: silentLog,
    // No query runs in this file; drizzle.mock throws if one does.
    db: drizzle.mock({ schema }),
    hindsight: createFakeHindsight(),
    currentUser: async () => operator,
    ...overrides,
  };
}
```
Every existing `it(...)` block stays as it is.

- [x] **Step 10: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 24 tests pass (config 4, db 3, log 3, app 11, me 3); typecheck exits 0; lint exits 0.

- [x] **Step 11: Boot check**

Run: `pnpm db:migrate >/dev/null && HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os pnpm --filter @hindsight-os/server start & sleep 3; curl -s http://localhost:4800/api/v1/me; echo; kill %1; pkill -f "src/index.ts"; sleep 1; lsof -nP -iTCP:4800 -sTCP:LISTEN || echo "4800 free"`
Expected: the boot log includes the `"level":"warn"` line about simulated provisioning, then `{"user":{"id":"019…","displayName":"Operator","email":null,…},"memberships":[]}`, then `4800 free`.

- [x] **Step 12: Commit**

```bash
git add apps/server pnpm-lock.yaml
git commit -m "feat(server): wire Drizzle, fake Hindsight, operator resolver, and GET /me"
```

---

### Task 8: Companies: repository, service, routes, memory

**Files:**
- Create: `apps/server/src/db/errors.ts`, `apps/server/src/repos/companies.ts`, `apps/server/src/services/companies.ts`, `apps/server/src/routes/companies.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/routes/companies.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/companies.test.ts`**

```ts
import { createTestContext, type TestContext } from "../test/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const acme = { name: "Acme Video", slug: "acme-video", mission: "Ship one great video a week" };

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function create(body: Record<string, unknown> = acme) {
  const res = await ctx.request("POST", "/api/v1/companies", body);
  return { res, body: await res.json() };
}

describe("POST /api/v1/companies", () => {
  it("provisions the bank, derives the task key, inserts the row, and makes the operator its owner", async () => {
    const { res, body } = await create();
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      slug: "acme-video",
      name: "Acme Video",
      mission: acme.mission,
      description: "",
      taskKey: "ACMEVI",
      nextTaskNumber: 1,
      hindsightBankId: "hos-acme-video",
      settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    });
    expect(ctx.hindsight.banks.get("hos-acme-video")).toMatchObject({
      reflectMission: acme.mission,
      disposition: { skepticism: 3, literalism: 3, empathy: 3 },
    });
    const me = await (await ctx.request("GET", "/api/v1/me")).json();
    expect(me.memberships).toEqual([{ companyId: body.id, companySlug: "acme-video", companyName: "Acme Video", role: "owner" }]);
  });

  it("accepts an explicit task key and disposition", async () => {
    const { res, body } = await create({ ...acme, taskKey: "ACM", settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } } });
    expect(res.status).toBe(201);
    expect(body.taskKey).toBe("ACM");
    expect(ctx.hindsight.banks.get("hos-acme-video")?.disposition).toEqual({ skepticism: 5, literalism: 1, empathy: 2 });
  });

  it("rejects a duplicate slug with 409 and does not touch Hindsight again", async () => {
    await create();
    const { res, body } = await create();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("conflict");
    expect(body.error.details.field).toBe("slug");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(1);
  });

  it("rejects invalid input with 400 and field details", async () => {
    const { res, body } = await create({ name: "", slug: "Acme" });
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fields.map((f: { path: string }) => f.path).sort()).toEqual(["name", "slug"]);
  });

  it("fails with 502 hindsight_unavailable and creates no row when Hindsight is unreachable", async () => {
    ctx.hindsight.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    const { res, body } = await create();
    expect(res.status).toBe(502);
    expect(body.error.code).toBe("hindsight_unavailable");
    expect(body.error.details).toEqual({ operation: "ensureBank", bankId: "hos-acme-video" });
    expect((await ctx.request("GET", "/api/v1/companies/by-slug/acme-video")).status).toBe(404);
    expect((await (await ctx.request("GET", "/api/v1/companies")).json()).items).toEqual([]);
  });
});

describe("GET /api/v1/companies", () => {
  it("lists the current user's companies by name", async () => {
    await create({ name: "Zed", slug: "zed" });
    await create({ name: "Acme", slug: "acme" });
    const body = await (await ctx.request("GET", "/api/v1/companies")).json();
    expect(body.items.map((c: { slug: string }) => c.slug)).toEqual(["acme", "zed"]);
  });
});

describe("GET /api/v1/companies/{id} and by-slug", () => {
  it("returns the company by id and by slug", async () => {
    const { body: created } = await create();
    const byId = await ctx.request("GET", `/api/v1/companies/${created.id}`);
    expect(byId.status).toBe(200);
    expect(await byId.json()).toEqual(created);
    const bySlug = await ctx.request("GET", "/api/v1/companies/by-slug/acme-video");
    expect(bySlug.status).toBe(200);
    expect(await bySlug.json()).toEqual(created);
  });

  it("returns 404 for an unknown id or slug and 400 for a malformed id", async () => {
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}`)).status).toBe(404);
    expect((await ctx.request("GET", "/api/v1/companies/by-slug/nope")).status).toBe(404);
    const malformed = await ctx.request("GET", "/api/v1/companies/not-a-uuid");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe("validation_failed");
  });
});

describe("PATCH /api/v1/companies/{id}", () => {
  it("updates fields and resyncs the bank when the mission or disposition changes", async () => {
    const { body: created } = await create();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {
      mission: "Ship two videos a week",
      settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mission).toBe("Ship two videos a week");
    expect(body.settings.disposition.skepticism).toBe(4);
    expect(new Date(body.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect(ctx.hindsight.banks.get("hos-acme-video")).toMatchObject({
      reflectMission: "Ship two videos a week",
      disposition: { skepticism: 4, literalism: 3, empathy: 3 },
    });
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(2);
  });

  it("does not call Hindsight for a name or description change", async () => {
    const { body: created } = await create();
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { name: "Acme Studios", description: "Video" });
    expect(res.status).toBe(200);
    expect((await res.json()).name).toBe("Acme Studios");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "ensureBank")).toHaveLength(1);
  });

  it("rejects an empty patch, an immutable field, and an unknown company", async () => {
    const { body: created } = await create();
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { slug: "other" })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${UNKNOWN}`, { name: "x" })).status).toBe(404);
  });

  it("leaves the row unchanged when the resync fails", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("timeout");
    const res = await ctx.request("PATCH", `/api/v1/companies/${created.id}`, { mission: "new" });
    expect(res.status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    expect((await (await ctx.request("GET", `/api/v1/companies/${created.id}`)).json()).mission).toBe(acme.mission);
  });
});

describe("DELETE /api/v1/companies/{id}", () => {
  it("deletes the company and keeps the bank by default", async () => {
    const { body: created } = await create();
    const res = await ctx.request("DELETE", `/api/v1/companies/${created.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(404);
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(true);
    expect((await (await ctx.request("GET", "/api/v1/me")).json()).memberships).toEqual([]);
  });

  it("deletes the bank too when deleteBank=true", async () => {
    const { body: created } = await create();
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(204);
    expect(ctx.hindsight.banks.has("hos-acme-video")).toBe(false);
  });

  it("keeps the company when the bank delete fails, and 404s for an unknown id", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("down");
    expect((await ctx.request("DELETE", `/api/v1/companies/${created.id}?deleteBank=true`)).status).toBe(502);
    ctx.hindsight.setUnreachable(null);
    expect((await ctx.request("GET", `/api/v1/companies/${created.id}`)).status).toBe(200);
    expect((await ctx.request("DELETE", `/api/v1/companies/${UNKNOWN}`)).status).toBe(404);
  });
});

describe("GET /api/v1/companies/{companyId}/memory", () => {
  it("returns bank stats and the mental-model count", async () => {
    const { body: created } = await create();
    ctx.hindsight.addDocument("hos-acme-video", ["company"]);
    ctx.hindsight.setMentalModels("hos-acme-video", 2);
    const res = await ctx.request("GET", `/api/v1/companies/${created.id}/memory`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      bankId: "hos-acme-video",
      memories: 0,
      documents: 1,
      observations: 0,
      mentalModels: 2,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });
  });

  it("maps a Hindsight failure to 502 and an unknown company to 404", async () => {
    const { body: created } = await create();
    ctx.hindsight.setUnreachable("down");
    const res = await ctx.request("GET", `/api/v1/companies/${created.id}/memory`);
    expect(res.status).toBe(502);
    expect((await res.json()).error.details.operation).toMatch(/getBankStats|countMentalModels/);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}/memory`)).status).toBe(404);
  });

  it("adds the Hindsight link when HOS_HINDSIGHT_UI_URL is configured", async () => {
    const linked = await createTestContext({ hindsightUiUrl: "http://localhost:3001/" });
    try {
      const res = await linked.request("POST", "/api/v1/companies", acme);
      const created = await res.json();
      const memory = await (await linked.request("GET", `/api/v1/companies/${created.id}/memory`)).json();
      expect(memory.hindsightUrl).toBe("http://localhost:3001/banks/hos-acme-video");
    } finally {
      await linked.close();
    }
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/companies`
Expected: FAIL; every request to `/api/v1/companies` returns 404 `not_found`.

- [x] **Step 3: Create `src/db/errors.ts`**

```ts
/** Walks `DrizzleQueryError` → postgres.js `PostgresError` cause chains for the SQLSTATE code. */
export function pgErrorCode(err: unknown): string | undefined {
  let cursor: unknown = err;
  while (cursor instanceof Error) {
    const code = (cursor as Error & { code?: unknown }).code;
    if (typeof code === "string") return code;
    cursor = (cursor as Error & { cause?: unknown }).cause;
  }
  return undefined;
}

export const isUniqueViolation = (err: unknown): boolean => pgErrorCode(err) === "23505";
```

- [x] **Step 4: Create `src/repos/companies.ts`**

```ts
import { asc, eq } from "drizzle-orm";
import { companies, companyMembers, type Executor } from "@hindsight-os/db";
import type { Company, CompanySettings, MemberRole } from "@hindsight-os/shared";

export type CompanyRow = typeof companies.$inferSelect;
export type NewCompanyRow = typeof companies.$inferInsert;

/** The mutable fields; built with conditional assignment so no key is ever explicitly undefined. */
export interface CompanyChanges {
  name?: string;
  description?: string;
  mission?: string;
  settings?: CompanySettings;
}

export function toCompany(row: CompanyRow): Company {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    mission: row.mission,
    settings: row.settings,
    taskKey: row.taskKey,
    nextTaskNumber: row.nextTaskNumber,
    hindsightBankId: row.hindsightBankId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function findCompanyById(db: Executor, id: string): Promise<CompanyRow | null> {
  const [row] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
  return row ?? null;
}

export async function findCompanyBySlug(db: Executor, slug: string): Promise<CompanyRow | null> {
  const [row] = await db.select().from(companies).where(eq(companies.slug, slug)).limit(1);
  return row ?? null;
}

export async function listCompaniesForUser(db: Executor, userId: string): Promise<CompanyRow[]> {
  const rows = await db
    .select({ company: companies })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, userId))
    .orderBy(asc(companies.name));
  return rows.map((r) => r.company);
}

export async function insertCompany(db: Executor, row: NewCompanyRow): Promise<CompanyRow> {
  const [inserted] = await db.insert(companies).values(row).returning();
  if (!inserted) throw new Error("insert into companies returned no row");
  return inserted;
}

export async function addMember(db: Executor, companyId: string, userId: string, role: MemberRole): Promise<void> {
  await db.insert(companyMembers).values({ companyId, userId, role });
}

export async function updateCompany(db: Executor, id: string, changes: CompanyChanges): Promise<CompanyRow | null> {
  const [row] = await db
    .update(companies)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(companies.id, id))
    .returning();
  return row ?? null;
}

export async function deleteCompany(db: Executor, id: string): Promise<boolean> {
  const rows = await db.delete(companies).where(eq(companies.id, id)).returning({ id: companies.id });
  return rows.length > 0;
}
```

- [x] **Step 5: Create `src/services/companies.ts`**

```ts
import { newId, type Database } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import { deriveTaskKey, type Company, type CompanyCreate, type CompanyMemory, type CompanyPatch, type User } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/companies";

export interface CompanyServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
  hindsightUiUrl: string | undefined;
}

/** Spec §7: one bank per company, id fixed at creation and stored on the row. */
export const bankIdFor = (slug: string): string => `hos-${slug}`;

/** The "open in Hindsight" link. The control-plane UI's bank path is confirmed in phase 6; this is the assumed shape. */
export function bankUrl(uiUrl: string | undefined, bankId: string): string | undefined {
  return uiUrl ? `${uiUrl.replace(/\/$/, "")}/banks/${encodeURIComponent(bankId)}` : undefined;
}

export function createCompanyService(deps: CompanyServiceDeps) {
  const { db, hindsight, log } = deps;

  async function load(id: string): Promise<repo.CompanyRow> {
    const row = await repo.findCompanyById(db, id);
    if (!row) throw new NotFoundError("Company not found", { companyId: id });
    return row;
  }

  const slugTaken = (slug: string) => new ConflictError(`Company slug "${slug}" is already in use`, { field: "slug" });

  return {
    async list(user: User): Promise<Company[]> {
      return (await repo.listCompaniesForUser(db, user.id)).map(repo.toCompany);
    },

    async create(input: CompanyCreate, user: User): Promise<Company> {
      if (await repo.findCompanyBySlug(db, input.slug)) throw slugTaken(input.slug);
      const bankId = bankIdFor(input.slug);
      // Spec §7 order: ensure the bank, then insert in a transaction. If Hindsight is unreachable the
      // HindsightError becomes 502 and no row exists. If the insert fails after the bank was created,
      // the bank stays and the next attempt with the same slug is idempotent.
      await hindsight.ensureBank({ bankId, reflectMission: input.mission, disposition: input.settings.disposition });
      const row = await db.transaction(async (tx) => {
        const id = newId();
        let inserted: repo.CompanyRow;
        try {
          inserted = await repo.insertCompany(tx, {
            id,
            slug: input.slug,
            name: input.name,
            description: input.description,
            mission: input.mission,
            settings: input.settings,
            taskKey: input.taskKey ?? deriveTaskKey(input.slug),
            hindsightBankId: bankId,
          });
        } catch (err) {
          // Lost a race with a concurrent create of the same slug; the pre-check above handles the common case.
          if (isUniqueViolation(err)) throw slugTaken(input.slug);
          throw err;
        }
        await repo.addMember(tx, id, user.id, "owner");
        return inserted;
      });
      log.info("company created", { companyId: row.id, slug: row.slug, bankId });
      return repo.toCompany(row);
    },

    async get(id: string): Promise<Company> {
      return repo.toCompany(await load(id));
    },

    async getBySlug(slug: string): Promise<Company> {
      const row = await repo.findCompanyBySlug(db, slug);
      if (!row) throw new NotFoundError("Company not found", { slug });
      return repo.toCompany(row);
    },

    async patch(id: string, patch: CompanyPatch): Promise<Company> {
      const current = await load(id);
      const changes: repo.CompanyChanges = {};
      if (patch.name !== undefined) changes.name = patch.name;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.mission !== undefined) changes.mission = patch.mission;
      if (patch.settings !== undefined) changes.settings = patch.settings;
      // Spec §7: a mission or disposition edit resyncs the bank. Hindsight first, so a failure changes nothing.
      if (changes.mission !== undefined || changes.settings !== undefined) {
        await hindsight.ensureBank({
          bankId: current.hindsightBankId ?? bankIdFor(current.slug),
          reflectMission: changes.mission ?? current.mission,
          disposition: (changes.settings ?? current.settings).disposition,
        });
      }
      const row = await repo.updateCompany(db, id, changes);
      if (!row) throw new NotFoundError("Company not found", { companyId: id });
      return repo.toCompany(row);
    },

    async remove(id: string, options: { deleteBank: boolean }): Promise<void> {
      const current = await load(id);
      // Spec §5: the bank goes only on explicit confirmation, and before the row, so a Hindsight
      // failure leaves the company intact for a retry.
      if (options.deleteBank && current.hindsightBankId) await hindsight.deleteBank(current.hindsightBankId);
      await repo.deleteCompany(db, id); // ON DELETE CASCADE removes members, agents, and every company-scoped row
      log.info("company deleted", { companyId: id, bankDeleted: options.deleteBank });
    },

    async memory(id: string): Promise<CompanyMemory> {
      const current = await load(id);
      const bankId = current.hindsightBankId ?? bankIdFor(current.slug);
      const [stats, mentalModels] = await Promise.all([hindsight.getBankStats(bankId), hindsight.countMentalModels(bankId)]);
      const url = bankUrl(deps.hindsightUiUrl, bankId);
      return {
        bankId,
        memories: stats.totalNodes,
        documents: stats.totalDocuments,
        observations: stats.totalObservations,
        mentalModels,
        lastMemoryWriteAt: stats.lastMemoryWriteAt,
        lastConsolidatedAt: stats.lastConsolidatedAt,
        pendingOperations: stats.pendingOperations,
        failedOperations: stats.failedOperations,
        ...(url ? { hindsightUrl: url } : {}),
      };
    },
  };
}

export type CompanyService = ReturnType<typeof createCompanyService>;
```

- [x] **Step 6: Create `src/routes/companies.ts`**

```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Company, CompanyCreate, CompanyList, CompanyMemory, CompanyPatch } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { CompanyService } from "../services/companies";
import { CompanyIdParam, IdParam, SlugParam } from "./params";
import { errorResponse } from "./responses";

export interface CompanyRouteDeps {
  companies: CompanyService;
  currentUser: CurrentUserResolver;
}

const tags = ["Companies"];
const companyJson = (description: string) => ({ description, content: { "application/json": { schema: Company } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies",
  tags,
  summary: "Companies the current user belongs to",
  responses: {
    200: { description: "Company list", content: { "application/json": { schema: CompanyList } } },
    500: errorResponse("Unexpected failure"),
  },
});

const createCompanyRoute = createRoute({
  method: "post",
  path: "/api/v1/companies",
  tags,
  summary: "Create a company and provision its Hindsight bank",
  request: { body: { required: true, content: { "application/json": { schema: CompanyCreate } } } },
  responses: {
    201: companyJson("Created"),
    400: errorResponse("Validation failed"),
    409: errorResponse("Slug already in use"),
    502: errorResponse("Hindsight unavailable; the company was not created"),
  },
});

const bySlugRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/by-slug/{slug}",
  tags,
  summary: "Resolve a company by slug",
  request: { params: SlugParam },
  responses: { 200: companyJson("Company"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Get a company",
  request: { params: IdParam },
  responses: { 200: companyJson("Company"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Edit a company; mission or disposition changes resync the bank",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: CompanyPatch } } } },
  responses: {
    200: companyJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable; nothing was changed"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Delete a company and everything in it; the bank only when deleteBank=true",
  request: { params: IdParam, query: z.object({ deleteBank: z.enum(["true", "false"]).default("false") }) },
  responses: {
    204: { description: "Deleted" },
    400: errorResponse("Malformed id or query"),
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable; the company was kept"),
  },
});

const memoryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/memory",
  tags,
  summary: "Company bank stats and mental-model count from Hindsight",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Memory stats", content: { "application/json": { schema: CompanyMemory } } },
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable"),
  },
});

export function companyRoutes(deps: CompanyRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.companies.list(await deps.currentUser()) }, 200));
  app.openapi(createCompanyRoute, async (c) => c.json(await deps.companies.create(c.req.valid("json"), await deps.currentUser()), 201));
  app.openapi(bySlugRoute, async (c) => c.json(await deps.companies.getBySlug(c.req.valid("param").slug), 200));
  app.openapi(getRoute, async (c) => c.json(await deps.companies.get(c.req.valid("param").id), 200));
  app.openapi(patchRoute, async (c) => c.json(await deps.companies.patch(c.req.valid("param").id, c.req.valid("json")), 200));
  app.openapi(deleteRoute, async (c) => {
    await deps.companies.remove(c.req.valid("param").id, { deleteBank: c.req.valid("query").deleteBank === "true" });
    return c.body(null, 204);
  });
  app.openapi(memoryRoute, async (c) => c.json(await deps.companies.memory(c.req.valid("param").companyId), 200));
  return app;
}
```

- [x] **Step 7: Mount in `src/app.ts`**

Add the imports:
```ts
import { companyRoutes } from "./routes/companies";
import { createCompanyService } from "./services/companies";
```
and, after `app.route("/", meRoutes(deps));`:
```ts
  const companies = createCompanyService({ db: deps.db, hindsight: deps.hindsight, log: deps.log, hindsightUiUrl: config.hindsightUiUrl });
  app.route("/", companyRoutes({ companies, currentUser: deps.currentUser }));
```

- [x] **Step 8: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 42 tests pass (previous 24 + companies 18); typecheck exits 0; lint exits 0.

- [x] **Step 9: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add company routes with bank provisioning, resync, and memory stats"
```

---

### Task 9: Agents: repository, service, routes with cycle check and retire re-parenting

**Files:**
- Create: `apps/server/src/repos/agents.ts`, `apps/server/src/services/agents.ts`, `apps/server/src/routes/agents.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/routes/agents.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/agents.test.ts`**

```ts
import { createTestContext, type TestContext } from "../test/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  const res = await ctx.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" });
  companyId = (await res.json()).id;
});
afterAll(() => ctx.close());

const base = (companyId: string) => `/api/v1/companies/${companyId}/agents`;

async function hire(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", base(company), body);
  return { res, body: await res.json() };
}

/** cmo ← content-lead ← writer-1, writer-2. Returns ids by slug. */
async function team() {
  const cmo = (await hire({ name: "CMO", title: "Chief Marketing Officer" })).body;
  const lead = (await hire({ name: "Content Lead", title: "Lead", reportsToAgentId: cmo.id })).body;
  const w1 = (await hire({ name: "Writer 1", title: "Writer", reportsToAgentId: lead.id })).body;
  const w2 = (await hire({ name: "Writer 2", title: "Writer", reportsToAgentId: lead.id })).body;
  return { cmo, lead, w1, w2 };
}

describe("POST .../agents (hire)", () => {
  it("hires an active agent with a slug derived from the name", async () => {
    const { res, body } = await hire({ name: "Content Lead", title: "Lead" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      slug: "content-lead",
      name: "Content Lead",
      title: "Lead",
      charter: "",
      status: "active",
      reportsToAgentId: null,
      harness: null,
    });
    expect(typeof body.avatarSeed).toBe("string");
  });

  it("accepts an explicit slug, charter, status, and manager", async () => {
    const cmo = (await hire({ name: "CMO", title: "CMO" })).body;
    const { res, body } = await hire({ name: "Lead", slug: "lead", title: "Lead", charter: "# Lead", status: "draft", reportsToAgentId: cmo.id });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ slug: "lead", charter: "# Lead", status: "draft", reportsToAgentId: cmo.id });
  });

  it("rejects a duplicate slug within the company but allows it in another company", async () => {
    await hire({ name: "Writer", title: "W" });
    const { res, body } = await hire({ name: "Writer", title: "W" });
    expect(res.status).toBe(409);
    expect(body.error.details.field).toBe("slug");
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await hire({ name: "Writer", title: "W" }, other)).res.status).toBe(201);
  });

  it("returns 400 when no slug can be derived, 404 for an unknown company or manager, 409 for a retired manager", async () => {
    const noSlug = await hire({ name: "!!!", title: "T" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("slug");
    expect((await hire({ name: "Xavier", title: "T" }, UNKNOWN)).res.status).toBe(404);
    expect((await hire({ name: "Xavier", title: "T", reportsToAgentId: UNKNOWN })).res.status).toBe(404);
    const gone = (await hire({ name: "Gone", title: "T" })).body;
    await ctx.request("POST", `${base(companyId)}/${gone.id}/retire`);
    expect((await hire({ name: "Yves", title: "T", reportsToAgentId: gone.id })).res.status).toBe(409);
  });
});

describe("GET .../agents and GET .../agents/{id}", () => {
  it("lists agents by name, including retired ones, scoped to the company", async () => {
    const { w1 } = await team();
    await ctx.request("POST", `${base(companyId)}/${w1.id}/retire`);
    const body = await (await ctx.request("GET", base(companyId))).json();
    expect(body.items.map((a: { slug: string; status: string }) => [a.slug, a.status])).toEqual([
      ["cmo", "active"],
      ["content-lead", "active"],
      ["writer-1", "retired"],
      ["writer-2", "active"],
    ]);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await (await ctx.request("GET", base(other))).json()).items).toEqual([]);
  });

  it("gets one agent, 404s across companies, and 400s on a malformed id", async () => {
    const { lead } = await team();
    const res = await ctx.request("GET", `${base(companyId)}/${lead.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(lead);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await ctx.request("GET", `${base(other)}/${lead.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base(companyId)}/nope`)).status).toBe(400);
  });
});

describe("PATCH .../agents/{id}", () => {
  it("edits name, title, charter, status, and the reporting line", async () => {
    const { cmo, w1 } = await team();
    const res = await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, {
      name: "Senior Writer",
      title: "Senior",
      charter: "Write",
      status: "paused",
      reportsToAgentId: cmo.id,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "writer-1", name: "Senior Writer", title: "Senior", charter: "Write", status: "paused", reportsToAgentId: cmo.id });
    const cleared = await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, { reportsToAgentId: null });
    expect((await cleared.json()).reportsToAgentId).toBeNull();
  });

  it("rejects self-reporting and cycles with 409", async () => {
    const { cmo, lead, w1 } = await team();
    const self = await ctx.request("PATCH", `${base(companyId)}/${lead.id}`, { reportsToAgentId: lead.id });
    expect(self.status).toBe(409);
    // cmo → lead → w1; making cmo report to w1 closes the loop.
    const cycle = await ctx.request("PATCH", `${base(companyId)}/${cmo.id}`, { reportsToAgentId: w1.id });
    expect(cycle.status).toBe(409);
    expect((await cycle.json()).error.message).toMatch(/cycle/i);
    expect((await (await ctx.request("GET", `${base(companyId)}/${cmo.id}`)).json()).reportsToAgentId).toBeNull();
  });

  it("rejects an empty patch, status retired, a slug change, a manager from another company, and edits to a retired agent", async () => {
    const { w1 } = await team();
    const url = `${base(companyId)}/${w1.id}`;
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { status: "retired" })).status).toBe(400);
    expect((await ctx.request("PATCH", url, { slug: "x" })).status).toBe(400);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    const foreign = (await hire({ name: "Foreign", title: "T" }, other)).body;
    expect((await ctx.request("PATCH", url, { reportsToAgentId: foreign.id })).status).toBe(404);
    await ctx.request("POST", `${url}/retire`);
    expect((await ctx.request("PATCH", url, { name: "Back" })).status).toBe(409);
  });
});

describe("POST .../agents/{id}/retire", () => {
  it("re-parents direct reports to the retired agent's manager in one step", async () => {
    const { cmo, lead, w1, w2 } = await team();
    const res = await ctx.request("POST", `${base(companyId)}/${lead.id}/retire`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: lead.id, status: "retired", reportsToAgentId: null });
    const items = (await (await ctx.request("GET", base(companyId))).json()).items;
    const byId = new Map(items.map((a: { id: string; reportsToAgentId: string | null }) => [a.id, a.reportsToAgentId]));
    expect(byId.get(w1.id)).toBe(cmo.id);
    expect(byId.get(w2.id)).toBe(cmo.id);
  });

  it("re-parents to nobody when the retired agent had no manager, and is idempotent", async () => {
    const { cmo, lead } = await team();
    expect((await ctx.request("POST", `${base(companyId)}/${cmo.id}/retire`)).status).toBe(200);
    expect((await (await ctx.request("GET", `${base(companyId)}/${lead.id}`)).json()).reportsToAgentId).toBeNull();
    const again = await ctx.request("POST", `${base(companyId)}/${cmo.id}/retire`);
    expect(again.status).toBe(200);
    expect((await again.json()).status).toBe("retired");
    expect((await ctx.request("POST", `${base(companyId)}/${UNKNOWN}/retire`)).status).toBe(404);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/agents`
Expected: FAIL; every agents request returns 404 `not_found` (no route).

- [x] **Step 3: Create `src/repos/agents.ts`**

```ts
import { and, asc, eq } from "drizzle-orm";
import { agents, type Executor } from "@hindsight-os/db";
import type { Agent, AgentStatus } from "@hindsight-os/shared";

export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface AgentChanges {
  name?: string;
  title?: string;
  charter?: string;
  status?: AgentStatus;
  reportsToAgentId?: string | null;
}

export function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    companyId: row.companyId,
    slug: row.slug,
    name: row.name,
    title: row.title,
    charter: row.charter,
    status: row.status,
    reportsToAgentId: row.reportsToAgentId,
    harness: row.harness ?? null,
    avatarSeed: row.avatarSeed,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAgents(db: Executor, companyId: string): Promise<AgentRow[]> {
  return db.select().from(agents).where(eq(agents.companyId, companyId)).orderBy(asc(agents.name), asc(agents.slug));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findAgent(db: Executor, companyId: string, id: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, id))).limit(1);
  return row ?? null;
}

export async function findAgentBySlug(db: Executor, companyId: string, slug: string): Promise<AgentRow | null> {
  const [row] = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.slug, slug))).limit(1);
  return row ?? null;
}

export async function insertAgent(db: Executor, row: NewAgentRow): Promise<AgentRow> {
  const [inserted] = await db.insert(agents).values(row).returning();
  if (!inserted) throw new Error("insert into agents returned no row");
  return inserted;
}

export async function updateAgent(db: Executor, companyId: string, id: string, changes: AgentChanges): Promise<AgentRow | null> {
  const [row] = await db
    .update(agents)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(agents.companyId, companyId), eq(agents.id, id)))
    .returning();
  return row ?? null;
}

/** Moves every direct report of `fromManagerId` under `toManagerId` (or to no manager). */
export async function reparentReports(db: Executor, companyId: string, fromManagerId: string, toManagerId: string | null): Promise<number> {
  const rows = await db
    .update(agents)
    .set({ reportsToAgentId: toManagerId, updatedAt: new Date() })
    .where(and(eq(agents.companyId, companyId), eq(agents.reportsToAgentId, fromManagerId)))
    .returning({ id: agents.id });
  return rows.length;
}
```

- [x] **Step 4: Create `src/services/agents.ts`**

```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
import { Slug, slugify, type Agent, type AgentHire, type AgentPatch } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import * as repo from "../repos/agents";
import { findCompanyById, type CompanyRow } from "../repos/companies";

export interface AgentServiceDeps {
  db: Database;
  hindsight: HindsightBanks;
  log: Logger;
  hindsightUiUrl: string | undefined;
}

/** True when walking up from `managerId` reaches `agentId`. Pure over the loaded rows; the org chart is small. */
export function wouldCreateCycle(agentId: string, managerId: string, rows: readonly Pick<repo.AgentRow, "id" | "reportsToAgentId">[]): boolean {
  const byId = new Map(rows.map((row) => [row.id, row.reportsToAgentId]));
  const seen = new Set<string>();
  let cursor: string | null = managerId;
  while (cursor) {
    if (cursor === agentId) return true;
    if (seen.has(cursor)) return false; // pre-existing loop elsewhere; not ours to fix here
    seen.add(cursor);
    cursor = byId.get(cursor) ?? null;
  }
  return false;
}

export function createAgentService(deps: AgentServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<CompanyRow> {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  async function load(companyId: string, id: string): Promise<repo.AgentRow> {
    await requireCompany(companyId);
    const row = await repo.findAgent(db, companyId, id);
    if (!row) throw new NotFoundError("Agent not found", { companyId, agentId: id });
    return row;
  }

  const slugTaken = (slug: string) => new ConflictError(`Agent slug "${slug}" is already in use in this company`, { field: "slug" });

  /** Spec §5: a manager must be an agent in the same company; retired agents lead nobody; no cycles. */
  async function validateManager(tx: Executor, companyId: string, agentId: string | null, managerId: string): Promise<void> {
    if (managerId === agentId) throw new ConflictError("An agent cannot report to itself", { field: "reportsToAgentId" });
    const manager = await repo.findAgent(tx, companyId, managerId);
    if (!manager) throw new NotFoundError("Manager not found in this company", { reportsToAgentId: managerId });
    if (manager.status === "retired") throw new ConflictError("Cannot report to a retired agent", { reportsToAgentId: managerId });
    if (agentId && wouldCreateCycle(agentId, managerId, await repo.listAgents(tx, companyId))) {
      throw new ConflictError("This reporting line would create a cycle in the org chart", { reportsToAgentId: managerId });
    }
  }

  return {
    async list(companyId: string): Promise<Agent[]> {
      await requireCompany(companyId);
      return (await repo.listAgents(db, companyId)).map(repo.toAgent);
    },

    async hire(companyId: string, input: AgentHire): Promise<Agent> {
      await requireCompany(companyId);
      const slug = input.slug ?? slugify(input.name);
      const parsed = Slug.safeParse(slug);
      if (!parsed.success) {
        throw new ValidationError("Request validation failed", {
          fields: [{ path: "slug", message: "Provide a slug; one could not be derived from the name" }],
        });
      }
      if (await repo.findAgentBySlug(db, companyId, slug)) throw slugTaken(slug);
      const row = await db.transaction(async (tx) => {
        if (input.reportsToAgentId) await validateManager(tx, companyId, null, input.reportsToAgentId);
        const id = newId();
        try {
          return await repo.insertAgent(tx, {
            id,
            companyId,
            slug,
            name: input.name,
            title: input.title,
            charter: input.charter,
            status: input.status,
            reportsToAgentId: input.reportsToAgentId,
            avatarSeed: id,
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw slugTaken(slug);
          throw err;
        }
      });
      log.info("agent hired", { companyId, agentId: row.id, slug });
      return repo.toAgent(row);
    },

    async get(companyId: string, id: string): Promise<Agent> {
      return repo.toAgent(await load(companyId, id));
    },

    async patch(companyId: string, id: string, patch: AgentPatch): Promise<Agent> {
      const current = await load(companyId, id);
      if (current.status === "retired") throw new ConflictError("Retired agents cannot be edited", { status: "retired" });
      const row = await db.transaction(async (tx) => {
        const changes: repo.AgentChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.charter !== undefined) changes.charter = patch.charter;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.reportsToAgentId !== undefined) {
          if (patch.reportsToAgentId !== null) await validateManager(tx, companyId, id, patch.reportsToAgentId);
          changes.reportsToAgentId = patch.reportsToAgentId;
        }
        const updated = await repo.updateAgent(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        return updated;
      });
      return repo.toAgent(row);
    },

    /** Spec §5: re-parents direct reports to the retiree's manager (or to nobody) in the same transaction. Idempotent. */
    async retire(companyId: string, id: string): Promise<Agent> {
      const current = await load(companyId, id);
      if (current.status === "retired") return repo.toAgent(current);
      const row = await db.transaction(async (tx) => {
        const moved = await repo.reparentReports(tx, companyId, id, current.reportsToAgentId);
        const updated = await repo.updateAgent(tx, companyId, id, { status: "retired", reportsToAgentId: null });
        if (!updated) throw new NotFoundError("Agent not found", { companyId, agentId: id });
        log.info("agent retired", { companyId, agentId: id, reportsMoved: moved, newManagerId: current.reportsToAgentId });
        return updated;
      });
      return repo.toAgent(row);
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
```

- [x] **Step 5: Create `src/routes/agents.ts`**

```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Agent, AgentHire, AgentList, AgentPatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AgentRouteDeps {
  agents: AgentService;
}

const tags = ["Agents"];
const agentJson = (description: string) => ({ description, content: { "application/json": { schema: Agent } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "List a company's agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Agent list", content: { "application/json": { schema: AgentList } } },
    404: errorResponse("Company not found"),
  },
});

const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "Hire an agent",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: AgentHire } } } },
  responses: {
    201: agentJson("Hired"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or manager not found"),
    409: errorResponse("Slug in use or retired manager"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Get an agent",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Agent"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Edit an agent; reporting-line changes are cycle-checked",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentPatch } } } },
  responses: {
    200: agentJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Agent or manager not found"),
    409: errorResponse("Cycle, self-report, retired manager, or retired agent"),
  },
});

const retireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/retire",
  tags,
  summary: "Retire an agent and re-parent its direct reports",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Retired"), 404: errorResponse("Not found") },
});

export function agentRoutes(deps: AgentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.agents.list(c.req.valid("param").companyId) }, 200));
  app.openapi(hireRoute, async (c) => c.json(await deps.agents.hire(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(retireRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.retire(companyId, id), 200);
  });
  return app;
}
```

- [x] **Step 6: Mount in `src/app.ts`**

Add the imports:
```ts
import { agentRoutes } from "./routes/agents";
import { createAgentService } from "./services/agents";
```
and after the `companyRoutes` mount:
```ts
  const agents = createAgentService({ db: deps.db, hindsight: deps.hindsight, log: deps.log, hindsightUiUrl: config.hindsightUiUrl });
  app.route("/", agentRoutes({ agents }));
```

- [x] **Step 7: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 53 tests pass (previous 42 + agents 11); typecheck exits 0; lint exits 0.

- [x] **Step 8: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add agent routes with hire, edit, cycle check, and retire re-parenting"
```

---

### Task 10: Org chart and agent memory routes

**Files:**
- Modify: `apps/server/src/services/agents.ts`, `apps/server/src/routes/agents.ts`
- Test: `apps/server/src/routes/org-chart.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/org-chart.test.ts`**

```ts
import { createTestContext, type TestContext } from "../test/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await (await ctx.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" })).json()).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function hire(body: Record<string, unknown>) {
  return (await ctx.request("POST", `${base()}/agents`, body)).json();
}

/** cmo ← content-lead ← writer-1, writer-2; plus solo with no manager and no reports. */
async function team() {
  const cmo = await hire({ name: "CMO", title: "CMO" });
  const lead = await hire({ name: "Content Lead", title: "Lead", reportsToAgentId: cmo.id });
  const w1 = await hire({ name: "Writer 1", title: "Writer", reportsToAgentId: lead.id });
  const w2 = await hire({ name: "Writer 2", title: "Writer", reportsToAgentId: lead.id });
  const solo = await hire({ name: "Solo", title: "Analyst" });
  return { cmo, lead, w1, w2, solo };
}

type Node = { slug: string; reports: Node[] };
const shape = (n: Node): unknown => ({ [n.slug]: n.reports.map(shape) });

describe("GET .../org-chart", () => {
  it("returns the tree of non-retired agents, roots and reports ordered by name", async () => {
    await team();
    const res = await ctx.request("GET", `${base()}/org-chart`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.roots.map(shape)).toEqual([{ cmo: [{ "content-lead": [{ "writer-1": [] }, { "writer-2": [] }] }] }, { solo: [] }]);
    expect(body.roots[0]).toMatchObject({ slug: "cmo", name: "CMO", title: "CMO", status: "active" });
  });

  it("drops retired agents and shows their re-parented reports under the new manager", async () => {
    const { lead } = await team();
    await ctx.request("POST", `${base()}/agents/${lead.id}/retire`);
    const body = await (await ctx.request("GET", `${base()}/org-chart`)).json();
    expect(body.roots.map(shape)).toEqual([{ cmo: [{ "writer-1": [] }, { "writer-2": [] }] }, { solo: [] }]);
  });

  it("is empty for a company with no agents and 404 for an unknown company", async () => {
    expect(await (await ctx.request("GET", `${base()}/org-chart`)).json()).toEqual({ roots: [] });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}/org-chart`)).status).toBe(404);
  });
});

describe("GET .../agents/{id}/memory", () => {
  it("derives the scope for nested teams from the org chart", async () => {
    const { cmo, lead, w1, solo } = await team();
    const memory = async (id: string) => (await ctx.request("GET", `${base()}/agents/${id}/memory`)).json();
    expect(await memory(w1.id)).toEqual({
      bankId: "hos-acme",
      scope: {
        readTags: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
        writeTargets: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
        defaultWriteTag: "agent:writer-1",
      },
      documents: 0,
    });
    expect((await memory(lead.id)).scope.readTags).toEqual(["agent:content-lead", "team:content-lead", "team:cmo", "company"]);
    expect((await memory(cmo.id)).scope.readTags).toEqual(["agent:cmo", "team:cmo", "company"]);
    expect((await memory(solo.id)).scope.readTags).toEqual(["agent:solo", "company"]);
  });

  it("counts the bank's documents tagged agent:<slug>", async () => {
    const { w1 } = await team();
    ctx.hindsight.addDocument("hos-acme", ["agent:writer-1", "team:content-lead", "company"]);
    ctx.hindsight.addDocument("hos-acme", ["agent:writer-1", "kind:work"]);
    ctx.hindsight.addDocument("hos-acme", ["agent:writer-2"]);
    const body = await (await ctx.request("GET", `${base()}/agents/${w1.id}/memory`)).json();
    expect(body.documents).toBe(2);
    expect(ctx.hindsight.calls.at(-1)).toEqual({ operation: "countDocuments", bankId: "hos-acme" });
  });

  it("maps Hindsight failures to 502 and unknown agents to 404", async () => {
    const { w1 } = await team();
    ctx.hindsight.setUnreachable("down");
    const res = await ctx.request("GET", `${base()}/agents/${w1.id}/memory`);
    expect(res.status).toBe(502);
    expect((await res.json()).error.details).toEqual({ operation: "countDocuments", bankId: "hos-acme" });
    ctx.hindsight.setUnreachable(null);
    expect((await ctx.request("GET", `${base()}/agents/${UNKNOWN}/memory`)).status).toBe(404);
  });

  it("adds the Hindsight link when HOS_HINDSIGHT_UI_URL is configured", async () => {
    const linked = await createTestContext({ hindsightUiUrl: "http://localhost:3001" });
    try {
      const company = await (await linked.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" })).json();
      const agent = await (await linked.request("POST", `/api/v1/companies/${company.id}/agents`, { name: "Solo", title: "T" })).json();
      const body = await (await linked.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/memory`)).json();
      expect(body.hindsightUrl).toBe("http://localhost:3001/banks/hos-acme");
    } finally {
      await linked.close();
    }
  });
});

describe("OpenAPI document", () => {
  it("names every phase 2 response schema as a component and references OrgChartNode recursively", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    for (const name of ["MeResponse", "User", "Company", "CompanyList", "CompanyMemory", "Agent", "AgentList", "OrgChart", "OrgChartNode", "AgentMemory", "AgentScope"]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.OrgChartNode.properties.reports.items).toEqual({ $ref: "#/components/schemas/OrgChartNode" });
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/v1/companies",
      "/api/v1/companies/by-slug/{slug}",
      "/api/v1/companies/{companyId}/agents",
      "/api/v1/companies/{companyId}/agents/{id}",
      "/api/v1/companies/{companyId}/agents/{id}/memory",
      "/api/v1/companies/{companyId}/agents/{id}/retire",
      "/api/v1/companies/{companyId}/memory",
      "/api/v1/companies/{companyId}/org-chart",
      "/api/v1/companies/{id}",
      "/api/v1/health",
      "/api/v1/me",
    ]);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/org-chart`
Expected: FAIL; `/org-chart` and `/memory` return 404 `not_found`, and the OpenAPI path list is missing them.

- [x] **Step 3: Add `buildOrgChart`, `orgChart`, and `memory` to `src/services/agents.ts`**

Add to the imports:
```ts
import { deriveAgentScope, type AgentMemory, type OrgChart, type OrgChartNode } from "@hindsight-os/shared";
import { bankIdFor, bankUrl } from "./companies";
```
(merge the `@hindsight-os/shared` names into the existing import line.)

Add this pure function above `createAgentService`:
```ts
/**
 * Nests non-retired agents under their managers. Rows arrive sorted by name, so roots and
 * reports keep that order. A manager missing from the active set makes the agent a root
 * rather than dropping it. Members of a reporting loop have no path from any root, so after the
 * normal pass every unvisited row is promoted to a root and the visited-set breaks the loop below it.
 */
export function buildOrgChart(rows: readonly repo.AgentRow[]): OrgChartNode[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string | null, repo.AgentRow[]>();
  for (const row of rows) {
    const parent = row.reportsToAgentId && ids.has(row.reportsToAgentId) ? row.reportsToAgentId : null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(row);
    childrenOf.set(parent, siblings);
  }
  const visited = new Set<string>();
  const build = (row: repo.AgentRow): OrgChartNode => {
    visited.add(row.id);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      title: row.title,
      status: row.status,
      reports: (childrenOf.get(row.id) ?? []).filter((child) => !visited.has(child.id)).map(build),
    };
  };
  const roots = (childrenOf.get(null) ?? []).map(build);
  for (const row of rows) if (!visited.has(row.id)) roots.push(build(row));
  return roots;
}
```

Add these two methods to the returned object, after `retire`:
```ts
    async orgChart(companyId: string): Promise<OrgChart> {
      await requireCompany(companyId);
      const active = (await repo.listAgents(db, companyId)).filter((row) => row.status !== "retired");
      return { roots: buildOrgChart(active) };
    },

    /** Spec §7: scope from §7a, documents = countDocuments(bankId, [agent:<slug>]). No Hindsight call is made for the scope itself. */
    async memory(companyId: string, id: string): Promise<AgentMemory> {
      const company = await requireCompany(companyId);
      const agent = await repo.findAgent(db, companyId, id);
      if (!agent) throw new NotFoundError("Agent not found", { companyId, agentId: id });
      const chart = (await repo.listAgents(db, companyId)).map((row) => ({
        id: row.id,
        slug: row.slug,
        reportsToAgentId: row.reportsToAgentId,
        status: row.status,
      }));
      const scope = deriveAgentScope(agent.id, chart);
      const bankId = company.hindsightBankId ?? bankIdFor(company.slug);
      const documents = await deps.hindsight.countDocuments(bankId, [scope.defaultWriteTag]);
      const url = bankUrl(deps.hindsightUiUrl, bankId);
      return { bankId, scope, documents, ...(url ? { hindsightUrl: url } : {}) };
    },
```

- [x] **Step 4: Add the two routes to `src/routes/agents.ts`**

Extend the shared import to `import { Agent, AgentHire, AgentList, AgentMemory, AgentPatch, OrgChart } from "@hindsight-os/shared";` and add after `retireRoute`:
```ts
const orgChartRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/org-chart",
  tags,
  summary: "The org chart as a tree of non-retired agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Org chart", content: { "application/json": { schema: OrgChart } } },
    404: errorResponse("Company not found"),
  },
});

const memoryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/memory",
  tags,
  summary: "The agent's memory scope tags and its tag-filtered document count",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Agent memory", content: { "application/json": { schema: AgentMemory } } },
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable"),
  },
});
```
and in `agentRoutes`, before `return app;`:
```ts
  app.openapi(orgChartRoute, async (c) => c.json(await deps.agents.orgChart(c.req.valid("param").companyId), 200));
  app.openapi(memoryRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.memory(companyId, id), 200);
  });
```

- [x] **Step 5: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 61 tests pass (previous 53 + org chart and memory 8); typecheck exits 0; lint exits 0.

- [x] **Step 6: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add org chart and agent memory scope routes"
```

---

### Task 11: Full check, boot flow, and CI confirmation

**Files:**
- Modify: `docs/superpowers/plans/2026-10-18-foundation-phase-2-org-model.md` (status line only, when the branch is merged)

- [x] **Step 1: Run the whole gate**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0. Test totals: shared 27, db 9, hindsight-client 11, server 61, ui 16, web 1, scripts 6; `token lint: ok (apps/web/src, packages/ui/src)`; the web build succeeds. If `pnpm -r test` runs `packages/db` and `packages/hindsight-client` concurrently that is fine: only `packages/db` and `apps/server` touch Postgres, and the server depends on db, so pnpm orders them.

- [x] **Step 2: Exercise the API end to end against the development database**

Run:
```bash
pnpm db:migrate >/dev/null
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os pnpm --filter @hindsight-os/server start & sleep 3
C=$(curl -s -X POST localhost:4800/api/v1/companies -H 'content-type: application/json' -d '{"name":"Acme Video","slug":"acme-video","mission":"One great video a week"}')
echo "$C" | python3 -c 'import json,sys; c=json.load(sys.stdin); print(c["taskKey"], c["hindsightBankId"])'
CID=$(echo "$C" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
CMO=$(curl -s -X POST localhost:4800/api/v1/companies/$CID/agents -H 'content-type: application/json' -d '{"name":"CMO","title":"CMO"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
W=$(curl -s -X POST localhost:4800/api/v1/companies/$CID/agents -H 'content-type: application/json' -d "{\"name\":\"Writer\",\"title\":\"Writer\",\"reportsToAgentId\":\"$CMO\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl -s localhost:4800/api/v1/companies/$CID/org-chart; echo
curl -s localhost:4800/api/v1/companies/$CID/agents/$W/memory; echo
curl -s localhost:4800/api/v1/companies/$CID/memory; echo
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE "localhost:4800/api/v1/companies/$CID?deleteBank=true"
kill %1; pkill -f "src/index.ts"; sleep 1; lsof -nP -iTCP:4800 -sTCP:LISTEN || echo "4800 free"
```
Expected, in order: `ACMEVI hos-acme-video`; an org chart with `cmo` as the root and `writer` under it; the writer's memory with `"readTags":["agent:writer","team:cmo","company"]` and `"documents":0`; company memory with all-zero counts and `"bankId":"hos-acme-video"`; `204`; `4800 free`. The server log shows the one boot warning about simulated provisioning.

- [x] **Step 3: Verify `pnpm dev` runs step 2**

Run: `pnpm dev`
Expected output, in order: "▸ Starting Postgres", "▸ Waiting for Postgres", "▸ Migrating hindsight_os and seeding the operator user" followed by `migrations applied` and `operator user present (…)`, "▸ Checking Hindsight", "▸ Starting server on :4800 and web on :3200", then the server's warning line and listening line. Ctrl-C to stop; `pnpm db:down` afterwards is optional.

- [x] **Step 4: Confirm CI needs no change**

`.github/workflows/ci.yml` already runs `pnpm test` with `HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os` against a `pgvector/pgvector:pg16` service whose `hos` user is the superuser, so `createTestDatabase()` can `CREATE DATABASE hindsight_os_test` there exactly as it does locally; the `postgres` maintenance database always exists in that image. Nothing in this phase needs `vector` or `pgcrypto`. Do not edit the workflow.

- [x] **Step 5: Open the pull request**

```bash
git log --oneline 935067e..HEAD
```
Expected: ten `feat`/`chore` commits from Tasks 1–10 in order. Open the PR from the feature branch to `main` with a body that lists the task commits; after it merges, change this plan's **Status** line to "Implemented" in a `docs:` commit, as the phase 1 plan did.

---

## Done when

- `pnpm check` is green locally and in CI.
- `pnpm dev` migrates and seeds before starting the server; `pnpm db:generate`, `pnpm db:migrate`, and `pnpm db:seed` work on their own.
- `packages/db/migrations/0000_init.sql` creates all 13 spec §5 tables, 12 enums, and 7 actor-pair checks in schema `hindsight_os`, and phase 3 can add routes for goals, projects, tasks, and documents without a schema change.
- `/api/v1/me`, companies (list, create, get, by-slug, patch, delete with `deleteBank`), agents (list, hire, get, patch, retire), `/org-chart`, `/agents/{id}/memory`, and `/companies/{id}/memory` behave as spec §6 and §7 describe, with every error path mapped to the single error shape, and `/openapi.json` names each response schema as a component.
- Company creation provisions the bank first and creates no row when Hindsight is unreachable; mission and disposition edits resync; org-chart cycles are rejected with 409; retiring re-parents reports in one transaction; scope tags for nested teams match §7a.
- The server boots with the fake Hindsight and one warning line; no code outside `packages/hindsight-client` knows whether the bank operations are real.

## Next plan

Phase 3: goals, projects, tasks (identifier allocation under `SELECT ... FOR UPDATE`, parent cycle check, relations with normalization), comments and activity, documents with revisions, inbox, and overview routes, on the tables this phase migrated. Phase 4–5 build the web shell and pages; phase 6 replaces `createFakeHindsight()` with the client over the sibling checkout, adds `getBankConfig` and live bank stats, and runs the Playwright flow.
