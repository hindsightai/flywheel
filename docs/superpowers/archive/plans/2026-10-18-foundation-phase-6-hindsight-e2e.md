# Foundation Phase 6: Hindsight Provisioning, Memory Card, Health Banner, End-to-End Flow — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `foundation-phase-6`; merged to main. Foundation (sub-project A) complete.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make bank provisioning real. Replace the in-memory fake the server has booted with since phase 2 by a client over the sibling Hindsight checkout, so that creating a company creates a Hindsight bank with the company mission as `reflect_mission` and the disposition traits as bank config, the settings Memory card shows live bank stats, the agent page's memory scope card shows a live tag-filtered document count, and the health banner reflects the real `/health`. Prove it with a contract test against a live Hindsight, a gated server test, and one Playwright flow that walks the whole foundation (spec §11), runnable locally with `pnpm e2e` and in CI on `main`.

**Architecture:** `packages/hindsight-client` gains `real.ts`: one `Client` from the sibling package's `createClient(createConfig(...))` and the generated `sdk` namespace for every call (`createOrUpdateBank`, `updateBankConfig`, `getBankConfig`, `getAgentStats`, `listMentalModels`, `listDocuments`, `deleteBank`), a single `call()` that turns the SDK's `{ data | error, response }` into either data or a `HindsightError { operation, bankId, status?, cause }`, and small Zod schemas that validate the bodies Hindsight-OS reads. `apps/server/src/index.ts` picks the real client unless `HOS_HINDSIGHT_MODE=fake`. The sibling package is a pnpm `link:` dependency; `scripts/hindsight-client.mjs` builds its `dist/` (tsup) when it is missing or stale, and `pnpm dev` runs that before starting the server. `scripts/hindsight-dev.sh` is fixed to run Hindsight from the repo root so the checkout's own `.env` can no longer redirect it to another database. The Playwright flow lives in `apps/web/e2e/`, starts its own server (`:4810`) and web app (`:3210`) through Playwright's `webServer`, and cleans up the company and bank it created.

**Tech stack additions (verified in the scratch dir on 2026-10-18):** `@playwright/test` 1.64.1 (npm `latest`), `@vectorize-io/hindsight-client` 0.9.2 from the sibling checkout via `link:` (not npm), `zod` ^4.6.7 added as a direct dependency of `packages/hindsight-client` (already in the lockfile). No other new dependencies. Already present: Node 22.19.0, pnpm 10.16.0, uv 0.9.3, Docker 28.5.1, `gh` 2.93.0.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md`, "Suggested implementation phases" item 6. Governing sections: §2 (acceptance list, walked in Task 8), §7 (bank fields, the exact client surface, `ensureBank` = PUT then PATCH config, counts via `total`, stats via `sdk.getAgentStats`, the `link:` dependency and `generated/`/`dist/` story, `/background` and `/profile` answer 410), §9 (`pnpm hindsight:dev`), §11 (the gated contract test, the Playwright flow, CI runs it on main), §12 (out of scope), §13 (decisions: bank config not `background`; client linked from the sibling checkout).

**Out of scope for this plan:** retain, recall, reflect, directives, knowledge pages, mental-model pages, document mirroring, `hindsight_links` writes (sub-project B); governance (D); the memory/trace/artifact browsers (E); the control-plane UI link path (`bankUrl` keeps the shape phase 2 assumed; the link is exercised only when `HOS_HINDSIGHT_UI_URL` is set); a second Playwright flow; Playwright against Hindsight Cloud.

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it.
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution.
- TDD per task where a unit is testable: write the failing test, run it and watch it fail, implement, run it green, commit. The contract test, the gated server test, and the Playwright flow are the exception: they are written once and run against a live stack.
- Never kill a process you did not start. The operator's own `pnpm dev` (`:3200`/`:4800`) and `pnpm hindsight:dev` must survive every step; the e2e stack uses `:3210`/`:4810`, the walkthrough uses an explicit Hindsight port when `8888` is taken.
- Type-only imports use `import type`. Optional fields are added with a conditional spread, never set to `undefined` (`exactOptionalPropertyTypes` is on). Route and service code is unchanged by this phase; only the boot wiring, config, and the client change.
- Integration tests need Postgres: `pnpm db:up` first. Tests that need Hindsight are skipped unless `HOS_HINDSIGHT_URL` is set in the shell *and* answers `/health`.

---

## Facts verified before writing

Checked on 2026-10-18 against the sibling checkout, a scratch copy of its client, a Hindsight started from that checkout against the compose Postgres, and packages installed in the scratch dir — not from memory.

**The sibling client (`/Users/christopher/repos/hindsight/hindsight-clients/typescript`, checkout `9112130`):**
- `package.json`: `@vectorize-io/hindsight-client` 0.9.2, `main ./dist/index.js`, `module ./dist/index.mjs`, `types ./dist/index.d.ts`, `exports["."] = { types, import, require }` all under `dist/`. Scripts: `build` = `tsup`, `generate` = `npx @hey-api/openapi-ts`, `clean`. devDependencies: `@hey-api/openapi-ts` 0.97.3, `tsup` 8.5.1, jest. No `package-lock.json`; the checkout already has a `node_modules/` with `tsup` and `openapi-ts`.
- `generated/` (`client/`, `core/`, `client.gen.ts`, `sdk.gen.ts`, `types.gen.ts`, `index.ts`) **is tracked in git**; only `dist/` is ignored. The checkout's `dist/` exists but is older (Aug 19) than `src/index.ts` and `generated/sdk.gen.ts` (Sep 10), i.e. stale.
- `npm run build` (tsup, `cjs` + `esm` + dts, `bundle: true`, `define __CLIENT_VERSION__`) takes ~2 s and writes `dist/index.js`, `dist/index.mjs`, `dist/index.d.ts`, `dist/index.d.mts` plus source maps. Loading `dist/index.mjs` and `dist/index.js` works; both export `HindsightClient`, `HindsightError`, `createClient`, `createConfig`, `CLIENT_VERSION` (`"0.9.2"`), and the `sdk` namespace (`sdk.getAgentStats`, `sdk.listDocuments`, `sdk.createOrUpdateBank`, `sdk.getBankConfig`, `sdk.updateBankConfig`, `sdk.listMentalModels`, `sdk.deleteBank` are functions). `dist/index.mjs` has no external imports.
- `npm run generate` reads `../../hindsight-docs/static/openapi.json` (so the client must sit two levels under the checkout root) and runs the `prettier` post-processor; **it fails with `spawnSync prettier ENOENT`** unless `prettier` is on `PATH` (it is not a devDependency). It is not needed: `generated/` is committed. This plan's dev script never runs it.
- Generated client semantics (`generated/client/client.gen.ts`): with `throwOnError` off (the default) every `sdk.<op>({ client, path, query, body, signal })` resolves to `{ data, request, response }` on a 2xx and `{ error, request, response }` otherwise, where `error` is the parsed JSON body (FastAPI's `{ detail }`), the raw text, or the thrown transport error (`fetch` rejections and `AbortError`/`TimeoutError` are caught and returned, `response` then `undefined`). `createConfig({ baseUrl, headers, fetch })` accepts a custom `fetch`; `signal` is a per-call `RequestInit` field. Array query params serialize as `form`/`explode` (`tags=a&tags=b`). `HindsightClient.deleteBank` throws a plain `Error` without the status, which is why the real client does not use the class.
- `openapi.json` (`info.version` 0.9.2): `PUT /v1/default/banks/{bank_id}` (`create_or_update_bank`, body `CreateBankRequest` with `reflect_mission`, 200 `BankProfileResponse`); `GET /…/config` (`get_bank_config`, 200 `BankConfigResponse { bank_id, config, overrides }`, 404 documented); `PATCH /…/config` (`update_bank_config`, body `BankConfigUpdate { updates: {} }`); `GET /…/stats` (`get_agent_stats`, 200 `BankStatsResponse`, 404 documented) with fields `total_nodes`, `total_documents`, `pending_operations`, `failed_operations` required and `total_observations`, `last_memory_write_at`, `last_consolidated_at` optional/nullable; `GET /…/mental-models` (`list_mental_models`, query `limit` 1–1000, `detail` `metadata|content|full`, 200 `MentalModelListResponse { items, total, limit, offset }`); `GET /…/documents` (`list_documents`, query `tags[]`, `tags_match` default `any_strict`, `limit` ≥ 0, 200 `ListDocumentsResponse { items, total, limit, offset }`); `DELETE /v1/default/banks/{bank_id}` (`delete_bank`, 200 `DeleteResponse { success, message }`); `/profile` and `/background` marked `deprecated: true`; `GET /health` 200 (503 when the database is down, per `hindsight_api/api/http.py`).

**A live Hindsight from the checkout** (editable install in `/Users/christopher/repos/hindsight/.venv`, `/version` → `0.9.2`), started on a spare port against the compose `hindsight` database, which it migrated to head on boot (~10 s with cached models):
- PUT with `reflect_mission` → 200; PATCH config with the three `disposition_*` traits → 200; GET config returns `config.reflect_mission` and `config.disposition_skepticism/literalism/empathy` resolved (and `overrides` listing exactly what was set); stats → all zeros with `total_observations: 0`; mental-models `limit=1&detail=metadata` → `{ total: 0 }`; documents `tags=agent:writer&tags_match=all_strict&limit=1` → `{ total: 0 }`; `/profile` → **410**; DELETE → 200; DELETE again → **200** (no 404; the interface's "404 is success" rule stays as a defensive mapping); after the delete, GET config → **404** and GET stats → **404**.
- Timestamps in stats come from Python's `datetime.isoformat()` (`memory_engine.py` line 15036), i.e. `2026-10-18T19:54:38.123456+00:00`. `CompanyMemory.lastMemoryWriteAt` in `packages/shared` is `z.iso.datetime().nullable()`, which in Zod 4 rejects an offset suffix. The real client normalizes every timestamp with `new Date(x).toISOString()`.
- **Hindsight's entry point loads the nearest `.env` above its cwd with `override=true`** (`hindsight_api/config.py`, `load_dotenv_for_entrypoint`: `load_dotenv(find_dotenv(usecwd=True), override=True)`). The sibling checkout root has a `.env` whose `HINDSIGHT_API_DATABASE_URL` names another Postgres. `scripts/hindsight-dev.sh` on main does `cd "$SRC"` before `uv run`, so on this machine it silently runs Hindsight against that other database (verified: the migration log printed `localhost:5432/HINDSIGHT4`, then "Database is at a newer migration revision than this code version knows about … Skipping migrations", and `list_mental_models` answered 500 `column "last_memory_seen_at" does not exist`). Task 5 fixes the script. `uv run --project ../hindsight/hindsight-api-slim --no-sync python -c 'import os; print(os.getcwd())'` from the repo root prints the repo root and uses `/Users/christopher/repos/hindsight/.venv/bin/python3`, so `--project` keeps the cwd.
- Boot initializes the local embeddings model eagerly (`memory_engine.py` `initialize()` → `embeddings.initialize()`); the `local` provider imports `sentence_transformers`, which is the `local-ml` extra (torch). An LLM key is not needed for bank provisioning or stats: boot logs one failed LLM auth probe and continues. Port `8888` on the development machine is held by a different Hindsight (the coding-agent memory instance, `/version` 0.9.2 but a database at a foreign migration revision); the walkthrough therefore uses `HOS_HINDSIGHT_PORT=8889`.
- `hindsight-api-slim` 0.9.2 exists on PyPI, the GitHub repository `vectorize-io/hindsight` is public, and `astral-sh/setup-uv` is at v6 — relevant to the CI decision below.
- The local checkout's `HEAD` (`9112130`) has commits that are not on GitHub. The ref CI pins is the merge-base with `origin/main`, `5be9ad9156b8c02896b9c522671d516aeefc5cd4`, at which `hindsight-clients/typescript` and `hindsight-docs/static/openapi.json` are byte-identical to what was verified above. Check before bumping it: `git -C ../hindsight merge-base --is-ancestor $HINDSIGHT_REF origin/main` (exit 0 means the ref is public).

**Tooling:**
- pnpm 10.16.0 with a `link:` dependency whose target directory is **missing**: `pnpm install --frozen-lockfile` still succeeds (it leaves a dangling symlink; the lockfile records `specifier: link:../../../sib` / `version: link:../../../sib`). Only an import fails. So a fresh clone of hindsight-os installs without the sibling, and the sibling is needed for typecheck, tests, and build.
- `@playwright/test` 1.64.1: `PlaywrightTestConfig.webServer?: TestConfigWebServer | TestConfigWebServer[]`, each `{ command, cwd?, env?, url?, port?, reuseExistingServer?, timeout?, stdout?, stderr?, gracefulShutdown?, name?, wait? }`; `use.baseURL`, `use.trace`, `use.screenshot`; `playwright install --with-deps chromium`.
- `formatCompact(0)` (packages/ui) renders `"0"` and `StatTile` sets `title={value.toLocaleString("en-US")}`; `AnnouncementBanner` with `tone="warning"` has `role="alert"` and an icon button named "Dismiss"; the seeded operator's display name is `"Operator"` (`packages/db/src/seed.ts`).
- Phase 4 selectors the flow relies on: `role="tree"`/`treeitem`/`group` on the org chart, dialog "Hire agent" with labels Name/Title and combobox "Manager", form labels Name/Description and button "Create company" (the slug is derived with `slugify(name)`, as in the form), Settings form label Mission and button "Save changes". The Memory card, the memory scope card, and the `Hindsight · <n>ms` connection text are no longer part of the UI (spec §13): provisioning is asserted through the API (`hindsightBankId`, `mission`) instead.

## Decisions

**The real client calls the generated `sdk` namespace directly, not the `HindsightClient` class.** Spec §7 names the class for bank, config, document, and mental-model calls and the `sdk` namespace for stats. Using the namespace for everything gives one code path: every call returns `{ data | error, response }`, so one `call()` maps HTTP status and transport failures to `HindsightError` uniformly (the class's `deleteBank` throws a plain `Error` and drops the status; `validateResponse` throws the sibling's own `HindsightError`, a different class from ours), `fetch` is injectable through `createConfig` for unit tests, and a per-call `AbortSignal.timeout` gives the short timeouts §7 asks for. The method-to-route mapping is exactly the spec's: `ensureBank` = `createOrUpdateBank` (PUT, with `reflect_mission`) then `updateBankConfig` (PATCH `/config`, the three traits; `reflect_mission` is repeated in the PATCH so a resync never depends on PUT's update semantics for that field), `countMentalModels` = `listMentalModels` `limit 1`/`detail metadata` reading `total`, `countDocuments` = `listDocuments` with `tags` + `tags_match: "all_strict"` + `limit 1` reading `total`, `getBankStats` = `getAgentStats`.

**Responses are validated with Zod inside the client.** The SDK's result types are unions parameterized by `throwOnError`; the fields Hindsight-OS reads are few. Small schemas (`StatsBody`, `ConfigBody`, `TotalBody`) turn a wrong shape into a `HindsightError` that names the field, rather than a `NaN` on the memory card. `zod` becomes a direct dependency of `packages/hindsight-client` (pnpm is strict; it was reachable only through `@hindsight-os/shared`).

**`HOS_HINDSIGHT_MODE` is `real` (default) or `fake`; there is no boot-time auto-selection.** The brief suggested "real when the boot probe succeeds, else the fake". That rule would make `pnpm dev` started before `pnpm hindsight:dev` simulate provisioning for the whole session: companies created in that window would have no bank, and once Hindsight came up the memory cards would keep showing the fake's zeros until a restart, with nothing telling the operator why. Spec §7 says the opposite: when Hindsight is unreachable, company creation fails with `hindsight_unavailable` and the UI explains it. So the real client is always the default; the boot probe only logs a hint (`Start it with: pnpm hindsight:dev`), the banner shows, and the moment Hindsight is up everything works without a restart. `fake` exists for CI's Playwright job and for working offline on pages that do not touch memory, and it logs the phase 2 warning.

**`pnpm dev` builds the sibling client; it never generates it.** `generated/` is committed upstream and `generate` needs `prettier` on `PATH` (verified failure), so regeneration is a sub-project B step (after `hindsight-docs/static/openapi.json` changes), documented in the README. `scripts/hindsight-client.mjs` builds `dist/` when it is missing **or older than `src/`, `generated/`, or `package.json`** (the checkout's `dist/` is stale today), runs `npm install` first only when `node_modules/.bin/tsup` is absent, and fails with the clone command when the checkout is absent. The client directory is derived from `HOS_HINDSIGHT_SOURCE_DIR` (`<its parent>/hindsight-clients/typescript`), and the README states that the `link:` path is fixed at `../hindsight` relative to the repository's parent, so `HOS_HINDSIGHT_SOURCE_DIR` must point into that same checkout.

**`scripts/hindsight-dev.sh` runs from the repo root with `uv run --project`.** Because Hindsight's entry point loads the nearest upward `.env` with override, the only `.env` it may discover is this repository's, which never sets `HINDSIGHT_API_DATABASE_URL` (the script passes it from `HOS_HINDSIGHT_DATABASE_URL`) and may legitimately carry `HINDSIGHT_API_LLM_*` lines, as `.env.example` already suggests.

**`getBankConfig` returns `{ reflectMission, disposition }` read from the resolved `config` object, nullable.** Hindsight resolves bank config hierarchically; a trait that was never set is `null` in `config`. The type says so, the fake answers from its stored values and throws a 404 `HindsightError` for an unknown bank (what the real server does after a delete), and the contract test compares the full object.

**CI runs the Playwright flow with `HOS_HINDSIGHT_MODE=fake`; the real-Hindsight runs are local.** Running Hindsight in CI was investigated: the public repo can be cloned at a pinned ref and `hindsight-api-slim` 0.9.2 is on PyPI, but boot initializes the `local` embeddings and reranker eagerly, which needs the `local-ml` extra (torch and sentence-transformers, multiple GB) or a remote embeddings provider with a secret, and downloads models on every run. That is slow, flaky, and secret-dependent for a job whose purpose is to drive the UI. So the `e2e` job (pushes to `main` only, after `check`) starts Postgres from the pgvector service, builds the sibling client, installs Chromium, and runs `pnpm e2e` with the fake. The flow's assertions are the same in both modes except that the Hindsight-specific ones (banner absent, `Hindsight · <n>ms`, the bank's `reflect_mission` read back from Hindsight) run only in `real` mode. The contract test and the gated server test run locally with `HOS_HINDSIGHT_URL` set and are skipped in CI. Both CI jobs need the sibling client for `pnpm typecheck`/`test`/`build`, so both fetch it with a sparse `git` checkout of `vectorize-io/hindsight` at a pinned SHA into `$GITHUB_WORKSPACE/..` (which is writable; `actions/checkout` cannot write outside the workspace, plain `git` can).

**Ports and isolation for the e2e stack.** Server `:4810`, web `:3210`, `HOS_API_URL=http://localhost:4810` (so the Next rewrite follows), `HOS_NEXT_DIST_DIR=.next-e2e` (a new `distDir` switch in `next.config.ts`, so an e2e `next build` cannot collide with a running `next dev` in the same `apps/web`). The e2e web server is `next build && next start` rather than `next dev`: one compile instead of a per-route compile that would blow navigation timeouts, and the same command locally and in CI. The flow runs against the development database (spec §11: "run against `pnpm dev`") with a unique slug `e2e-<base36 time>` and deletes its company with `deleteBank=true` in a `finally`, so it leaves nothing behind in Postgres or Hindsight.

