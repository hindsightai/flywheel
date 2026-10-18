# Foundation Phase 1: Scaffold, Tooling, Compose, Config, Health, Design System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the Hindsight-OS monorepo so that `pnpm dev` starts Postgres, a Hono API with a real `/api/v1/health` endpoint, and a Next.js app rendering the Hindsight design system in light and dark mode, with lint, token-lint, typecheck, and tests all green.

**Architecture:** pnpm workspace with `apps/web` (Next.js 16, UI only), `apps/server` (Hono on Node, owns config, Postgres connection, health), `packages/shared` (Zod schemas), `packages/ui` (Hindsight design tokens and primitives, consumed as source), `packages/hindsight-client` (thin wrapper; this phase ships only `health()`). Postgres runs in Docker Compose with two databases. Hindsight runs from the sibling source checkout via a helper script.

**Local ports:** API 4800, web 3200, compose Postgres on host port `HOS_PG_PORT` (default 5440; 5432 through 5436 are taken by other local Postgres instances on this machine), Hindsight 8888.

**Tech Stack:** Node 22.19+, pnpm 10, TypeScript 5.9, Hono 4 + `@hono/zod-openapi` 1 + `@hono/node-server` 2, Zod 4, `postgres` (postgres.js) 3, Vitest 5, Next.js 16, React 19, Tailwind v4, next-intl 4, TanStack Query 5, shadcn primitives on Radix, Jest 29 + ts-jest + Testing Library, ESLint 9 flat config + typescript-eslint 8, Docker Compose with `pgvector/pgvector:pg16`.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md` (this plan covers "Suggested implementation phases" item 1). Phases 2–6 get their own plans.

**Deliberately deferred from the spec to later phases:** the pnpm `link:` dependency on the sibling Hindsight TypeScript client and the generate-and-build step in `pnpm dev` (needed only when provisioning lands, phase 6; this phase's `health()` is plain fetch as the spec allows), the pre-commit hook for the lint gates (phase 2, alongside the first migrations), and Playwright (phase 6).

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it.
- Commit after each task with a conventional message. Never add an AI co-author trailer.
- The Hindsight design spec that governs `packages/ui` is `/Users/christopher/repos/hindsight-deployment/hindsight/hindsight-cloud-ui/DESIGN.md`. Read its "Patterns to avoid" section once before Task 10.
- `CLOUD_UI` below means `/Users/christopher/repos/hindsight-deployment/hindsight/hindsight-cloud-ui`.

---

## File structure for this phase

```
hindsight-os/
  package.json                      workspace root: scripts, engines, devDependencies shared by all packages
  pnpm-workspace.yaml               workspace globs
  .npmrc                            pnpm settings
  .nvmrc                            node version
  tsconfig.base.json                strict TS options every package extends
  eslint.config.mjs                 flat config (typescript-eslint, react, react-hooks)
  .env.example                      every HOS_* variable with a comment
  .gitignore
  README.md                         how to run the stack
  .github/workflows/ci.yml          typecheck, lint, token lint, tests
  docker/
    compose.yaml                    Postgres 16 + pgvector on host port ${HOS_PG_PORT:-5440}
    init/01-databases.sql           creates hindsight and hindsight_os databases, enables pgvector on hindsight
  scripts/
    dev.mjs                         starts compose, waits for Postgres, checks Hindsight, runs server + web
    check-hindsight.mjs             prints how to start Hindsight when it is unreachable
    hindsight-dev.sh                runs Hindsight from the sibling checkout against compose Postgres
    check-design-tokens.mjs         token lint over apps/web/src and packages/ui/src
    check-design-tokens.test.mjs    node:test for the lint rules
  packages/shared/
    package.json, tsconfig.json, vitest.config.ts
    src/index.ts                    re-exports
    src/api/health.ts               HealthResponse schema + type
    src/api/health.test.ts
    src/api/errors.ts               ApiError schema (the single error shape)
  packages/hindsight-client/
    package.json, tsconfig.json, vitest.config.ts
    src/index.ts                    re-exports
    src/errors.ts                   HindsightError
    src/health.ts                   health(baseUrl, { timeoutMs, fetch })
    src/health.test.ts
  packages/ui/
    package.json, tsconfig.json, jest.config.cjs, jest.setup.ts
    src/index.ts                    re-exports every primitive
    src/tokens.css                  the complete Hindsight token layer (light, dark, @theme inline, font rules)
    src/lib/utils.ts                cn(), formatCompact()
    src/components/<primitive>.tsx  ported verbatim from CLOUD_UI (Task 11) or built to the Kit (Task 12)
    src/components/<primitive>.test.tsx
  apps/server/
    package.json, tsconfig.json, vitest.config.ts
    src/config.ts                   Zod env schema, loadConfig()
    src/config.test.ts
    src/db/client.ts                postgres.js client + ping()
    src/db/client.test.ts           integration: needs compose Postgres
    src/errors.ts                   error classes + Hono error handler producing the ApiError shape
    src/app.ts                      createApp({ config, deps }) — OpenAPIHono with routes mounted
    src/routes/health.ts            GET /api/v1/health
    src/app.test.ts                 health route and error handler with injected fakes
    src/index.ts                    process entry: loadConfig, createApp, serve
  apps/web/
    package.json, next.config.ts, postcss.config.mjs, tsconfig.json, jest.config.cjs, jest.setup.ts
    src/app/globals.css             @import tailwind, @custom-variant dark, @source for packages/ui, @import tokens
    src/app/[locale]/layout.tsx     fonts, theme init script, providers
    src/app/[locale]/page.tsx       placeholder home with theme toggle
    src/app/[locale]/dev/design/page.tsx   primitives showcase (light and dark)
    src/app/[locale]/page.test.tsx
    src/lib/theme-context.tsx, src/lib/theme-init-script.ts, src/lib/query-provider.tsx
    src/components/theme-toggle.tsx
    src/i18n/config.ts, routing.ts, request.ts, navigation.ts
    src/messages/en.json
    src/proxy.ts                    next-intl locale proxy (Next 16 name for middleware)
```

---

### Task 1: Workspace root

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`, `tsconfig.base.json`, `README.md`
- Modify: `.gitignore`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "hindsight-os",
  "private": true,
  "version": "0.0.0",
  "description": "Hindsight-OS: a control plane for a company of AI agents, with Hindsight as the memory, trace, and artifact store.",
  "engines": {
    "node": ">=22.19.0",
    "pnpm": ">=10.0.0"
  },
  "packageManager": "pnpm@10.16.0",
  "scripts": {
    "dev": "node scripts/dev.mjs",
    "dev:server": "pnpm --filter @hindsight-os/server dev",
    "dev:web": "pnpm --filter @hindsight-os/web dev",
    "db:up": "docker compose -f docker/compose.yaml up -d",
    "db:down": "docker compose -f docker/compose.yaml down",
    "db:reset": "docker compose -f docker/compose.yaml down -v && docker compose -f docker/compose.yaml up -d",
    "hindsight:dev": "bash scripts/hindsight-dev.sh",
    "hindsight:check": "node scripts/check-hindsight.mjs",
    "typecheck": "pnpm -r --if-present typecheck",
    "lint": "eslint .",
    "lint:tokens": "node scripts/check-design-tokens.mjs",
    "test": "pnpm -r --if-present test",
    "test:scripts": "node --test \"scripts/**/*.test.mjs\"",
    "build": "pnpm -r --if-present build",
    "check": "pnpm typecheck && pnpm lint && pnpm lint:tokens && pnpm test && pnpm test:scripts"
  },
  "devDependencies": {
    "@eslint/js": "^9.39.2",
    "eslint": "^9.39.1",
    "eslint-plugin-react": "^7.37.5",
    "eslint-plugin-react-hooks": "^7.0.1",
    "typescript": "^5.9.3",
    "typescript-eslint": "^8.50.0"
  }
}
```

- [ ] **Step 2: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - apps/*
  - packages/*
```

- [ ] **Step 3: Create `.npmrc`, `.nvmrc`, `tsconfig.base.json`**

`.npmrc`:
```
auto-install-peers=true
strict-peer-dependencies=false
```

`.nvmrc`:
```
22.19.0
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "forceConsistentCasingInFileNames": true,
    "verbatimModuleSyntax": true
  }
}
```

- [ ] **Step 4: Replace `.gitignore`**

```
node_modules/
dist/
.next/
out/
coverage/
*.tsbuildinfo
.env
.env.*
!.env.example
.superpowers/
.DS_Store
playwright-report/
test-results/
```

- [ ] **Step 5: Create `README.md`**

````markdown
# Hindsight-OS

A control plane for a company of AI agents. Hindsight is the store for agent memory, task traces, and artifacts.

## Run locally

Prerequisites: Node 22.19+, pnpm 10, Docker, and `uv` (to run Hindsight from source).

```bash
pnpm install
cp .env.example .env        # edit if your ports differ
pnpm dev                    # starts Postgres (Docker, host port 5440), the API on :4800, the web app on :3200
```

Hindsight runs separately from the sibling checkout:

```bash
pnpm hindsight:dev          # uses HOS_HINDSIGHT_SOURCE_DIR, default ../hindsight/hindsight-api-slim
```

## Checks

```bash
pnpm check                  # typecheck, lint, token lint, unit tests, script tests
```

Design decisions live in `docs/superpowers/specs/`. Implementation plans live in `docs/superpowers/plans/`.
````

- [ ] **Step 6: Install and verify**

Run: `pnpm install`
Expected: completes with "Done" and creates `pnpm-lock.yaml` and `node_modules/`.

Run: `node -e "console.log(process.version)"`
Expected: `v22.19.0` or newer.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc .nvmrc tsconfig.base.json .gitignore README.md
git commit -m "chore: scaffold pnpm workspace root"
```

---

### Task 2: ESLint flat config

**Files:**
- Create: `eslint.config.mjs`

- [ ] **Step 1: Add the `globals` package and create `eslint.config.mjs`**

Run: `pnpm add -D -w globals@^15`

```js
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // House style for every source file, TypeScript or plain JavaScript.
    files: ["**/*.{ts,tsx,mjs,cjs,js}"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      react: reactPlugin,
      "react-hooks": reactHooksPlugin,
    },
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      ...reactPlugin.configs.flat.recommended.rules,
      "@typescript-eslint/consistent-type-imports": "error",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
    settings: { react: { version: "19.2" } },
  },
  {
    // Jest config and setup files run under CommonJS and need require().
    files: ["**/*.cjs", "**/jest.setup.ts"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    files: ["**/*.{mjs,cjs,js}"],
    languageOptions: { globals: { ...globals.node, ...globals.nodeBuiltin } },
  },
  {
    ignores: ["**/node_modules/", "**/dist/", "**/.next/", "**/coverage/", ".superpowers/", ".worktrees/"],
  },
];
```

The house-style block covers the `.mjs` scripts added later, the React recommended rules make `react/jsx-key` and friends active, and `settings.react.version` is pinned because no `react` package exists at the root for detection.

- [ ] **Step 2: Verify lint runs on an empty tree**

Run: `pnpm lint`
Expected: exits 0 with no output (nothing to lint yet, no errors).

- [ ] **Step 3: Commit**

```bash
git add eslint.config.mjs package.json pnpm-lock.yaml
git commit -m "chore: add eslint flat config"
```

---

### Task 3: Postgres via Docker Compose

**Files:**
- Create: `docker/compose.yaml`, `docker/init/01-databases.sql`

- [ ] **Step 1: Create `docker/compose.yaml`**

```yaml
name: hindsight-os