**The flow is one test with `test.step`s and explicit assertions at every step; selectors come from the phase 4 and phase 5 plans' `en.json` and markup.** The phase 5 plan (`2026-10-18-foundation-phase-5-work-pages.md`) fixes: button and dialog "Create project" with labels Name/Key; button and dialog "Create task" with label Title and a Project select, landing back on the tasks list where the identifier is a link named exactly `LAU-1`; task page tabs "Thread"/"Documents"; the composer textbox "Comment" and button "Comment"; the thread as `<ol aria-label="Thread">` whose activity line for creation reads "created this task"; actors labelled through `useActorLabel` (the operator's `displayName`, "Operator"); the documents panel (`data-testid="documents-panel"`) with button and dialog "New document" (labels Title/Key/Body, button "Create document"), body rendered under `data-testid="markdown"`, "Edit" → textbox "Body" plus "Revision summary" and "Save revision", and "History" → `<ol aria-label="History">` with one `<li><button>` per revision reading `Revision <n>` and `by <author>`. Task 7's first step re-reads `apps/web/src/messages/en.json` as merged and adjusts a name only where the implementation diverged from its plan.

---

## File structure for this phase

```
hindsight-os/
  package.json                                  + e2e, e2e:install scripts
  pnpm-lock.yaml                                + link: entry for @vectorize-io/hindsight-client, zod for the client package
  .env.example                                  + HOS_HINDSIGHT_MODE, port note
  .gitignore                                    + apps/web/.next-e2e/
  README.md                                     + "Hindsight" rewritten: client link, build, modes, contract test, e2e
  .github/workflows/ci.yml                      sibling client fetch in check; new e2e job on main
  scripts/
    hindsight-client.mjs                        clientDir(), distState(), ensureBuilt(); CLI used by pnpm dev and CI
    hindsight-client.test.mjs                   node:test
    hindsight-dev.sh                            run from the repo root with uv run --project
    dev.mjs                                     + "Checking the Hindsight TypeScript client" step
    e2e.mjs                                     loads .env, sets e2e ports and env, migrates, runs playwright
  packages/hindsight-client/
    package.json                                + @vectorize-io/hindsight-client (link:), zod
    src/banks.ts                                + BankConfig, getBankConfig on HindsightBanks
    src/fake.ts                                 + getBankConfig
    src/fake.test.ts                            + getBankConfig cases
    src/real.ts                                 createRealHindsight()
    src/real.unit.test.ts                       mocked fetch
    src/real.test.ts                            live contract test, gated on HOS_HINDSIGHT_URL
    src/index.ts                                + exports
  apps/server/src/
    config.ts, config.test.ts                   + HOS_HINDSIGHT_MODE
    index.ts                                    real client by default; fake on request; boot hint
    app.test.ts                                 + hindsightMode in the Config literal
    test/harness.ts                             + hindsightMode; optional injected HindsightBanks
    routes/hindsight-live.test.ts               gated: create → memory → patch resync → agent memory → delete bank
  apps/web/
    package.json                                + @playwright/test, e2e, e2e:web scripts
    next.config.ts                              + distDir from HOS_NEXT_DIST_DIR
    tsconfig.json                               + .next-e2e type includes
    playwright.config.ts
    e2e/foundation.spec.ts                      the spec §11 flow
```

---

### Task 1: Link the sibling client and make `pnpm dev` build it

**Files:**
- Modify: `packages/hindsight-client/package.json`, `pnpm-lock.yaml` (via `pnpm install`), `scripts/dev.mjs`, `README.md`
- Create: `scripts/hindsight-client.mjs`
- Test: `scripts/hindsight-client.test.mjs`

- [x] **Step 1: Write the failing test `scripts/hindsight-client.test.mjs`**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clientDir, distState, ensureBuilt } from "./hindsight-client.mjs";

function fakeClient({ dist = true, generated = true, builtAt = 2000, sourceAt = 1000, tsup = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hos-hs-client-"));
  writeFileSync(join(dir, "package.json"), '{"name":"@vectorize-io/hindsight-client","version":"0.9.2"}');
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "index.ts"), "export {};");
  if (generated) {
    mkdirSync(join(dir, "generated"));
    writeFileSync(join(dir, "generated", "sdk.gen.ts"), "export {};");
  }
  if (tsup) {
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules", ".bin", "tsup"), "");
  }
  if (dist) {
    mkdirSync(join(dir, "dist"));
    for (const f of ["index.mjs", "index.js", "index.d.ts"]) writeFileSync(join(dir, "dist", f), "");
  }
  // Seconds since the epoch; source and dist get distinct mtimes so staleness is unambiguous.
  for (const f of ["package.json", "src/index.ts", ...(generated ? ["generated/sdk.gen.ts"] : [])]) utimesSync(join(dir, f), sourceAt, sourceAt);
  if (dist) for (const f of ["index.mjs", "index.js", "index.d.ts"]) utimesSync(join(dir, "dist", f), builtAt, builtAt);
  return dir;
}

test("clientDir is <parent of HOS_HINDSIGHT_SOURCE_DIR>/hindsight-clients/typescript", () => {
  assert.equal(clientDir({}, "/repo/hindsight-os"), "/repo/hindsight/hindsight-clients/typescript");
  assert.equal(clientDir({ HOS_HINDSIGHT_SOURCE_DIR: "/src/hs/hindsight-api-slim" }, "/repo/hindsight-os"), "/src/hs/hindsight-clients/typescript");
});

test("distState reports absent, ungenerated, missing, stale, and fresh", () => {
  assert.equal(distState(join(tmpdir(), "definitely-not-a-checkout")), "absent");
  assert.equal(distState(fakeClient({ generated: false })), "ungenerated");
  assert.equal(distState(fakeClient({ dist: false })), "missing");
  assert.equal(distState(fakeClient({ builtAt: 1000, sourceAt: 2000 })), "stale");
  assert.equal(distState(fakeClient({ builtAt: 2000, sourceAt: 1000 })), "fresh");
});

test("ensureBuilt builds when missing or stale, installs first only without tsup, and is a no-op when fresh", () => {
  const log = () => {};
  const calls = [];
  const run = (args, cwd) => {
    calls.push(args.join(" "));
    if (args[0] === "run") {
      mkdirSync(join(cwd, "dist"), { recursive: true });
      for (const f of ["index.mjs", "index.js", "index.d.ts"]) writeFileSync(join(cwd, "dist", f), "");
    }
    return 0;
  };

  assert.deepEqual(ensureBuilt(fakeClient({ builtAt: 2000, sourceAt: 1000 }), { run, log }), { state: "fresh", action: "none" });
  assert.deepEqual(calls, []);

  assert.deepEqual(ensureBuilt(fakeClient({ dist: false }), { run, log }), { state: "missing", action: "built" });
  assert.deepEqual(calls, ["run build"]);

  calls.length = 0;
  assert.deepEqual(ensureBuilt(fakeClient({ builtAt: 1000, sourceAt: 2000, tsup: false }), { run, log }), { state: "stale", action: "built" });
  assert.deepEqual(calls, ["install --no-audit --no-fund", "run build"]);
});

test("ensureBuilt explains an absent checkout and a failed build", () => {
  const log = () => {};
  assert.throws(() => ensureBuilt(join(tmpdir(), "nope"), { run: () => 0, log }), /git clone/);
  assert.throws(() => ensureBuilt(fakeClient({ dist: false }), { run: () => 1, log }), /npm run build failed/);
});
```

- [x] **Step 2: Run it and watch it fail**

Run: `pnpm test:scripts`
Expected: FAIL with `Cannot find module '.../scripts/hindsight-client.mjs'`. The existing env and token-lint tests still pass.

- [x] **Step 3: Create `scripts/hindsight-client.mjs`**

```js
#!/usr/bin/env node
// Keeps the sibling Hindsight TypeScript client built. packages/hindsight-client depends on it through a pnpm
// `link:` (a symlink into ../hindsight/hindsight-clients/typescript, relative to this repository's parent), and
// that package resolves to its dist/, which the checkout does not commit. Its generated/ layer *is* committed
// upstream, so only tsup runs here; regenerating (after hindsight-docs/static/openapi.json changes) is a
// sub-project B step documented in the README.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadDotEnv } from "./env.mjs";