services:
  postgres:
    image: pgvector/pgvector:pg16
    container_name: hindsight-os-postgres
    environment:
      POSTGRES_USER: hos
      POSTGRES_PASSWORD: hos
      POSTGRES_DB: postgres
    ports:
      - "127.0.0.1:${HOS_PG_PORT:-5440}:5432"
    volumes:
      - hos-postgres-data:/var/lib/postgresql/data
      - ./init:/docker-entrypoint-initdb.d:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U hos -d postgres"]
      interval: 2s
      timeout: 3s
      retries: 30

volumes:
  hos-postgres-data:
```

- [ ] **Step 2: Create `docker/init/01-databases.sql`**

```sql
-- Runs once, on first start of an empty volume.
CREATE DATABASE hindsight;
CREATE DATABASE hindsight_os;

\connect hindsight
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\connect hindsight_os
-- Reserved for hashing helpers; not required for UUID generation (ids are minted in application code).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

- [ ] **Step 3: Start and verify**

Run: `pnpm db:up`
Expected: `Container hindsight-os-postgres  Started` (first start also pulls the image).

Run: `until docker compose -f docker/compose.yaml exec -T postgres pg_isready -U hos -d postgres; do sleep 1; done; docker compose -f docker/compose.yaml exec -T postgres psql -U hos -d postgres -tAc "SELECT datname FROM pg_database WHERE datname IN ('hindsight','hindsight_os') ORDER BY 1"`
Expected:
```
hindsight
hindsight_os
```

Run: `docker compose -f docker/compose.yaml exec -T postgres psql -U hos -d hindsight -tAc "SELECT extname FROM pg_extension WHERE extname='vector'"`
Expected: `vector`

- [ ] **Step 4: Commit**

```bash
git add docker/
git commit -m "chore: add Postgres with pgvector via docker compose"
```

---

### Task 4: `packages/shared` with the health and error schemas

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/vitest.config.ts`, `packages/shared/src/index.ts`, `packages/shared/src/api/health.ts`, `packages/shared/src/api/errors.ts`
- Test: `packages/shared/src/api/health.test.ts`

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@hindsight-os/shared",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "vitest": "^5.0.5"
  }
}
```

- [ ] **Step 2: Create `packages/shared/tsconfig.json` and `vitest.config.ts`**

`tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["vitest/globals"] },
  "include": ["src"]
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { globals: true, include: ["src/**/*.test.ts"] },
});
```

- [ ] **Step 3: Write the failing test `packages/shared/src/api/health.test.ts`**

```ts
import { HealthResponse } from "./health";

describe("HealthResponse", () => {
  it("accepts a healthy payload", () => {
    const parsed = HealthResponse.parse({
      status: "ok",
      postgres: { ok: true, latencyMs: 3 },
      hindsight: { ok: true, url: "http://localhost:8888", latencyMs: 12 },
    });
    expect(parsed.status).toBe("ok");
  });

  it("requires an error message when a dependency is down", () => {
    expect(() =>
      HealthResponse.parse({
        status: "degraded",
        postgres: { ok: true, latencyMs: 3 },
        hindsight: { ok: false, url: "http://localhost:8888", latencyMs: 5000 },
      }),
    ).toThrow();
  });
});
```

- [ ] **Step 4: Run it to verify it fails**

Run: `pnpm install && pnpm --filter @hindsight-os/shared test`
Expected: FAIL with `Cannot find module './health'`.

- [ ] **Step 5: Create `packages/shared/src/api/health.ts`**

```ts
import { z } from "zod";

const Up = z.object({ ok: z.literal(true), latencyMs: z.number().nonnegative() });
const Down = z.object({
  ok: z.literal(false),
  latencyMs: z.number().nonnegative(),
  error: z.string().min(1),
});

export const PostgresHealth = z.discriminatedUnion("ok", [Up, Down]);

export const HindsightHealth = z.discriminatedUnion("ok", [
  Up.extend({ url: z.url() }),
  Down.extend({ url: z.url() }),
]);

export const HealthResponse = z.object({
  status: z.enum(["ok", "degraded"]),
  postgres: PostgresHealth,
  hindsight: HindsightHealth,
});

export type HealthResponse = z.infer<typeof HealthResponse>;
```

- [ ] **Step 6: Create `packages/shared/src/api/errors.ts` and `packages/shared/src/index.ts`**

`errors.ts`:
```ts
import { z } from "zod";

export const ApiErrorCode = z.enum([
  "validation_failed",
  "not_found",
  "conflict",
  "hindsight_unavailable",
  "internal",
]);

export const ApiError = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string().optional(),
  }),
});

export type ApiErrorCode = z.infer<typeof ApiErrorCode>;
export type ApiError = z.infer<typeof ApiError>;
```

`index.ts`:
```ts
export * from "./api/health";
export * from "./api/errors";
```

- [ ] **Step 7: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: 2 tests pass; typecheck exits 0.

- [ ] **Step 8: Commit**

```bash
git add packages/shared pnpm-lock.yaml
git commit -m "feat(shared): add health and api error schemas"
```

---

### Task 5: `packages/hindsight-client` with `health()`

**Files:**
- Create: `packages/hindsight-client/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/index.ts`, `src/errors.ts`, `src/health.ts`
- Test: `packages/hindsight-client/src/health.test.ts`

- [ ] **Step 1: Create package files**

`package.json`:
```json
{
  "name": "@hindsight-os/hindsight-client",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "typecheck": "tsc --noEmit", "test": "vitest run" },
  "devDependencies": { "vitest": "^5.0.5" }
}
```

`tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2022", "DOM"], "types": ["vitest/globals"] },
  "include": ["src"]
}
```

`vitest.config.ts`: same content as Task 4 Step 2.

- [ ] **Step 2: Write the failing test `src/health.test.ts`**

```ts
import { health } from "./health";

function fakeFetch(status: number, body = "{}"): typeof fetch {
  return (async () => new Response(body, { status })) as unknown as typeof fetch;
}

describe("health", () => {
  it("reports ok on 200", async () => {
    const r = await health("http://hs.test", { fetch: fakeFetch(200), timeoutMs: 100 });
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reports not ok with a reason on 503", async () => {
    const r = await health("http://hs.test", { fetch: fakeFetch(503, '{"status":"unhealthy"}'), timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("503");
  });

  it("reports not ok on a transport error", async () => {
    const failing = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("fetch failed");
  });

  it("reports not ok on timeout", async () => {
    const slow = ((_: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: slow, timeoutMs: 20 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/timed out/i);
  });

  it("surfaces the cause behind undici's generic fetch failed", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("ECONNREFUSED");
  });

  it("joins the errors of an AggregateError", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed", {
        cause: new AggregateError([Object.assign(new Error(""), { code: "ECONNREFUSED" }), new Error("ENETUNREACH")], ""),
      });
    }) as unknown as typeof fetch;
    const r = await health("http://hs.test", { fetch: failing, timeoutMs: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("Hindsight request failed: ECONNREFUSED; ENETUNREACH");
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm install && pnpm --filter @hindsight-os/hindsight-client test`
Expected: FAIL with `Cannot find module './health'`.

- [ ] **Step 4: Create `src/errors.ts`, `src/health.ts`, `src/index.ts`**

`errors.ts`:
```ts
export class HindsightError extends Error {
  readonly operation: string;
  readonly bankId: string | undefined;
  readonly status: number | undefined;

  constructor(args: { operation: string; message: string; bankId?: string; status?: number; cause?: unknown }) {
    super(args.message, { cause: args.cause });
    this.name = "HindsightError";
    this.operation = args.operation;
    this.bankId = args.bankId;
    this.status = args.status;
  }
}
```

`health.ts`:
```ts
export type HealthResult =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; error: string };

export interface HealthOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Walks `cause` chains and AggregateErrors so the operator sees the real reason, not undici's generic "fetch failed". */
export function describeError(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) {
    return err.errors.map(describeError).join("; ");
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause !== undefined && cause !== null) return describeError(cause);
    const code = (err as Error & { code?: string }).code;
    return err.message || code || err.name;
  }
  return String(err);
}

/**
 * Liveness probe: GET {baseUrl}/health with a short timeout. `baseUrl` must be
 * the Hindsight origin; any path on it is discarded.
 * Hindsight answers 503 when its database is down; that and any transport
 * error map to { ok: false, error }. This deliberately uses plain fetch so it
 * works before the generated client is built.
 */
export async function health(baseUrl: string, options: HealthOptions = {}): Promise<HealthResult> {
  const timeoutMs = options.timeoutMs ?? 2000;
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await doFetch(new URL("/health", baseUrl).toString(), { signal: controller.signal });
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) return { ok: true, latencyMs };
    return { ok: false, latencyMs, error: `Hindsight /health returned ${res.status}` };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, latencyMs, error: `Hindsight /health timed out after ${timeoutMs}ms` };
    }
    return { ok: false, latencyMs, error: `Hindsight request failed: ${describeError(err)}` };
  } finally {
    clearTimeout(timer);
  }
}
```

`index.ts`:
```ts
export { HindsightError } from "./errors";
export { health, describeError } from "./health";
export type { HealthResult, HealthOptions } from "./health";
```

- [ ] **Step 5: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/hindsight-client test && pnpm --filter @hindsight-os/hindsight-client typecheck`
Expected: 6 tests pass; typecheck exits 0.

- [ ] **Step 6: Commit**

```bash
git add packages/hindsight-client pnpm-lock.yaml
git commit -m "feat(hindsight-client): add health probe and HindsightError"
```

---

### Task 6: `apps/server` config loading

**Files:**
- Create: `apps/server/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/config.ts`
- Test: `apps/server/src/config.test.ts`

- [ ] **Step 1: Create package files**

`apps/server/package.json`:
```json
{
  "name": "@hindsight-os/server",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "@hindsight-os/hindsight-client": "workspace:*",
    "@hindsight-os/shared": "workspace:*",
    "@hono/node-server": "^2.1.5",
    "@hono/zod-openapi": "^1.6.3",
    "hono": "^4.13.13",
    "postgres": "^3.4.9",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@types/node": "^24.10.0",
    "tsx": "^4.23.15",
    "vitest": "^5.0.5"
  }
}
```

`tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["node", "vitest/globals"], "lib": ["ES2022", "DOM"] },
  "include": ["src"]
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Integration tests share the compose Postgres; run files one at a time.
  test: { globals: true, include: ["src/**/*.test.ts"], fileParallelism: false },
});
```

- [ ] **Step 2: Write the failing test `src/config.test.ts`**

```ts
import { loadConfig, ConfigError } from "./config";

const valid = {
  HOS_DATABASE_URL: "postgresql://hos:hos@localhost:5440/hindsight_os",
  HOS_HINDSIGHT_URL: "http://localhost:8888",
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig(valid);
    expect(c.serverPort).toBe(4800);
    expect(c.hindsightUrl).toBe("http://localhost:8888");
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.hindsightUiUrl).toBeUndefined();
  });

  it("parses overrides", () => {
    const c = loadConfig({ ...valid, HOS_SERVER_PORT: "5000", HOS_HINDSIGHT_API_KEY: "k", HOS_HINDSIGHT_UI_URL: "http://localhost:3001" });
    expect(c.serverPort).toBe(5000);
    expect(c.hindsightApiKey).toBe("k");
    expect(c.hindsightUiUrl).toBe("http://localhost:3001");
  });

  it("treats empty-string values as unset", () => {
    const c = loadConfig({ ...valid, HOS_HINDSIGHT_API_KEY: "", HOS_HINDSIGHT_UI_URL: "", HOS_SERVER_PORT: "" });
    expect(c.hindsightApiKey).toBeUndefined();
    expect(c.hindsightUiUrl).toBeUndefined();
    expect(c.serverPort).toBe(4800);
  });

  it("throws a readable error listing every problem", () => {
    expect(() => loadConfig({ HOS_SERVER_PORT: "abc" })).toThrow(ConfigError);
    try {
      loadConfig({ HOS_SERVER_PORT: "abc" });
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("HOS_DATABASE_URL");
      expect(msg).toContain("HOS_SERVER_PORT");
    }
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm install && pnpm --filter @hindsight-os/server test`
Expected: FAIL with `Cannot find module './config'`.

- [ ] **Step 4: Create `src/config.ts`**

```ts
import { z } from "zod";

const EnvSchema = z.object({
  HOS_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4800),
  HOS_DATABASE_URL: z.url(),
  HOS_HINDSIGHT_URL: z.url().default("http://localhost:8888"),
  HOS_HINDSIGHT_API_KEY: z.string().min(1).optional(),
  HOS_HINDSIGHT_UI_URL: z.url().optional(),
  HOS_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export interface Config {
  serverPort: number;
  databaseUrl: string;
  hindsightUrl: string;
  hindsightApiKey: string | undefined;
  hindsightUiUrl: string | undefined;
  logLevel: "debug" | "info" | "warn" | "error";
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // .env files produce empty strings for blank lines like `HOS_HINDSIGHT_API_KEY=`; treat them as unset.
  const cleaned = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration. Fix these variables (see .env.example):\n${lines.join("\n")}`);
  }
  const e = result.data;
  return {
    serverPort: e.HOS_SERVER_PORT,
    databaseUrl: e.HOS_DATABASE_URL,
    hindsightUrl: e.HOS_HINDSIGHT_URL,
    hindsightApiKey: e.HOS_HINDSIGHT_API_KEY,
    hindsightUiUrl: e.HOS_HINDSIGHT_UI_URL,
    logLevel: e.HOS_LOG_LEVEL,
  };
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck`
Expected: 4 tests pass; typecheck exits 0.

- [ ] **Step 6: Commit**

```bash
git add apps/server pnpm-lock.yaml
git commit -m "feat(server): add validated config loading"
```

---

### Task 7: `apps/server` Postgres client

**Files:**
- Create: `apps/server/src/db/client.ts`
- Test: `apps/server/src/db/client.test.ts` (integration; requires `pnpm db:up`)

- [ ] **Step 1: Write the failing test `src/db/client.test.ts`**

```ts
import { createDb } from "./client";

const url = process.env.HOS_DATABASE_URL ?? "postgresql://hos:hos@localhost:5440/hindsight_os";

describe("db client", () => {
  it("pings the database and reports latency", async () => {
    const db = createDb(url);
    try {
      const r = await db.ping();
      expect(r.ok).toBe(true);
      expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    } finally {
      await db.close();
    }
  });

  it("reports failure for an unreachable database", async () => {
    const db = createDb("postgresql://hos:hos@localhost:1/hindsight_os", { connectTimeoutSeconds: 1 });
    try {
      const r = await db.ping();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });

  it("reports a timeout when the ping budget is exhausted", async () => {
    const db = createDb(url, { pingTimeoutMs: 0 });
    try {
      const r = await db.ping();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/timed out/);
    } finally {
      await db.close();
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm db:up && pnpm --filter @hindsight-os/server test src/db`
Expected: FAIL with `Cannot find module './client'`.

- [ ] **Step 3: Create `src/db/client.ts`**

```ts
import postgres from "postgres";
import { describeError } from "@hindsight-os/hindsight-client";

export type PingResult = { ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: string };

export interface Db {
  sql: postgres.Sql;
  ping(): Promise<PingResult>;
  close(): Promise<void>;
}

export interface DbOptions {
  /** Seconds allowed for TCP connect and auth (postgres.js connect_timeout). */
  connectTimeoutSeconds?: number;
  /** Upper bound for a ping round trip once connected, so a stuck database degrades health instead of hanging it. */
  pingTimeoutMs?: number;
}

export function createDb(url: string, options: DbOptions = {}): Db {
  const pingTimeoutMs = options.pingTimeoutMs ?? 2000;
  const sql = postgres(url, {
    max: 10,
    connect_timeout: options.connectTimeoutSeconds ?? 5,
    onnotice: () => {},
  });
  return {
    sql,
    async ping() {
      const started = performance.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Postgres ping timed out after ${pingTimeoutMs}ms`)), pingTimeoutMs);
      });
      try {
        await Promise.race([sql`select 1`, timeout]);
        return { ok: true, latencyMs: Math.round(performance.now() - started) };
      } catch (err) {
        // A refused localhost connection surfaces as an AggregateError with an empty message;
        // describeError walks it so the operator sees host, port, and code.
        const error = describeError(err) || "Postgres connection failed";
        return { ok: false, latencyMs: Math.round(performance.now() - started), error };
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await sql.end({ timeout: 2 });
    },
  };
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @hindsight-os/server test src/db`
Expected: 3 tests pass (the refused connection returns quickly, up to about 1 second).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/db
git commit -m "feat(server): add postgres client with ping"
```

---

### Task 8: `apps/server` app, error handler, health route, entrypoint

**Files:**
- Create: `apps/server/src/env.ts`, `src/log.ts`, `src/errors.ts`, `src/routes/responses.ts`, `src/routes/health.ts`, `src/app.ts`, `src/index.ts`
- Modify: `packages/shared/src/api/health.ts`, `packages/shared/src/api/errors.ts` (add `.meta({ id })` so the OpenAPI document gets named component schemas)
- Test: `apps/server/src/app.test.ts`, `apps/server/src/log.test.ts`

These files were hardened after review; the versions below are the reviewed ones. The patterns they set (typed `AppEnv`, `settle` around dependency probes, response validation that never surfaces as a client 400, the `HTTP_CODES` table, structured logging through `AppDeps.log`, `errorResponse` for documented failures) are the ones every later route module copies.

- [ ] **Step 1: Write the failing tests `src/app.test.ts` and `src/log.test.ts`**

`src/app.test.ts`:
```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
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

function deps(overrides: Partial<Parameters<typeof createApp>[0]["deps"]> = {}) {
  return {
    pingPostgres: async () => ({ ok: true as const, latencyMs: 2 }),
    pingHindsight: async () => ({ ok: true as const, latencyMs: 9 }),
    log: silentLog,
    ...overrides,
  };
}

describe("app", () => {
  it("GET /api/v1/health is ok when both dependencies are up", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      status: "ok",
      postgres: { ok: true, latencyMs: 2 },
      hindsight: { ok: true, url: "http://hs.test", latencyMs: 9 },
    });
  });

  it("GET /api/v1/health is degraded (still 200) when Hindsight is down", async () => {
    const app = createApp({
      config,
      deps: deps({ pingHindsight: async () => ({ ok: false as const, latencyMs: 2000, error: "timed out" }) }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.hindsight).toEqual({ ok: false, url: "http://hs.test", latencyMs: 2000, error: "timed out" });
  });

  it("GET /api/v1/health degrades (still 200) when a ping rejects", async () => {
    const app = createApp({
      config,
      deps: deps({
        pingHindsight: async () => {
          throw new Error("ping exploded");
        },
      }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.hindsight.ok).toBe(false);
    expect(body.hindsight.error).toContain("ping exploded");
  });

  it("maps a health payload that fails its own schema to 500 internal, not 400", async () => {
    const app = createApp({
      config,
      deps: deps({ pingPostgres: async () => ({ ok: true as const, latencyMs: -1 }) }),
    });
    const res = await app.request("/api/v1/health");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(body.error.message).toBe("Internal server error");
    expect(JSON.stringify(body)).not.toContain("fields");
  });

  it("serves the OpenAPI document with named component schemas", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/openapi.json");
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.paths["/api/v1/health"]).toBeDefined();
    expect(doc.components.schemas.HealthResponse).toBeDefined();
    expect(doc.paths["/api/v1/health"].get.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/HealthResponse",
    });
  });

  it("maps unknown routes to the error shape", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/nope");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("not_found");
    expect(typeof body.error.requestId).toBe("string");
  });

  it("maps thrown domain errors to the error shape", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/boom", () => {
      throw new NotFoundError("Company not found");
    });
    const res = await app.request("/boom");
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Company not found");
  });

  it("maps an HTTPException status to its error code", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/dupe", () => {
      throw new HTTPException(409, { message: "dupe" });
    });
    const res = await app.request("/dupe");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toBe("dupe");
  });

  it("maps an unknown thrown error to 500 without leaking its message or stack", async () => {
    const app = createApp({ config, deps: deps() });
    app.get("/kaboom", () => {
      throw new Error("kaboom");
    });
    const res = await app.request("/kaboom");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("internal");
    expect(body.error.message).toBe("Internal server error");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("kaboom");
    expect(raw).not.toContain("stack");
  });

  it("echoes a caller-supplied request id in the header and the error body", async () => {
    const app = createApp({ config, deps: deps() });
    const res = await app.request("/api/v1/nope", { headers: { "x-request-id": "abc-123" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("x-request-id")).toBe("abc-123");
    expect((await res.json()).error.requestId).toBe("abc-123");
  });

  it("applies the defaultHook to a mounted sub-router", async () => {
    const app = createApp({ config, deps: deps() });
    const sub = new OpenAPIHono<AppEnv>();
    const countRoute = createRoute({
      method: "get",
      path: "/api/v1/count",
      request: { query: z.object({ n: z.coerce.number() }) },
      responses: {
        200: { description: "A count", content: { "application/json": { schema: z.object({ n: z.number() }) } } },
      },
    });
    sub.openapi(countRoute, (c) => c.json({ n: c.req.valid("query").n }, 200));
    app.route("/", sub);

    const res = await app.request("/api/v1/count?n=abc");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fields[0].path).toBe("n");
  });
});
```

`src/log.test.ts`:
```ts
import { createLogger } from "./log";

function sink() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    log: (line: string) => out.push(line),
    error: (line: string) => err.push(line),
  };
}

describe("createLogger", () => {
  it("emits JSON with level, msg, time, and meta", () => {
    const s = sink();
    createLogger("debug", s).info("hello", { requestId: "r1" });
    expect(s.out).toHaveLength(1);
    const entry = JSON.parse(s.out[0] ?? "");
    expect(entry.level).toBe("info");
    expect(entry.msg).toBe("hello");
    expect(entry.requestId).toBe("r1");
    expect(typeof entry.time).toBe("string");
  });

  it("suppresses levels below the configured one", () => {
    const s = sink();
    const log = createLogger("warn", s);
    log.debug("nope");
    log.info("nope");
    log.warn("yep");
    expect(s.out).toEqual([]);
    expect(s.err).toHaveLength(1);
    expect(JSON.parse(s.err[0] ?? "").msg).toBe("yep");
  });

  it("writes debug and info to log, warn and error to error", () => {
    const s = sink();
    const log = createLogger("debug", s);
    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");
    expect(s.out.map((l) => JSON.parse(l).level)).toEqual(["debug", "info"]);
    expect(s.err.map((l) => JSON.parse(l).level)).toEqual(["warn", "error"]);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/server test src/app src/log`
Expected: FAIL with `Cannot find module './app'` and `Cannot find module './log'`.

- [ ] **Step 3: Add named schema ids in `packages/shared`**