const CLONE_HINT = `packages/hindsight-client/package.json links @vectorize-io/hindsight-client from
../hindsight/hindsight-clients/typescript, relative to this repository's parent directory. Clone the sibling
checkout next to hindsight-os:

  git clone git@github.com:vectorize-io/hindsight.git ../hindsight

HOS_HINDSIGHT_SOURCE_DIR (default ../hindsight/hindsight-api-slim) must point into that same checkout.`;

/** The client directory: <checkout>/hindsight-clients/typescript, where <checkout> is the parent of HOS_HINDSIGHT_SOURCE_DIR. */
export function clientDir(env = process.env, cwd = process.cwd()) {
  const src = resolve(cwd, env.HOS_HINDSIGHT_SOURCE_DIR ?? "../hindsight/hindsight-api-slim");
  return join(dirname(src), "hindsight-clients", "typescript");
}

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const mtime = entry.isDirectory() ? newestMtime(path) : statSync(path).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/**
 * "absent" (no package.json there), "ungenerated" (no generated/sdk.gen.ts), "missing" (no dist/),
 * "stale" (dist/ older than src/, generated/, or package.json), or "fresh".
 */
export function distState(dir) {
  if (!existsSync(join(dir, "package.json"))) return "absent";
  if (!existsSync(join(dir, "generated", "sdk.gen.ts"))) return "ungenerated";
  const entry = join(dir, "dist", "index.mjs");
  if (!existsSync(entry) || !existsSync(join(dir, "dist", "index.d.ts"))) return "missing";
  const built = statSync(entry).mtimeMs;
  const sources = Math.max(newestMtime(join(dir, "src")), newestMtime(join(dir, "generated")), statSync(join(dir, "package.json")).mtimeMs);
  return sources > built ? "stale" : "fresh";
}

function runNpm(args, cwd) {
  const result = spawnSync("npm", args, { cwd, stdio: "inherit" });
  if (result.error) console.error(`could not run npm: ${result.error.message}`);
  return result.status ?? 1;
}