In `packages/shared/src/api/health.ts` end the `HealthResponse` object with `.meta({ id: "HealthResponse" })`; in `packages/shared/src/api/errors.ts` end `ApiError` with `.meta({ id: "ApiError" })`. Run `pnpm --filter @hindsight-os/shared test` (2 pass).

- [ ] **Step 4: Create `src/env.ts` and `src/log.ts`**

`env.ts`:
```ts
import type { Logger } from "./log";

/**
 * The Hono environment every app and route module shares, so `c.get("requestId")`
 * and `c.get("log")` are typed everywhere instead of cast at each call site.
 */
export type AppEnv = { Variables: { requestId: string; log: Logger } };
```

`log.ts`:
```ts
import type { Config } from "./config";

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

type Level = Config["logLevel"];

const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * One line of JSON per event so the operator can grep and a log shipper can parse.
 * Levels below the configured one are dropped, which is what HOS_LOG_LEVEL buys you.
 */
export function createLogger(level: Level, sink: Pick<Console, "log" | "error"> = console): Logger {
  const min = RANK[level];
  const emit =
    (at: Level, write: (line: string) => void) =>
    (msg: string, meta?: Record<string, unknown>) => {
      if (RANK[at] < min) return;
      write(JSON.stringify({ level: at, msg, time: new Date().toISOString(), ...meta }));
    };
  const out = (line: string) => sink.log(line);
  const err = (line: string) => sink.error(line);
  return {
    debug: emit("debug", out),
    info: emit("info", out),
    warn: emit("warn", err),
    error: emit("error", err),
  };
}
```

- [ ] **Step 5: Create `src/errors.ts`**

```ts
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import type { ApiError, ApiErrorCode } from "@hindsight-os/shared";
import { describeError, HindsightError } from "@hindsight-os/hindsight-client";
import type { AppEnv } from "./env";

export class DomainError extends Error {
  constructor(readonly code: ApiErrorCode, readonly status: ContentfulStatusCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
  }
}
export class NotFoundError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("not_found", 404, message, details); }
}
export class ConflictError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("conflict", 409, message, details); }
}
export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) { super("validation_failed", 400, message, details); }
}

/** HTTPExceptions raised by Hono itself (and by middleware) carry only a status; map it to our vocabulary. */
const HTTP_CODES: Partial<Record<number, ApiErrorCode>> = {
  400: "validation_failed",
  404: "not_found",
  409: "conflict",
};

export function errorBody(code: ApiErrorCode, message: string, requestId: string, details?: Record<string, unknown>): ApiError {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}

export function toErrorResponse(err: unknown, c: Context<AppEnv>): Response {
  const requestId = c.get("requestId");
  if (err instanceof DomainError) {
    return c.json(errorBody(err.code, err.message, requestId, err.details), err.status);
  }
  if (err instanceof ZodError) {
    const fields = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json(errorBody("validation_failed", "Request validation failed", requestId, { fields }), 400);
  }
  if (err instanceof HindsightError) {
    const details: Record<string, unknown> = { operation: err.operation };
    if (err.bankId) details.bankId = err.bankId;
    c.get("log").warn(err.message, { requestId, operation: err.operation, ...(err.bankId ? { bankId: err.bankId } : {}) });
    return c.json(errorBody("hindsight_unavailable", err.message, requestId, details), 502);
  }
  if (err instanceof HTTPException) {
    const code = HTTP_CODES[err.status] ?? "internal";
    return c.json(errorBody(code, err.message || "Request failed", requestId), err.status);
  }
  // Unknown failure: the detail (and stack) belong in the log, never in the response.
  c.get("log").error("Unhandled error", {
    requestId,
    error: describeError(err),
    ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
  });
  return c.json(errorBody("internal", "Internal server error", requestId), 500);
}
```

- [ ] **Step 6: Create `src/routes/responses.ts` and `src/routes/health.ts`**

`responses.ts`:
```ts
import { ApiError } from "@hindsight-os/shared";

/** Reusable OpenAPI response for the single error shape; every route documents its failures with this. */
export const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: ApiError } },
});
```

`health.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { HealthResponse } from "@hindsight-os/shared";
import { describeError } from "@hindsight-os/hindsight-client";
import type { Config } from "../config";
import type { AppEnv } from "../env";
import { errorResponse } from "./responses";

export type PingResult = { ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: string };

/** A dependency probe. Implementations should resolve with `{ ok: false, error }` rather than reject; `settle` enforces that defensively. */
export type Ping = () => Promise<PingResult>;

export interface HealthDeps {
  pingPostgres: Ping;
  pingHindsight: Ping;
}

/** A rejecting probe must degrade the report, never fail the whole health request. */
async function settle(ping: Ping): Promise<PingResult> {
  try {
    return await ping();
  } catch (err) {
    return { ok: false, latencyMs: 0, error: describeError(err) };
  }
}

const route = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Health"],
  summary: "Liveness of the API and its dependencies",
  responses: {
    200: { description: "Health report", content: { "application/json": { schema: HealthResponse } } },
    500: errorResponse("Unexpected failure"),
  },
});

export function healthRoutes(config: Config, deps: HealthDeps) {
  // Route modules always bind AppEnv — never `new OpenAPIHono()` bare, or requestId and log lose their types.
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const [postgres, hindsight] = await Promise.all([settle(deps.pingPostgres), settle(deps.pingHindsight)]);
    const parsed = HealthResponse.safeParse({
      status: postgres.ok && hindsight.ok ? "ok" : "degraded",
      postgres,
      hindsight: { ...hindsight, url: config.hindsightUrl },
    });
    // Our own response failing our own schema is a server bug, not a client validation error.
    if (!parsed.success) throw new Error("Health response failed its own schema: " + parsed.error.message);
    return c.json(parsed.data, 200);
  });
  return app;
}
```

- [ ] **Step 7: Create `src/app.ts`**