/** Builds dist/ when it is missing or stale. `run(args, cwd)` is npm (injectable for tests) and returns the exit code. */
export function ensureBuilt(dir, { run = runNpm, log = console.log } = {}) {
  const state = distState(dir);
  if (state === "absent") throw new Error(`Hindsight TypeScript client not found at ${dir}.\n\n${CLONE_HINT}`);
  if (state === "ungenerated") {
    throw new Error(`${dir}/generated is missing. Run \`npm run generate\` there (it needs prettier on PATH) and retry.`);
  }
  if (state === "fresh") return { state, action: "none" };
  if (!existsSync(join(dir, "node_modules", ".bin", "tsup"))) {
    log(`▸ Installing the Hindsight client's build tools in ${dir}`);
    if (run(["install", "--no-audit", "--no-fund"], dir) !== 0) throw new Error(`npm install failed in ${dir}`);
  }
  log(`▸ Building the Hindsight TypeScript client (${state === "missing" ? "dist/ is missing" : "dist/ is older than its sources"})`);
  if (run(["run", "build"], dir) !== 0) throw new Error(`npm run build failed in ${dir}`);
  return { state, action: "built" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnv();
  try {
    const dir = clientDir();
    const { action } = ensureBuilt(dir);
    if (action === "none") console.log(`Hindsight TypeScript client is built: ${dir}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
```

- [x] **Step 4: Run the script tests green**

Run: `pnpm test:scripts`
Expected: all pass, including the four new tests (`# pass` count rises by 4).

- [x] **Step 5: Add the `link:` dependency and `zod`**

In `packages/hindsight-client/package.json` replace the `dependencies` block:

```json
  "dependencies": {
    "@hindsight-os/shared": "workspace:*",
    "@vectorize-io/hindsight-client": "link:../../../hindsight/hindsight-clients/typescript",
    "zod": "^4.6.7"
  },
```

Run: `pnpm install`
Expected: `pnpm-lock.yaml` gains, under `importers.packages/hindsight-client.dependencies`, `'@vectorize-io/hindsight-client': { specifier: link:../../../hindsight/hindsight-clients/typescript, version: link:../../../hindsight/hindsight-clients/typescript }` and a `zod` entry; `ls -l packages/hindsight-client/node_modules/@vectorize-io/` shows `hindsight-client -> ../../../../../hindsight/hindsight-clients/typescript`.

- [x] **Step 6: Build the sibling client once and check it resolves**

Run: `node scripts/hindsight-client.mjs`
Expected (first run on this machine; the checkout's `dist/` is older than its sources): `▸ Building the Hindsight TypeScript client (dist/ is older than its sources)` followed by tsup's `ESM ⚡️ Build success`, `CJS ⚡️ Build success`, `DTS ⚡️ Build success`. Run it again: `Hindsight TypeScript client is built: /Users/christopher/repos/hindsight/hindsight-clients/typescript`.

Run: `node -e 'import("@vectorize-io/hindsight-client").then(m => console.log(m.CLIENT_VERSION, typeof m.sdk.getAgentStats))' --input-type=module` from `packages/hindsight-client`
Expected: `0.9.2 function`.

- [x] **Step 7: Wire it into `pnpm dev`**

In `scripts/dev.mjs`, after the `▸ Checking Hindsight` block and before `▸ Starting server`, add:

```js
console.log("▸ Checking the Hindsight TypeScript client");
try {
  sh("node scripts/hindsight-client.mjs");
} catch {
  // The script already printed why (missing checkout, failed build); the server cannot start without the client.
  process.exit(1);
}
```

- [x] **Step 8: README**

Replace the "Hindsight runs separately from the sibling checkout" paragraph in `README.md` with:

````markdown
## Hindsight

The server talks to Hindsight through `packages/hindsight-client`, a thin wrapper over the TypeScript client in the
sibling checkout (`@vectorize-io/hindsight-client`, linked with pnpm `link:` from `../hindsight/hindsight-clients/typescript`
relative to this repository's parent). The link is a symlink, so the client always matches the checkout. The checkout
commits the client's `generated/` layer but not its `dist/`; `pnpm dev` (and `node scripts/hindsight-client.mjs`)
builds `dist/` with tsup whenever it is missing or older than the client's sources. Regenerating the client after an
OpenAPI change in Hindsight is `npm run generate` inside that directory (it needs `prettier` on `PATH`); that is a
sub-project B step.

Clone the checkout next to this repository if you have not:

```bash
git clone git@github.com:vectorize-io/hindsight.git ../hindsight
```

Run Hindsight from it against the compose Postgres:

```bash
pnpm hindsight:dev          # uv run --project $HOS_HINDSIGHT_SOURCE_DIR hindsight-api --port $HOS_HINDSIGHT_PORT
```

`HOS_HINDSIGHT_SOURCE_DIR` defaults to `../hindsight/hindsight-api-slim` relative to the repo root and must point into
the same checkout the client is linked from. If something else already listens on `8888` (another Hindsight, for
example), set `HOS_HINDSIGHT_PORT=8889` and `HOS_HINDSIGHT_URL=http://localhost:8889` in `.env`. The script runs from
this repository's root on purpose: Hindsight's entry point loads the nearest `.env` above its working directory and
lets it override the environment, so running inside the checkout would pick up the checkout's own `.env`.

`HOS_HINDSIGHT_MODE` selects the client: `real` (default) provisions banks in Hindsight and answers
`502 hindsight_unavailable` while it is unreachable; `fake` simulates provisioning in memory (used by the CI
end-to-end job, handy for UI work with no Hindsight running).
````

(The `## Database` and `## Checks` sections stay. The "worktree" note about `HOS_HINDSIGHT_SOURCE_DIR` stays below the new section.)

- [x] **Step 9: Verify and commit**

Run: `pnpm typecheck && pnpm lint && pnpm test:scripts`
Expected: all green (nothing imports the linked package yet).

```bash
git add packages/hindsight-client/package.json pnpm-lock.yaml scripts/hindsight-client.mjs scripts/hindsight-client.test.mjs scripts/dev.mjs README.md
git commit -m "feat(hindsight-client): link the sibling Hindsight TypeScript client and build it from pnpm dev"
```

---

### Task 2: `getBankConfig` on the interface and the fake

**Files:**
- Modify: `packages/hindsight-client/src/banks.ts`, `packages/hindsight-client/src/fake.ts`, `packages/hindsight-client/src/index.ts`
- Test: `packages/hindsight-client/src/fake.test.ts`

- [x] **Step 1: Add the failing test to `fake.test.ts`**

Append inside the `describe("createFakeHindsight", ...)` block:

```ts
  it("getBankConfig reads back what ensureBank wrote and 404s for an unknown bank", async () => {
    const hs = createFakeHindsight();
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: "Ship videos", disposition });
    const err = await hs.getBankConfig("hos-nope").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "getBankConfig", bankId: "hos-nope", status: 404 });
    expect(hs.calls.at(-1)).toEqual({ operation: "getBankConfig", bankId: "hos-nope" });
  });
```

Run: `pnpm --filter @hindsight-os/hindsight-client test`
Expected: FAIL, `hs.getBankConfig is not a function`.

- [x] **Step 2: Extend `banks.ts`**

Add after `BankStats`:

```ts
/**
 * `GET /v1/default/banks/{bankId}/config`, the fields Hindsight-OS writes, read from the resolved `config`
 * object. A trait that was never set resolves to null.
 */
export interface BankConfig {
  reflectMission: string | null;
  disposition: { skepticism: number | null; literalism: number | null; empathy: number | null };
}
```

Add to the `HindsightBanks` interface, after `ensureBank`:

```ts
  /** Reads the mission and traits back; throws HindsightError with status 404 when the bank does not exist. Used by tests to verify a resync. */
  getBankConfig(bankId: string): Promise<BankConfig>;
```

Update the interface's doc comment: replace "The real client over the sibling checkout lands in phase 6; phase 2 ships `createFakeHindsight()`." with "`createRealHindsight()` implements it over the sibling checkout's client; `createFakeHindsight()` is the in-memory stand-in for tests and `HOS_HINDSIGHT_MODE=fake`."

- [x] **Step 3: Implement it in `fake.ts`**

Add after `ensureBank` in the returned object:

```ts
    async getBankConfig(bankId) {
      touch("getBankConfig", bankId);
      const bank = banks.get(bankId);
      if (!bank) {
        throw new HindsightError({ operation: "getBankConfig", bankId, status: 404, message: `Hindsight getBankConfig failed with HTTP 404: bank ${bankId} not found` });
      }
      return { reflectMission: bank.reflectMission, disposition: { ...bank.disposition } };
    },
```

Also import the type: `import type { BankConfig, BankStats, EnsureBankInput, HindsightBanks } from "./banks";` is not needed unless referenced; keep the import line as it is (`FakeHindsight extends HindsightBanks` picks the method up).

- [x] **Step 4: Export the type**

In `index.ts`: `export type { HindsightBanks, EnsureBankInput, BankStats, BankConfig } from "./banks";`

- [x] **Step 5: Run green and commit**

Run: `pnpm --filter @hindsight-os/hindsight-client test && pnpm --filter @hindsight-os/hindsight-client typecheck && pnpm --filter @hindsight-os/server typecheck`
Expected: hindsight-client tests pass (one more than before); both typechecks pass (the server's harness types `hindsight` as `FakeHindsight`, which now has the method).

```bash
git add packages/hindsight-client/src
git commit -m "feat(hindsight-client): add getBankConfig to the HindsightBanks interface and the fake"
```

---

### Task 3: The real client with unit tests over a mocked fetch

**Files:**
- Create: `packages/hindsight-client/src/real.ts`
- Modify: `packages/hindsight-client/src/index.ts`
- Test: `packages/hindsight-client/src/real.unit.test.ts`

- [x] **Step 1: Write the failing test `real.unit.test.ts`**

```ts
import { HindsightError } from "./errors";
import { createRealHindsight, DEFAULT_TIMEOUT_MS } from "./real";

interface Recorded {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}
interface Scripted {
  status: number;
  body?: unknown;
}

/** A fetch that records every request and answers from a script, in order. */
function scriptedFetch(script: Scripted[]) {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(input);
    const text = await request.text();
    calls.push({ method: request.method, url: new URL(request.url), headers: request.headers, body: text ? JSON.parse(text) : undefined });
    const next = script.shift();
    if (!next) throw new Error(`unexpected request ${request.method} ${request.url}`);
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const disposition = { skepticism: 4, literalism: 2, empathy: 5 };
const stats = {
  bank_id: "hos-acme",
  total_nodes: 12,
  total_links: 3,
  total_documents: 2,
  total_observations: 1,
  nodes_by_fact_type: {},
  links_by_link_type: {},
  links_by_fact_type: {},
  links_breakdown: {},
  pending_operations: 0,
  failed_operations: 1,
  operations_by_status: {},
  last_consolidated_at: null,
  last_memory_write_at: "2026-10-18T19:54:38.123456+00:00",
};

describe("createRealHindsight", () => {
  it("ensureBank PUTs the bank with the reflect mission, then PATCHes the config with the traits", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme" } }, { status: 200, body: { bank_id: "hos-acme", config: {}, overrides: {} } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test/", apiKey: "secret", fetch });
    await hs.ensureBank({ bankId: "hos-acme", reflectMission: "Ship videos", disposition });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PUT /v1/default/banks/hos-acme", "PATCH /v1/default/banks/hos-acme/config"]);
    expect(calls[0]?.body).toEqual({ reflect_mission: "Ship videos" });
    expect(calls[1]?.body).toEqual({
      updates: { reflect_mission: "Ship videos", disposition_skepticism: 4, disposition_literalism: 2, disposition_empathy: 5 },
    });
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer secret");
    expect(calls[0]?.headers.get("user-agent")).toBe("hindsight-os");
  });

  it("sends no Authorization header without an API key", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: stats }]);
    await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-acme");
    expect(calls[0]?.headers.has("authorization")).toBe(false);
  });

  it("maps an HTTP failure to HindsightError with the status and FastAPI's detail", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: {} }, { status: 500, body: { detail: "config api disabled" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    const err = await hs.ensureBank({ bankId: "hos-acme", reflectMission: "m", disposition }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "ensureBank", bankId: "hos-acme", status: 500 });
    expect((err as Error).message).toBe("Hindsight ensureBank failed with HTTP 500: config api disabled");
  });

  it("maps a transport failure to HindsightError without a status and surfaces the cause", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    }) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: failing });
    const err = await hs.getBankStats("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect(err).toMatchObject({ operation: "getBankStats", bankId: "hos-acme" });
    expect((err as HindsightError).status).toBeUndefined();
    expect((err as Error).message).toBe("Hindsight getBankStats failed: connect ECONNREFUSED 127.0.0.1:8888");
    expect((err as Error).cause).toBeInstanceOf(TypeError);
  });

  it("times out through the per-call signal", async () => {
    const hanging = ((input: RequestInfo | URL) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = (input as Request).signal;
        signal.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch: hanging, timeoutMs: 20 });
    const err = await hs.countMentalModels("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toBe("Hindsight countMentalModels failed: timed out after 20ms");
    expect(DEFAULT_TIMEOUT_MS).toBe(5000);
  });

  it("deleteBank succeeds on 200 and on 404, and fails otherwise", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { success: true } }, { status: 404, body: { detail: "not found" } }, { status: 503, body: { detail: "db down" } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    await expect(hs.deleteBank("hos-acme")).resolves.toBeUndefined();
    const err = await hs.deleteBank("hos-acme").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "deleteBank", bankId: "hos-acme", status: 503 });
    expect(calls.every((c) => c.method === "DELETE" && c.url.pathname === "/v1/default/banks/hos-acme")).toBe(true);
  });

  it("getBankStats camel-cases the body, normalizes timestamps to UTC ISO, and defaults observations to 0", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: stats }, { status: 200, body: { ...stats, total_observations: undefined, last_memory_write_at: null } }]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.getBankStats("hos-acme")).toEqual({
      totalNodes: 12,
      totalDocuments: 2,
      totalObservations: 1,
      lastMemoryWriteAt: "2026-10-18T19:54:38.123Z",
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 1,
    });
    expect((await hs.getBankStats("hos-acme")).totalObservations).toBe(0);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/stats");
  });

  it("getBankStats maps 404 to a HindsightError with status 404", async () => {
    const { fetch } = scriptedFetch([{ status: 404, body: { detail: "Bank not found" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-nope").catch((e: unknown) => e);
    expect(err).toMatchObject({ operation: "getBankStats", bankId: "hos-nope", status: 404 });
  });

  it("rejects an unexpected body with a HindsightError that names the field", async () => {
    const { fetch } = scriptedFetch([{ status: 200, body: { bank_id: "hos-acme" } }]);
    const err = await createRealHindsight({ baseUrl: "http://hs.test", fetch }).getBankStats("hos-acme").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HindsightError);
    expect((err as Error).message).toMatch(/unexpected body: total_nodes/);
  });

  it("countMentalModels asks for one metadata row and reads total", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [], total: 7, limit: 1, offset: 0 } }]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).countMentalModels("hos-acme")).toBe(7);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/mental-models");
    expect(calls[0]?.url.searchParams.get("limit")).toBe("1");
    expect(calls[0]?.url.searchParams.get("detail")).toBe("metadata");
  });

  it("countDocuments sends every tag with all_strict matching and reads total", async () => {
    const { fetch, calls } = scriptedFetch([{ status: 200, body: { items: [], total: 3, limit: 1, offset: 0 } }]);
    expect(await createRealHindsight({ baseUrl: "http://hs.test", fetch }).countDocuments("hos-acme", ["agent:writer", "team:cmo"])).toBe(3);
    expect(calls[0]?.url.pathname).toBe("/v1/default/banks/hos-acme/documents");
    expect(calls[0]?.url.searchParams.getAll("tags")).toEqual(["agent:writer", "team:cmo"]);
    expect(calls[0]?.url.searchParams.get("tags_match")).toBe("all_strict");
    expect(calls[0]?.url.searchParams.get("limit")).toBe("1");
  });

  it("getBankConfig reads the resolved config and nulls what is unset", async () => {
    const { fetch } = scriptedFetch([
      { status: 200, body: { bank_id: "hos-acme", config: { reflect_mission: "Ship videos", disposition_skepticism: 4, disposition_literalism: 2, disposition_empathy: 5 }, overrides: {} } },
      { status: 200, body: { bank_id: "hos-acme", config: { reflect_mission: null, disposition_skepticism: null }, overrides: {} } },
    ]);
    const hs = createRealHindsight({ baseUrl: "http://hs.test", fetch });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: "Ship videos", disposition });
    expect(await hs.getBankConfig("hos-acme")).toEqual({ reflectMission: null, disposition: { skepticism: null, literalism: null, empathy: null } });
  });
});
```

Run: `pnpm --filter @hindsight-os/hindsight-client test`
Expected: FAIL, `Cannot find module './real'`.

- [x] **Step 2: Create `real.ts`**

```ts
import { createClient, createConfig, sdk, type Client } from "@vectorize-io/hindsight-client";
import { describeError } from "@hindsight-os/shared";
import { z } from "zod";
import type { BankConfig, BankStats, EnsureBankInput, HindsightBanks } from "./banks";
import { HindsightError } from "./errors";

export interface RealHindsightOptions {
  /** Hindsight origin, e.g. http://localhost:8888. A trailing slash is dropped. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer …` when set (HOS_HINDSIGHT_API_KEY). */
  apiKey?: string | undefined;
  /** Per-request deadline. Provisioning and counts are small calls; the default suits a local Hindsight. */
  timeoutMs?: number | undefined;
  /** Injected by unit tests; defaults to the global fetch. */
  fetch?: typeof fetch | undefined;
}

export const DEFAULT_TIMEOUT_MS = 5000;

/**
 * What every generated `sdk.*` call resolves to with `throwOnError` off (the default): `data` on a 2xx, otherwise
 * `error` (the parsed body, its text, or the transport error the client caught) plus `response` when one arrived.
 */
interface SdkResult {
  data?: unknown;
  error?: unknown;
  response?: Response | undefined;
}

// The fields Hindsight-OS reads (spec §7). Everything else in the bodies is ignored.
const StatsBody = z.object({
  total_nodes: z.number().int().nonnegative(),
  total_documents: z.number().int().nonnegative(),
  total_observations: z.number().int().nonnegative().nullish(),
  last_memory_write_at: z.string().nullish(),
  last_consolidated_at: z.string().nullish(),
  pending_operations: z.number().int().nonnegative(),
  failed_operations: z.number().int().nonnegative(),
});
const ConfigBody = z.object({ config: z.record(z.string(), z.unknown()) });
const TotalBody = z.object({ total: z.number().int().nonnegative() });

/**
 * The HindsightBanks implementation over the sibling checkout's generated SDK (spec §7). Every call goes through
 * `call()`, which maps HTTP and transport failures to HindsightError { operation, bankId, status?, cause }.
 */
export function createRealHindsight(options: RealHindsightOptions): HindsightBanks {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers: Record<string, string> = { "User-Agent": "hindsight-os" };
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  const client: Client = createClient(
    createConfig({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }),
  );

  async function call(
    operation: string,
    bankId: string,
    run: (signal: AbortSignal) => Promise<SdkResult>,
    accept: { okOn404?: boolean } = {},
  ): Promise<unknown> {
    let result: SdkResult;
    try {
      result = await run(AbortSignal.timeout(timeoutMs));
    } catch (cause) {
      // The generated client catches fetch failures itself; this covers a serializer throwing or a custom fetch that throws synchronously.
      throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} failed: ${describeError(cause)}`, cause });
    }
    if (result.response?.ok) return result.data;
    if (accept.okOn404 && result.response?.status === 404) return undefined;
    throw toHindsightError(operation, bankId, result, timeoutMs);
  }

  const path = (bankId: string) => ({ bank_id: bankId });

  return {
    async ensureBank({ bankId, reflectMission, disposition }: EnsureBankInput) {
      // PUT is create-or-update, so no existence probe (spec §7); the PATCH repeats the mission so a resync never
      // depends on PUT's update semantics for that field.
      await call("ensureBank", bankId, (signal) =>
        sdk.createOrUpdateBank({ client, signal, path: path(bankId), body: { reflect_mission: reflectMission } }),
      );
      await call("ensureBank", bankId, (signal) =>
        sdk.updateBankConfig({
          client,
          signal,
          path: path(bankId),
          body: {
            updates: {
              reflect_mission: reflectMission,
              disposition_skepticism: disposition.skepticism,
              disposition_literalism: disposition.literalism,
              disposition_empathy: disposition.empathy,
            },
          },
        }),
      );
    },

    async deleteBank(bankId) {
      // Absent is the state we want: Hindsight answers 200 for an unknown bank today; a 404 counts as success too.
      await call("deleteBank", bankId, (signal) => sdk.deleteBank({ client, signal, path: path(bankId) }), { okOn404: true });
    },

    async getBankConfig(bankId): Promise<BankConfig> {
      const body = parse("getBankConfig", bankId, ConfigBody, await call("getBankConfig", bankId, (signal) => sdk.getBankConfig({ client, signal, path: path(bankId) })));
      const c = body.config;
      return {
        reflectMission: stringOrNull(c.reflect_mission),
        disposition: {
          skepticism: traitOrNull(c.disposition_skepticism),
          literalism: traitOrNull(c.disposition_literalism),
          empathy: traitOrNull(c.disposition_empathy),
        },
      };
    },

    async getBankStats(bankId): Promise<BankStats> {
      const s = parse("getBankStats", bankId, StatsBody, await call("getBankStats", bankId, (signal) => sdk.getAgentStats({ client, signal, path: path(bankId) })));
      return {
        totalNodes: s.total_nodes,
        totalDocuments: s.total_documents,
        totalObservations: s.total_observations ?? 0,
        lastMemoryWriteAt: isoOrNull(s.last_memory_write_at),
        lastConsolidatedAt: isoOrNull(s.last_consolidated_at),
        pendingOperations: s.pending_operations,
        failedOperations: s.failed_operations,
      };
    },

    async countMentalModels(bankId) {
      const body = await call("countMentalModels", bankId, (signal) =>
        sdk.listMentalModels({ client, signal, path: path(bankId), query: { limit: 1, detail: "metadata" } }),
      );
      return parse("countMentalModels", bankId, TotalBody, body).total;
    },

    async countDocuments(bankId, tags) {
      const body = await call("countDocuments", bankId, (signal) =>
        sdk.listDocuments({ client, signal, path: path(bankId), query: { tags: [...tags], tags_match: "all_strict", limit: 1 } }),
      );
      return parse("countDocuments", bankId, TotalBody, body).total;
    },
  };
}

function toHindsightError(operation: string, bankId: string, result: SdkResult, timeoutMs: number): HindsightError {
  const status = result.response?.status;
  const reason = describeFailure(result.error, timeoutMs);
  const message =
    status === undefined
      ? `Hindsight ${operation} failed: ${reason || "no response"}`
      : `Hindsight ${operation} failed with HTTP ${status}${reason ? `: ${reason}` : ""}`;
  return new HindsightError({ operation, bankId, message, cause: result.error, ...(status === undefined ? {} : { status }) });
}

/** FastAPI error bodies are `{ detail }`; transport failures are Errors (TimeoutError from the per-call signal); anything else is shown as JSON. */
function describeFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof DOMException && error.name === "TimeoutError") return `timed out after ${timeoutMs}ms`;
  if (error instanceof Error) return describeError(error);
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail: unknown }).detail;
    return typeof detail === "string" ? detail : JSON.stringify(detail);
  }
  if (error === undefined || error === null) return "";
  return JSON.stringify(error);
}

function parse<T>(operation: string, bankId: string, schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} returned an unexpected body: ${issues}` });
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const traitOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);

/** Hindsight emits Python `isoformat()` strings (`+00:00`); the shared schemas want `Z`. */
function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
```

- [x] **Step 3: Export it**

In `index.ts` add:

```ts
export { createRealHindsight, DEFAULT_TIMEOUT_MS } from "./real";
export type { RealHindsightOptions } from "./real";
```

- [x] **Step 4: Run green**

Run: `pnpm --filter @hindsight-os/hindsight-client test && pnpm --filter @hindsight-os/hindsight-client typecheck && pnpm lint`
Expected: the 12 unit tests pass along with the existing fake and health tests; typecheck and lint are clean. If typecheck complains that an `sdk.*` result is not assignable to `SdkResult`, the fix is in the `run` callback's declared type only (widen `SdkResult.response` to `Response | undefined`, which it already is), never a cast on the SDK call.

- [x] **Step 5: Commit**

```bash
git add packages/hindsight-client/src
git commit -m "feat(hindsight-client): real client over the sibling checkout's generated SDK"
```

---

### Task 4: Contract test against a live Hindsight

**Files:**
- Create: `packages/hindsight-client/src/real.test.ts`

- [x] **Step 1: Write the test**

```ts
import { HindsightError } from "./errors";
import { health } from "./health";
import { createRealHindsight } from "./real";

// Spec §11: one contract test hits a live Hindsight when HOS_HINDSIGHT_URL is set, and is skipped otherwise.
const url = process.env.HOS_HINDSIGHT_URL;
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("real.test.ts: HOS_HINDSIGHT_URL is not set; the live contract test is skipped");
else if (probe && !probe.ok) console.log(`real.test.ts: Hindsight at ${url} is not reachable (${probe.error}); the live contract test is skipped`);

describe.skipIf(!url || !probe?.ok)(`createRealHindsight against ${url} (contract)`, () => {
  const bankId = `hos-contract-${Date.now().toString(36)}-${process.pid}`;
  const hs = createRealHindsight({ baseUrl: url ?? "", apiKey: process.env.HOS_HINDSIGHT_API_KEY });
  const disposition = { skepticism: 4, literalism: 2, empathy: 5 };
  const zeros = { totalNodes: 0, totalDocuments: 0, totalObservations: 0, lastMemoryWriteAt: null, lastConsolidatedAt: null, pendingOperations: 0, failedOperations: 0 };

  afterAll(async () => {
    await hs.deleteBank(bankId);
  });

  it("provisions, reads back, counts, resyncs, and deletes idempotently", async () => {
    await hs.ensureBank({ bankId, reflectMission: "Ship one great video a week", disposition });
    expect(await hs.getBankConfig(bankId)).toEqual({ reflectMission: "Ship one great video a week", disposition });
    expect(await hs.getBankStats(bankId)).toEqual(zeros);
    expect(await hs.countMentalModels(bankId)).toBe(0);
    expect(await hs.countDocuments(bankId, ["agent:writer"])).toBe(0);

    await hs.ensureBank({ bankId, reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } });
    expect(await hs.getBankConfig(bankId)).toEqual({ reflectMission: "Ship two great videos a week", disposition: { ...disposition, empathy: 1 } });

    await hs.deleteBank(bankId);
    await expect(hs.deleteBank(bankId)).resolves.toBeUndefined();
    const gone = await hs.getBankConfig(bankId).catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(HindsightError);
    expect((gone as HindsightError).status).toBe(404);
  });
});
```

- [x] **Step 2: Confirm it is skipped without the variable**

Run: `pnpm --filter @hindsight-os/hindsight-client test`
Expected: the console shows `real.test.ts: HOS_HINDSIGHT_URL is not set; the live contract test is skipped` and the summary counts the test as skipped (`1 skipped`).

- [x] **Step 3: Point this repository at its own Hindsight on 8889 (before any real-mode run)**

The repository has no `.env` today. With `HOS_HINDSIGHT_MODE=real` as the default and `http://localhost:8888` as the default URL, a real-mode server, test, or e2e run would reach **another** Hindsight that happens to listen on 8888 on this machine (the coding-agent memory instance) and provision `hos-*` banks there. So:

```bash
cp .env.example .env
sed -i '' 's#^HOS_HINDSIGHT_URL=.*#HOS_HINDSIGHT_URL=http://localhost:8889#; s#^HOS_HINDSIGHT_PORT=.*#HOS_HINDSIGHT_PORT=8889#' .env
grep -n "HOS_HINDSIGHT_URL\|HOS_HINDSIGHT_PORT" .env
```
Expected: `HOS_HINDSIGHT_URL=http://localhost:8889` and `HOS_HINDSIGHT_PORT=8889`.

**No real-mode server, contract test, server test, visual check, e2e run, or walkthrough happens before this step, and port 8888 is never used by this plan.** `pnpm dev`, `pnpm e2e`, and `pnpm hindsight:dev` read `.env`; vitest does not, so every test command below sets `HOS_HINDSIGHT_URL=http://localhost:8889` explicitly in the shell.

- [x] **Step 4: Run it against a live Hindsight**

Start Hindsight from the checkout on 8889 (Task 5 fixes the script; until then start it by hand from the repo root so the checkout's `.env` is not loaded):

```bash
HINDSIGHT_API_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight uv run --project ../hindsight/hindsight-api-slim --no-sync hindsight-api --port 8889
```

In another shell:

Run: `HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/hindsight-client test -- real.test.ts`
Expected: `✓ createRealHindsight against http://localhost:8889 (contract) > provisions, reads back, counts, resyncs, and deletes idempotently`, 1 passed. `curl -s -o /dev/null -w '%{http_code}' http://localhost:8889/v1/default/banks/<the bank id from the run>/config` afterwards prints `404` (the cleanup ran). If the first `ensureBank` fails with HTTP 500 mentioning `last_memory_seen_at`, Hindsight is running against a database it did not migrate: check the `Database URL` line in its boot log and start it as above. Leave this Hindsight running for Task 5; stop it only if you started it.

- [x] **Step 5: Commit**

```bash
git add packages/hindsight-client/src/real.test.ts
git commit -m "test(hindsight-client): contract test against a live Hindsight, gated on HOS_HINDSIGHT_URL"
```

---

### Task 5: Server selection, gated server test, `hindsight-dev.sh`, env, README

**Files:**
- Modify: `apps/server/src/config.ts`, `apps/server/src/config.test.ts`, `apps/server/src/index.ts`, `apps/server/src/app.test.ts`, `apps/server/src/test/harness.ts`, `scripts/hindsight-dev.sh`, `.env.example`, `README.md`
- Create: `apps/server/src/routes/hindsight-live.test.ts`

- [x] **Step 1: Failing config test**

Append to `apps/server/src/config.test.ts` inside `describe("loadConfig")`:

```ts
  it("defaults HOS_HINDSIGHT_MODE to real and accepts fake", () => {
    expect(loadConfig(valid).hindsightMode).toBe("real");
    expect(loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "fake" }).hindsightMode).toBe("fake");
    expect(() => loadConfig({ ...valid, HOS_HINDSIGHT_MODE: "auto" })).toThrow(/HOS_HINDSIGHT_MODE/);
  });
```

Run: `pnpm --filter @hindsight-os/server test config.test.ts`
Expected: FAIL, `expected undefined to be 'real'`.

- [x] **Step 2: `config.ts`**

Add to `EnvSchema`: `HOS_HINDSIGHT_MODE: z.enum(["real", "fake"]).default("real"),`. Add to `Config`: `hindsightMode: "real" | "fake";`. Add to the returned object: `hindsightMode: e.HOS_HINDSIGHT_MODE,`.

Add `hindsightMode: "fake",` to the two `Config` literals that exist outside `config.ts`: `apps/server/src/app.test.ts` (line 18 area) and `apps/server/src/test/harness.ts` (the `config` object in `createTestContext`).

Run: `pnpm --filter @hindsight-os/server test config.test.ts && pnpm --filter @hindsight-os/server typecheck`
Expected: green.

- [x] **Step 3: `index.ts` selection**

Replace the import and the two lines that build `hindsight`:

```ts
import { createFakeHindsight, createRealHindsight, health as hindsightHealth } from "@hindsight-os/hindsight-client";
```

```ts
  // Spec §7: provisioning is real unless asked otherwise. While Hindsight is down the real client answers 502
  // hindsight_unavailable and the shell shows the banner; nothing is simulated behind the operator's back.
  const hindsight =
    config.hindsightMode === "fake"
      ? createFakeHindsight()
      : createRealHindsight({ baseUrl: config.hindsightUrl, apiKey: config.hindsightApiKey });
  if (config.hindsightMode === "fake") {
    log.warn("HOS_HINDSIGHT_MODE=fake: bank provisioning and memory stats are simulated in memory; no banks are created in Hindsight");
  } else {
    void hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }).then((probe) => {
      if (probe.ok) log.info(`Hindsight reachable at ${config.hindsightUrl}`, { latencyMs: probe.latencyMs });
      else log.warn(`Hindsight unreachable at ${config.hindsightUrl} (${probe.error}); company creation and memory stats answer 502 until it is up. Start it with: pnpm hindsight:dev`);
    });
  }
```

Remove the phase 2 comment line `// Phase 6 replaces this with the real client over the sibling Hindsight checkout.`

- [x] **Step 4: Harness accepts an injected client**

In `apps/server/src/test/harness.ts` change the signature and the `hindsight` wiring:

```ts
import type { HindsightBanks } from "@hindsight-os/hindsight-client";
// ...
export interface TestContextOptions {
  /** Replaces the fake for the app under test (the gated live test passes the real client). `ctx.hindsight` stays the unused fake. */
  hindsight?: HindsightBanks;
}

export async function createTestContext(configOverrides: Partial<Config> = {}, options: TestContextOptions = {}): Promise<TestContext> {
  // ... unchanged until:
  const hindsight = createFakeHindsight();
  // ...
  const app = createApp({
    config,
    deps: {
      log: silentLog,
      db: t.db,
      hindsight: options.hindsight ?? hindsight,
      // ...
```

- [x] **Step 5: The gated server test `apps/server/src/routes/hindsight-live.test.ts`**

```ts
import { createRealHindsight, health } from "@hindsight-os/hindsight-client";
import { createTestContext, type TestContext } from "../test/harness";

// Spec §11: verifies the memory routes and the provisioning calls over a live Hindsight; skipped unless HOS_HINDSIGHT_URL is set and answers.
const url = process.env.HOS_HINDSIGHT_URL ?? "";
const probe = url ? await health(url, { timeoutMs: 2000 }) : null;
if (!url) console.log("hindsight-live.test.ts: HOS_HINDSIGHT_URL is not set; the live server test is skipped");
else if (probe && !probe.ok) console.log(`hindsight-live.test.ts: Hindsight at ${url} is not reachable (${probe.error}); skipped`);

describe.skipIf(!url || !probe?.ok)(`companies and agents over a live Hindsight at ${url}`, () => {
  const slug = `live-${Date.now().toString(36)}`;
  const bankId = `hos-${slug}`;
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ hindsightUrl: url }, { hindsight: createRealHindsight({ baseUrl: url, apiKey: process.env.HOS_HINDSIGHT_API_KEY }) });
  });
  afterAll(async () => {
    await fetch(`${url}/v1/default/banks/${bankId}`, { method: "DELETE" }).catch(() => undefined);
    await ctx.close();
  });

  const config = async () => (await fetch(`${url}/v1/default/banks/${bankId}/config`)).json() as Promise<{ config: Record<string, unknown> }>;

  it("provisions the bank on create, serves live memory stats, resyncs on patch, and deletes the bank on request", async () => {
    const created = await ctx.request("POST", "/api/v1/companies", { name: "Live", slug, mission: "Ship one great video a week" });
    expect(created.status).toBe(201);
    const company = await created.json();
    expect(company.hindsightBankId).toBe(bankId);
    expect((await config()).config.reflect_mission).toBe("Ship one great video a week");

    const memory = await ctx.request("GET", `/api/v1/companies/${company.id}/memory`);
    expect(memory.status).toBe(200);
    expect(await memory.json()).toEqual({
      bankId,
      memories: 0,
      documents: 0,
      observations: 0,
      mentalModels: 0,
      lastMemoryWriteAt: null,
      lastConsolidatedAt: null,
      pendingOperations: 0,
      failedOperations: 0,
    });

    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}`, {
      mission: "Ship two",
      settings: { disposition: { skepticism: 5, literalism: 1, empathy: 2 } },
    });
    expect(patched.status).toBe(200);
    const after = (await config()).config;
    expect(after.reflect_mission).toBe("Ship two");
    expect([after.disposition_skepticism, after.disposition_literalism, after.disposition_empathy]).toEqual([5, 1, 2]);

    const hired = await ctx.request("POST", `/api/v1/companies/${company.id}/agents`, { name: "Wren Ito", title: "Staff writer" });
    expect(hired.status).toBe(201);
    const agent = await hired.json();
    const scope = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/memory`);
    expect(scope.status).toBe(200);
    expect(await scope.json()).toEqual({ bankId, scope: { readTags: ["agent:wren-ito", "company"], writeTargets: ["agent:wren-ito", "company"], defaultWriteTag: "agent:wren-ito" }, documents: 0 });

    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}?deleteBank=true`)).status).toBe(204);
    expect((await fetch(`${url}/v1/default/banks/${bankId}/config`)).status).toBe(404);
  });
});
```

If phase 2's `deriveAgentScope` orders tags differently from `["agent:wren-ito", "company"]`, match its order (see `apps/server/src/routes/org-chart.test.ts` for the shape it asserts) rather than changing the service.

Run: `pnpm --filter @hindsight-os/server test`
Expected: all server tests pass; the live file is reported skipped with its console line.

Run (with Hindsight on 8889 from Task 4 still up): `HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/server test hindsight-live`
Expected: 1 passed.

- [x] **Step 6: Rewrite `scripts/hindsight-dev.sh`**

```bash
#!/usr/bin/env bash
# Runs the Hindsight API from the sibling source checkout against the compose Postgres.
set -euo pipefail

# Stay in this repository's root. Hindsight's entry point loads the nearest .env above its working directory and lets
# it override the environment (hindsight_api/config.py, load_dotenv_for_entrypoint), so running inside the checkout
# would pick up the checkout's own .env, which may name another database. Here the only .env it can find is ours.
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

SRC="${HOS_HINDSIGHT_SOURCE_DIR:-../hindsight/hindsight-api-slim}"
DB="${HOS_HINDSIGHT_DATABASE_URL:-postgresql://hos:hos@localhost:${HOS_PG_PORT:-5440}/hindsight}"
PORT="${HOS_HINDSIGHT_PORT:-8888}"

if [ ! -f "$SRC/pyproject.toml" ]; then
  echo "Hindsight source not found at $SRC. Clone it next to this repository (git clone git@github.com:vectorize-io/hindsight.git ../hindsight) or set HOS_HINDSIGHT_SOURCE_DIR in .env." >&2
  exit 1
fi
if ! command -v uv >/dev/null; then
  echo "uv is required: https://docs.astral.sh/uv/getting-started/installation/" >&2
  exit 1
fi

# When the checkout already has a synced environment (the workspace .venv at its root, or a project-local one), run
# in it as is: another Hindsight on this machine may be running from that very .venv, and `uv run` would otherwise
# re-sync it on every start.
SYNC_FLAG=""
if [ -d "$SRC/../.venv" ] || [ -d "$SRC/.venv" ]; then
  SYNC_FLAG="--no-sync"
fi