```ts
import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import type { Config } from "./config";
import type { AppEnv } from "./env";
import { errorBody, toErrorResponse } from "./errors";
import type { Logger } from "./log";
import { healthRoutes, type HealthDeps } from "./routes/health";

export type AppDeps = HealthDeps & { log: Logger };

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

- [ ] **Step 8: Create `src/index.ts`**

```ts
import { serve } from "@hono/node-server";
import { pathToFileURL } from "node:url";
import { describeError, health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { createApp } from "./app";
import { loadConfig, ConfigError } from "./config";
import { createDb } from "./db/client";
import { createLogger } from "./log";

export function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const log = createLogger(config.logLevel);
  const db = createDb(config.databaseUrl);
  const app = createApp({
    config,
    deps: {
      log,
      pingPostgres: () => db.ping(),
      pingHindsight: () => hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }),
    },
  });

  const server = serve({ fetch: app.fetch, port: config.serverPort }, (info) => {
    log.info(`hindsight-os server listening on http://localhost:${info.port}`, { port: info.port });
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const force = setTimeout(() => process.exit(1), 5000);
    force.unref();
    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    } catch (err) {
      log.error("Shutdown failed", { error: describeError(err) });
      process.exitCode = 1;
    } finally {
      clearTimeout(force);
      process.exit(process.exitCode ?? 0);
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// Only boot when run directly, so tests and tooling can import this module.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
```

- [ ] **Step 9: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: shared 2 pass; server 21 pass (config 4, db 3, log 3, app 11); typecheck exits 0; lint exits 0.

- [ ] **Step 10: Boot it for real**

Run: `HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os pnpm --filter @hindsight-os/server start & sleep 3; curl -s http://localhost:4800/api/v1/health; echo; curl -s http://localhost:4800/openapi.json | head -c 400; echo; kill %1; pkill -f "src/index.ts"; sleep 1; lsof -nP -iTCP:4800 -sTCP:LISTEN || echo "4800 free"`
Expected: a JSON body with `"postgres":{"ok":true,...}` and `"hindsight":{"ok":false,...,"error":"Hindsight request failed: connect ECONNREFUSED ..."}`, `"status":"degraded"`; the OpenAPI document; then `4800 free`. (`kill %1` alone stops only the pnpm wrapper; the `pkill` removes the node child, whose command line is `node .../tsx/dist/cli.mjs src/index.ts`.)

Also verify the config failure path: with `HOS_DATABASE_URL` unset, `pnpm --filter @hindsight-os/server start; echo "exit $?"` prints the "Invalid configuration" message naming `HOS_DATABASE_URL` and exits 1.

- [ ] **Step 11: Commit**

```bash
git add apps/server/src packages/shared/src
git commit -m "feat(server): add Hono app with health route, error shape, and openapi doc"
```

---

### Task 9: Dev scripts, `.env.example`, Hindsight helper

**Files:**
- Create: `.env.example`, `scripts/check-hindsight.mjs`, `scripts/hindsight-dev.sh`, `scripts/dev.mjs`

- [ ] **Step 1: Create `.env.example`**

```bash
# Hindsight-OS local configuration. Copy to .env and adjust.
# Keep this file to plain KEY=value lines: no quotes, no inline comments, no export.

# API server port
HOS_SERVER_PORT=4800

# Web app port (3100 is commonly taken by other local tools)
HOS_WEB_PORT=3200

# Host port for the compose Postgres (5432-5436 are often taken by other local instances)
HOS_PG_PORT=5440
# HOS_DATABASE_URL and HOS_HINDSIGHT_DATABASE_URL below must use the same port as HOS_PG_PORT.

# Control-plane database (compose Postgres on HOS_PG_PORT)
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os

# Hindsight API (run it with `pnpm hindsight:dev`)
HOS_HINDSIGHT_URL=http://localhost:8888
# Port `pnpm hindsight:dev` binds Hindsight to; keep it consistent with HOS_HINDSIGHT_URL
HOS_HINDSIGHT_PORT=8888
# Optional: API key for Hindsight Cloud or a keyed local instance
# HOS_HINDSIGHT_API_KEY=
# Optional: a Hindsight control-plane UI, enables "open in Hindsight" links
# HOS_HINDSIGHT_UI_URL=http://localhost:3001

# Where the Hindsight source checkout lives (used by pnpm hindsight:dev)
HOS_HINDSIGHT_SOURCE_DIR=../hindsight/hindsight-api-slim
# Hindsight's own database on the same compose Postgres
HOS_HINDSIGHT_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight
# Hindsight needs an LLM provider for retain/reflect (not needed for provisioning or stats)
# HINDSIGHT_API_LLM_PROVIDER=openai
# HINDSIGHT_API_LLM_API_KEY=

# Log level: debug | info | warn | error
HOS_LOG_LEVEL=info
```

- [ ] **Step 2: Create `scripts/check-hindsight.mjs`**

```js
#!/usr/bin/env node
// Prints whether Hindsight is reachable and, if not, how to start it.

// Walks cause chains and AggregateErrors so the reason is "connect ECONNREFUSED ..." rather than undici's "fetch failed".
function describe(err) {
  if (err instanceof AggregateError && err.errors.length > 0) return err.errors.map(describe).join("; ");
  if (err instanceof Error) {
    if (err.cause !== undefined && err.cause !== null) return describe(err.cause);
    return err.message || err.code || err.name;
  }
  return String(err);
}

const url = process.env.HOS_HINDSIGHT_URL ?? "http://localhost:8888";
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 2000);
try {
  const res = await fetch(new URL("/health", url), { signal: controller.signal });
  if (res.ok) {
    console.log(`Hindsight is reachable at ${url}`);
    process.exit(0);
  }
  console.log(`Hindsight at ${url} answered ${res.status}. It is running but unhealthy (database down?).`);
} catch (err) {
  console.log(`Hindsight is not reachable at ${url} (${err.name === "AbortError" ? "timed out after 2s" : describe(err)}).`);
} finally {
  clearTimeout(timer);
}
console.log(`
To start Hindsight from the sibling checkout:

  pnpm hindsight:dev

The app runs without it; the web shell shows a banner until it is up.`);
process.exit(process.argv.includes("--strict") ? 1 : 0);
```

- [ ] **Step 3: Create `scripts/hindsight-dev.sh`**

```bash
#!/usr/bin/env bash
# Runs the Hindsight API from the sibling source checkout against compose Postgres.
set -euo pipefail

if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

SRC="${HOS_HINDSIGHT_SOURCE_DIR:-../hindsight/hindsight-api-slim}"
DB="${HOS_HINDSIGHT_DATABASE_URL:-postgresql://hos:hos@localhost:5440/hindsight}"
PORT="${HOS_HINDSIGHT_PORT:-8888}"

if [ ! -f "$SRC/pyproject.toml" ]; then
  echo "Hindsight source not found at $SRC. Set HOS_HINDSIGHT_SOURCE_DIR in .env." >&2
  exit 1
fi
if ! command -v uv >/dev/null; then
  echo "uv is required: https://docs.astral.sh/uv/getting-started/installation/" >&2
  exit 1
fi

echo "Starting Hindsight from $SRC on port $PORT against $DB"
cd "$SRC"
HINDSIGHT_API_DATABASE_URL="$DB" HINDSIGHT_API_PORT="$PORT" uv run hindsight-api --port "$PORT"
```

Run: `chmod +x scripts/hindsight-dev.sh`

- [ ] **Step 4: Create `scripts/dev.mjs`**

```js
#!/usr/bin/env node
// One command for local development: Postgres (compose), Hindsight check, API server, web app.
import { spawn, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// Minimal .env loader: KEY=value lines only, no quotes, no inline comments, no `export`.
// Values already present in the process environment win. hindsight-dev.sh sources the
// same file with bash, so keep .env to that simple dialect.
function loadDotEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadDotEnv();

const pgPort = process.env.HOS_PG_PORT ?? "5440";
const env = {
  HOS_SERVER_PORT: "4800",
  HOS_WEB_PORT: "3200",
  HOS_PG_PORT: pgPort,
  // Derived from HOS_PG_PORT so the two cannot drift; an explicit HOS_DATABASE_URL still wins.
  HOS_DATABASE_URL: `postgresql://hos:hos@localhost:${pgPort}/hindsight_os`,
  HOS_HINDSIGHT_URL: "http://localhost:8888",
  ...process.env,
};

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

- [ ] **Step 5: Verify the check script**

Run: `node scripts/check-hindsight.mjs; echo "exit $?"`
Expected: "Hindsight is not reachable at http://localhost:8888 (connect ECONNREFUSED ...)" followed by the start instructions, `exit 0`.

Run: `node scripts/check-hindsight.mjs --strict; echo "exit $?"`
Expected: same text, `exit 1`.

- [ ] **Step 6: Commit**

```bash
git add .env.example scripts/check-hindsight.mjs scripts/hindsight-dev.sh scripts/dev.mjs
git commit -m "chore: add dev orchestration, env example, and hindsight helper"
```

(`pnpm dev` end to end is verified in Task 15 once the web app exists.)

---

### Task 10: `packages/ui` scaffold and the token layer

**Files:**
- Create: `packages/ui/package.json`, `tsconfig.json`, `jest.config.cjs`, `jest.css-stub.cjs`, `jest.setup.ts`, `src/index.ts`, `src/lib/utils.ts`, `src/tokens.css`
- Test: `packages/ui/src/lib/utils.test.ts`

- [ ] **Step 1: Create `packages/ui/package.json`**

```json
{
  "name": "@hindsight-os/ui",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "sideEffects": ["*.css"],
  "exports": {
    ".": "./src/index.ts",
    "./tokens.css": "./src/tokens.css"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "jest"
  },
  "dependencies": {
    "@radix-ui/react-alert-dialog": "^1.1.15",
    "@radix-ui/react-checkbox": "^1.3.3",
    "@radix-ui/react-dialog": "^1.1.15",
    "@radix-ui/react-dropdown-menu": "^2.1.16",
    "@radix-ui/react-label": "^2.1.8",
    "@radix-ui/react-popover": "^1.1.15",
    "@radix-ui/react-radio-group": "^1.3.8",
    "@radix-ui/react-select": "^2.2.6",
    "@radix-ui/react-slider": "^1.3.6",
    "@radix-ui/react-slot": "^1.2.4",
    "@radix-ui/react-switch": "^1.2.6",
    "@radix-ui/react-tabs": "^1.1.13",
    "@radix-ui/react-tooltip": "^1.2.8",
    "class-variance-authority": "^0.7.1",
    "clsx": "^2.1.1",
    "cmdk": "^1.1.1",
    "lucide-react": "^0.553.0",
    "tailwind-merge": "^3.4.0"
  },
  "peerDependencies": {
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.1",
    "@testing-library/react": "^16.3.1",
    "@testing-library/user-event": "^14.6.1",
    "@types/jest": "^29.5.14",
    "@types/react": "^19.2.2",
    "@types/react-dom": "^19.2.2",
    "jest": "^29.7.0",
    "jest-environment-jsdom": "^29.7.0",
    "react": "^19.2.0",
    "react-dom": "^19.2.0",
    "ts-jest": "^29.4.6"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`, `jest.config.cjs`, `jest.setup.ts`**

`tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "types": ["jest", "@testing-library/jest-dom"]
  },
  "include": ["src", "jest.setup.ts"]
}
```

`jest.config.cjs`:
```js
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/src/**/*.test.(ts|tsx)"],
  // ts-jest runs under CommonJS; verbatimModuleSyntax is off here only because CJS output needs import elision.
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: { module: "commonjs", jsx: "react-jsx", verbatimModuleSyntax: false } }],
  },
  moduleNameMapper: { "\\.css$": "<rootDir>/jest.css-stub.cjs" },
};
```

`jest.css-stub.cjs` (an inert target for `.css` imports under Jest):
```js
module.exports = {};
```

`jest.setup.ts`:
```ts
import "@testing-library/jest-dom";

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
}
```

- [ ] **Step 3: Write the failing test `src/lib/utils.test.ts`**

```ts
import { cn, formatCompact } from "./utils";

describe("cn", () => {
  it("merges tailwind classes with the later one winning", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
    expect(cn("text-foreground", undefined, null)).toBe("text-foreground");
  });
});

describe("formatCompact", () => {
  it("abbreviates per the design spec", () => {
    expect(formatCompact(432)).toBe("432");
    expect(formatCompact(4300)).toBe("4.3k");
    expect(formatCompact(342_000)).toBe("342k");
    expect(formatCompact(1_200_000)).toBe("1.2M");
    expect(formatCompact(999_000_000)).toBe("999M");
    expect(formatCompact(null)).toBe("0");
  });

  it("promotes to the next unit when rounding would reach 1000", () => {
    expect(formatCompact(999_950)).toBe("1M");
    expect(formatCompact(999_999_999)).toBe("1B");
    expect(formatCompact(999.95)).toBe("1k");
    expect(formatCompact(950_000)).toBe("950k");
    expect(formatCompact(1_050)).toBe("1.1k");
    expect(formatCompact(-4300)).toBe("-4.3k");
  });
});
```

- [ ] **Step 4: Run it to verify it fails**

Run: `pnpm install && pnpm --filter @hindsight-os/ui test`
Expected: FAIL with `Cannot find module './utils'`.

- [ ] **Step 5: Create `src/lib/utils.ts`**

```ts
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Compact count formatting per DESIGN.md "Numerics":
 * 432, 4.3k, 342k, 1.2M, 999M. The exact value belongs in a title tooltip.
 */
export function formatCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "0";
  const abs = Math.abs(n);
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const trim = (v: number) => {
    const r = round1(v);
    return Number.isInteger(r) ? String(r) : r.toFixed(1);
  };
  // Promote to the next unit when one-decimal rounding in the smaller unit would read "1000".
  if (abs >= 1e9 || round1(abs / 1e6) >= 1000) return `${trim(n / 1e9)}B`;
  if (abs >= 1e6 || round1(abs / 1e3) >= 1000) return `${trim(n / 1e6)}M`;
  if (abs >= 1e3 || round1(abs) >= 1000) return `${trim(n / 1e3)}k`;
  return String(n);
}
```

- [ ] **Step 6: Create `src/tokens.css` from the ratified cloud-ui token layer**

The source of truth is `CLOUD_UI/src/app/globals.css`. Copy everything from the `:root {` line to the end of the file (the light block, the `.dark` block, the `@theme inline` mapping, and the font rules), then prepend a header. Do not include its `@import "tailwindcss"` or `@custom-variant` lines; those belong to the consuming app.

Run:
```bash
{
  printf '%s\n' '/* Hindsight design tokens. Source of intent: the Hindsight Make Kit via hindsight-cloud-ui globals.css.' \
    '   Consuming apps import Tailwind, declare the class-based dark variant (.dark on <html>), then import this file.' \
    '   --font-sans and --font-mono are set on <html> by next/font in the app layout. */' ''
  sed -n '/^:root {/,$p' /Users/christopher/repos/hindsight-deployment/hindsight/hindsight-cloud-ui/src/app/globals.css
} > packages/ui/src/tokens.css
grep -cE '^\s*--primary-gradient:' packages/ui/src/tokens.css
```
Expected: the final grep prints `2` (the light and dark definitions) and the file contains a `.dark {` block and an `@theme inline {` block.

Then, in `packages/ui/src/tokens.css`, delete the four-line comment above `--font-fallback` and the `--font-fallback:` declaration itself (both are inside the `:root {` block; the comment points at another repo's layout file and the variable is unused), and delete the `.reflect-answer-markdown` comment and rule block (it styles a cloud-ui feature that does not exist here). Leave the `html, body, button, ...` font rule and the Sonner and gradient utilities unchanged.

Run: `grep -c "font-fallback" packages/ui/src/tokens.css; grep -c reflect-answer-markdown packages/ui/src/tokens.css`
Expected: `0` and `0`.

- [ ] **Step 7: Create `src/index.ts`**

```ts
export { cn, formatCompact } from "./lib/utils";
```

- [ ] **Step 8: Run tests and typecheck**

Run: `pnpm --filter @hindsight-os/ui test && pnpm --filter @hindsight-os/ui typecheck`
Expected: 3 tests pass; typecheck exits 0.

- [ ] **Step 9: Commit**

```bash
git add packages/ui pnpm-lock.yaml
git commit -m "feat(ui): scaffold design system package with Hindsight tokens"
```

---

### Task 11: Port the shadcn primitives from cloud-ui verbatim

**Files:**
- Create: `packages/ui/src/components/{button,card,input,label,textarea,select,dialog,alert-dialog,dropdown-menu,popover,tooltip,tabs,table,skeleton,switch,slider,command,sheet,checkbox,radio-group}.tsx`
- Modify: `packages/ui/src/index.ts`
- Test: `packages/ui/src/components/button.test.tsx`, `packages/ui/src/components/card.test.tsx`

- [ ] **Step 1: Copy the files and rewrite their imports**

Run:
```bash
mkdir -p packages/ui/src/components
for f in button card input label textarea select dialog alert-dialog dropdown-menu popover tooltip tabs table skeleton switch slider command sheet checkbox radio-group; do
  cp "/Users/christopher/repos/hindsight-deployment/hindsight/hindsight-cloud-ui/src/components/ui/$f.tsx" "packages/ui/src/components/$f.tsx"
done
sed -i '' -e 's#"@/lib/utils"#"../lib/utils"#' -e 's#"@/components/ui/\([a-z-]*\)"#"./\1"#' packages/ui/src/components/*.tsx
grep -rn '"@/' packages/ui/src/components/ && echo "LEFTOVER ALIAS IMPORTS" || echo "imports rewritten"
```
Expected: `imports rewritten`.

- [ ] **Step 2: Write the failing tests**

`src/components/button.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import { Button } from "./button";

describe("Button", () => {
  it("renders the gradient variant with the brand classes", () => {
    render(<Button variant="gradient">Hire agent</Button>);
    const b = screen.getByRole("button", { name: "Hire agent" });
    expect(b.className).toContain("bg-primary-gradient");
    expect(b.className).toContain("font-semibold");
  });

  it("renders as a child element when asChild is set", () => {
    render(<Button asChild><a href="/x">Go</a></Button>);
    expect(screen.getByRole("link", { name: "Go" })).toBeInTheDocument();
  });
});
```

`src/components/card.test.tsx`:
```tsx
import { render } from "@testing-library/react";
import { Card } from "./card";

describe("Card", () => {
  it("uses the 16px radius and token border", () => {
    const { container } = render(<Card>x</Card>);
    const el = container.firstElementChild as HTMLElement;
    expect(el.className).toContain("rounded-[16px]");
    expect(el.className).toContain("border-border");
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @hindsight-os/ui test`
Expected: the two new test files fail only if `index.ts` exports are missing; they import directly, so expect PASS for these two and continue. (If `command.tsx` fails to compile under Jest because `cmdk` is ESM-only, add `transformIgnorePatterns: ["/node_modules/(?!cmdk)/"]` to `jest.config.cjs`.)

- [ ] **Step 4: Export everything from `src/index.ts`**

```ts
export { cn, formatCompact } from "./lib/utils";
export * from "./components/button";
export * from "./components/card";
export * from "./components/input";
export * from "./components/label";
export * from "./components/textarea";
export * from "./components/select";
export * from "./components/dialog";
export * from "./components/alert-dialog";
export * from "./components/dropdown-menu";
export * from "./components/popover";
export * from "./components/tooltip";
export * from "./components/tabs";
export * from "./components/table";
export * from "./components/skeleton";
export * from "./components/switch";
export * from "./components/slider";
export * from "./components/command";
export * from "./components/sheet";
export * from "./components/checkbox";
export * from "./components/radio-group";
```

- [ ] **Step 5: Typecheck and test**

Run: `pnpm --filter @hindsight-os/ui typecheck && pnpm --filter @hindsight-os/ui test`
Expected: typecheck exits 0; all tests pass; lint exits 0 after one known edit: `command.tsx` carries a plain DOM attribute `cmdk-input-wrapper=""` that `react/no-unknown-property` rejects, so change it to a spread, `{...{ "cmdk-input-wrapper": "" }}`, which is identical at runtime.

- [ ] **Step 6: Commit**

```bash
git add packages/ui/src
git commit -m "feat(ui): port shadcn primitives from hindsight-cloud-ui"
```

---

### Task 12: Build the Kit-specified primitives (badge, icon-button, avatar, stat-tile, announcement-banner)

These are implemented to the Hindsight Make Kit values recorded in DESIGN.md rather than copied, because cloud-ui has not aligned them yet.

**Files:**
- Create: `packages/ui/src/components/badge.tsx`, `icon-button.tsx`, `avatar.tsx`, `stat-tile.tsx`, `announcement-banner.tsx`
- Modify: `packages/ui/src/index.ts`
- Test: `packages/ui/src/components/badge.test.tsx`, `stat-tile.test.tsx`, `avatar.test.tsx`, `icon-button.test.tsx`, `announcement-banner.test.tsx`

- [ ] **Step 1: Write the failing tests**

`badge.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import { Badge } from "./badge";

describe("Badge", () => {
  it("applies the three-layer rule for success", () => {
    render(<Badge variant="success">Active</Badge>);
    const el = screen.getByText("Active");
    expect(el.className).toContain("bg-success/10");
    expect(el.className).toContain("border-success/20");
    expect(el.className).toContain("text-success");
  });
  it("renders a status dot when asked", () => {
    render(<Badge variant="info" dot>Running</Badge>);
    expect(screen.getByTestId("badge-dot")).toBeInTheDocument();
  });
});
```

`stat-tile.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import { StatTile } from "./stat-tile";

describe("StatTile", () => {
  it("formats the value compactly and exposes the exact value", () => {
    render(<StatTile label="Memories" value={244200} />);
    const v = screen.getByText("244.2k");
    expect(v).toHaveAttribute("title", "244,200");
    expect(v.className).toContain("tabular-nums");
  });
  it("pairs a trend with an icon", () => {
    render(<StatTile label="Open tasks" value={48} trend="+12%" trendDirection="up" />);
    expect(screen.getByText("+12%").parentElement?.querySelector("svg")).not.toBeNull();
  });
});
```

`avatar.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import { Avatar } from "./avatar";

describe("Avatar", () => {
  it("renders initials on the brand gradient", () => {
    render(<Avatar name="Chris Latimer" />);
    const el = screen.getByLabelText("Chris Latimer");
    expect(el.textContent).toBe("CL");
    expect(el.className).toContain("bg-primary-gradient");
  });
});
```

`icon-button.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import { IconButton } from "./icon-button";

describe("IconButton", () => {
  it("is 28px, rounded-xl, and exposes the active state", () => {
    render(<IconButton aria-label="Toggle" active><span>i</span></IconButton>);
    const b = screen.getByRole("button", { name: "Toggle" });
    expect(b.className).toContain("size-7");
    expect(b.className).toContain("rounded-xl");
    expect(b).toHaveAttribute("data-active", "true");
    expect(b).toHaveAttribute("type", "button");
  });
});
```

`announcement-banner.test.tsx`:
```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AnnouncementBanner } from "./announcement-banner";

describe("AnnouncementBanner", () => {
  it("fires dismiss and cta callbacks", async () => {
    const onDismiss = jest.fn();
    const onCta = jest.fn();
    render(<AnnouncementBanner title="Hindsight unreachable" cta={{ label: "Retry", onClick: onCta }} onDismiss={onDismiss} tone="warning" />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onCta).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("uses the gradient strip and status role for brand tone", () => {
    render(<AnnouncementBanner title="New" />);
    expect(screen.getByRole("status").className).toContain("bg-primary-gradient");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @hindsight-os/ui test`
Expected: five test files FAIL with `Cannot find module`.

- [ ] **Step 3: Create `badge.tsx`**

```tsx
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

// Kit three-layer rule: background at 10% opacity, border at 20%, text at full color.
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4",
  {
    variants: {
      variant: {
        default: "bg-primary/10 border-primary/20 text-primary",
        success: "bg-success/10 border-success/20 text-success",
        warning: "bg-warning/10 border-warning/20 text-warning",
        destructive: "bg-danger/10 border-danger/20 text-danger",
        info: "bg-info/10 border-info/20 text-info",
        neutral: "bg-neutral/10 border-neutral/20 text-muted-foreground",
        outline: "bg-transparent border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  /** Adds a 6px dot before the label for live status. */
  dot?: boolean;
}

export function Badge({ className, variant, dot = false, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? <span data-testid="badge-dot" aria-hidden className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

export { badgeVariants };
```

- [ ] **Step 4: Create `icon-button.tsx`**

```tsx
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

// Kit rule: always 28x28, rounded-xl. `primary` (gradient) is reserved for the identity slot.
const iconButtonVariants = cva(
  "inline-flex size-7 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 cursor-pointer",
  {
    variants: {
      variant: {
        ghost: "text-muted-foreground hover:bg-accent hover:text-accent-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground",
        outline: "border border-border bg-card text-foreground hover:bg-accent",
        primary: "bg-primary-gradient text-fg-on-accent shadow-sm hover:opacity-90",
      },
    },
    defaultVariants: { variant: "ghost" },
  },
);

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof iconButtonVariants> {
  /** Required: icon-only buttons need an accessible name. */
  "aria-label": string;
  active?: boolean;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant, active = false, type = "button", ...props }, ref) => (
    <button ref={ref} type={type} data-active={active} className={cn(iconButtonVariants({ variant }), className)} {...props} />
  ),
);
IconButton.displayName = "IconButton";

export { iconButtonVariants };
```

- [ ] **Step 5: Create `avatar.tsx`**

```tsx
import * as React from "react";
import { cn } from "../lib/utils";

const sizes = { xs: "size-5 text-[9px]", sm: "size-6 text-[10px]", md: "size-8 text-[12px]", lg: "size-10 text-[14px]" } as const;

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  name: string;
  size?: keyof typeof sizes;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

/** Identity surface: initials on the brand gradient (DESIGN.md "Brand gradient"). */
export function Avatar({ name, size = "md", className, ...props }: AvatarProps) {
  return (
    <span
      role="img"
      aria-label={name}
      className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full bg-primary-gradient font-semibold text-fg-on-accent", sizes[size], className)}
      {...props}
    >
      {initialsOf(name)}
    </span>
  );
}
```

- [ ] **Step 6: Create `stat-tile.tsx`**

```tsx
import * as React from "react";
import { TrendingDown, TrendingUp, Minus } from "lucide-react";
import { cn, formatCompact } from "../lib/utils";

export interface StatTileProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  value: number;
  trend?: string;
  trendDirection?: "up" | "down" | "neutral";
  icon?: React.ReactNode;
  /** Tailwind background class for the 40px icon badge, e.g. "bg-info/10". */
  iconBadgeClassName?: string;
}

const trendColor = { up: "text-success", down: "text-danger", neutral: "text-muted-foreground" } as const;
const TrendIcon = { up: TrendingUp, down: TrendingDown, neutral: Minus } as const;

/** Kit StatTile: 22px semibold tabular value, 11px label, trend always paired with an icon. */
export function StatTile({ label, value, trend, trendDirection = "neutral", icon, iconBadgeClassName, className, ...props }: StatTileProps) {
  const Icon = TrendIcon[trendDirection];
  return (
    <div className={cn("flex items-center gap-3 rounded-[16px] border border-border bg-card p-[21px]", className)} {...props}>
      {icon ? (
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[12px] [&_svg]:size-[18px]", iconBadgeClassName ?? "bg-primary/10 text-primary")}>
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="flex items-baseline gap-2">
          <span title={value.toLocaleString("en-US")} className="text-[22px] font-semibold leading-[22px] tracking-[-0.55px] tabular-nums text-foreground">
            {formatCompact(value)}
          </span>
          {trend ? (
            <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium", trendColor[trendDirection])}>
              <Icon className="size-3" aria-hidden />
              {trend}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 7: Create `announcement-banner.tsx`**

```tsx
"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../lib/utils";
import { IconButton } from "./icon-button";

export interface AnnouncementBannerProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  description?: string;
  cta?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  /** "brand" is the Kit gradient strip; "warning" is the flat warning tint used for outages. */
  tone?: "brand" | "warning";
}

export function AnnouncementBanner({ title, description, cta, onDismiss, tone = "brand", className, ...props }: AnnouncementBannerProps) {
  return (
    <div
      role={tone === "warning" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-3 px-4 py-2 text-[13px]",
        tone === "brand" ? "bg-primary-gradient text-fg-on-accent" : "bg-warning/10 border-b border-warning/20 text-foreground",
        className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{title}</span>
        {description ? <span className={cn("ml-2", tone === "brand" ? "opacity-90" : "text-muted-foreground")}>{description}</span> : null}
      </div>
      {cta ? (
        // Translucent white overlays are the one non-token color: a mode-invariant overlay on the mode-invariant brand gradient.
        <button type="button" onClick={cta.onClick} className={cn("shrink-0 rounded-xl px-3 py-1 text-[11px] font-semibold", tone === "brand" ? "bg-white/15 hover:bg-white/25" : "border border-border bg-card hover:bg-accent")}>
          {cta.label}
        </button>
      ) : null}
      {onDismiss ? (
        // Translucent white overlays are the one non-token color: a mode-invariant overlay on the mode-invariant brand gradient.
        <IconButton aria-label="Dismiss" variant="ghost" onClick={onDismiss} className={tone === "brand" ? "text-fg-on-accent hover:bg-white/15 hover:text-fg-on-accent" : undefined}>
          <X />
        </IconButton>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 8: Add exports to `src/index.ts`**

Append:
```ts
export * from "./components/badge";
export * from "./components/icon-button";
export * from "./components/avatar";
export * from "./components/stat-tile";
export * from "./components/announcement-banner";
```

- [ ] **Step 9: Typecheck and test**

Run: `pnpm --filter @hindsight-os/ui typecheck && pnpm --filter @hindsight-os/ui test`
Expected: typecheck 0; 14 tests pass across 8 files (utils 3, button 2, card 1, badge 2, stat-tile 2, avatar 1, icon-button 1, announcement-banner 2).

- [ ] **Step 10: Commit**

```bash
git add packages/ui/src
git commit -m "feat(ui): add badge, icon button, avatar, stat tile, and announcement banner per the Kit"
```

---

### Task 13: Design-token lint

**Files:**
- Create: `scripts/check-design-tokens.mjs`
- Test: `scripts/check-design-tokens.test.mjs`

- [ ] **Step 1: Write the failing test `scripts/check-design-tokens.test.mjs`**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { findViolations } from "./check-design-tokens.mjs";

test("flags raw hex, font-bold, border-gray, palette colors, and emoji in tsx", () => {
  const src = [
    'const a = "bg-[#0074d9]";',
    'const b = "font-bold";',
    'const c = "border-gray-200";',
    'const d = "text-zinc-400 bg-red-500";',
    'const e = "🚀 Launch";',
    'const ok = "bg-primary-gradient text-muted-foreground border-border font-semibold";',
  ].join("\n");
  const v = findViolations("x.tsx", src);
  const rules = v.map((x) => x.rule).sort();
  assert.deepEqual(rules, ["emoji", "font-bold", "gray-border", "palette-color", "palette-color", "raw-hex"].sort());
  assert.equal(v.find((x) => x.rule === "raw-hex").line, 1);
});

test("allows the chart palette hexes and tokens.css", () => {
  assert.equal(findViolations("tokens.css", "--x: #ff0000;").length, 0);
  assert.equal(findViolations("chart.tsx", 'const s = "bg-[#2C82F5]"; // chart-world').length, 0);
});

test("catches gradient stops, 4-digit hex, and hex in non-token css; keeps tokens.css exempt", () => {
  const v = findViolations("y.tsx", 'const g = "from-red-500 via-amber-400 to-blue-600 bg-[#fff8]";');
  assert.deepEqual(v.map((x) => x.rule).sort(), ["palette-color", "palette-color", "palette-color", "raw-hex"]);
  assert.equal(findViolations("component.css", ".x { color: #123456; }").length, 1);
  assert.equal(findViolations("packages/ui/src/tokens.css", ".x { color: #123456; }").length, 0);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test:scripts`
Expected: FAIL (cannot find `./check-design-tokens.mjs`).

- [ ] **Step 3: Create `scripts/check-design-tokens.mjs`**

```js
#!/usr/bin/env node
// Enforces DESIGN.md "Patterns to avoid" over apps/web/src and packages/ui/src.
import { readdirSync, readFileSync, statSync, realpathSync } from "node:fs";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";

// Chart palette hexes are allowed because the color IS the data identity (DESIGN.md "Chart palette").
const CHART_PALETTE = new Set(["#2c82f5", "#10b981", "#8b5cf6", "#f59e0b", "#009296", "#ec4899", "#2b7fff", "#8e51ff", "#00bba7"]);

const PALETTE_NAMES = "(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)";

// Line-based regexes: a hex-looking fragment in a comment or href is a known false positive; mark the line token-lint-ignore.
const RULES = [
  { rule: "raw-hex", re: /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g, allow: (m) => CHART_PALETTE.has(m.toLowerCase()) },
  { rule: "font-bold", re: /\bfont-bold\b/g },
  { rule: "gray-border", re: /\bborder-gray-\d{2,3}\b/g },
  { rule: "palette-color", re: new RegExp(`\\b(?:bg|text|border|ring|fill|stroke|from|via|to)-${PALETTE_NAMES}-\\d{2,3}\\b`, "g") },
  { rule: "emoji", re: /\p{Extended_Pictographic}/gu },
];

export function findViolations(file, source) {
  if (basename(file) === "tokens.css") return [];
  const out = [];
  const lines = source.split("\n");
  lines.forEach((line, i) => {
    if (line.includes("token-lint-ignore")) return;
    for (const r of RULES) {
      for (const m of line.matchAll(r.re)) {
        if (r.allow?.(m[0])) continue;
        // "border-gray" is also matched by palette-color; report it once under its specific rule.
        if (r.rule === "palette-color" && /^border-gray-/.test(m[0])) continue;
        out.push({ file, line: i + 1, rule: r.rule, match: m[0] });
      }
    }
  });
  return out;
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (name === "node_modules" || name === ".next" || name === "dist") continue;
      walk(p, acc);
    } else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      acc.push(p);
    }
  }
  return acc;
}

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const roots = ["apps/web/src", "packages/ui/src"].filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } });
  const violations = roots.flatMap((root) => walk(root).flatMap((f) => findViolations(f, readFileSync(f, "utf8"))));
  if (violations.length === 0) {
    console.log(`token lint: ok (${roots.join(", ")})`);
    process.exit(0);
  }
  for (const v of violations) console.error(`${v.file}:${v.line} [${v.rule}] ${v.match}`);
  console.error(`\ntoken lint: ${violations.length} violation(s). See DESIGN.md "Patterns to avoid". Use /* token-lint-ignore */ on a line only for a deliberate exception.`);
  process.exit(1);
}
```

- [ ] **Step 4: Run the test and the lint**

Run: `pnpm test:scripts && pnpm lint:tokens`
Expected: 3 tests pass; `token lint: ok (packages/ui/src)`.

If the lint reports violations inside the ported primitives (for example `hover:border-[rgba(...)]` is fine, but a `text-red-500` would not be), fix the primitive to use a token class; cloud-ui's ported files are expected to be clean.

- [ ] **Step 5: Commit**

```bash
git add scripts/check-design-tokens.mjs scripts/check-design-tokens.test.mjs
git commit -m "chore: add design token lint"
```

---

### Task 14: `apps/web` scaffold with theme, i18n, and the design showcase

**Files:**
- Create: `apps/web/package.json`, `next.config.ts`, `postcss.config.mjs`, `tsconfig.json`, `jest.config.cjs`, `jest.setup.ts`, `next-env.d.ts` (generated), `src/app/globals.css`, `src/app/[locale]/layout.tsx`, `src/app/[locale]/page.tsx`, `src/app/[locale]/dev/design/page.tsx`, `src/lib/theme-context.tsx`, `src/lib/theme-init-script.ts`, `src/lib/query-provider.tsx`, `src/components/theme-toggle.tsx`, `src/i18n/config.ts`, `src/i18n/routing.ts`, `src/i18n/request.ts`, `src/i18n/navigation.ts`, `src/messages/en.json`, `src/proxy.ts`
- Test: `apps/web/src/app/[locale]/page.test.tsx`

- [ ] **Step 1: Create `apps/web/package.json`**

```json
{
  "name": "@hindsight-os/web",
  "version": "0.0.0",
  "private": true,
  "scripts": {
    "dev": "next dev -p ${PORT:-3200}",
    "build": "next build",
    "start": "next start -p ${PORT:-3200}",
    "typecheck": "tsc --noEmit",
    "test": "jest"
  },
  "dependencies": {
    "@hindsight-os/shared": "workspace:*",
    "@hindsight-os/ui": "workspace:*",
    "@tailwindcss/postcss": "^4.1.17",
    "@tanstack/react-query": "^5.90.13",
    "lucide-react": "^0.553.0",
    "next": "^16.3.6",
    "next-intl": "^4.12.0",
    "postcss": "^8.5.18",
    "react": "^19.2.0",
    "react-dom": "^19.2.0",
    "sonner": "^2.0.7",
    "tailwindcss": "^4.1.17"
  },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.1",
    "@testing-library/react": "^16.3.1",
    "@testing-library/user-event": "^14.6.1",
    "@types/jest": "^29.5.14",
    "@types/node": "^24.10.0",
    "@types/react": "^19.2.2",
    "@types/react-dom": "^19.2.2",
    "jest": "^29.7.0",
    "jest-environment-jsdom": "^29.7.0",
    "typescript": "^5.9.3"
  }
}
```

- [ ] **Step 2: Create `next.config.ts`, `postcss.config.mjs`, `tsconfig.json`**

`next.config.ts`:
```ts
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  transpilePackages: ["@hindsight-os/ui", "@hindsight-os/shared"],
};