echo "Starting Hindsight from $SRC on port $PORT against $DB"
# shellcheck disable=SC2086  # SYNC_FLAG is empty or a single flag
exec env HINDSIGHT_API_DATABASE_URL="$DB" HINDSIGHT_API_PORT="$PORT" uv run --project "$SRC" $SYNC_FLAG hindsight-api --port "$PORT"
```

Stop the hand-started Hindsight from Task 4 Step 4 (Ctrl-C in its terminal; it is yours), then:

Run: `pnpm hindsight:dev` (reads `.env` from Task 4 Step 3: `HOS_HINDSIGHT_PORT=8889`)
Expected: the boot log's `Database URL:` line names `localhost:5440/hindsight`, migrations run (or report "already at head"), then `Uvicorn running on http://0.0.0.0:8889`. Stop it with Ctrl-C when done, or leave it for Task 8.

- [x] **Step 7: `.env.example`**

Replace the Hindsight block:

```
# Hindsight API (run it with `pnpm hindsight:dev`). If 8888 is taken, use 8889 here and in HOS_HINDSIGHT_PORT.
HOS_HINDSIGHT_URL=http://localhost:8888
# Port `pnpm hindsight:dev` binds Hindsight to; keep it consistent with HOS_HINDSIGHT_URL
HOS_HINDSIGHT_PORT=8888
# real (default): provision banks in Hindsight; fake: simulate in memory (CI e2e, offline UI work)
HOS_HINDSIGHT_MODE=real
```

(Keep the API key, UI URL, source dir, database URL, and LLM lines that follow.)

- [x] **Step 8: README**

Under the `## Checks` section add:

````markdown
Two tests need a live Hindsight and are skipped otherwise: the client contract test and the server's live route test.
Run them with the URL in the shell (the `.env` value is not read by vitest):

```bash
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/hindsight-client test
HOS_HINDSIGHT_URL=http://localhost:8889 pnpm --filter @hindsight-os/server test hindsight-live
```
````

- [x] **Step 9: Full server check and commit**

Run: `pnpm --filter @hindsight-os/server test && pnpm typecheck && pnpm lint && pnpm test:scripts`
Expected: green; the companies route tests still pass against the fake (the harness default is unchanged).

```bash
git add apps/server/src scripts/hindsight-dev.sh .env.example README.md
git commit -m "feat(server): provision banks through the real Hindsight client; HOS_HINDSIGHT_MODE; run Hindsight from the repo root"
```

---

### Task 6: Web copy audit and e2e isolation hooks

**Files:**
- Modify: `apps/web/next.config.ts`, `apps/web/tsconfig.json`, `.gitignore`
- Verify only: `apps/web/src/messages/en.json`, the settings Memory card, the agent memory scope card, the banner

- [x] **Step 1: Audit the copy for anything that calls provisioning simulated**

Run: `grep -rn -i "simulat\|fake\|phase 6\|until the real" apps/web/src packages/ui/src --include='*.ts' --include='*.tsx' --include='*.json' | grep -v "\.test\.\|/test/"`
Expected: no matches in user-facing strings. Phase 4's catalog describes the Memory card as "Live stats for the company bank." and the connection row from `/api/v1/health`; nothing says simulated. If a match appears in `en.json`, reword it to the live meaning in this task and note it in the commit.

Run: `grep -n "memory-card\|ConnectionStatus\|useCompanyMemory" apps/web/src/components/settings/memory-card.tsx && grep -n "refetchInterval" apps/web/src/lib/api/health.ts`
Expected: the card renders `ConnectionStatus` (from `/api/v1/health`, 30 s poll) and `useCompanyMemory` (from `GET .../memory`); nothing to change.

- [x] **Step 2: `distDir` switch for the e2e build**

In `apps/web/next.config.ts` add `distDir` to the config object:

```ts
const nextConfig: NextConfig = {
  transpilePackages: ["@hindsight-os/ui", "@hindsight-os/shared"],
  // The e2e stack builds into .next-e2e so it never collides with a running `next dev` in this directory.
  distDir: process.env.HOS_NEXT_DIST_DIR ?? ".next",
  // ... the phase 4 rewrites() stay as they are
};
```

In `apps/web/tsconfig.json` extend `include` with `".next-e2e/types/**/*.ts"` and `".next-e2e/dev/types/**/*.ts"` (Next adds them itself on first use otherwise, leaving a stray diff).

Append to `.gitignore`: `apps/web/.next-e2e/`.

In `eslint.config.mjs` add `"**/.next-e2e/"` to the `ignores` array (next to `"**/.next/"`), so `pnpm lint` never lints the e2e build output.

- [x] **Step 3: Visual check against the real client**

With `pnpm hindsight:dev` (Task 5, on 8889) running, start a private stack on the alternate ports so the operator's own `pnpm dev` on 3200/4800 is untouched: `HOS_SERVER_PORT=4810 HOS_WEB_PORT=3210 HOS_API_URL=http://localhost:4810 pnpm dev`. At `http://localhost:3210`: create a company at `/companies/new`, open its Settings. Expected: the Memory card shows the bank id `hos-<slug>`, `Hindsight · <n>ms`, four zero tiles, `0 pending · 0 failed`, `Never` twice; no banner. `curl -s $HOS_HINDSIGHT_URL/v1/default/banks/hos-<slug>/config | python3 -c 'import json,sys; print(json.load(sys.stdin)["config"]["reflect_mission"])'` prints the mission you typed. Stop Hindsight (Ctrl-C in its terminal, only if you started it): within 30 s the banner reads `Hindsight unreachable` with the ECONNREFUSED reason and the Memory card shows `Hindsight unreachable` / `Stats return when Hindsight is back.`; creating another company shows the toast with `The company was not created.`; start Hindsight again and the banner clears on the next poll with no server restart. Delete the test company from Settings with the bank checkbox ticked; the config URL then answers 404. Stop the private `pnpm dev` you started with Ctrl-C; never kill a process this step did not start.

- [x] **Step 4: Check and commit**

Run: `pnpm --filter @hindsight-os/web typecheck && pnpm --filter @hindsight-os/web test && pnpm lint:tokens`
Expected: green.

```bash
git add apps/web/next.config.ts apps/web/tsconfig.json .gitignore
git commit -m "chore(web): distDir switch for the e2e build"
```

---

### Task 7: Playwright: setup, the foundation flow, `pnpm e2e`

**Files:**
- Modify: `apps/web/package.json`, `package.json`, `README.md`
- Create: `apps/web/playwright.config.ts`, `apps/web/e2e/foundation.spec.ts`, `scripts/e2e.mjs`

- [x] **Step 1: Read the phase 5 copy before writing selectors**

Run: `cat apps/web/src/messages/en.json | python3 -c 'import json,sys; d=json.load(sys.stdin); [print(k, json.dumps(d[k])[:400]) for k in ("projects","tasks","thread","documents") if k in d]'` and open the phase 5 components for the project dialog, task dialog, task page tabs, comment composer, and documents panel.

The flow below uses these selectors, taken from the phase 5 plan's `en.json` and components. Replace a name only where the merged implementation differs, and keep this table in sync:

| Step | Selector (phase 5 plan) |
|---|---|
| Projects page | button and dialog `Create project` (`projects.create`, `projects.newDialog.heading`); labels `Name`, `Key`; the new project appears as a link named exactly by its name (`getByRole("link", { name: "Launch", exact: true })`; the key cell is a separate link named `LAU`) |
| Tasks page | button and dialog `Create task`; label `Title`; the Project select is a Radix `Select`: `getByRole("combobox", { name: "Project" })`, then `getByRole("option", { name: "LAU", exact: true })` (the merged `SelectItem` renders the project key as `ItemText` and the name as a description outside it; Radix labels the option by its `ItemText`, so `/Launch/` does not match); after submit the dialog closes and the list shows a link named exactly `LAU-1` (`getByRole("link", { name: "LAU-1", exact: true })`; the title cell is a separate link) |
| Task page | tabs `Thread` and `Documents` (`task.tabThread`, `task.tabDocuments`); textbox `Comment` (`task.composerLabel`); button `Comment` (`task.comment`); the thread is `getByRole("list", { name: "Thread" })` with one `listitem` per comment or activity; creation activity reads `created this task`; the comment author is the operator's display name, `Operator` |
| Documents tab | button and dialog `New document` (for the first document the button is in the empty state, outside the panel: `page.getByRole("button", { name: "New document" })`; `getByTestId("documents-panel")` renders once a document exists); labels `Title`, `Key`, `Body`; button `Create document`; the document view is the panel's `<article>` (`panel.getByRole("article")`): `getByRole("heading", { name: <title>, level: 3 })` (the markdown body's `#` heading renders as an h2 with the same text, so the level disambiguates); the rendered body as text inside it (the merged `Markdown` component has no `data-testid`, so the flow asserts the paragraph text, e.g. `getByText("Draft one.", { exact: true })`); button `Edit` → textbox `Body`, textbox `Revision summary`, button `Save revision`; button `History` → `getByRole("list", { name: "History" })` with one `listitem` per revision whose button reads `Revision <n>` and `by Operator` |

- [x] **Step 2: Dependencies and scripts**

`apps/web/package.json`: add `"@playwright/test": "1.64.1"` to `devDependencies` and these scripts:

```json
    "e2e": "playwright test",
    "e2e:web": "next build && next start -p ${HOS_WEB_PORT:-3210}"
```

Root `package.json` scripts:

```json
    "e2e": "node scripts/e2e.mjs",
    "e2e:install": "pnpm --filter @hindsight-os/web exec playwright install chromium",
```

Run: `pnpm install && pnpm e2e:install`
Expected: `pnpm-lock.yaml` gains `@playwright/test` 1.64.1 (and `playwright`, `playwright-core` 1.64.1); the browser download finishes (`Chromium ... downloaded to ~/Library/Caches/ms-playwright/...`).

- [x] **Step 3: `apps/web/playwright.config.ts`**

```ts
import { defineConfig, devices } from "@playwright/test";

// `pnpm e2e` (scripts/e2e.mjs) is the supported entry point: it loads .env, supplies HOS_DATABASE_URL, the ports, HOS_API_URL,
// and HOS_NEXT_DIST_DIR, and migrates the database before Playwright starts. Running `playwright test` from apps/web alone is
// not supported (the server would boot without HOS_DATABASE_URL); the fallbacks below only keep this file self-describing.
const serverPort = process.env.HOS_E2E_SERVER_PORT ?? "4810";
const webPort = process.env.HOS_E2E_WEB_PORT ?? "3210";
const apiUrl = `http://localhost:${serverPort}`;
const baseURL = `http://localhost:${webPort}`;
const hindsightMode = process.env.HOS_HINDSIGHT_MODE ?? "real";

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Two private servers on alternate ports, so an operator's `pnpm dev` on :3200/:4800 is never touched.
  webServer: [
    {
      name: "server",
      command: "pnpm --filter @hindsight-os/server start",
      cwd: "../..",
      url: `${apiUrl}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      env: { HOS_SERVER_PORT: serverPort, HOS_HINDSIGHT_MODE: hindsightMode, HOS_LOG_LEVEL: "warn" },
    },
    {
      name: "web",
      command: "pnpm --filter @hindsight-os/web e2e:web",
      cwd: "../..",
      url: `${baseURL}/companies/new`,
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
      stdout: "pipe",
      stderr: "pipe",
      env: { HOS_WEB_PORT: webPort, PORT: webPort, HOS_API_URL: apiUrl, HOS_NEXT_DIST_DIR: ".next-e2e" },
    },
  ],
});
```

- [x] **Step 4: `scripts/e2e.mjs`**

```js
#!/usr/bin/env node
// Runs the Playwright flow against a private server (:4810) and web app (:3210), so a running `pnpm dev` is untouched.
// Loads .env like pnpm dev, migrates the database, checks Hindsight when the real client is in use, then runs playwright.
import { spawnSync } from "node:child_process";
import { loadDotEnv, withDefaults } from "./env.mjs";

loadDotEnv();
const base = withDefaults(process.env);
const serverPort = process.env.HOS_E2E_SERVER_PORT ?? "4810";
const webPort = process.env.HOS_E2E_WEB_PORT ?? "3210";
const mode = process.env.HOS_HINDSIGHT_MODE ?? "real";
const env = {
  ...base,
  HOS_E2E_SERVER_PORT: serverPort,
  HOS_E2E_WEB_PORT: webPort,
  HOS_SERVER_PORT: serverPort,
  HOS_WEB_PORT: webPort,
  PORT: webPort,
  HOS_API_URL: `http://localhost:${serverPort}`,
  HOS_NEXT_DIST_DIR: ".next-e2e",
  HOS_HINDSIGHT_MODE: mode,
};

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: "inherit", env });
  if (result.error) console.error(`could not run ${cmd}: ${result.error.message}`);
  return result.status ?? 1;
}

if (mode === "real") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  let ok = false;
  try {
    ok = (await fetch(new URL("/health", env.HOS_HINDSIGHT_URL), { signal: controller.signal })).ok;
  } catch {
    ok = false;
  } finally {
    clearTimeout(timer);
  }
  if (!ok) {
    console.error(`Hindsight is not reachable at ${env.HOS_HINDSIGHT_URL}. Start it with \`pnpm hindsight:dev\`, or run the flow against the in-memory fake with HOS_HINDSIGHT_MODE=fake pnpm e2e.`);
    process.exit(1);
  }
}

console.log(`▸ Migrating ${env.HOS_DATABASE_URL}`);
if (run("node", ["scripts/db.mjs", "migrate"]) !== 0) process.exit(1);

console.log(`▸ Playwright: server :${serverPort}, web :${webPort}, Hindsight mode ${mode}`);
process.exit(run("pnpm", ["--filter", "@hindsight-os/web", "exec", "playwright", "test", ...process.argv.slice(2)]));
```

- [x] **Step 5: The flow `apps/web/e2e/foundation.spec.ts`**

```ts
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Spec §11, as one test: create company → settings memory card shows live bank stats → hire two agents with a
// reporting line → org chart shows the tree → the report's memory scope card lists agent: and team: tags → create
// project and task → comment → thread shows comment and activity → Documents tab: create a document, write a
// second revision → revision history shows the operator as author of both.
const mode = process.env.HOS_HINDSIGHT_MODE ?? "real";
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const hindsightUrl = (process.env.HOS_HINDSIGHT_URL ?? "http://localhost:8888").replace(/\/+$/, "");
const stamp = Date.now().toString(36);
const company = { name: `E2E ${stamp}`, slug: `e2e-${stamp}`, mission: "Ship one great video a week." };
const bankId = `hos-${company.slug}`;

async function hire(page: Page, agent: { name: string; title: string; manager?: string }) {
  await page.getByRole("button", { name: "Hire agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Hire agent" });
  await dialog.getByLabel("Name", { exact: true }).fill(agent.name);
  await dialog.getByLabel("Title", { exact: true }).fill(agent.title);
  if (agent.manager) {
    await dialog.getByRole("combobox", { name: "Manager" }).click();
    await page.getByRole("option", { name: new RegExp(agent.manager) }).click();
  }
  await dialog.getByRole("button", { name: "Hire agent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: new RegExp(agent.name) })).toBeVisible();
}

async function removeCompany(request: APIRequestContext, id: string | null) {
  if (!id) return;
  const res = await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`);
  expect([204, 404]).toContain(res.status());
}

test("foundation flow: company, memory card, agents, org chart, scope, project, task, thread, documents", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    await test.step("create the company", async () => {
      await page.goto("/companies/new");
      await page.getByLabel("Name", { exact: true }).fill(company.name);
      await expect(page.getByLabel("Slug")).toHaveValue(company.slug);
      await page.getByLabel("Mission").fill(company.mission);
      await page.getByRole("button", { name: "Create company" }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/overview$`));
      const res = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
      expect(res.ok()).toBe(true);
      const body = (await res.json()) as { id: string; hindsightBankId: string };
      companyId = body.id;
      expect(body.hindsightBankId).toBe(bankId);
    });

    await test.step("settings memory card shows the bank and its stats", async () => {
      await page.goto(`/c/${company.slug}/settings`);
      const card = page.getByTestId("memory-card");
      await expect(card).toContainText(bankId);
      for (const label of ["Memories", "Documents", "Observations", "Mental models"]) await expect(card.getByText(label, { exact: true })).toBeVisible();
      await expect(card.locator('[title="0"]')).toHaveCount(4);
      await expect(card.getByText("0 pending · 0 failed")).toBeVisible();
      await expect(card.getByText("Never", { exact: true })).toHaveCount(2);
      if (mode === "real") {
        await expect(card.getByText(/^Hindsight · \d+ms$/)).toBeVisible();
        await expect(page.getByTestId("hindsight-banner-ok")).toBeAttached();
        const cfg = await request.get(`${hindsightUrl}/v1/default/banks/${bankId}/config`);
        expect(cfg.ok()).toBe(true);
        expect(((await cfg.json()) as { config: Record<string, unknown> }).config.reflect_mission).toBe(company.mission);
      }
    });

    await test.step("hire two agents with a reporting line", async () => {
      await page.goto(`/c/${company.slug}/agents`);
      await hire(page, { name: "Casey Morgan", title: "CMO" });
      await hire(page, { name: "Wren Ito", title: "Staff writer", manager: "Casey Morgan" });
      const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: /Wren Ito/ }) });
      await expect(row).toContainText("Casey Morgan");
    });

    await test.step("org chart shows the tree", async () => {
      await page.goto(`/c/${company.slug}/org`);
      const root = page.getByRole("tree").getByRole("treeitem").first();
      await expect(root.getByRole("link", { name: /Casey Morgan/ })).toBeVisible();
      const reports = root.getByRole("group");
      await expect(reports.getByRole("link", { name: /Wren Ito/ })).toBeVisible();
      await reports.getByRole("link", { name: /Wren Ito/ }).click();
    });

    await test.step("the report's memory scope card lists its agent and team tags", async () => {
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/agents/[0-9a-f-]+$`));
      const scope = page.getByTestId("memory-scope-card");
      await expect(scope.getByText("Reads", { exact: true })).toBeVisible();
      await expect(scope.getByText("agent:wren-ito", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("team:casey-morgan", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("company", { exact: true }).first()).toBeVisible();
      await expect(scope.getByText("Default write tag", { exact: true })).toBeVisible();
      await expect(scope).toContainText(bankId);
    });

    await test.step("create a project and a task", async () => {
      await page.goto(`/c/${company.slug}/projects`);
      await page.getByRole("button", { name: "Create project" }).click();
      const projectDialog = page.getByRole("dialog", { name: "Create project" });
      await projectDialog.getByLabel("Name", { exact: true }).fill("Launch");
      await projectDialog.getByLabel("Key").fill("LAU");
      await projectDialog.getByRole("button", { name: "Create project" }).click();
      await expect(projectDialog).toBeHidden();
      await expect(page.getByRole("link", { name: /Launch/ })).toBeVisible();

      await page.goto(`/c/${company.slug}/tasks`);
      await page.getByRole("button", { name: "Create task" }).click();
      const taskDialog = page.getByRole("dialog", { name: "Create task" });
      await taskDialog.getByLabel("Title", { exact: true }).fill("Write the launch script");
      await taskDialog.getByRole("combobox", { name: "Project" }).click();
      await page.getByRole("option", { name: /Launch/ }).click();
      await taskDialog.getByRole("button", { name: "Create task" }).click();
      await expect(taskDialog).toBeHidden();
      await page.getByRole("link", { name: /LAU-1/ }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/tasks/LAU-1$`));
    });

    await test.step("comment; the thread shows the comment and the activity", async () => {
      await page.getByRole("tab", { name: "Thread" }).click();
      await page.getByRole("textbox", { name: "Comment" }).fill("First draft is ready for review.");
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      const thread = page.getByRole("list", { name: "Thread" });
      await expect(thread).toContainText("First draft is ready for review.");
      await expect(thread).toContainText("Operator");
      await expect(thread).toContainText("created this task");
      // One `created` activity row plus the comment; `commented` rows are suppressed by the server (spec §5).
      await expect(thread.getByRole("listitem")).toHaveCount(2);
    });

    await test.step("documents: create one, write a second revision, see both authored by the operator", async () => {
      await page.getByRole("tab", { name: "Documents" }).click();
      const panel = page.getByTestId("documents-panel");
      await panel.getByRole("button", { name: "New document" }).click();
      const docDialog = page.getByRole("dialog", { name: "New document" });
      await docDialog.getByLabel("Title", { exact: true }).fill("Script");
      await docDialog.getByLabel("Body").fill("# Script\n\nDraft one.");
      await docDialog.getByRole("button", { name: "Create document" }).click();
      await expect(docDialog).toBeHidden();
      await expect(panel.getByRole("heading", { name: "Script" })).toBeVisible();
      await expect(panel.getByTestId("markdown")).toContainText("Draft one.");

      await panel.getByRole("button", { name: "Edit" }).click();
      await panel.getByRole("textbox", { name: "Body" }).fill("# Script\n\nDraft two.");
      await panel.getByRole("textbox", { name: "Revision summary" }).fill("Second draft");
      await panel.getByRole("button", { name: "Save revision" }).click();
      await expect(panel.getByTestId("markdown")).toContainText("Draft two.");

      await panel.getByRole("button", { name: "History" }).click();
      const items = panel.getByRole("list", { name: "History" }).getByRole("listitem");
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toContainText("Revision 2");
      await expect(items.nth(0)).toContainText("by Operator");
      await expect(items.nth(0)).toContainText("Second draft");
      await expect(items.nth(1)).toContainText("Revision 1");
      await expect(items.nth(1)).toContainText("by Operator");
    });
  } finally {
    await removeCompany(request, companyId);
  }
});
```

- [x] **Step 6: Run it, fake first, then real**

Run: `HOS_HINDSIGHT_MODE=fake pnpm e2e`
Expected: `▸ Migrating …`, `▸ Playwright: server :4810, web :3210, Hindsight mode fake`, Playwright starts both servers (`next build` output, then `Ready`), then `✓ 1 [chromium] › e2e/foundation.spec.ts › foundation flow … (…s)`, `1 passed`. The operator's `pnpm dev`, if running, is untouched (`lsof -nP -iTCP:3200 -iTCP:4800 -sTCP:LISTEN` shows the same pids before and after). `curl -s localhost:4810/api/v1/health` fails afterwards: Playwright stopped the servers it started.

Run (Hindsight from Task 5 up on 8889; `.env` from Task 4 Step 3 has `HOS_HINDSIGHT_URL=http://localhost:8889`, which `scripts/e2e.mjs` loads): `pnpm e2e`
Expected: `1 passed`; the `settings memory card` step's real-mode assertions ran (the Playwright `list` reporter shows the step names). After the run, `curl -s -o /dev/null -w '%{http_code}' $HOS_HINDSIGHT_URL/v1/default/banks/hos-e2e-<stamp>/config` prints `404` for the stamp in the run's company name, and `psql`/the UI shows no `e2e-` company left.

To iterate on the spec without rebuilding the web app each time, start the e2e web server by hand once and let `reuseExistingServer` pick it up: `HOS_WEB_PORT=3210 HOS_API_URL=http://localhost:4810 HOS_NEXT_DIST_DIR=.next-e2e pnpm dev:web` (and `HOS_SERVER_PORT=4810 pnpm dev:server` in another shell), then `pnpm e2e`.

- [x] **Step 7: README**

Under `## Checks` add:

````markdown
## End to end

```bash
pnpm e2e:install            # once: downloads Chromium for Playwright
pnpm e2e                    # the spec §11 flow against a private server on :4810 and web app on :3210
HOS_HINDSIGHT_MODE=fake pnpm e2e   # the same flow with provisioning simulated (what CI runs)
```

`pnpm e2e` needs Postgres (compose) and, in the default `real` mode, a reachable Hindsight at `HOS_HINDSIGHT_URL`.
It migrates the development database, creates a company named `E2E <stamp>`, and deletes it (bank included) at the
end. A running `pnpm dev` is never touched. Traces and screenshots of a failed run land in `apps/web/test-results/`.
````

- [x] **Step 8: Lint, typecheck, commit**

Run: `pnpm typecheck && pnpm lint && pnpm --filter @hindsight-os/web test`
Expected: green; Jest ignores `e2e/` (its `testMatch` is `src/**`), and `tsc` type-checks `playwright.config.ts` and the spec with the Playwright types.

```bash
git add apps/web/package.json apps/web/playwright.config.ts apps/web/e2e package.json pnpm-lock.yaml scripts/e2e.mjs README.md
git commit -m "test(web): Playwright foundation flow and pnpm e2e on private ports"
```

---

### Task 8: CI, the full check, and the acceptance walkthrough

**Files:**
- Modify: `.github/workflows/ci.yml`, `docs/superpowers/plans/2026-10-18-foundation-phase-6-hindsight-e2e.md` (results table in "Done when")

- [x] **Step 1: `ci.yml`**

Replace the file with:

```yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

env:
  # The sibling Hindsight checkout the TypeScript client is linked from (packages/hindsight-client, link:).
  # Bump when the server you develop against moves; keep hindsight-docs/static/openapi.json and the client in step.
  HINDSIGHT_REPO: https://github.com/vectorize-io/hindsight.git
  HINDSIGHT_REF: 5be9ad9156b8c02896b9c522671d516aeefc5cd4

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    services:
      postgres:
        image: pgvector/pgvector:pg16
        env:
          POSTGRES_USER: hos
          POSTGRES_PASSWORD: hos
          POSTGRES_DB: hindsight_os
        ports: ["5440:5432"]
        options: >-
          --health-cmd "pg_isready -U hos -d hindsight_os"
          --health-interval 2s --health-timeout 3s --health-retries 30
    env:
      HOS_DATABASE_URL: postgresql://hos:hos@localhost:5440/hindsight_os
    steps:
      - uses: actions/checkout@v4
      - name: Fetch the Hindsight TypeScript client (sibling checkout, pinned)
        # The link: path resolves to ../hindsight relative to this repository, so the sparse checkout goes next to
        # $GITHUB_WORKSPACE. actions/checkout cannot write there; plain git can.
        run: |
          git init -q ../hindsight
          git -C ../hindsight remote add origin "$HINDSIGHT_REPO"
          git -C ../hindsight sparse-checkout init --cone
          git -C ../hindsight sparse-checkout set hindsight-clients/typescript hindsight-docs/static
          git -C ../hindsight fetch -q --depth 1 --filter=blob:none origin "$HINDSIGHT_REF"
          git -C ../hindsight checkout -q --detach FETCH_HEAD
          test -f ../hindsight/hindsight-clients/typescript/generated/sdk.gen.ts
      # pnpm version comes from package.json#packageManager; passing `version` here would conflict with it.
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Build the Hindsight TypeScript client
        run: node scripts/hindsight-client.mjs
      - run: pnpm typecheck
      - run: pnpm lint
      - run: pnpm lint:tokens
      - run: pnpm test
      - run: pnpm test:scripts
      - run: pnpm build

  e2e:
    # Spec §11: the Playwright flow runs on main. Hindsight itself is not started here (see the phase 6 plan's
    # decisions): provisioning is simulated with HOS_HINDSIGHT_MODE=fake; the real-Hindsight run is local.
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    needs: check
    runs-on: ubuntu-latest
    timeout-minutes: 25
    services:
      postgres:
        image: pgvector/pgvector:pg16
        env:
          POSTGRES_USER: hos
          POSTGRES_PASSWORD: hos
          POSTGRES_DB: hindsight_os
        ports: ["5440:5432"]
        options: >-
          --health-cmd "pg_isready -U hos -d hindsight_os"
          --health-interval 2s --health-timeout 3s --health-retries 30
    env:
      CI: "true"
      HOS_DATABASE_URL: postgresql://hos:hos@localhost:5440/hindsight_os
      HOS_HINDSIGHT_MODE: fake
    steps:
      - uses: actions/checkout@v4
      - name: Fetch the Hindsight TypeScript client (sibling checkout, pinned)
        run: |
          git init -q ../hindsight
          git -C ../hindsight remote add origin "$HINDSIGHT_REPO"
          git -C ../hindsight sparse-checkout init --cone
          git -C ../hindsight sparse-checkout set hindsight-clients/typescript hindsight-docs/static
          git -C ../hindsight fetch -q --depth 1 --filter=blob:none origin "$HINDSIGHT_REF"
          git -C ../hindsight checkout -q --detach FETCH_HEAD
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: node scripts/hindsight-client.mjs
      - run: pnpm --filter @hindsight-os/web exec playwright install --with-deps chromium
      - run: pnpm e2e
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: playwright-report
          path: |
            apps/web/playwright-report
            apps/web/test-results
          retention-days: 7
```