export default withNextIntl(nextConfig);
```

`postcss.config.mjs`:
```js
const config = { plugins: { "@tailwindcss/postcss": {} } };
export default config;
```

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "skipLibCheck": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "react-jsx",
    "incremental": true,
    "types": ["jest", "@testing-library/jest-dom"],
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Create `jest.config.cjs` and `jest.setup.ts`**

`jest.config.cjs`:
```js
const nextJest = require("next/jest");
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/src/**/*.test.(ts|tsx)"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    "^@hindsight-os/ui$": "<rootDir>/../../packages/ui/src/index.ts",
    "^@hindsight-os/shared$": "<rootDir>/../../packages/shared/src/index.ts",
  },
  transformIgnorePatterns: ["/node_modules/(?!(cmdk)/)"],
};

module.exports = createJestConfig(config);
```

`jest.setup.ts`:
```ts
import "@testing-library/jest-dom";
import mockMessages from "./src/messages/en.json";

type Node = string | { [k: string]: Node };
// Prefixed `mock*` so jest.mock factories may reference them under any transform.
const mockGet = (obj: Node, path: string): Node | undefined =>
  path.split(".").reduce<Node | undefined>((cur, k) => (cur && typeof cur === "object" ? cur[k] : undefined), obj);

jest.mock("next-intl", () => ({
  useTranslations: (ns?: string) => {
    const section = ns ? mockGet(mockMessages as Node, ns) : (mockMessages as Node);
    const t = (key: string, values?: Record<string, string | number>) => {
      let v = mockGet(section as Node, key);
      if (typeof v !== "string") return key;
      for (const [k, val] of Object.entries(values ?? {})) v = v.replace(new RegExp(`\\{${k}\\}`, "g"), String(val));
      return v;
    };
    t.rich = t;
    return t;
  },
  useLocale: () => "en",
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
  hasLocale: () => true,
}));

jest.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => {
    const React = require("react");
    return React.createElement("a", { href, ...props }, children);
  },
  redirect: jest.fn(),
  usePathname: () => "/",
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
}
```

- [ ] **Step 4: Create the i18n files and messages**

`src/i18n/config.ts`:
```ts
export const locales = ["en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
```

`src/i18n/routing.ts`:
```ts
import { defineRouting } from "next-intl/routing";
import { locales, defaultLocale } from "./config";

export const routing = defineRouting({ locales, defaultLocale, localePrefix: "as-needed" });
```

`src/i18n/request.ts`:
```ts
import { getRequestConfig } from "next-intl/server";
import { hasLocale } from "next-intl";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const messages = (await import(`../messages/${locale}.json`)).default;
  return { locale, messages };
});
```

`src/i18n/navigation.ts`:
```ts
import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
```

`src/proxy.ts` (Next 16 deprecates the `middleware` file name in favor of `proxy`; next-intl 4.12 supports it):
```ts
import createMiddleware from "next-intl/middleware";
import { routing } from "@/i18n/routing";

export default createMiddleware(routing);

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
```

`src/messages/en.json`:
```json
{
  "app": { "name": "Hindsight OS" },
  "home": {
    "title": "Hindsight OS",
    "subtitle": "A company of agents with Hindsight as its memory.",
    "designLink": "Open the design showcase"
  },
  "theme": { "toggle": "Toggle theme" },
  "design": {
    "title": "Design showcase",
    "subtitle": "Every primitive, in the current theme. Toggle the theme to check both."
  }
}
```

- [ ] **Step 5: Create `src/app/globals.css`**

```css
@import "tailwindcss";