Run: `gh workflow view ci --yaml >/dev/null 2>&1 || true; node -e 'require("fs").readFileSync(".github/workflows/ci.yml","utf8")'` (a YAML lint is not installed; the push in Step 4 validates it). Expected: no local error.

Run: `git -C ../hindsight fetch -q origin main && git -C ../hindsight merge-base --is-ancestor 5be9ad9156b8c02896b9c522671d516aeefc5cd4 origin/main && echo "ref is public"`
Expected: `ref is public`. The pinned ref must be reachable from `origin/main`; the local checkout's `HEAD` is not (it has unpushed commits), which is why CI does not pin it. At this ref `hindsight-clients/typescript` and `hindsight-docs/static/openapi.json` are byte-identical to the verified checkout (`git -C ../hindsight diff --stat 5be9ad91 HEAD -- hindsight-clients/typescript hindsight-docs/static/openapi.json` prints nothing). Rerun both lines whenever `HINDSIGHT_REF` is bumped.

- [x] **Step 2: The full gate**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0. Test totals: shared 52, db 9, hindsight-client 25 passed + 1 skipped (`real.test.ts`), server 132 passed + 1 skipped (`hindsight-live.test.ts`), ui 16, web 109 (phase 5's final count), scripts 11; `token lint: ok (apps/web/src, packages/ui/src)`; the web build succeeds. Use main's counts as the baseline if phase 5 merged with different totals; this phase adds exactly 12 + 1 skipped to hindsight-client, 1 + 1 skipped to server, and 4 to scripts. `pnpm check` does not run the e2e (it stays a separate gate, as spec §11 keeps it on main).

Run (Hindsight up on 8889 from `pnpm hindsight:dev`): `HOS_HINDSIGHT_URL=http://localhost:8889 pnpm test`
Expected: the two gated tests report passed instead of skipped; nothing else changes.

- [x] **Step 3: Acceptance walkthrough (spec §2) against `pnpm dev` + `pnpm hindsight:dev`**

Do this with the `.env` from Task 4 Step 3 (`HOS_HINDSIGHT_PORT=8889`, `HOS_HINDSIGHT_URL=http://localhost:8889`). The stack runs on the alternate ports `4810`/`3210` so the operator's own `pnpm dev` on `4800`/`3200`, if running, is never touched; every URL below is on `http://localhost:3210`. Never kill a process this walkthrough did not start. Record what you observe in the table under "Done when".

1. **Run the local stack with the documented commands.** `pnpm install`, `pnpm hindsight:dev` in one terminal (expect `Database URL: …localhost:5440/hindsight` and `Uvicorn running on http://0.0.0.0:8889`), `HOS_SERVER_PORT=4810 HOS_WEB_PORT=3210 HOS_API_URL=http://localhost:4810 pnpm dev` in another (expect the Postgres, migration, `Hindsight is reachable at http://localhost:8889`, `Hindsight TypeScript client is built`, `Starting server on :4810 and web on :3210`, and the server's `Hindsight reachable` log line; no `simulated` warning).
2. **Create a company.** `/companies/new` → name `Acme Video`, mission `One great video a week` → lands on `/c/acme-video/overview`; `curl -s localhost:8889/v1/default/banks/hos-acme-video/config` shows `reflect_mission` and, after the default disposition, `disposition_skepticism: 3` etc.
3. **Hire agents, reporting lines, org chart, memory scope, settings stats.** Hire `Casey Morgan` (CMO) and `Wren Ito` (Staff writer, manager Casey). `/c/acme-video/org` shows Casey with Wren underneath. Wren's page shows Reads `agent:wren-ito`, `team:casey-morgan`, `company`, Documents `0`, bank `hos-acme-video`. Settings → Memory card: bank id, `Hindsight · <n>ms`, zero tiles, `Never`. Change the mission and a slider: `Company saved` / `Disposition saved`; the config URL reflects both.
4. **Goals, projects, tasks.** Create goal `Launch video`, project `Launch` (`LAU`), task `Write the launch script` in the project with goal, priority High, assignee Wren → identifier `LAU-1`; set a parent and a relation on a second task `LAU-2`; change status to In progress → the context pane and the list agree.
5. **Comments and activity.** Post a comment on `LAU-1`; the thread shows the comment by Operator and the `created`, `status_changed`, `assigned` activity rows in time order.
5a. **Documents with revisions.** On `LAU-1` Documents: create `Script`, edit it twice; revision history lists 3 revisions, each by Operator; the company settings page's documents panel and an agent's documents panel accept a document too.
6. **Inbox.** Assign `LAU-2` to the operator and put `LAU-1` in review: the inbox lists both with their reason chips; the sidebar count matches.
7. **Light and dark mode.** Toggle the theme in the header on the settings page and the task page; both render with tokens in both modes; the preference survives a reload.
8. **Outage.** Stop the `pnpm hindsight:dev` you started in item 1 (Ctrl-C in its terminal): the banner appears within 30 s; creating a company fails with the toast; start it again: the banner clears without restarting `pnpm dev`.
9. **Cleanup.** Delete `Acme Video` from Settings with the bank checkbox ticked; `curl -s -o /dev/null -w '%{http_code}' localhost:8889/v1/default/banks/hos-acme-video/config` answers `404`. Stop the `pnpm dev` and `pnpm hindsight:dev` you started (Ctrl-C in their terminals).

- [x] **Step 4: Open the pull request**

```bash
git log --oneline main..HEAD
```
Expected: eight commits from Tasks 1–8 in order (Task 8's commit is the workflow plus the plan's results table: `ci: build the sibling Hindsight client in check; Playwright e2e job on main`). Open the PR from `foundation-phase-6` to `main`; the `check` job must pass with the sibling fetch step; after the merge the `e2e` job runs on `main` and must pass. Then change this plan's **Status** line to "Implemented" in a `docs:` commit, as earlier phases did.

---

## Done when

- `pnpm check` is green locally and in CI; the `e2e` job is green on `main`.
- `apps/server` boots with `createRealHindsight()` by default: creating a company creates `hos-<slug>` in Hindsight with the mission as `reflect_mission` and the three traits in bank config; editing mission or disposition resyncs; deleting with the checkbox deletes the bank; while Hindsight is down every memory route and company creation answer `502 hindsight_unavailable`, the banner shows, and recovery needs no restart. `HOS_HINDSIGHT_MODE=fake` restores the phase 2 behavior with its warning.
- `packages/hindsight-client` exposes `ensureBank`, `getBankConfig`, `getBankStats`, `countMentalModels`, `countDocuments`, `deleteBank`, `health` over the linked sibling client; every failure is a `HindsightError { operation, bankId?, status?, cause }`; timestamps are UTC ISO; the unit tests run on a mocked fetch and the contract test passes against a live Hindsight.
- `pnpm dev` builds the sibling client's `dist/` when missing or stale and fails with the clone command when the checkout is absent; `pnpm hindsight:dev` runs the checkout against the compose Postgres regardless of the checkout's own `.env`.
- The settings Memory card and the agent memory scope card show live numbers; no user-facing copy calls provisioning simulated.
- `pnpm e2e` runs the spec §11 flow as one Playwright test on `:4810`/`:3210`, leaves no company or bank behind, and never touches a running `pnpm dev`.
- The acceptance walkthrough was performed and recorded here:

| § 2 item | Observed (date, result, notes) |
|---|---|
| 1. Local stack with the documented commands | 2026-10-18, pass. `pnpm install --frozen-lockfile`; `pnpm hindsight:dev` printed `Starting Hindsight from ../hindsight/hindsight-api-slim on port 8889 against postgresql://hos:hos@localhost:5440/hindsight` and answered `/health` 200 after ~9 s; `HOS_SERVER_PORT=4810 HOS_WEB_PORT=3210 HOS_API_URL=http://localhost:4810 pnpm dev` printed the Postgres, migration (`migrations applied`, operator seeded), `Hindsight is reachable at http://localhost:8889`, `Hindsight TypeScript client is built`, `Starting server on :4810 and web on :3210`, and the server's `Hindsight reachable at http://localhost:8889` log line; no `simulated` warning. |
| 2. Create a company (bank provisioned) | 2026-10-18, pass. `/companies/new` with name `Acme Video`, mission `One great video a week` landed on `/c/acme-video/overview`; `GET :8889/v1/default/banks/hos-acme-video/config` returned `reflect_mission: One great video a week` and `disposition_skepticism/literalism/empathy: 3`. |
| 3. Agents, reporting lines, org chart, memory scope, live stats | 2026-10-18, pass. Hired `Casey Morgan` (CMO) and `Wren Ito` (Staff writer, manager Casey); the agents table shows Wren's manager as Casey; `/org` renders Casey as the root `treeitem` with Wren in its `group`. Wren's page: Reads `agent:wren-ito`, `team:casey-morgan`, `company`; Default write tag `agent:wren-ito`; Documents `0`; Bank `hos-acme-video`. Settings Memory card: `hos-acme-video`, `Postgres · 1ms`, `Hindsight · 4ms`, four zero tiles, `Never` twice, `0 pending · 0 failed`. Mission edit → `Company saved`; Skepticism slider 3→4 → `Disposition saved`; the config URL then showed the new mission and `disposition_skepticism: 4`. |
| 4. Goals, projects, tasks with identifiers, status/priority/assignee/parent/relations | 2026-10-18, pass. Goal `Launch video`, project `Launch` (`LAU`), task `Write the launch script` (project LAU, goal Launch video, priority High, assignee Wren) → toast `LAU-1 created`, list row `LAU-1 · Triage · High · Wren Ito`; second task → `LAU-2`. On LAU-2: parent `LAU-1` via the picker (`Task updated`, API `parentTaskId` set), relation `Blocks LAU-1` (`Relation added`), status → In progress (`Task updated`); the properties pane, the header badge, and the tasks list all read `In progress` (API `status: in_progress`). |
| 5. Comment thread and activity history | 2026-10-18, pass. On LAU-1 after a status change (Triage → In progress) and a reassignment (Wren → Casey), one comment posted; the Thread list reads, in time order: `Operator created this task LAU-1`, `Operator added a relation Blocks`, `Operator changed the status Triage → In progress`, `Operator changed the assignee Wren Ito → Casey Morgan`, then the comment card by `Operator`. |
| 5a. Documents with revision history and authors on company, agent, goal, task | 2026-10-18, pass. LAU-1 Documents tab: created `Script` (`Script created`), edited twice with summaries (`Revision 3 saved`); History lists `Revision 3 by Operator Final pass Current`, `Revision 2 by Operator Tightened the hook`, `Revision 1 by Operator No summary`. Company settings documents panel accepted `Brand voice` (`Revision 1 by Operator`); Wren's Documents tab accepted `Writing guide` (`Revision 1 by Operator`). The goal page's panel is the same component (phase 5 unit tests cover it; not re-driven here). |
| 6. Inbox | 2026-10-18, pass. LAU-2 assigned to `Operator` and LAU-1 set to In review: `/inbox` shows `Awaiting review (1)` with LAU-1 and `Assigned to you (1)` with LAU-2, each with its reason chip; the sidebar reads `Inbox 2`. |
| 7. Light and dark mode | 2026-10-18, pass. Settings page: toggle → `html.dark`, body `rgb(8, 12, 23)`, card `rgb(15, 23, 36)` (token backgrounds); reload keeps `dark`. Task page renders dark; toggle back → light `rgb(243, 245, 249)`; reload keeps light. Screenshots `w07-settings-dark.png`, `w07-task-dark.png`, `w07-task-light.png`. |
| Outage and recovery without restart | 2026-10-18, pass. Hindsight (started by this walkthrough on 8889) stopped with SIGINT: the banner `Hindsight unreachable — Hindsight request failed: connect ECONNREFUSED ::1:8889; connect ECONNREFUSED 127.0.0.1:8889` appeared after 29 s; the Memory card showed `Hindsight · down`, `Hindsight unreachable`, `Stats return when Hindsight is back.`; creating `Outage Co` stayed on `/companies/new` with the toast `Hindsight ensureBank failed: connect ECONNREFUSED …` / `The company was not created.` and `by-slug/outage-co` → 404. `pnpm hindsight:dev` started again (up in 8 s): the banner cleared on the next poll and the card showed `Hindsight · 4ms` with the zero tiles; the server log has a single `listening on` line (no restart). Cleanup: `Acme Video` deleted from Settings with the bank box ticked → `.../banks/hos-acme-video/config` 404 and `by-slug/acme-video` 404. |

## Next plan

Sub-project B (Hindsight primitives for traces, memory, and artifacts): retain strategies installed at provisioning, document mirroring on each revision through `hindsight_links`, synchronous retain of review verdicts and operator comments, goal-close extraction, and the engine changes listed under "Hindsight gaps" in spec §7a. It starts from the real client this phase ships and regenerates the sibling client (`npm run generate`, prettier on `PATH`) after each `openapi.json` change.