/* Class-based dark mode: ThemeProvider toggles `.dark` on <html>. */
@custom-variant dark (&:where(.dark, .dark *));

/* Tailwind must scan the design system package for class names. */
@source "../../../../packages/ui/src";

@import "@hindsight-os/ui/tokens.css";
```

- [ ] **Step 6: Create the theme, provider, and toggle files**

`src/lib/theme-init-script.ts`:
```ts
/** Runs before paint as the first <body> child so a dark-mode user never sees a light flash. Keep in sync with theme-context.tsx. */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var saved = localStorage.getItem('hos-theme');
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {}
})();
`;
```

`src/lib/theme-context.tsx`:
```tsx
"use client";

import { createContext, useContext, useEffect, useState } from "react";

type Theme = "light" | "dark";
const STORAGE_KEY = "hos-theme";

const ThemeContext = createContext<{ theme: Theme; toggleTheme: () => void } | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    let initial: Theme = "light";
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as Theme | null;
      initial = saved ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    } catch {}
    setTheme(initial);
    document.documentElement.classList.toggle("dark", initial === "dark");
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === "light" ? "dark" : "light";
    setTheme(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
    document.documentElement.classList.toggle("dark", next === "dark");
  };

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}
```

`src/lib/query-provider.tsx`:
```tsx
"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
```

`src/components/theme-toggle.tsx`:
```tsx
"use client";

import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconButton } from "@hindsight-os/ui";
import { useTheme } from "@/lib/theme-context";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const t = useTranslations("theme");
  return (
    <IconButton aria-label={t("toggle")} onClick={toggleTheme}>
      {theme === "dark" ? <Sun /> : <Moon />}
    </IconButton>
  );
}
```

- [ ] **Step 7: Create the layout and pages**

`src/app/[locale]/layout.tsx`:
```tsx
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Toaster } from "sonner";
import { routing } from "@/i18n/routing";
import { ThemeProvider } from "@/lib/theme-context";
import { THEME_INIT_SCRIPT } from "@/lib/theme-init-script";
import { QueryProvider } from "@/lib/query-provider";
import "../globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-sans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = { title: "Hindsight OS" };

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <html lang={locale} className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="bg-background text-foreground">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <QueryProvider>
          <ThemeProvider>
            <NextIntlClientProvider>{children}</NextIntlClientProvider>
            <Toaster richColors closeButton position="top-right" />
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
```

`src/app/[locale]/page.tsx`:
```tsx
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

export default function HomePage() {
  const t = useTranslations("home");
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1024px] flex-col gap-6 px-6 py-16 xl:max-w-[1280px] 2xl:max-w-[1440px]">
      <div className="flex items-center justify-between">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("title")}</h1>
        <ThemeToggle />
      </div>
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      <div>
        <Button variant="gradient" asChild>
          <Link href="/dev/design">{t("designLink")}</Link>
        </Button>
      </div>
    </main>
  );
}
```

`src/app/[locale]/dev/design/page.tsx`:
```tsx
import { Brain, FolderOpen, Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  AnnouncementBanner, Avatar, Badge, Button, Card, CardContent, CardHeader, CardTitle, IconButton, Input, Label,
  Skeleton, StatTile, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger,
} from "@hindsight-os/ui";
import { ThemeToggle } from "@/components/theme-toggle";

export default function DesignShowcasePage() {
  const t = useTranslations("design");
  return (
    <main className="mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-10 xl:max-w-[1280px] 2xl:max-w-[1440px]">
      <AnnouncementBanner title="Announcement" description="The only place the banner gradient appears." />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("title")}</h1>
          <p className="text-[13px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <ThemeToggle />
      </div>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatTile label="Memories" value={244200} icon={<Brain />} iconBadgeClassName="bg-info/10 text-info" trend="+4.1%" trendDirection="up" />
        <StatTile label="Documents" value={1180} icon={<FolderOpen />} iconBadgeClassName="bg-chart-observations/10 text-chart-observations" />
        <StatTile label="Links" value={53000} icon={<Link2 />} iconBadgeClassName="bg-chart-semantic/10 text-chart-semantic" trend="-2%" trendDirection="down" />
      </section>

      <Card>
        <CardHeader><CardTitle className="text-[16px]">Buttons and badges</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button variant="gradient">Primary action</Button>
          <Button variant="outline">Secondary</Button>
          <Button variant="secondary">Supporting</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <IconButton aria-label="Example icon button"><Brain /></IconButton>
          <Badge>Default</Badge>
          <Badge variant="success" dot>Active</Badge>
          <Badge variant="warning">Paused</Badge>
          <Badge variant="destructive">Failed</Badge>
          <Badge variant="info" dot>Running</Badge>
          <Badge variant="outline">Outline</Badge>
          <Avatar name="Chris Latimer" />
          <Avatar name="Ada" size="sm" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-[16px]">Form and tabs</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex max-w-sm flex-col gap-2">
            <Label htmlFor="name">Agent name</Label>
            <Input id="name" placeholder="Researcher" />
          </div>
          <Tabs defaultValue="a">
            <TabsList><TabsTrigger value="a">Thread</TabsTrigger><TabsTrigger value="b">Documents</TabsTrigger></TabsList>
            <TabsContent value="a" className="text-[13px] text-muted-foreground">Thread content</TabsContent>
            <TabsContent value="b" className="text-[13px] text-muted-foreground">Documents content</TabsContent>
          </Tabs>
          <Skeleton className="h-6 w-40" />
        </CardContent>
      </Card>

      <Table>
        <TableHeader><TableRow><TableHead>Agent</TableHead><TableHead>Title</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>
          <TableRow><TableCell>Producer</TableCell><TableCell>Channel lead</TableCell><TableCell><Badge variant="success" dot>Active</Badge></TableCell></TableRow>
          <TableRow><TableCell>Researcher</TableCell><TableCell>Topics and facts</TableCell><TableCell><Badge variant="warning">Paused</Badge></TableCell></TableRow>
        </TableBody>
      </Table>
    </main>
  );
}
```

- [ ] **Step 8: Write the failing page test `src/app/[locale]/page.test.tsx`**

```tsx
import { render, screen } from "@testing-library/react";
import { ThemeProvider } from "@/lib/theme-context";
import HomePage from "./page";

describe("HomePage", () => {
  it("renders the product name and the design link", () => {
    render(<ThemeProvider><HomePage /></ThemeProvider>);
    expect(screen.getByRole("heading", { name: "Hindsight OS" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the design showcase" })).toHaveAttribute("href", "/dev/design");
  });
});
```

- [ ] **Step 9: Install, test, typecheck, lint**

Run: `pnpm install && pnpm --filter @hindsight-os/web test`
Expected: 1 test passes. (`next-env.d.ts` is generated by the first `next` run; if `typecheck` complains it is missing, run `pnpm --filter @hindsight-os/web exec next typegen` or start dev once.)

Run: `pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: all exit 0; token lint reports `ok (apps/web/src, packages/ui/src)`.

- [ ] **Step 10: Run the app and check both themes**

Run: `pnpm --filter @hindsight-os/web dev & sleep 8; curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3200/; curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3200/dev/design; kill %1; pkill -f "next dev"; sleep 1; lsof -nP -iTCP:3200 -sTCP:LISTEN || echo "3200 free"`
Expected: `200` twice, then `3200 free`. A cold first compile can take longer than 8 seconds; if a curl prints `000`, wait a few seconds and repeat the two curls before killing.

Open http://localhost:3200/dev/design in a browser. Verify: Inter renders (no serif fallback), cards are white on `#F3F5F9` in light mode, toggling the theme switches to the navy palette with blue-tinted hairline borders, the gradient appears only on the primary button, banner, active icon button, and avatars.

- [ ] **Step 11: Commit**

```bash
git add apps/web pnpm-lock.yaml
git commit -m "feat(web): scaffold Next.js app with Hindsight theme, i18n, and design showcase"
```

---

### Task 15: `pnpm dev` end to end and the health banner check

**Files:**
- Modify: `README.md` (only if a command changed)

- [ ] **Step 1: Run the whole stack**

Run: `cp -n .env.example .env; pnpm dev`
Expected output, in order: "▸ Starting Postgres", "▸ Waiting for Postgres", "▸ Checking Hindsight" followed by the not-reachable notice, "▸ Starting server on :4800 and web on :3200", then the server line `hindsight-os server listening on http://localhost:4800` and Next's ready line.

- [ ] **Step 2: Verify from a second terminal**

Run: `curl -s http://localhost:4800/api/v1/health | python3 -m json.tool`
Expected: `"status": "degraded"`, `postgres.ok: true`, `hindsight.ok: false` with an error string.

Run: `curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3200/dev/design`
Expected: `200`.

- [ ] **Step 3: Optionally verify with Hindsight running**

Only if the sibling checkout exists: in a third terminal run `pnpm hindsight:dev`, wait for "Uvicorn running", then repeat Step 2's first command.
Expected: `"status": "ok"` and `hindsight.ok: true`.

- [ ] **Step 4: Stop everything**

Ctrl-C the `pnpm dev` terminal. Run: `pnpm db:down`
Expected: the container stops; the volume is kept.

- [ ] **Step 5: Commit any README fix**

```bash
git add README.md
git commit -m "docs: confirm local run instructions" || true
```

---

### Task 16: CI workflow

**Files:**
- Create: `.github/workflows/ci.yml`

- [ ] **Step 1: Create the workflow**

```yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:

jobs:
  check:
    runs-on: ubuntu-latest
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
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm lint
      - run: pnpm lint:tokens
      - run: pnpm test
      - run: pnpm test:scripts
```

- [ ] **Step 2: Run the same sequence locally**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: run typecheck, lint, token lint, and tests"
```

---

## Done when

- `pnpm check` is green locally.
- `pnpm dev` boots Postgres, the API, and the web app; `/api/v1/health` reports Postgres up and Hindsight down (or up when started).
- `/dev/design` renders every primitive correctly in both themes with no raw hex, `font-bold`, or palette classes anywhere in `apps/web/src` or `packages/ui/src`.

## Next plan

Phase 2: shared schemas for companies, agents, and org chart; Drizzle schema and migrations in `packages/db`; seed of the local operator user; server routes for companies, agents, and org chart with Vitest coverage against compose Postgres.
