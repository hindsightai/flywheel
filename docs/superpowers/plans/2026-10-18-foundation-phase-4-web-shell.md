# Foundation Phase 4: Web Shell, Create-Company Flow, Agents and Org Chart Pages — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `foundation-phase-4`; merged to main.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put a usable web app in front of the phase 2 API: the Hindsight-styled shell (header with company switcher, collapsible sidebar, ⌘K palette, theme toggle, Hindsight-outage banner), a typed API client over the shared Zod schemas with TanStack Query hooks, the create-company flow, the agents table with the Hire agent dialog, the agent page with charter editor, context pane, memory scope card and retire, the org chart tree, the company settings page with the live Memory card and delete, and placeholder pages for everything phase 5 fills in, so that no sidebar item ever 404s. Every page has loading, empty, error, and populated states; every state has a Jest test with the API mocked; `pnpm check` stays green.

**Architecture:** `apps/web/src/lib/api/` is the only place that knows URLs: one `apiFetch` hits `/api/v1/...` same-origin (a Next rewrite proxies it to the Hono server, so there is no CORS), parses every response with the schemas from `@hindsight-os/shared`, and maps the server's `{ error: { code, message, details?, requestId } }` to a typed `ApiClientError`. Per-resource modules (health, me, companies, agents, org chart, memory) export plain fetchers plus TanStack Query hooks keyed by `lib/api/keys.ts`. Route files under `app/[locale]/` are thin server components (`await params`, `setRequestLocale`) that render client page components; the client components own data fetching through the hooks, so every page state is testable with Testing Library and a mocked `fetch`. `/c/[slug]/layout.tsx` renders the shell and a `CompanyProvider` that resolves the slug through `GET /companies/by-slug/{slug}` and exposes the company through context. The last company is remembered in a cookie the client writes, so the root page can redirect on the server without a hydration mismatch.

**Tech stack (versions verified in `apps/web/node_modules` on 2026-10-18):** Next.js 16.4.2, next-intl 4.14.9, React 19.3.1, @tanstack/react-query 5.104.4, sonner 2.0.8, lucide-react 0.553.0, cmdk 1.1.1 (through `packages/ui`), Jest 29 + Testing Library (unchanged from phase 1). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md`, "Suggested implementation phases" item 4. Governing sections: §8 (shell, routes, design system, copy), §6 (the API the pages call), §7 (agent memory card data, the 30-second health poll and banner), §10 (web error handling), §11 (web testing).

**Out of scope for this plan (later phases):** tasks, projects, goals, documents, inbox, overview *content* (phase 5: this plan ships placeholder pages and an overview whose only live tile is agents by status); the real Hindsight client (phase 6: memory cards show the fake's zeros until then); Playwright (phase 6); task search in the command palette (phase 5); a second locale.

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it. `pnpm dev` must be running for the visual check steps (`pnpm db:up` is enough for the test steps; the web tests need no database).
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution.
- TDD per task where a unit is testable (client, components, pages): write the failing test, run it and watch it fail, implement, run it green, commit. Pages also get a visual check step against `pnpm dev`.
- Design-system compliance is a correctness requirement. Every component uses tokens and primitives from `packages/ui` and must pass `pnpm lint:tokens` (no raw hex, no `font-bold`, no `border-gray-*`, no Tailwind palette colors, no emoji). Gradient only on the primary action and identity surfaces (one gradient button per view; the sidebar's active item; avatars). Page titles are `text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]` (the stash's `PageHeader`), card titles `text-[16px] font-semibold tracking-tight`, body `text-[13px] leading-[19px]`, secondary copy `text-muted-foreground`, eyebrows `text-[11px] font-semibold uppercase tracking-[1.045px]`. Content width staircase `max-w-[1024px] xl:max-w-[1280px] 2xl:max-w-[1440px]` with `px-6` (the stash's `PageContainer`).
- `exactOptionalPropertyTypes` is on. React's own HTML attribute types accept `undefined`, but Radix-defined optional props (`disabled` on `Select`, for example) do not: declare your own optional props as `?: X | undefined` and spread Radix props conditionally rather than passing `undefined`.
- `verbatimModuleSyntax` and `consistent-type-imports` are on: `import type` for types; schemas are imported as values only where they parse.
- TanStack Query results are discriminated unions: after `if (query.isPending)` and `if (query.error)` branches (or the equivalent ternary chain) `query.data` narrows to the resolved type. If a particular spot does not narrow, write `query.data ?? []` or add an explicit `if (!query.data)` guard rather than a non-null assertion.
- All user-facing strings come from `apps/web/src/messages/en.json` through next-intl. One name per concept: Company, Agent, Task, Project, Goal, Inbox. Buttons name the action: "Create company", "Hire agent", "Retire agent", "Delete company".
- Server messages shown in toasts are the one exception to the catalog rule (spec §10: "mutations show sonner toasts on failure with the server message").

---

## Library facts verified before writing

Checked against the installed packages under `apps/web/node_modules`, not from memory:

- **Next.js 16.4.2.** `cookies()` from `next/headers` is async (`Promise<ReadonlyRequestCookies>`), so a server component reads the last-company cookie with `(await cookies()).get(name)?.value`. `error.tsx` files must be client components taking `{ error, reset }`; `loading.tsx` wraps the segment's page in Suspense. The repo's `src/proxy.ts` matcher is `/((?!api|_next|_vercel|.*\\..*).*)`, so `/api/*` bypasses the locale proxy and reaches the `rewrites()` entry the stash adds to `next.config.ts`. `next/image` renders an `<img>` under `next/jest`.
- **next-intl 4.14.9.** `createNavigation(routing)` returns `redirect(args: { href: string | { pathname, query? }; locale: Locale; forcePrefix? }, type?) => never` for server components (checked in `dist/types/navigation/shared/createSharedNavigationFns.d.ts`), so the root page calls `redirect({ href, locale })`. With `localePrefix: "as-needed"` and only `en`, `Link href="/c/acme/overview"` renders `/c/acme/overview`. `usePathname()` returns the pathname without the locale prefix.
- **@tanstack/react-query 5.104.4.** Exports `useQuery` (result has `isPending`, `error`, `data`, `refetch`), `useMutation`, `useQueryClient`, `QueryClient`, `QueryClientProvider`; `retry` accepts a function `(failureCount, error) => boolean`, which is how 4xx errors are kept from retrying.
- **cmdk 1.1.1** is consumed only through `packages/ui`'s `CommandDialog` (props `open`, `onOpenChange`, visually hidden `title`/`description`), `CommandInput`, `CommandList`, `CommandEmpty`, `CommandGroup heading`, `CommandItem onSelect`. `apps/web/jest.config.cjs` already transforms it (`transformIgnorePatterns: ["/node_modules/(?!(cmdk)/)"]`).
- **lucide-react 0.553.0.** Verified present: `Bot`, `Network`, `Inbox`, `LayoutDashboard`, `ListChecks`, `FolderKanban`, `Target`, `Settings`, `ChevronLeft`, `ChevronRight`, `ChevronDown`, `Search`, `Brain`, `FileText`, `Activity`, `Sparkles`, `ExternalLink`, `Plus`, `UserPlus`, `UserRoundMinus`, `Building2`, `Check`, `Trash2`, `TriangleAlert`, `Users`, `X`. **`Loader2` does not exist in this version** (the icon is `LoaderCircle`); this plan uses text ("Saving…") rather than spinners.
- **sonner 2.0.8.** `toast.error(message, { description })`, `toast.success(message)`. The `Toaster` is mounted once in the locale layout (`ThemedToaster`), so component tests mock `sonner` and assert on `toast.error`/`toast.success` calls.
- **Radix (through packages/ui).** `Select` items need non-empty string values, so "no manager" is the sentinel `"none"`. `Slider` takes `value={[n]}` and `onValueChange(values: number[])`. `Checkbox` reports `onCheckedChange(checked: boolean | "indeterminate")`. `DropdownMenuItem onSelect` fires on click. `packages/ui/src/testing/jsdom-shims.ts` (already imported by `apps/web/jest.setup.ts`) polyfills `ResizeObserver`, `matchMedia`, `scrollIntoView`, pointer capture, and `DOMRect`, which is what Radix Dialog, DropdownMenu, Select, and cmdk need under jsdom.
- **Token lint.** `scripts/check-design-tokens.mjs` flags `\p{Extended_Pictographic}`; `⌘`, `—`, `·`, and `…` are not pictographic and pass. `↗` is pictographic and must not be used (use the `ExternalLink` icon).
- **Shared schemas.** `@hindsight-os/shared` exports `Company`, `CompanyList`, `CompanyCreate`/`CompanyCreateInput`, `CompanyPatch`, `CompanyMemory`, `Agent`, `AgentList`, `AgentHire`/`AgentHireInput`, `AgentPatch`, `AgentMemory`, `OrgChart`/`OrgChartNode`, `MeResponse`, `HealthResponse`, `ApiError`/`ApiErrorCode`, `Slug`, `slugify`, `TaskKey`, `deriveTaskKey`. `apps/web` does not depend on `zod` directly (pnpm is strict), so the client types its `schema` option as a structural `{ safeParse(input): { success, data } | { success: false, error } }` that every Zod schema satisfies.
- **The stash.** `git merge-tree --write-tree HEAD c5f2d56a` reports exactly one conflict, `scripts/dev.mjs`: the stash was taken at `935067e`, before phase 2 moved the env defaults into `scripts/env.mjs`. Everything else applies cleanly. Contrary to the task brief, the stash's `apps/web/src/messages/en.json` already contains the `shell` and `nav` namespaces the stashed components use; Task 1 verifies rather than adds.
- **Server shapes (phase 2, `apps/server/src/routes/*.ts`).** `GET /api/v1/companies` → `{ items }`; `POST /companies` → 201 `Company` (502 `hindsight_unavailable` when the bank cannot be provisioned); `GET /companies/by-slug/{slug}`; `PATCH /companies/{id}`; `DELETE /companies/{id}?deleteBank=true|false` → 204; `GET /companies/{companyId}/memory`; `GET|POST /companies/{companyId}/agents`; `GET|PATCH /companies/{companyId}/agents/{id}`; `POST .../agents/{id}/retire` → 200 `Agent`; `GET .../agents/{id}/memory`; `GET .../org-chart` → `{ roots }`; `GET /me`; `GET /health`. Errors are `{ error: { code, message, requestId, details? } }`; validation errors carry `details.fields: [{ path, message }]`.

## Decisions

**Header height is 56px (`h-14`), not the spec's 44px.** Spec §8 quotes the Hindsight Make Kit's 44px shell. DESIGN.md records that the shipped Hindsight Cloud header (`bank-selector.tsx`) is bigger and is "the source of truth" until Cloud slims it; the stash already encodes the shipped values (56px, `bg-card`, hairline bottom border, 32px wordmark, hairline separator, scope pill, controls right). Hindsight-OS matches what ships so the two products look like one family today; if Cloud adopts the 44px Kit header, both change together.

**The last company is a cookie, not localStorage.** The brief suggests localStorage; spec §8 wants `/` to redirect to the last company. localStorage is invisible to the server, so a redirect from `/` would have to happen in a client effect after first paint (a visible flash and a `redirect`-in-effect dance), or the page would render differently on the server and the client (a hydration mismatch). A cookie (`hos-last-company=<slug>; path=/; max-age=1y; samesite=lax`) is written by the client whenever a company route resolves or the switcher changes company, and read by the root page with `cookies()` on the server, so `/` redirects before any HTML is sent. There is no localStorage copy: two stores would drift. The sidebar's collapsed state stays in localStorage (`hos-sidebar`), as the stash has it, because only the client needs it and reading it in an effect after mount is what prevents a mismatch there.

**Route files are thin server components; pages are client components over TanStack Query.** Spec §11 wants "each page's loading, empty, and populated states with the API client mocked" in Jest. Server-component data fetching cannot be exercised that way, and the pages need live refetching (health every 30 seconds, memory stats, mutations) anyway. So `page.tsx` does `await params`, `setRequestLocale`, optional `generateMetadata`, and renders a client component that owns its queries. The one server-side fetch is the root redirect's `GET /companies` fallback, which goes straight to `HOS_API_URL` because there is no browser to proxy through.

**Company resolution lives in one client provider.** `/c/[slug]/layout.tsx` renders `AppShell` plus `CompanyProvider`, which calls `GET /companies/by-slug/{slug}` once per navigation (cached by key), exposes the `Company` through `useCompany()`, writes the last-company cookie on success, and on 404 clears the cookie and renders a "Company not found" empty state with a link to `/companies/new`. Pages never pass the slug around; they read `useCompany().id` for API paths and `useCompany().slug` for links.

**Error vocabulary.** `ApiClientError.code` is the server's `ApiErrorCode` plus two client-side codes: `network` (fetch rejected: the API or the Next rewrite target is down) and `unexpected_response` (a non-JSON or non-schema body, including a 500 HTML page from the rewrite when the server is unreachable). UI text for those two comes from `en.json`; for server codes the toast shows `error.message` verbatim (spec §10). Validation errors expose `details.fields` through `fieldErrors(err)` for inline form messages.

**Toasts are a hook-level rule.** Every mutation hook in `lib/api/*` passes `onError: (err) => toastError(err)`; pages never duplicate that. Create company adds the spec §7 sentence "The company was not created." as the toast description when the code is `hindsight_unavailable`. Success toasts are page-level (`toast.success(t("hired", { name }))`) because they are copy, not plumbing.

**Query keys are company-prefixed so one invalidation covers a company.** `["companies", "list"]` and `["companies", "by-slug", slug]` for the switcher and provider; `["company", id, ...]` for everything scoped to a company (agents, org chart, memory, agent detail, agent memory). Hiring, patching, or retiring an agent invalidates `["company", id]`, which refreshes the table, the tree, the manager selects, and the scope cards in one call. Default retry is one attempt and never for 4xx (`QueryProvider` is updated in Task 2).

**The health poll moves into the shell; the stash's home-page status section goes away.** Spec §7: "the web shell polls `GET /api/v1/health` every 30 seconds and shows a dismissible banner when Hindsight is unreachable." `useHealth()` (30-second `refetchInterval`) feeds `HindsightBanner` rendered by `AppShell` under the header; dismissing hides it until the health state changes (the dismissal is keyed by `kind:reason`, so it comes back for a new outage). The stash's `HealthStatus` badges become `ConnectionStatus` inside the settings Memory card (spec §8: "Hindsight connection status"). `/` becomes the redirect; `/dev/design` stays as an unlinked dev-only route.

**Context pane stacks below `lg`.** Spec §8 says the `w-80` pane "collapses below `lg`". Hiding it would hide the memory scope card on narrow windows, so below `lg` the pane renders full-width under the main column (`flex-col lg:flex-row`, pane `w-full lg:w-80`).

**Overview shows only what exists.** Three tiles: "Active agents" (live, from `GET .../agents`), and "Open tasks" / "Awaiting you" as placeholder tiles that render "—" with the caption "Arrives with tasks"; the activity list is an empty state pointing at Agents. Phase 5 replaces the placeholders with `GET .../overview`.

**Placeholders are real pages.** `/c/[slug]/inbox`, `/tasks`, `/projects`, `/goals` render the shell, the page header with the nav label, and an empty state that says the section arrives in the next phase and links to Agents. Phase 5 replaces the page bodies without touching routes or nav.

**The stash is the starting point, resolved against main.** Task 1 applies it by SHA, keeps main's `scripts/dev.mjs` (the stash's edit predates `scripts/env.mjs`), and moves the `HOS_API_URL` default into `withDefaults()` where it belongs, derived from `HOS_SERVER_PORT` so the two cannot drift.

**Nav items have one definition.** `components/nav-items.ts` lists id, icon, group, and URL segment; the sidebar and the command palette both render from it, so the two can never disagree.

---

## File structure for this phase

```
hindsight-os/
  .env.example                               + commented HOS_API_URL override (the stash's hard-coded value is dropped)
  scripts/env.mjs                            + HOS_API_URL default derived from HOS_SERVER_PORT
  scripts/env.test.mjs                       + HOS_API_URL tests
  README.md                                  + "Web app" section
  apps/web/
    next.config.ts                           rewrite /api/:path* → HOS_API_URL (from the stash)
    jest.config.cjs                          + clearMocks
    jest.setup.ts                            + stable router mock, pathname and cookie test hooks, next/headers and sonner mocks
    public/favicon.png, hindsight-mark.svg, hindsight-wordmark.svg   (from the stash)
    src/messages/en.json                     every string, written once in Task 3
    src/test/
      globals.d.ts                           __hosTestPathname, __hosTestCookies
      mock-fetch.ts                          mockFetch(routes), failingFetch(), apiError()
      fixtures.ts                            company(), agent(), writer(), health(), hindsightDown(), companyMemory(), agentMemory(), orgChart(), api()
      render.tsx                             renderWithProviders(ui, { company? })
    src/lib/
      api/client.ts                          apiFetch, ApiClientError, isApiError, fieldErrors, apiOrigin
      api/client.test.ts
      api/keys.ts                            queryKeys
      api/errors.ts                          useApiErrorMessage, useErrorToast
      api/health.ts                          fetchHealth, useHealth (30 s poll)
      api/me.ts                              fetchMe, useMe
      api/companies.ts                       fetchers + useCompanies, useCompanyBySlug, useCreateCompany, usePatchCompany, useDeleteCompany
      api/agents.ts                          fetchers + useAgents, useAgent, useHireAgent, usePatchAgent, useRetireAgent
      api/org-chart.ts                       fetchOrgChart, useOrgChart
      api/memory.ts                          fetchCompanyMemory, fetchAgentMemory, useCompanyMemory, useAgentMemory
      last-company.ts                        LAST_COMPANY_COOKIE, rememberLastCompany, forgetLastCompany
      format.ts                              formatDateTime
      page-title.ts                          pageTitle(locale, namespace, key) for generateMetadata
      query-provider.tsx                     retry policy
    src/components/
      app-shell.tsx                          AppShell (header, banner, optional sidebar, main), PageContainer, PageHeader   (from the stash, extended)
      app-header.tsx                         (from the stash) + CompanySwitcher, CommandPalette, operator name from /me
      app-sidebar.tsx                        (from the stash) + slug-aware hrefs from nav-items, inbox count slot
      nav-items.ts                           NAV_ITEMS, companyHref
      company-switcher.tsx                   pill + dropdown backed by GET /companies
      command-palette.tsx                    ⌘K: navigation, agents, companies
      hindsight-banner.tsx                   dismissible outage banner from useHealth
      connection-status.tsx                  Postgres / Hindsight badges (the stash's health-status.tsx, renamed in Task 8)
      company-context.tsx                    CompanyContext, CompanyProvider, useCompany
      context-pane.tsx                       ContextPane, ContextPaneSection, PropertyRow
      empty-state.tsx                        (from the stash)
      error-state.tsx                        ErrorState
      page-skeleton.tsx                      PageSkeleton, TableSkeleton, CardSkeleton
      agent-status-badge.tsx                 AgentStatusBadge
      manager-select.tsx                     ManagerSelect ("none" sentinel)
      companies/create-company-form.tsx
      agents/agents-page.tsx, agents-table.tsx, hire-agent-dialog.tsx
      agents/agent-page.tsx, charter-editor.tsx, memory-scope-card.tsx, retire-agent-button.tsx
      org/org-page.tsx, org-chart-tree.tsx
      settings/settings-page.tsx, company-form.tsx, disposition-form.tsx, memory-card.tsx, delete-company-dialog.tsx
      overview/overview-page.tsx, placeholder-tile.tsx
      placeholder-page.tsx
    src/app/[locale]/
      layout.tsx                             + favicon metadata
      page.tsx                               redirect to the last company or /companies/new
      page.test.tsx
      error.tsx                              global error boundary (design system)
      companies/new/page.tsx
      c/[slug]/layout.tsx                    AppShell + CompanyProvider
      c/[slug]/loading.tsx, error.tsx
      c/[slug]/overview/page.tsx
      c/[slug]/agents/page.tsx
      c/[slug]/agents/[agentId]/page.tsx
      c/[slug]/org/page.tsx
      c/[slug]/settings/page.tsx
      c/[slug]/inbox/page.tsx, tasks/page.tsx, projects/page.tsx, goals/page.tsx
      dev/design/page.tsx                    kept, unlinked
```

---

### Task 1: Adopt the stashed shell work, resolve it against main, make `pnpm check` green

**Files:**
- Apply from the stash: `.env.example`, `apps/web/next.config.ts`, `apps/web/public/favicon.png`, `apps/web/public/hindsight-mark.svg`, `apps/web/public/hindsight-wordmark.svg`, `apps/web/src/app/[locale]/dev/design/page.tsx`, `apps/web/src/app/[locale]/page.tsx`, `apps/web/src/app/[locale]/page.test.tsx`, `apps/web/src/components/app-header.tsx`, `app-shell.tsx`, `app-sidebar.tsx`, `empty-state.tsx`, `health-status.tsx`, `health-status.test.tsx`, `apps/web/src/messages/en.json`
- Keep main's version: `scripts/dev.mjs`
- Modify: `scripts/env.mjs`
- Test: `scripts/env.test.mjs`

- [x] **Step 1: Branch and apply the stash by SHA**

```bash
git checkout -b foundation-phase-4 main
git stash list
```
Expected: `stash@{0}: On main: wip: web shell and health status (phase 4/6 material)`.

```bash
git stash apply c5f2d56a28745326a82faded4fa3ad65e7ed30ce
```
Expected: `Auto-merging scripts/dev.mjs`, `CONFLICT (content): Merge conflict in scripts/dev.mjs`, and a status listing the other 15 files as changed or new (the untracked components, SVGs, and favicon are restored). The command exits 1; that is the expected outcome, not a failure.

- [x] **Step 2: Resolve the one conflict by keeping main's `scripts/dev.mjs`**

The stash's edit to `dev.mjs` only added `HOS_API_URL` to an inline defaults object that phase 2 has since moved into `scripts/env.mjs`. Keep main's file and move the default there in the next step.

```bash
git checkout HEAD -- scripts/dev.mjs
git status --short
```
Expected: no `UU` entries; `scripts/dev.mjs` is no longer listed; the 15 other files show as `M`, `A`, or `??`.

- [x] **Step 3: Write the failing test in `scripts/env.test.mjs`**

Append:
```js
test("derives HOS_API_URL from HOS_SERVER_PORT so the web proxy follows the server", () => {
  assert.equal(withDefaults({}).HOS_API_URL, "http://localhost:4800");
  assert.equal(withDefaults({ HOS_SERVER_PORT: "5000" }).HOS_API_URL, "http://localhost:5000");
  assert.equal(withDefaults({ HOS_API_URL: "http://api.local:1" }).HOS_API_URL, "http://api.local:1");
});
```

Run: `pnpm test:scripts`
Expected: FAIL, `withDefaults({}).HOS_API_URL` is `undefined`.

- [x] **Step 4: Add the default to `scripts/env.mjs`**

Replace `withDefaults` with:
```js
/** Defaults for every HOS_* variable the scripts need. HOS_DATABASE_URL follows HOS_PG_PORT and HOS_API_URL follows HOS_SERVER_PORT unless set explicitly. */
export function withDefaults(env = process.env) {
  const pgPort = env.HOS_PG_PORT ?? "5440";
  const serverPort = env.HOS_SERVER_PORT ?? "4800";
  return {
    HOS_SERVER_PORT: serverPort,
    HOS_WEB_PORT: "3200",
    HOS_PG_PORT: pgPort,
    HOS_DATABASE_URL: `postgresql://hos:hos@localhost:${pgPort}/hindsight_os`,
    HOS_HINDSIGHT_URL: "http://localhost:8888",
    // The web app's next.config.ts rewrites /api/* here (same-origin for the browser, no CORS).
    HOS_API_URL: `http://localhost:${serverPort}`,
    ...env,
  };
}
```

Run: `pnpm test:scripts`
Expected: 7 tests pass (token lint 3, env 4).

- [x] **Step 5: Stop `.env.example` from pinning the API port**

The stash adds `HOS_API_URL=http://localhost:4800` to `.env.example`. Copied into `.env`, that line would pin 4800 even after `HOS_SERVER_PORT` changes, defeating the derived default from Step 4. Replace the two stashed lines with a commented-out override:
```
# Where the web app proxies /api/* (the server above). Set only to override the derived default.
# HOS_API_URL=http://localhost:4800  # defaults to http://localhost:${HOS_SERVER_PORT}
```

Run: `grep -n "HOS_API_URL" .env.example`
Expected: both matching lines start with `#`.

- [x] **Step 6: Confirm the stashed message keys cover the stashed components**

```bash
grep -o 't("[a-zA-Z]*")' apps/web/src/components/app-header.tsx apps/web/src/components/app-sidebar.tsx apps/web/src/components/health-status.tsx | sort -u
node -e 'const m=require("./apps/web/src/messages/en.json"); console.log(Object.keys(m.shell), Object.keys(m.nav), Object.keys(m.health))'
```
Expected: the header uses `shell.home`, `shell.companyHint`, `shell.noCompany`, `shell.operator`; the sidebar uses `nav.sidebar`, `nav.companySection`, `nav.expand`, `nav.collapse` plus `nav.<id>` for the eight items; health uses `health.hindsightDown`, `health.apiDown`, `health.apiDownHint`. All of them are present in the second command's output. If any key is missing, add it to `en.json` now; nothing else in the catalog changes in this task.

- [x] **Step 7: Run the whole gate**

Run: `pnpm check`
Expected: typecheck, lint, token lint exit 0; test totals: shared 27, db 9, hindsight-client 11, server 61, ui 16, **web 4** (home 1, health-status 3), scripts 7; `token lint: ok (apps/web/src, packages/ui/src)`; `next build` succeeds and lists `/[locale]` and `/[locale]/dev/design`. If typecheck or lint flags something in a stashed file, fix it in this task: the stash is a starting point, not a frozen artifact.

- [x] **Step 8: Check the rewrite against the running server**

Run: `pnpm dev` in one terminal; in another: `curl -s localhost:3200/api/v1/health`
Expected: the health JSON from the Hono server (`{"status":...,"postgres":{...},"hindsight":{...}}`), proving the browser can call the API same-origin. Open `http://localhost:3200`: the home page shows the "Status" section with Postgres and Hindsight badges (Hindsight shows the warning banner if `pnpm hindsight:dev` is not running). Stop `pnpm dev`.

- [x] **Step 9: Drop the stash and commit**

```bash
git stash drop stash@{0}
```
Expected: `Dropped stash@{0} (c5f2d56a28745326a82faded4fa3ad65e7ed30ce)`.

```bash
git add .env.example scripts apps/web
git commit -m "feat(web): adopt the shell chrome, health status, brand assets, and API rewrite"
```

---

### Task 2: Typed API client, query keys, resource modules, hooks, test helpers

**Files:**
- Create: `apps/web/src/lib/api/client.ts`, `keys.ts`, `errors.ts`, `health.ts`, `me.ts`, `companies.ts`, `agents.ts`, `org-chart.ts`, `memory.ts`, `apps/web/src/lib/last-company.ts`, `apps/web/src/lib/format.ts`
- Create: `apps/web/src/test/globals.d.ts`, `mock-fetch.ts`, `fixtures.ts`, `render.tsx`
- Modify: `apps/web/jest.config.cjs`, `apps/web/jest.setup.ts`, `apps/web/src/lib/query-provider.tsx`, `apps/web/src/components/health-status.tsx`
- Test: `apps/web/src/lib/api/client.test.ts`

- [x] **Step 1: Create the test infrastructure**

`apps/web/src/test/globals.d.ts`:
```ts
/* eslint-disable no-var */
export {};

// Test-only hooks the jest.setup.ts mocks read; set them in a test, they reset before each test.
declare global {
  var __hosTestPathname: string | undefined;
  var __hosTestCookies: Record<string, string> | undefined;
}
```

`apps/web/src/test/mock-fetch.ts`:
```ts
export interface MockRoute {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** The full path including `/api/v1` and any query string, or a RegExp over it. */
  path: string | RegExp;
  /** Defaults: 200, or 201 for POST and 204 for DELETE. */
  status?: number;
  /** The JSON body, or a function of the parsed request body that returns it. */
  body?: unknown;
}

export interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

/**
 * Replaces global.fetch with a route table. jsdom has no Response class, so the mock returns
 * the minimal shape apiFetch uses: ok, status, json(). Returns the calls for assertions.
 */
export function mockFetch(routes: MockRoute[]): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const requestBody: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body: requestBody });
    const route = routes.find((r) => (r.method ?? "GET") === method && (typeof r.path === "string" ? r.path === url : r.path.test(url)));
    if (!route) return jsonResponse(404, apiError("not_found", `No mock for ${method} ${url}`));
    const status = route.status ?? (method === "POST" ? 201 : method === "DELETE" ? 204 : 200);
    const body = typeof route.body === "function" ? (route.body as (b: unknown) => unknown)(requestBody) : route.body;
    return jsonResponse(status, body);
  };
  global.fetch = jest.fn(impl) as unknown as typeof fetch;
  return calls;
}

/** fetch rejects, as it does when the server (or the Next rewrite target) is down. */
export function failingFetch(reason = "connect ECONNREFUSED 127.0.0.1:4800"): void {
  global.fetch = jest.fn(async () => {
    throw new TypeError(reason);
  }) as unknown as typeof fetch;
}

export function apiError(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, requestId: "req-test", ...(details ? { details } : {}) } };
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  };
}
```

`apps/web/src/test/fixtures.ts`:
```ts
import type { Agent, AgentMemory, Company, CompanyMemory, HealthResponse, OrgChart } from "@hindsight-os/shared";

export const ids = {
  company: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  other: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
  cmo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f60",
  writer: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61",
  retired: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f62",
} as const;

const at = "2026-10-18T12:00:00.000Z";

/** `/api/v1` + path, which is what the browser-side client requests (apiOrigin() is "" under jsdom). */
export const api = (path: string) => `/api/v1${path}`;

export function company(overrides: Partial<Company> = {}): Company {
  return {
    id: ids.company,
    slug: "acme",
    name: "Acme Video",
    description: "Short videos for small businesses.",
    mission: "One great video a week.",
    settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    taskKey: "ACME",
    nextTaskNumber: 1,
    hindsightBankId: "hos-acme",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const otherCompany = (): Company => company({ id: ids.other, slug: "northwind", name: "Northwind", taskKey: "NORTHW", hindsightBankId: "hos-northwind" });

export function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: ids.cmo,
    companyId: ids.company,
    slug: "cmo",
    name: "Casey Morgan",
    title: "CMO",
    charter: "Own the channel strategy.",
    status: "active",
    reportsToAgentId: null,
    harness: null,
    avatarSeed: ids.cmo,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const cmo = (): Agent => agent();
export const writer = (): Agent => agent({ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: ids.cmo });
export const retiredAgent = (): Agent => agent({ id: ids.retired, slug: "old-hand", name: "Old Hand", title: "Editor", status: "retired" });

export function health(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: "ok",
    postgres: { ok: true, latencyMs: 2 },
    hindsight: { ok: true, latencyMs: 5, url: "http://localhost:8888" },
    ...overrides,
  };
}

export const hindsightDown = (): HealthResponse => ({
  status: "degraded",
  postgres: { ok: true, latencyMs: 2 },
  hindsight: { ok: false, latencyMs: 12, url: "http://localhost:8888", error: "connect ECONNREFUSED 127.0.0.1:8888" },
});

export function companyMemory(overrides: Partial<CompanyMemory> = {}): CompanyMemory {
  return {
    bankId: "hos-acme",
    memories: 1200,
    documents: 14,
    observations: 7,
    mentalModels: 2,
    lastMemoryWriteAt: at,
    lastConsolidatedAt: null,
    pendingOperations: 0,
    failedOperations: 1,
    hindsightUrl: "http://localhost:3001/banks/hos-acme",
    ...overrides,
  };
}

export function agentMemory(overrides: Partial<AgentMemory> = {}): AgentMemory {
  return {
    bankId: "hos-acme",
    hindsightUrl: "http://localhost:3001/banks/hos-acme",
    scope: {
      readTags: ["agent:writer", "team:cmo", "company"],
      writeTargets: ["agent:writer", "team:cmo", "company"],
      defaultWriteTag: "agent:writer",
    },
    documents: 3,
    ...overrides,
  };
}

export function orgChart(): OrgChart {
  return {
    roots: [
      {
        id: ids.cmo,
        slug: "cmo",
        name: "Casey Morgan",
        title: "CMO",
        status: "active",
        reports: [{ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", status: "active", reports: [] }],
      },
    ],
  };
}
```

`apps/web/src/test/render.tsx`:
```tsx
import { render, type RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Company } from "@hindsight-os/shared";
import { CompanyContext } from "@/components/company-context";
import { ThemeProvider } from "@/lib/theme-context";

export interface RenderWithProvidersOptions extends Omit<RenderOptions, "wrapper"> {
  /** Renders the tree inside a resolved company, as /c/[slug]/layout.tsx would. */
  company?: Company;
}

/** Query client with retries off and no caching between tests, plus the theme and (optionally) company contexts. */
export function renderWithProviders(ui: React.ReactElement, options: RenderWithProvidersOptions = {}) {
  const { company, ...rest } = options;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <ThemeProvider>{company ? <CompanyContext.Provider value={company}>{children}</CompanyContext.Provider> : children}</ThemeProvider>
    </QueryClientProvider>
  );
  return { client, ...render(ui, { wrapper: Wrapper, ...rest }) };
}
```
`CompanyContext` does not exist yet; Task 3 creates it. Until then, create a stub `apps/web/src/components/company-context.tsx` containing only:
```tsx
"use client";

import { createContext } from "react";
import type { Company } from "@hindsight-os/shared";

export const CompanyContext = createContext<Company | null>(null);
```

- [x] **Step 2: Update the Jest config and setup**

`apps/web/jest.config.cjs`: add `clearMocks: true,` after `testMatch`, so `mock.calls` reset between tests while mock implementations (the router, sonner) survive.

Replace the `@/i18n/navigation` mock at the bottom of `apps/web/jest.setup.ts` and append the new mocks:
```ts
// One router object per test file, so tests can assert on `useRouter().push`. `mock*` prefix: jest.mock factories may reference it.
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn(), refresh: jest.fn() };

jest.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => {
    const React = require("react");
    return React.createElement("a", { href, ...props }, children);
  },
  redirect: jest.fn(),
  usePathname: () => globalThis.__hosTestPathname ?? "/",
  useRouter: () => mockRouter,
  getPathname: ({ href }: { href: string }) => href,
}));

// Server components read the last-company cookie; a test sets globalThis.__hosTestCookies.
jest.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = globalThis.__hosTestCookies?.[name];
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

// Toasts are asserted, never rendered: component tests mount no Toaster.
jest.mock("sonner", () => ({
  toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() }),
  Toaster: () => null,
}));

beforeEach(() => {
  globalThis.__hosTestPathname = undefined;
  globalThis.__hosTestCookies = undefined;
  document.cookie = "hos-last-company=; path=/; max-age=0";
  window.localStorage.clear();
});
```

- [x] **Step 3: Write the failing client test `apps/web/src/lib/api/client.test.ts`**

```ts
import { Company, HealthResponse } from "@hindsight-os/shared";
import { apiError, failingFetch, mockFetch } from "@/test/mock-fetch";
import { company, health } from "@/test/fixtures";
import { ApiClientError, apiFetch, fieldErrors, isApiError } from "./client";

describe("apiFetch", () => {
  it("requests /api/v1 same-origin and parses the body with the schema", async () => {
    const calls = mockFetch([{ path: "/api/v1/health", body: health() }]);
    const result = await apiFetch("/health", { schema: HealthResponse });
    expect(result.hindsight.ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: "GET", url: "/api/v1/health" });
  });

  it("sends JSON bodies with a content-type header", async () => {
    const calls = mockFetch([{ method: "POST", path: "/api/v1/companies", body: company() }]);
    await apiFetch("/companies", { method: "POST", body: { name: "Acme", slug: "acme" }, schema: Company });
    expect(calls[0]?.body).toEqual({ name: "Acme", slug: "acme" });
    const init = (global.fetch as jest.Mock).mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toEqual({ "content-type": "application/json" });
  });

  it("resolves with undefined for a 204", async () => {
    mockFetch([{ method: "DELETE", path: "/api/v1/companies/1?deleteBank=false" }]);
    await expect(apiFetch("/companies/1?deleteBank=false", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("maps the server error shape to ApiClientError with code, requestId, and details", async () => {
    mockFetch([{ method: "POST", path: "/api/v1/companies", status: 400, body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "slug", message: "Use lowercase letters" }] }) }]);
    const err = await apiFetch("/companies", { method: "POST", body: {}, schema: Company }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    const e = err as ApiClientError;
    expect(e.code).toBe("validation_failed");
    expect(e.status).toBe(400);
    expect(e.message).toBe("Request validation failed");
    expect(e.requestId).toBe("req-test");
    expect(fieldErrors(e)).toEqual({ slug: "Use lowercase letters" });
  });

  it("keeps the server message for not_found and hindsight_unavailable", async () => {
    mockFetch([
      { path: "/api/v1/companies/by-slug/nope", status: 404, body: apiError("not_found", "Company not found") },
      { path: "/api/v1/companies/1/memory", status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "getBankStats", bankId: "hos-acme" }) },
    ]);
    const notFound = await apiFetch("/companies/by-slug/nope", { schema: Company }).catch((e: unknown) => e);
    expect(isApiError(notFound, "not_found")).toBe(true);
    const down = (await apiFetch("/companies/1/memory", { schema: Company }).catch((e: unknown) => e)) as ApiClientError;
    expect(down.code).toBe("hindsight_unavailable");
    expect(down.details).toEqual({ operation: "getBankStats", bankId: "hos-acme" });
  });

  it("maps a non-JSON failure to unexpected_response with the status", async () => {
    mockFetch([{ path: "/api/v1/health", status: 500 }]);
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("unexpected_response");
    expect(err.status).toBe(500);
  });

  it("maps a rejected fetch to network", async () => {
    failingFetch();
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("network");
    expect(err.status).toBe(0);
  });

  it("maps a body that fails the schema to unexpected_response", async () => {
    mockFetch([{ path: "/api/v1/health", body: { status: "ok" } }]);
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("unexpected_response");
    expect(err.status).toBe(200);
  });

  it("fieldErrors is empty for anything but validation_failed", () => {
    expect(fieldErrors(new Error("x"))).toEqual({});
    expect(fieldErrors(new ApiClientError({ code: "not_found", status: 404, message: "no" }))).toEqual({});
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/lib/api`
Expected: FAIL with `Cannot find module './client'`.

- [x] **Step 4: Create `apps/web/src/lib/api/client.ts`**

```ts
import { ApiError, type ApiErrorCode } from "@hindsight-os/shared";

/** The server's codes plus two the client adds: fetch rejected, or the body was not what the schema expects. */
export type ApiClientErrorCode = ApiErrorCode | "network" | "unexpected_response";

export interface ApiClientErrorInit {
  code: ApiClientErrorCode;
  message: string;
  status: number;
  requestId?: string;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class ApiClientError extends Error {
  readonly code: ApiClientErrorCode;
  readonly status: number;
  readonly requestId: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(init: ApiClientErrorInit) {
    super(init.message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "ApiClientError";
    this.code = init.code;
    this.status = init.status;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

/** Structural view of a Zod schema; apps/web does not depend on zod directly. */
export interface ResponseParser<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
}

export type ApiMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface ApiRequestOptions<T> {
  method?: ApiMethod;
  body?: unknown;
  /** Parses the JSON body. Omit for routes that answer 204. */
  schema?: ResponseParser<T>;
  signal?: AbortSignal;
}

export const API_PREFIX = "/api/v1";

/** In the browser the API is same-origin through the Next rewrite; a server component calls the server directly. */
export function apiOrigin(): string {
  if (typeof window !== "undefined") return "";
  return process.env.HOS_API_URL ?? "http://localhost:4800";
}

export async function apiFetch<T = void>(path: string, options: ApiRequestOptions<T> = {}): Promise<T> {
  const method = options.method ?? "GET";
  const init: RequestInit = { method, cache: "no-store" };
  if (options.body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  if (options.signal) init.signal = options.signal;

  let res: Response;
  try {
    res = await fetch(`${apiOrigin()}${API_PREFIX}${path}`, init);
  } catch (cause) {
    throw new ApiClientError({ code: "network", status: 0, message: "The API is unreachable", cause });
  }
  if (!res.ok) throw await toApiClientError(res, method, path);
  if (!options.schema || res.status === 204) return undefined as T;

  const json: unknown = await res.json().catch(() => undefined);
  const parsed = options.schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiClientError({
      code: "unexpected_response",
      status: res.status,
      message: `Unexpected response from ${method} ${API_PREFIX}${path}`,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

async function toApiClientError(res: Response, method: string, path: string): Promise<ApiClientError> {
  const json: unknown = await res.json().catch(() => undefined);
  const parsed = ApiError.safeParse(json);
  if (parsed.success) {
    const { code, message, requestId, details } = parsed.data.error;
    return new ApiClientError({ code, message, status: res.status, requestId, ...(details ? { details } : {}) });
  }
  // A non-JSON failure: typically the Next rewrite answering for an unreachable server.
  return new ApiClientError({ code: "unexpected_response", status: res.status, message: `${method} ${API_PREFIX}${path} failed with ${res.status}` });
}

export function isApiError(err: unknown, code?: ApiClientErrorCode): err is ApiClientError {
  return err instanceof ApiClientError && (code === undefined || err.code === code);
}

/** `details.fields` of a validation_failed error as a path → message map, for inline form errors. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!isApiError(err, "validation_failed")) return {};
  const fields = err.details?.fields;
  if (!Array.isArray(fields)) return {};
  const out: Record<string, string> = {};
  for (const field of fields) {
    if (field && typeof field === "object" && "path" in field && "message" in field) {
      const { path, message } = field as { path: unknown; message: unknown };
      if (typeof path === "string" && typeof message === "string") out[path] = message;
    }
  }
  return out;
}
```

- [x] **Step 5: Create `keys.ts`, `errors.ts`, and the resource modules**

`apps/web/src/lib/api/keys.ts`:
```ts
/**
 * Company-scoped data lives under ["company", id, ...] so one invalidation of ["company", id]
 * refreshes agents, org chart, memory, and agent details together. The switcher and the
 * slug resolver live under ["companies", ...] and refresh on create, patch, and delete.
 */
export const queryKeys = {
  health: ["health"] as const,
  me: ["me"] as const,
  companies: ["companies", "list"] as const,
  companyBySlug: (slug: string) => ["companies", "by-slug", slug] as const,
  company: (companyId: string) => ["company", companyId] as const,
  companyMemory: (companyId: string) => ["company", companyId, "memory"] as const,
  agents: (companyId: string) => ["company", companyId, "agents"] as const,
  agent: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId] as const,
  agentMemory: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "memory"] as const,
  orgChart: (companyId: string) => ["company", companyId, "org-chart"] as const,
};
```

`apps/web/src/lib/api/errors.ts`:
```ts
"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isApiError } from "./client";

/** Spec §10: the server's message for server errors; catalog copy for the two client-side codes. */
export function useApiErrorMessage() {
  const t = useTranslations("errors");
  return useCallback(
    (err: unknown): string => {
      if (isApiError(err)) {
        if (err.code === "network") return t("network");
        if (err.code === "unexpected_response") return t("unexpectedResponse");
        return err.message;
      }
      return err instanceof Error && err.message ? err.message : t("unknown");
    },
    [t],
  );
}

/** Every mutation hook passes this as onError; pages add nothing. */
export function useErrorToast() {
  const message = useApiErrorMessage();
  return useCallback(
    (err: unknown, description?: string) => {
      toast.error(message(err), description ? { description } : undefined);
    },
    [message],
  );
}
```

`apps/web/src/lib/api/health.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { HealthResponse } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Spec §7: the shell polls health every 30 seconds. */
export const HEALTH_POLL_MS = 30_000;

export function fetchHealth(): Promise<HealthResponse> {
  return apiFetch("/health", { schema: HealthResponse });
}

export function useHealth() {
  return useQuery({ queryKey: queryKeys.health, queryFn: fetchHealth, refetchInterval: HEALTH_POLL_MS, retry: false });
}
```

`apps/web/src/lib/api/me.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { MeResponse } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchMe(): Promise<MeResponse> {
  return apiFetch("/me", { schema: MeResponse });
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, staleTime: Infinity });
}
```

`apps/web/src/lib/api/companies.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Company, CompanyList, type CompanyCreateInput, type CompanyPatch } from "@hindsight-os/shared";
import { apiFetch, isApiError } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchCompanies(): Promise<Company[]> {
  return (await apiFetch("/companies", { schema: CompanyList })).items;
}

export function fetchCompanyBySlug(slug: string): Promise<Company> {
  return apiFetch(`/companies/by-slug/${encodeURIComponent(slug)}`, { schema: Company });
}

export function createCompany(input: CompanyCreateInput): Promise<Company> {
  return apiFetch("/companies", { method: "POST", body: input, schema: Company });
}

export function patchCompany(companyId: string, patch: CompanyPatch): Promise<Company> {
  return apiFetch(`/companies/${companyId}`, { method: "PATCH", body: patch, schema: Company });
}

export function deleteCompany(companyId: string, options: { deleteBank: boolean }): Promise<void> {
  return apiFetch(`/companies/${companyId}?deleteBank=${options.deleteBank ? "true" : "false"}`, { method: "DELETE" });
}

export function useCompanies() {
  return useQuery({ queryKey: queryKeys.companies, queryFn: fetchCompanies });
}

export function useCompanyBySlug(slug: string) {
  return useQuery({ queryKey: queryKeys.companyBySlug(slug), queryFn: () => fetchCompanyBySlug(slug) });
}

export function useCreateCompany() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  const t = useTranslations("companies");
  return useMutation({
    mutationFn: createCompany,
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.companyBySlug(created.slug), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
    },
    // Spec §7: when Hindsight is unreachable the UI explains that the company was not created.
    onError: (err) => toastError(err, isApiError(err, "hindsight_unavailable") ? t("notCreated") : undefined),
  });
}

export function usePatchCompany(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: CompanyPatch) => patchCompany(companyId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.companyBySlug(updated.slug), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
      void queryClient.invalidateQueries({ queryKey: queryKeys.companyMemory(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useDeleteCompany(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (options: { deleteBank: boolean }) => deleteCompany(companyId, options),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.company(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
    },
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/agents.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Agent, AgentList, type AgentHireInput, type AgentPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchAgents(companyId: string): Promise<Agent[]> {
  return (await apiFetch(`/companies/${companyId}/agents`, { schema: AgentList })).items;
}

export function fetchAgent(companyId: string, agentId: string): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { schema: Agent });
}

export function hireAgent(companyId: string, input: AgentHireInput): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents`, { method: "POST", body: input, schema: Agent });
}

export function patchAgent(companyId: string, agentId: string, patch: AgentPatch): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}`, { method: "PATCH", body: patch, schema: Agent });
}

export function retireAgent(companyId: string, agentId: string): Promise<Agent> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/retire`, { method: "POST", schema: Agent });
}

export function useAgents(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.agents(companyId), queryFn: () => fetchAgents(companyId), enabled: options.enabled ?? true });
}

export function useAgent(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agent(companyId, agentId), queryFn: () => fetchAgent(companyId, agentId) });
}

export function useHireAgent(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: AgentHireInput) => hireAgent(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchAgent(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: AgentPatch) => patchAgent(companyId, agentId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.agent(companyId, agentId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useRetireAgent(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => retireAgent(companyId, agentId),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.agent(companyId, agentId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/org-chart.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { OrgChart } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOrgChart(companyId: string): Promise<OrgChart> {
  return apiFetch(`/companies/${companyId}/org-chart`, { schema: OrgChart });
}

export function useOrgChart(companyId: string) {
  return useQuery({ queryKey: queryKeys.orgChart(companyId), queryFn: () => fetchOrgChart(companyId) });
}
```

`apps/web/src/lib/api/memory.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { AgentMemory, CompanyMemory } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchCompanyMemory(companyId: string): Promise<CompanyMemory> {
  return apiFetch(`/companies/${companyId}/memory`, { schema: CompanyMemory });
}

export function fetchAgentMemory(companyId: string, agentId: string): Promise<AgentMemory> {
  return apiFetch(`/companies/${companyId}/agents/${agentId}/memory`, { schema: AgentMemory });
}

/** Live bank stats for the settings Memory card; refreshed on the same cadence as health. */
export function useCompanyMemory(companyId: string) {
  return useQuery({ queryKey: queryKeys.companyMemory(companyId), queryFn: () => fetchCompanyMemory(companyId), refetchInterval: 30_000 });
}

export function useAgentMemory(companyId: string, agentId: string) {
  return useQuery({ queryKey: queryKeys.agentMemory(companyId, agentId), queryFn: () => fetchAgentMemory(companyId, agentId) });
}
```

- [x] **Step 6: Create `last-company.ts` and `format.ts`, update the query provider, point `HealthStatus` at the client**

`apps/web/src/lib/last-company.ts`:
```ts
/**
 * The last company the operator opened, as a cookie so the root page can redirect on the
 * server (see "Decisions": localStorage would force a client-side redirect after first paint).
 * Written by the client only: CompanyProvider on resolve, the switcher on change, delete clears it.
 */
export const LAST_COMPANY_COOKIE = "hos-last-company";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function rememberLastCompany(slug: string): void {
  document.cookie = `${LAST_COMPANY_COOKIE}=${encodeURIComponent(slug)}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}

export function forgetLastCompany(): void {
  document.cookie = `${LAST_COMPANY_COOKIE}=; path=/; max-age=0; samesite=lax`;
}
```

`apps/web/src/lib/format.ts`:
```ts
// UTC on purpose: src/i18n/request.ts pins next-intl to UTC so server and client agree; this helper follows it.
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}
```

`apps/web/src/lib/query-provider.tsx` (retry policy: one retry, never for 4xx):
```tsx
"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { isApiError } from "@/lib/api/client";

/** A 4xx will not change on retry; a network blip or 5xx gets one more attempt. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 1;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry }, mutations: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
```

In `apps/web/src/components/health-status.tsx`, delete `HEALTH_URL`, `fetchHealth`, and the `useQuery`/`HealthResponse` imports, import `useHealth` from `@/lib/api/health`, and replace the query line with `const { data, error, isPending } = useHealth();`. Its test is unchanged and must still pass (the 502 case now surfaces as an `unexpected_response` error, which the component renders as the API-down banner exactly as before).

- [x] **Step 7: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 13** tests pass (home 1, health-status 3, client 9); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 8: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the typed API client, query hooks, and test helpers"
```

---

### Task 3: Shell wiring: company context, header switcher, sidebar links, command palette, outage banner, context pane, shared states

**Files:**
- Create: `apps/web/src/components/nav-items.ts`, `company-switcher.tsx`, `command-palette.tsx`, `hindsight-banner.tsx`, `context-pane.tsx`, `error-state.tsx`, `page-skeleton.tsx`
- Modify: `apps/web/src/components/company-context.tsx` (replace the Task 2 stub), `app-shell.tsx`, `app-header.tsx`, `app-sidebar.tsx`, `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/app-sidebar.test.tsx`, `company-switcher.test.tsx`, `command-palette.test.tsx`, `hindsight-banner.test.tsx`, `company-context.test.tsx`

- [x] **Step 1: Write the complete message catalog `apps/web/src/messages/en.json`**

Written once here; Tasks 4–9 reference these namespaces and add nothing. The `home` namespace stays until Task 4 deletes the stash's home page.

```json
{
  "app": { "name": "Hindsight OS" },
  "home": {
    "title": "Hindsight OS",
    "subtitle": "A company of agents with Hindsight as its memory.",
    "designLink": "Open the design showcase",
    "status": "Status"
  },
  "theme": { "toggle": "Toggle theme" },
  "design": {
    "title": "Design showcase",
    "subtitle": "Every primitive, in the current theme. Toggle the theme to check both."
  },
  "shell": {
    "home": "Home",
    "operator": "Local operator",
    "noCompany": "No company yet",
    "chooseCompany": "Choose a company",
    "switchCompany": "Switch company",
    "companies": "Companies",
    "createCompany": "Create company"
  },
  "nav": {
    "sidebar": "Navigation",
    "companySection": "Company",
    "inbox": "Inbox",
    "overview": "Overview",
    "agents": "Agents",
    "org": "Org chart",
    "tasks": "Tasks",
    "projects": "Projects",
    "goals": "Goals",
    "settings": "Settings",
    "expand": "Expand sidebar",
    "collapse": "Collapse sidebar"
  },
  "palette": {
    "open": "Search",
    "title": "Command palette",
    "description": "Jump to a page, an agent, or a company",
    "placeholder": "Jump to…",
    "empty": "Nothing matches",
    "navigate": "Go to",
    "agents": "Agents",
    "companies": "Companies",
    "createCompany": "Create company"
  },
  "health": {
    "hindsightDown": "Hindsight unreachable",
    "hindsightDownHint": "Memory stats and bank provisioning are paused until it is back.",
    "apiDown": "API unreachable",
    "apiDownHint": "Start it with pnpm dev and reload.",
    "postgres": "Postgres",
    "hindsight": "Hindsight",
    "down": "down"
  },
  "errors": {
    "title": "Something went wrong",
    "network": "The API is unreachable. Start it with pnpm dev.",
    "unexpectedResponse": "The API returned something unexpected.",
    "unknown": "Unknown error",
    "retry": "Try again",
    "home": "Go to start"
  },
  "loading": "Loading",
  "company": {
    "notFound": "Company not found",
    "notFoundHint": "There is no company at /c/{slug}. It may have been deleted.",
    "create": "Create company"
  },
  "companies": {
    "notCreated": "The company was not created.",
    "create": {
      "title": "Create company",
      "subtitle": "A company is one Hindsight bank and the agents that share it.",
      "name": "Name",
      "slug": "Slug",
      "slugHint": "Used in links and as the bank id hos-{slug}. Cannot change later.",
      "slugInvalid": "Use lowercase letters, digits, and single hyphens.",
      "taskKey": "Task key",
      "taskKeyHint": "Tasks without a project are numbered {key}-1, {key}-2, and so on. Cannot change later.",
      "taskKeyInvalid": "Use 2 to 6 uppercase letters.",
      "description": "Description",
      "mission": "Mission",
      "missionHint": "Becomes the bank's reflect mission; agents read it on every reflect.",
      "submit": "Create company",
      "submitting": "Creating…",
      "created": "{name} created"
    }
  },
  "overview": {
    "title": "Overview",
    "subtitle": "What the company is doing right now.",
    "activeAgents": "Active agents",
    "openTasks": "Open tasks",
    "awaitingYou": "Awaiting you",
    "comingNext": "Arrives with tasks",
    "activity": "Recent activity",
    "noActivity": "No activity yet",
    "noActivityHint": "Activity appears here once tasks and comments arrive in the next phase. Hire agents and set up the org chart in the meantime."
  },
  "agents": {
    "title": "Agents",
    "subtitle": "Everyone hired into this company.",
    "hire": "Hire agent",
    "empty": "No agents yet",
    "emptyHint": "Hire your first agent to start building the org chart.",
    "columns": {
      "name": "Name",
      "title": "Title",
      "status": "Status",
      "manager": "Manager",
      "openTasks": "Open tasks"
    },
    "noManager": "No manager",
    "status": { "draft": "Draft", "active": "Active", "paused": "Paused", "retired": "Retired" },
    "hireDialog": {
      "heading": "Hire agent",
      "description": "Give the agent a name, a title, and a charter. The manager can change later.",
      "name": "Name",
      "title": "Title",
      "charter": "Charter",
      "charterHint": "Persona and standing instructions, in markdown.",
      "manager": "Manager",
      "submit": "Hire agent",
      "submitting": "Hiring…",
      "cancel": "Cancel",
      "hired": "{name} hired"
    },
    "page": {
      "charter": "Charter",
      "charterHint": "Persona and standing instructions. Injected into the agent's prompt once runs arrive.",
      "charterEmpty": "No charter yet. Write who this agent is and how it should work.",
      "save": "Save charter",
      "saving": "Saving…",
      "saved": "Charter saved",
      "unsaved": "Unsaved changes",
      "tasks": "Tasks",
      "tasksSoon": "Tasks arrive in the next phase",
      "tasksSoonHint": "This tab will list the tasks assigned to the agent.",
      "properties": "Properties",
      "title": "Title",
      "status": "Status",
      "manager": "Manager",
      "reports": "Direct reports",
      "noReports": "No direct reports",
      "managerUpdated": "Manager updated",
      "retire": "Retire agent",
      "retireHeading": "Retire {name}?",
      "retireDescription": "Retired agents keep their history but cannot be edited or assigned. Direct reports move to {manager}.",
      "retireNoManager": "no manager",
      "confirmRetire": "Retire agent",
      "cancel": "Cancel",
      "retired": "{name} retired"
    },
    "memory": {
      "title": "Memory scope",
      "readTags": "Reads",
      "writeTargets": "Writes to",
      "defaultWrite": "Default write tag",
      "documents": "Documents",
      "bank": "Bank",
      "open": "Open in Hindsight",
      "unavailable": "Hindsight unreachable",
      "unavailableHint": "The scope and document count return when Hindsight is back."
    }
  },
  "org": {
    "title": "Org chart",
    "subtitle": "Who reports to whom. Open an agent to change its manager.",
    "empty": "No agents yet",
    "emptyHint": "Hire your first agent to start the org chart.",
    "goToAgents": "Go to agents"
  },
  "settings": {
    "title": "Settings",
    "subtitle": "Company identity, bank disposition, memory, and deletion.",
    "company": {
      "heading": "Company",
      "name": "Name",
      "slug": "Slug",
      "taskKey": "Task key",
      "description": "Description",
      "mission": "Mission",
      "missionHint": "Saving resyncs the bank's reflect mission.",
      "save": "Save changes",
      "saving": "Saving…",
      "saved": "Company saved"
    },
    "disposition": {
      "heading": "Disposition",
      "description": "How the company bank reasons when it reflects. Saved to Hindsight.",
      "skepticism": "Skepticism",
      "literalism": "Literalism",
      "empathy": "Empathy",
      "level": "{value} / 5",
      "save": "Save disposition",
      "saving": "Saving…",
      "saved": "Disposition saved"
    },
    "memory": {
      "heading": "Memory",
      "description": "Live stats for the company bank.",
      "bank": "Bank",
      "connection": "Connection",
      "memories": "Memories",
      "documents": "Documents",
      "observations": "Observations",
      "mentalModels": "Mental models",
      "lastWrite": "Last memory write",
      "lastConsolidated": "Last consolidated",
      "never": "Never",
      "operations": "Operations",
      "operationCounts": "{pending} pending · {failed} failed",
      "open": "Open in Hindsight",
      "unavailable": "Hindsight unreachable",
      "unavailableHint": "Stats return when Hindsight is back."
    },
    "danger": {
      "heading": "Delete company",
      "description": "Deletes every agent, task, and document in {name}. This cannot be undone.",
      "delete": "Delete company",
      "confirmHeading": "Delete {name}?",
      "confirmDescription": "Everything in the company is removed. The Hindsight bank {bankId} is kept unless you tick the box.",
      "deleteBank": "Also delete the Hindsight bank {bankId}",
      "confirm": "Delete company",
      "cancel": "Cancel",
      "deleted": "{name} deleted"
    }
  },
  "placeholder": {
    "title": "Arrives in the next phase",
    "hint": "Agents and the org chart are ready now.",
    "goToAgents": "Go to agents",
    "inbox": "Work that needs you lands here.",
    "tasks": "Tasks, with list and board views, arrive next.",
    "projects": "Projects arrive next.",
    "goals": "Goals arrive next."
  }
}
```

- [x] **Step 2: Write the failing shell tests**

`apps/web/src/components/app-sidebar.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/render";
import { AppSidebar } from "./app-sidebar";

describe("AppSidebar", () => {
  it("links every section under the company and marks the current one", () => {
    globalThis.__hosTestPathname = "/c/acme/agents/019a";
    renderWithProviders(<AppSidebar slug="acme" />);
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/c/acme/overview");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    for (const name of ["Inbox", "Org chart", "Tasks", "Projects", "Goals", "Settings"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("remembers the collapsed state in localStorage", async () => {
    const user = userEvent.setup();
    const first = renderWithProviders(<AppSidebar slug="acme" />);
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(window.localStorage.getItem("hos-sidebar")).toBe("collapsed");
    expect(screen.queryByText("Agents")).toBeNull();
    first.unmount();

    renderWithProviders(<AppSidebar slug="acme" />);
    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });
});
```

`apps/web/src/components/company-switcher.test.tsx`:
```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, company, otherCompany } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CompanySwitcher } from "./company-switcher";

describe("CompanySwitcher", () => {
  it("shows the current company and lists the others", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company(), otherCompany()] } }]);
    renderWithProviders(<CompanySwitcher slug="acme" />);
    const trigger = await screen.findByRole("button", { name: "Switch company" });
    expect(within(trigger).getByText("Acme Video")).toBeInTheDocument();

    await userEvent.setup().click(trigger);
    expect(await screen.findByRole("menuitem", { name: /Northwind/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Acme Video/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Create company" })).toBeInTheDocument();
  });

  it("switches company and remembers it", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company(), otherCompany()] } }]);
    renderWithProviders(<CompanySwitcher slug="acme" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch company" }));
    await user.click(await screen.findByRole("menuitem", { name: /Northwind/ }));
    expect(useRouter().push).toHaveBeenCalledWith("/c/northwind/overview");
    expect(document.cookie).toContain("hos-last-company=northwind");
  });

  it("says there is no company yet on first run", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<CompanySwitcher />);
    expect(await screen.findByText("No company yet")).toBeInTheDocument();
  });
});
```

`apps/web/src/components/command-palette.test.tsx`:
```tsx
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CommandPalette } from "./command-palette";

describe("CommandPalette", () => {
  it("opens on Cmd+K and navigates to a section or an agent", async () => {
    mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo()] } },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(await screen.findByText("Casey Morgan")).toBeInTheDocument();

    await userEvent.setup().click(screen.getByText("Org chart"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/org");
  });
});
```

`apps/web/src/components/hindsight-banner.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, health, hindsightDown } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { HindsightBanner } from "./hindsight-banner";

describe("HindsightBanner", () => {
  it("renders nothing while Hindsight is up", async () => {
    mockFetch([{ path: api("/health"), body: health() }]);
    renderWithProviders(<HindsightBanner />);
    await screen.findByTestId("hindsight-banner-ok");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the reason when Hindsight is down and can be dismissed", async () => {
    mockFetch([{ path: api("/health"), body: hindsightDown() }]);
    renderWithProviders(<HindsightBanner />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Hindsight unreachable");
    expect(alert).toHaveTextContent("connect ECONNREFUSED 127.0.0.1:8888");
    await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains when the API itself is unreachable", async () => {
    failingFetch();
    renderWithProviders(<HindsightBanner />);
    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
  });
});
```

`apps/web/src/components/company-context.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import { api, company } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CompanyProvider, useCompany } from "./company-context";

function Probe() {
  const c = useCompany();
  return <div>Resolved {c.name}</div>;
}

describe("CompanyProvider", () => {
  it("resolves the slug, exposes the company, and remembers it", async () => {
    mockFetch([{ path: api("/companies/by-slug/acme"), body: company() }]);
    renderWithProviders(
      <CompanyProvider slug="acme">
        <Probe />
      </CompanyProvider>,
    );
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
    expect(await screen.findByText("Resolved Acme Video")).toBeInTheDocument();
    expect(document.cookie).toContain("hos-last-company=acme");
  });

  it("shows a not-found state with a way out and forgets the cookie", async () => {
    document.cookie = "hos-last-company=gone; path=/";
    mockFetch([{ path: api("/companies/by-slug/gone"), status: 404, body: apiError("not_found", "Company not found") }]);
    renderWithProviders(
      <CompanyProvider slug="gone">
        <Probe />
      </CompanyProvider>,
    );
    expect(await screen.findByText("Company not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create company" })).toHaveAttribute("href", "/companies/new");
    expect(document.cookie).not.toContain("hos-last-company=gone");
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components`
Expected: FAIL on missing modules (`./company-switcher`, `./command-palette`, `./hindsight-banner`), on `useCompany`/`CompanyProvider` not exported, and on the sidebar rendering `/agents` instead of `/c/acme/agents`.

- [x] **Step 3: Create `nav-items.ts`, `page-skeleton.tsx`, `error-state.tsx`, `context-pane.tsx`**

`apps/web/src/components/nav-items.ts`:
```ts
import { Bot, FolderKanban, Inbox, LayoutDashboard, ListChecks, Network, Settings, Target, type LucideIcon } from "lucide-react";

export type NavId = "inbox" | "overview" | "agents" | "org" | "tasks" | "projects" | "goals" | "settings";
export type NavGroup = "work" | "company" | "system";

export interface NavItem {
  /** Also the `nav.<id>` message key. */
  id: NavId;
  icon: LucideIcon;
  group: NavGroup;
  /** URL segment under /c/[slug]/. */
  segment: string;
}

/** Spec §8 sidebar order: Inbox, Overview, then the COMPANY section, then Settings at the bottom. One list for the sidebar and the palette. */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: "inbox", icon: Inbox, group: "work", segment: "inbox" },
  { id: "overview", icon: LayoutDashboard, group: "work", segment: "overview" },
  { id: "agents", icon: Bot, group: "company", segment: "agents" },
  { id: "org", icon: Network, group: "company", segment: "org" },
  { id: "tasks", icon: ListChecks, group: "company", segment: "tasks" },
  { id: "projects", icon: FolderKanban, group: "company", segment: "projects" },
  { id: "goals", icon: Target, group: "company", segment: "goals" },
  { id: "settings", icon: Settings, group: "system", segment: "settings" },
];

export const companyHref = (slug: string, segment: string): string => `/c/${slug}/${segment}`;
```

`apps/web/src/components/page-skeleton.tsx` (no hooks, so `loading.tsx` server files can render it):
```tsx
import { Skeleton } from "@hindsight-os/ui";
import { PageContainer } from "@/components/app-shell";

/** A page header and one content block, used by loading.tsx and by pages before their first query resolves. */
export function PageSkeleton() {
  return (
    <PageContainer>
      <div data-testid="page-skeleton" aria-busy="true" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[22px] w-48" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-64 w-full rounded-[16px]" />
      </div>
    </PageContainer>
  );
}

export function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div data-testid="table-skeleton" aria-busy="true" className="flex flex-col gap-px overflow-hidden rounded-xl ring-1 ring-border/60 bg-card">
      <Skeleton className="h-9 w-full rounded-none" />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-none opacity-60" />
      ))}
    </div>
  );
}

export function CardSkeleton({ className }: { className?: string | undefined }) {
  return <Skeleton data-testid="card-skeleton" aria-busy="true" className={["h-40 w-full rounded-[16px]", className].filter(Boolean).join(" ")} />;
}
```

`apps/web/src/components/error-state.tsx`:
```tsx
"use client";

import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";

/** Spec §10: a design-system error surface. Flat card, danger icon badge, the real reason, and a way forward. */
export function ErrorState({ error, onRetry, action, title }: { error: unknown; onRetry?: (() => void) | undefined; action?: React.ReactNode; title?: string | undefined }) {
  const t = useTranslations("errors");
  const message = useApiErrorMessage();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-[16px] border border-border bg-card px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-[12px] bg-danger/10 text-danger">
        <TriangleAlert className="size-[18px]" />
      </span>
      <div className="text-[16px] font-semibold tracking-tight">{title ?? t("title")}</div>
      <p className="max-w-md text-[13px] leading-[19px] text-muted-foreground">{message(error)}</p>
      <div className="flex items-center gap-2">
        {onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {t("retry")}
          </Button>
        ) : null}
        {action}
      </div>
    </div>
  );
}
```

`apps/web/src/components/context-pane.tsx`:
```tsx
/**
 * Spec §8 context pane: w-80 beside the main column from `lg` up; below `lg` it stacks under
 * the content at full width rather than disappearing (the memory scope card must stay reachable).
 * Use inside `<div className="flex flex-col gap-6 lg:flex-row lg:items-start">` next to a `min-w-0 flex-1` main column.
 */
export function ContextPane({ children, label }: { children: React.ReactNode; label?: string | undefined }) {
  return (
    <aside aria-label={label} className="flex w-full shrink-0 flex-col gap-4 lg:w-80">
      {children}
    </aside>
  );
}

export function ContextPaneSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[16px] border border-border bg-card p-[21px]">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{title}</h2>
      <dl className="flex flex-col gap-3">{children}</dl>
    </section>
  );
}

export function PropertyRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-[13px] leading-[19px] text-foreground">{children}</dd>
    </div>
  );
}
```

- [x] **Step 4: Replace `company-context.tsx`**

```tsx
"use client";

import { createContext, useContext, useEffect } from "react";
import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useCompanyBySlug } from "@/lib/api/companies";
import { forgetLastCompany, rememberLastCompany } from "@/lib/last-company";
import { PageContainer } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";

export const CompanyContext = createContext<Company | null>(null);

/** The resolved company of the current /c/[slug] route. Pages read `.id` for API paths and `.slug` for links. */
export function useCompany(): Company {
  const company = useContext(CompanyContext);
  if (!company) throw new Error("useCompany must be used inside a /c/[slug] route");
  return company;
}

/**
 * Resolves the route's slug through GET /companies/by-slug, remembers it as the last company
 * (the cookie the root redirect reads), and renders the shared loading, not-found, and error
 * states so pages only ever see a resolved company.
 */
export function CompanyProvider({ slug, children }: { slug: string; children: React.ReactNode }) {
  const t = useTranslations("company");
  const query = useCompanyBySlug(slug);
  const notFound = isApiError(query.error, "not_found");

  useEffect(() => {
    if (query.data) rememberLastCompany(query.data.slug);
    else if (notFound) forgetLastCompany();
  }, [query.data, notFound]);

  if (notFound) {
    return (
      <PageContainer>
        <EmptyState
          icon={Building2}
          title={t("notFound")}
          description={t("notFoundHint", { slug })}
          action={
            <Button variant="gradient" asChild>
              <Link href="/companies/new">{t("create")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (query.error) {
    return (
      <PageContainer>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </PageContainer>
    );
  }
  if (!query.data) return <PageSkeleton />;
  return <CompanyContext.Provider value={query.data}>{children}</CompanyContext.Provider>;
}
```

- [x] **Step 5: Create the switcher, the palette, and the banner**

`apps/web/src/components/company-switcher.tsx`:
```tsx
"use client";

import { Check, ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";

/** The header's scope pill (the Cloud bank pill, with companies): dot, name, chevron; a menu of companies plus "Create company". */
export function CompanySwitcher({ slug }: { slug?: string | undefined }) {
  const t = useTranslations("shell");
  const router = useRouter();
  const companies = useCompanies();
  const current = companies.data?.find((c) => c.slug === slug);
  const label = current?.name ?? (companies.data && companies.data.length > 0 ? t("chooseCompany") : t("noCompany"));

  const go = (nextSlug: string) => {
    rememberLastCompany(nextSlug);
    router.push(`/c/${nextSlug}/overview`);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("switchCompany")}
          className="inline-flex max-w-[280px] items-center gap-1.5 rounded-[10px] border border-border bg-transparent px-2 py-0.5 transition-colors hover:bg-accent"
        >
          <span className={cn("size-1.5 shrink-0 rounded-full", current ? "bg-success" : "bg-muted-foreground/40")} />
          <span className="truncate text-[13px] font-medium leading-[19px] text-foreground">{label}</span>
          <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("companies")}</DropdownMenuLabel>
        {companies.data?.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => go(c.slug)} className="flex items-center justify-between gap-2">
            <span className="truncate">{c.name}</span>
            {c.slug === slug ? <Check className="size-4 shrink-0 text-primary" /> : null}
          </DropdownMenuItem>
        ))}
        {companies.data && companies.data.length === 0 ? <div className="px-2 py-1.5 text-[13px] text-muted-foreground">{t("noCompany")}</div> : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/companies/new")}>
          <Plus className="size-4" />
          {t("createCompany")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
```

`apps/web/src/components/command-palette.tsx`:
```tsx
"use client";

import { useEffect, useState } from "react";
import { Bot, Building2, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import { companyHref, NAV_ITEMS } from "@/components/nav-items";

/** ⌘K / Ctrl+K palette. Navigation, agents, and companies now; task search joins in phase 5. */
export function CommandPalette({ slug }: { slug?: string | undefined }) {
  const t = useTranslations("palette");
  const tn = useTranslations("nav");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const companies = useCompanies();
  const current = companies.data?.find((c) => c.slug === slug);
  const companyId = current?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-2 rounded-xl border border-border bg-transparent px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Search className="size-3.5" />
        <span>{t("open")}</span>
        <kbd className="rounded-[6px] border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">⌘K</kbd>
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} title={t("title")} description={t("description")}>
        <CommandInput placeholder={t("placeholder")} />
        <CommandList>
          <CommandEmpty>{t("empty")}</CommandEmpty>
          {slug ? (
            <CommandGroup heading={t("navigate")}>
              {NAV_ITEMS.map((item) => (
                <CommandItem key={item.id} value={`nav ${tn(item.id)}`} onSelect={() => go(companyHref(slug, item.segment))}>
                  <item.icon />
                  {tn(item.id)}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {slug && agents.data && agents.data.length > 0 ? (
            <CommandGroup heading={t("agents")}>
              {agents.data.map((agent) => (
                <CommandItem key={agent.id} value={`agent ${agent.name} ${agent.title}`} onSelect={() => go(`/c/${slug}/agents/${agent.id}`)}>
                  <Bot />
                  <span>{agent.name}</span>
                  <span className="text-muted-foreground">{agent.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          <CommandGroup heading={t("companies")}>
            {companies.data?.map((c) => (
              <CommandItem
                key={c.id}
                value={`company ${c.name}`}
                onSelect={() => {
                  rememberLastCompany(c.slug);
                  go(`/c/${c.slug}/overview`);
                }}
              >
                <Building2 />
                {c.name}
              </CommandItem>
            ))}
            <CommandItem value="create company" onSelect={() => go("/companies/new")}>
              <Plus />
              {t("createCompany")}
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
```

`apps/web/src/components/hindsight-banner.tsx`:
```tsx
"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AnnouncementBanner } from "@hindsight-os/ui";
import { useHealth } from "@/lib/api/health";

/**
 * Spec §7: a dismissible banner when Hindsight is unreachable, from the 30-second health poll.
 * Dismissal is keyed by kind and reason, so a new outage (or the API itself going away) shows again.
 */
export function HindsightBanner() {
  const t = useTranslations("health");
  const { data, error } = useHealth();
  const [dismissed, setDismissed] = useState<string | null>(null);

  const kind = error ? "api" : data && !data.hindsight.ok ? "hindsight" : null;
  const reason = data && !data.hindsight.ok ? data.hindsight.error : "";
  const key = kind ? `${kind}:${reason}` : null;

  useEffect(() => {
    if (key === null) setDismissed(null);
  }, [key]);

  if (key === null) return <span hidden data-testid="hindsight-banner-ok" />;
  if (dismissed === key) return null;
  return (
    <AnnouncementBanner
      tone="warning"
      title={kind === "api" ? t("apiDown") : t("hindsightDown")}
      description={kind === "api" ? t("apiDownHint") : reason || t("hindsightDownHint")}
      onDismiss={() => setDismissed(key)}
    />
  );
}
```
The hidden `span` exists so a test can wait for the healthy case to settle; it renders nothing visible.

- [x] **Step 6: Update `app-shell.tsx`, `app-header.tsx`, `app-sidebar.tsx`**

`apps/web/src/components/app-shell.tsx`:
```tsx
import { cn } from "@hindsight-os/ui";
import { AppHeader } from "@/components/app-header";
import { AppSidebar } from "@/components/app-sidebar";
import { HindsightBanner } from "@/components/hindsight-banner";

/** Header on top, the outage banner under it, the sidebar on the left when a company is open, a scrolling main area. */
export function AppShell({ slug, children }: { slug?: string | undefined; children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <AppHeader slug={slug} />
      <HindsightBanner />
      <div className="flex min-h-0 flex-1">
        {slug ? <AppSidebar slug={slug} /> : null}
        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

/** Content width staircase from DESIGN.md (1024 / 1280 / 1440) with 24px side padding. */
export function PageContainer({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  return <div className={cn("mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-8 xl:max-w-[1280px] 2xl:max-w-[1440px]", className)}>{children}</div>;
}

/** Page heading per DESIGN.md: 18px semibold, tight tracking, with optional supporting copy and actions. */
export function PageHeader({ title, description, actions }: { title: string; description?: string | undefined; actions?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{title}</h1>
        {description ? <p className="text-[13px] leading-[19px] text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}
```

`apps/web/src/components/app-header.tsx`:
```tsx
"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { Avatar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useMe } from "@/lib/api/me";
import { CommandPalette } from "@/components/command-palette";
import { CompanySwitcher } from "@/components/company-switcher";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * Header chrome matching the shipped Hindsight Cloud header (bank-selector.tsx is its source of
 * truth; see "Decisions" for why 56px rather than the Kit's 44px): card surface, wordmark,
 * hairline separator, the company pill, then the palette, theme, and account controls.
 */
export function AppHeader({ slug }: { slug?: string | undefined }) {
  const t = useTranslations("shell");
  const me = useMe();
  const operator = me.data?.user.displayName ?? t("operator");
  return (
    <header className="h-14 shrink-0 border-b border-border bg-card px-6 text-card-foreground">
      <div className="flex h-full items-center gap-3">
        <Link href="/" className="transition-opacity hover:opacity-80" title={t("home")}>
          <Image src="/hindsight-wordmark.svg" alt="Hindsight" width={171} height={32} className="h-8 w-auto" unoptimized priority />
        </Link>
        <span className="text-[13px] font-semibold leading-[19px] tracking-[-0.01em] text-muted-foreground">OS</span>
        <div className="mx-1 h-4 w-px bg-border" />
        <CompanySwitcher slug={slug} />
        <div className="flex-1" />
        <div className="flex items-center gap-3">
          <CommandPalette slug={slug} />
          <ThemeToggle />
          <Avatar name={operator} size="sm" title={operator} />
        </div>
      </div>
    </header>
  );
}
```

`apps/web/src/components/app-sidebar.tsx` (the stash's rail with hrefs from `nav-items.ts` and an inbox count slot phase 5 fills):
```tsx
"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { companyHref, NAV_ITEMS, type NavGroup, type NavItem } from "@/components/nav-items";

const STORAGE_KEY = "hos-sidebar";

/**
 * Navigation rail, matching the shipped Hindsight Cloud sidebar: card surface with a hairline
 * border, 64px collapsed / 256px expanded (remembered per viewer), the active item on the brand gradient.
 */
export function AppSidebar({ slug, inboxCount }: { slug: string; inboxCount?: number | undefined }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  // Read after mount: the server cannot know the viewer's preference, and reading during render would mismatch.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "collapsed");
    } catch {}
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "collapsed" : "expanded");
    } catch {}
  };

  const renderItem = (item: NavItem) => {
    const href = companyHref(slug, item.segment);
    const active = pathname === href || pathname.startsWith(`${href}/`);
    const Icon = item.icon;
    return (
      <li key={item.id}>
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          title={collapsed ? t(item.id) : undefined}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg px-4 py-3 text-sm font-medium transition-all",
            active ? "bg-primary-gradient text-white shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            collapsed && "justify-center px-0",
          )}
        >
          <Icon className="size-5 shrink-0" />
          {collapsed ? null : <span className="flex-1">{t(item.id)}</span>}
          {!collapsed && item.id === "inbox" && inboxCount !== undefined ? <span className="text-[11px] tabular-nums opacity-80">{inboxCount}</span> : null}
        </Link>
      </li>
    );
  };

  const group = (name: NavGroup, label?: string) => (
    <div className="flex flex-col gap-1">
      {label && !collapsed ? <div className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{label}</div> : null}
      <ul className="space-y-1">{NAV_ITEMS.filter((item) => item.group === name).map(renderItem)}</ul>
    </div>
  );

  return (
    <aside aria-label={t("sidebar")} className={cn("flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300", collapsed ? "w-16" : "w-64")}>
      <nav className="flex flex-1 flex-col gap-2 p-3 pt-4">
        {group("work")}
        {group("company", t("companySection"))}
        <div className="flex-1" />
        {group("system")}
      </nav>
      <div className="border-t border-border p-3">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t("expand") : t("collapse")}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg px-4 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
            collapsed && "justify-center px-0",
          )}
        >
          {collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          {collapsed ? null : <span>{t("collapse")}</span>}
        </button>
      </div>
    </aside>
  );
}
```

- [x] **Step 7: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 24** tests pass (previous 13 + sidebar 2, switcher 3, palette 1, banner 3, company context 2); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 8: Visual check**

The shell is not mounted on any route until Task 4, so the check here is the build only:

Run: `pnpm --filter @hindsight-os/web build`
Expected: succeeds; the home page is still the stash's status page.

- [x] **Step 9: Commit**

```bash
git add apps/web
git commit -m "feat(web): wire the shell with company context, switcher, palette, and outage banner"
```

---

### Task 4: Root redirect, create-company flow, the company route layout, and the overview page

**Files:**
- Create: `apps/web/src/lib/page-title.ts`, `apps/web/src/components/field.tsx`, `apps/web/src/components/companies/create-company-form.tsx`, `apps/web/src/components/overview/overview-page.tsx`, `apps/web/src/components/overview/placeholder-tile.tsx`
- Create: `apps/web/src/app/[locale]/companies/new/page.tsx`, `apps/web/src/app/[locale]/c/[slug]/layout.tsx`, `c/[slug]/loading.tsx`, `c/[slug]/error.tsx`, `c/[slug]/overview/page.tsx`
- Modify: `apps/web/src/app/[locale]/page.tsx`, `apps/web/src/app/[locale]/layout.tsx`, `apps/web/src/messages/en.json` (delete the `home` namespace)
- Test: `apps/web/src/app/[locale]/page.test.tsx` (replace), `apps/web/src/components/companies/create-company-form.test.tsx`, `apps/web/src/components/overview/overview-page.test.tsx`

- [x] **Step 1: Write the failing tests**

Replace `apps/web/src/app/[locale]/page.test.tsx`:
```tsx
import { redirect } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import HomePage from "./page";

const params = Promise.resolve({ locale: "en" });

describe("HomePage", () => {
  it("redirects to the remembered company without calling the API", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "acme" };
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme/overview", locale: "en" });
  });

  it("falls back to the first company when the cookie is missing or malformed", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "Not A Slug" };
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme/overview", locale: "en" });
  });

  it("sends a first run, or an unreachable API, to the create form", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/companies/new", locale: "en" });
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/companies/new", locale: "en" });
  });
});
```

`apps/web/src/components/companies/create-company-form.test.tsx`:
```tsx
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CreateCompanyForm } from "./create-company-form";

describe("CreateCompanyForm", () => {
  it("derives the slug from the name and the task key from the slug", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video 2");
    expect(screen.getByLabelText("Slug")).toHaveValue("acme-video-2");
    expect(screen.getByLabelText("Task key")).toHaveValue("ACMEVI");
  });

  it("lets the operator override the slug and the key", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video");
    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "ops-team");
    expect(screen.getByLabelText("Task key")).toHaveValue("OPSTEA");
    await user.clear(screen.getByLabelText("Task key"));
    await user.type(screen.getByLabelText("Task key"), "ops");
    await user.type(screen.getByLabelText("Name"), " Co");
    expect(screen.getByLabelText("Slug")).toHaveValue("ops-team");
    expect(screen.getByLabelText("Task key")).toHaveValue("OPS");
  });

  it("creates the company, remembers it, and opens its overview", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "POST", path: api("/companies"), body: company({ slug: "acme-video", name: "Acme Video", taskKey: "ACMEVI" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video");
    await user.type(screen.getByLabelText("Mission"), "One great video a week.");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme-video/overview"));
    expect(calls[0]?.body).toEqual({ name: "Acme Video", slug: "acme-video", taskKey: "ACMEVI", description: "", mission: "One great video a week." });
    expect(document.cookie).toContain("hos-last-company=acme-video");
    expect(toast.success).toHaveBeenCalledWith("Acme Video created");
  });

  it("shows the server's field errors inline", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 409, body: apiError("conflict", 'Company slug "acme" is already in use', { field: "slug" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    expect(await screen.findByRole("alert")).toHaveTextContent('Company slug "acme" is already in use');
  });

  it("explains that the company was not created when Hindsight is unreachable", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "ensureBank", bankId: "hos-acme" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Hindsight unreachable: connect ECONNREFUSED", { description: "The company was not created." }));
    expect(useRouter().push).not.toHaveBeenCalled();
  });
});
```

`apps/web/src/components/overview/overview-page.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import { api, cmo, company, ids, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OverviewPage } from "./overview-page";

describe("OverviewPage", () => {
  it("counts active agents and explains that activity arrives next", async () => {
    mockFetch([{ path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer({ status: "paused" })] } }]);
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
    expect(await screen.findByText("Active agents")).toBeInTheDocument();
    expect(screen.getByTitle("1")).toHaveTextContent("1");
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("href", "/c/acme/agents");
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/app src/components/companies src/components/overview`
Expected: FAIL (`HomePage` still renders the status page and never calls `redirect`; the two component modules do not exist).

- [x] **Step 2: Create `page-title.ts` and `field.tsx`**

`apps/web/src/lib/page-title.ts`:
```ts
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

/** Tab title from the catalog; the locale layout's title template appends the product name. */
export async function pageTitle(locale: string, namespace: string, key: string): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace });
  return { title: t(key) };
}
```

`apps/web/src/components/field.tsx` (shared by the create form, the hire dialog, and settings):
```tsx
import { Label } from "@hindsight-os/ui";

/** Label, control, and one line under it: the server's or the form's error in danger, else the hint. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string | undefined; error?: string | undefined; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="text-[12px] leading-[17px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
```

- [x] **Step 3: Create the create-company form**

`apps/web/src/components/companies/create-company-form.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { deriveTaskKey, Slug, slugify, TaskKey } from "@hindsight-os/shared";
import { Button, Card, CardContent, Input, Textarea } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateCompany } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import { Field } from "@/components/field";

/**
 * Spec §8 /companies/new: name, slug derived with slugify and editable, description, mission,
 * and the derived task key shown and overridable (spec §5). Drafts are null while they follow
 * their source and become strings once the operator edits them.
 */
export function CreateCompanyForm() {
  const t = useTranslations("companies.create");
  const router = useRouter();
  const create = useCreateCompany();
  const [name, setName] = useState("");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [mission, setMission] = useState("");

  const slug = slugDraft ?? slugify(name);
  const taskKey = keyDraft ?? deriveTaskKey(slug);
  const slugValid = Slug.safeParse(slug).success;
  const keyValid = TaskKey.safeParse(taskKey).success;
  const canSubmit = name.trim().length > 0 && slugValid && keyValid && !create.isPending;

  // Server errors: validation_failed carries fields; a conflict names the field in details.field.
  const serverFields = fieldErrors(create.error);
  const conflictField = isApiError(create.error, "conflict") && typeof create.error.details?.field === "string" ? create.error.details.field : null;
  const errorFor = (field: string): string | undefined => serverFields[field] ?? (conflictField === field && create.error ? create.error.message : undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { name: name.trim(), slug, taskKey, description, mission },
      {
        onSuccess: (created) => {
          rememberLastCompany(created.slug);
          toast.success(t("created", { name: created.name }));
          router.push(`/c/${created.slug}/overview`);
        },
      },
    );
  };

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field id="company-name" label={t("name")} error={errorFor("name")}>
            <Input id="company-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required maxLength={120} />
          </Field>
          <div className="grid gap-5 sm:grid-cols-[1fr_160px]">
            <Field id="company-slug" label={t("slug")} hint={t("slugHint", { slug: slug || "…" })} error={errorFor("slug") ?? (slug && !slugValid ? t("slugInvalid") : undefined)}>
              <Input id="company-slug" value={slug} onChange={(e) => setSlugDraft(e.target.value)} className="font-mono" maxLength={64} />
            </Field>
            <Field id="company-task-key" label={t("taskKey")} hint={t("taskKeyHint", { key: taskKey })} error={errorFor("taskKey") ?? (!keyValid ? t("taskKeyInvalid") : undefined)}>
              <Input id="company-task-key" value={taskKey} onChange={(e) => setKeyDraft(e.target.value.toUpperCase())} className="font-mono uppercase" maxLength={6} />
            </Field>
          </div>
          <Field id="company-description" label={t("description")} error={errorFor("description")}>
            <Textarea id="company-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} />
          </Field>
          <Field id="company-mission" label={t("mission")} hint={t("missionHint")} error={errorFor("mission")}>
            <Textarea id="company-mission" value={mission} onChange={(e) => setMission(e.target.value)} rows={4} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
```

- [x] **Step 4: Create the overview page and the placeholder tile**

`apps/web/src/components/overview/placeholder-tile.tsx`:
```tsx
/** The StatTile chrome with a dash where a number will be once phase 5 ships the overview endpoint. */
export function PlaceholderTile({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="flex items-center gap-3 rounded-[16px] border border-dashed border-border bg-card p-[21px]">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="flex items-baseline gap-2">
          <span className="text-[22px] font-semibold leading-[22px] tracking-[-0.55px] tabular-nums text-muted-foreground">—</span>
          <span className="text-[11px] font-medium text-muted-foreground">{hint}</span>
        </div>
      </div>
    </div>
  );
}
```

`apps/web/src/components/overview/overview-page.tsx`:
```tsx
"use client";

import { Activity, Bot } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { PlaceholderTile } from "@/components/overview/placeholder-tile";

/** Spec §8 overview, wired to what exists: agents by status live, tasks and awaiting-you placeholders until phase 5. */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const tn = useTranslations("nav");
  const agents = useAgents(company.id);
  const active = agents.data?.filter((agent) => agent.status === "active").length ?? 0;

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        {agents.isPending ? (
          <CardSkeleton className="h-[86px]" />
        ) : agents.error ? (
          <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
        ) : (
          <StatTile label={t("activeAgents")} value={active} icon={<Bot />} />
        )}
        <PlaceholderTile label={t("openTasks")} hint={t("comingNext")} />
        <PlaceholderTile label={t("awaitingYou")} hint={t("comingNext")} />
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("activity")}</h2>
        <EmptyState
          icon={Activity}
          title={t("noActivity")}
          description={t("noActivityHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/agents`}>{tn("agents")}</Link>
            </Button>
          }
        />
      </section>
    </PageContainer>
  );
}
```

- [x] **Step 5: Write the routes**

`apps/web/src/app/[locale]/page.tsx` (replaces the stash's status page):
```tsx
import { cookies } from "next/headers";
import { setRequestLocale } from "next-intl/server";
import { CompanyList, Slug } from "@hindsight-os/shared";
import { redirect } from "@/i18n/navigation";
import { apiFetch } from "@/lib/api/client";
import { LAST_COMPANY_COOKIE } from "@/lib/last-company";

/**
 * Spec §8: `/` redirects to the last company, or to /companies/new on first run. The cookie is
 * written by the client (see lib/last-company.ts); when it is absent the server asks the API for
 * the first company, and when the API is down the create page's shell shows the outage banner.
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const remembered = Slug.safeParse((await cookies()).get(LAST_COMPANY_COOKIE)?.value);
  const href = remembered.success ? `/c/${remembered.data}/overview` : await firstCompanyHref();
  redirect({ href, locale });
}

// Straight through client.ts (pure) rather than companies.ts, so no hook module enters the server component graph.
async function firstCompanyHref(): Promise<string> {
  try {
    const first = (await apiFetch("/companies", { schema: CompanyList })).items[0];
    return first ? `/c/${first.slug}/overview` : "/companies/new";
  } catch {
    return "/companies/new";
  }
}
```

`apps/web/src/app/[locale]/companies/new/page.tsx`:
```tsx
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell, PageContainer, PageHeader } from "@/components/app-shell";
import { CreateCompanyForm } from "@/components/companies/create-company-form";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "companies.create", "title");
}

export default async function NewCompanyPage({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("companies.create");
  return (
    <AppShell>
      <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <CreateCompanyForm />
      </PageContainer>
    </AppShell>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/layout.tsx`:
```tsx
import { setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { CompanyProvider } from "@/components/company-context";

export default async function CompanyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  return (
    <AppShell slug={slug}>
      <CompanyProvider slug={slug}>{children}</CompanyProvider>
    </AppShell>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/loading.tsx`:
```tsx
import { PageSkeleton } from "@/components/page-skeleton";

export default function Loading() {
  return <PageSkeleton />;
}
```

`apps/web/src/app/[locale]/c/[slug]/error.tsx` (the shell stays mounted; only the page body is replaced):
```tsx
"use client";

import { PageContainer } from "@/components/app-shell";
import { ErrorState } from "@/components/error-state";

export default function CompanyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <PageContainer>
      <ErrorState error={error} onRetry={reset} />
    </PageContainer>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/overview/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { OverviewPage } from "@/components/overview/overview-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "overview");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <OverviewPage />;
}
```

In `apps/web/src/app/[locale]/layout.tsx`, change `generateMetadata` to return a title template and the favicon:
```tsx
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "app" });
  return { title: { default: t("name"), template: `%s · ${t("name")}` }, icons: { icon: "/favicon.png" } };
}
```

Delete the `home` namespace from `apps/web/src/messages/en.json` (nothing references it now).

- [x] **Step 6: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 32** tests pass (previous 24, minus the old home test, plus home 3, create form 5, overview 1); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 7: Visual check**

Run: `pnpm dev`. In a browser:
1. `http://localhost:3200` redirects to `/companies/new` on a fresh database (or to the last company's overview after step 3). The header shows the wordmark, "OS", the pill reading "No company yet", the Search ⌘K trigger, the theme toggle, and the "Operator" avatar; there is no sidebar. If `pnpm hindsight:dev` is not running, the warning banner "Hindsight unreachable" sits under the header; dismiss it.
2. Type "Acme Video" as the name: the slug reads `acme-video` and the task key `ACMEVI`; the hint shows `hos-acme-video`. Change the slug to `acme`: the key becomes `ACME`. Fill a mission and press Create company.
3. You land on `/c/acme/overview`: sidebar with Inbox, Overview, COMPANY (Agents, Org chart, Tasks, Projects, Goals), Settings; Overview active on the gradient; the pill reads "Acme Video" with a green dot; "Active agents 0" tile and two dashed placeholder tiles; the activity empty state. Toggle the theme: both modes render.
4. Open `http://localhost:3200/` again: it redirects straight to `/c/acme/overview` (the cookie). Collapse the sidebar, reload: it stays collapsed.
5. Press ⌘K: the palette lists Go to (eight items) and Companies (Acme Video, Create company). Choose Settings: the URL changes to `/c/acme/settings` and the page 404s for now (Task 8 adds it). Press the browser back button.
6. Open `http://localhost:3200/c/nope/overview`: the "Company not found" empty state with a Create company button.

- [x] **Step 8: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the root redirect, create-company flow, company layout, and overview"
```

---

### Task 5: Agents table and the Hire agent dialog

**Files:**
- Create: `apps/web/src/components/agent-status-badge.tsx`, `manager-select.tsx`, `agents/agents-page.tsx`, `agents/agents-table.tsx`, `agents/hire-agent-dialog.tsx`, `apps/web/src/app/[locale]/c/[slug]/agents/page.tsx`
- Modify: `apps/web/src/test/mock-fetch.ts` (add `pendingFetch`)
- Test: `apps/web/src/components/agents/agents-page.test.tsx`

- [x] **Step 1: Add `pendingFetch` to `apps/web/src/test/mock-fetch.ts`**

```ts
/** fetch never settles: for asserting loading states. */
export function pendingFetch(): void {
  global.fetch = jest.fn(() => new Promise<never>(() => {})) as unknown as typeof fetch;
}
```

- [x] **Step 2: Write the failing test `apps/web/src/components/agents/agents-page.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, ids, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentsPage } from "./agents-page";

const agentsPath = api(`/companies/${ids.company}/agents`);

describe("AgentsPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hire agent" })).toBeInTheDocument();
  });

  it("says what to do first when nobody is hired", async () => {
    mockFetch([{ path: agentsPath, body: { items: [] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByText("Hire your first agent to start building the org chart.")).toBeInTheDocument();
  });

  it("lists name, title, status, manager, and a dash for open tasks", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer()] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: /Wren Ito/ })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLTableRowElement);
    expect(cells.getByText("Staff writer")).toBeInTheDocument();
    expect(cells.getByText("Active")).toBeInTheDocument();
    expect(cells.getByText("Casey Morgan")).toBeInTheDocument();
    expect(cells.getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Wren Ito/ })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(within(screen.getByRole("link", { name: /Casey Morgan/ }).closest("tr") as HTMLTableRowElement).getByText("No manager")).toBeInTheDocument();
  });

  it("hires an agent from the dialog", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: writer() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: /Casey Morgan/ });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.type(within(dialog).getByLabelText("Title"), "Staff writer");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/agents`
Expected: FAIL with `Cannot find module './agents-page'`.

- [x] **Step 3: Create the status badge and the manager select**

`apps/web/src/components/agent-status-badge.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { AgentStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<AgentStatus, BadgeProps["variant"]> = { draft: "neutral", active: "success", paused: "warning", retired: "outline" };

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const t = useTranslations("agents.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
```

`apps/web/src/components/manager-select.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";

/** Radix Select items cannot have an empty value, so "no manager" is this sentinel. */
const NONE = "none";

/** Active (non-retired) agents of the company as manager candidates; the agent being edited is excluded. */
export function ManagerSelect({
  id,
  value,
  onChange,
  candidates,
  excludeId,
  disabled,
}: {
  id?: string | undefined;
  value: string | null;
  onChange: (managerId: string | null) => void;
  candidates: Agent[];
  excludeId?: string | undefined;
  disabled?: boolean | undefined;
}) {
  const t = useTranslations("agents");
  const options = candidates.filter((agent) => agent.status !== "retired" && agent.id !== excludeId);
  return (
    <Select value={value ?? NONE} onValueChange={(next) => onChange(next === NONE ? null : next)} {...(disabled ? { disabled: true } : {})}>
      <SelectTrigger id={id} aria-label={t("page.manager")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t("noManager")}</SelectItem>
        {options.map((agent) => (
          <SelectItem key={agent.id} value={agent.id} description={agent.title}>
            {agent.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
```

- [x] **Step 4: Create the table, the dialog, and the page**

`apps/web/src/components/agents/agents-table.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Avatar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { AgentStatusBadge } from "@/components/agent-status-badge";

/** Spec §8: name, title, status, manager, open tasks. Open tasks is a dash until phase 5. */
export function AgentsTable({ agents, slug }: { agents: Agent[]; slug: string }) {
  const t = useTranslations("agents");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.name")}</TableHead>
          <TableHead>{t("columns.title")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>{t("columns.manager")}</TableHead>
          <TableHead className="text-right">{t("columns.openTasks")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {agents.map((agent) => {
          const manager = agent.reportsToAgentId ? byId.get(agent.reportsToAgentId) : undefined;
          return (
            <TableRow key={agent.id}>
              <TableCell>
                <Link href={`/c/${slug}/agents/${agent.id}`} className="inline-flex items-center gap-3 text-[13px] font-medium text-foreground hover:underline">
                  <Avatar name={agent.name} size="sm" />
                  {agent.name}
                </Link>
              </TableCell>
              <TableCell className="text-[13px] text-muted-foreground">{agent.title}</TableCell>
              <TableCell>
                <AgentStatusBadge status={agent.status} />
              </TableCell>
              <TableCell className="text-[13px]">{manager ? manager.name : <span className="text-muted-foreground">{t("noManager")}</span>}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">—</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
```

`apps/web/src/components/agents/hire-agent-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Textarea } from "@hindsight-os/ui";
import { useHireAgent } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { Field } from "@/components/field";
import { ManagerSelect } from "@/components/manager-select";

/** Spec §8 Hire agent dialog: name, title, charter, manager. */
export function HireAgentDialog({ open, onOpenChange, companyId, candidates }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; candidates: Agent[] }) {
  const t = useTranslations("agents.hireDialog");
  const hire = useHireAgent(companyId);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [charter, setCharter] = useState("");
  const [managerId, setManagerId] = useState<string | null>(null);
  const errors = fieldErrors(hire.error);
  const canSubmit = name.trim().length > 0 && title.trim().length > 0 && !hire.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setTitle("");
      setCharter("");
      setManagerId(null);
      hire.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    hire.mutate(
      { name: name.trim(), title: title.trim(), charter, reportsToAgentId: managerId },
      {
        onSuccess: (hired) => {
          toast.success(t("hired", { name: hired.name }));
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="hire-name" label={t("name")} error={errors.name}>
            <Input id="hire-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={120} />
          </Field>
          <Field id="hire-title" label={t("title")} error={errors.title}>
            <Input id="hire-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </Field>
          <Field id="hire-manager" label={t("manager")} error={errors.reportsToAgentId}>
            <ManagerSelect id="hire-manager" value={managerId} onChange={setManagerId} candidates={candidates} />
          </Field>
          <Field id="hire-charter" label={t("charter")} hint={t("charterHint")} error={errors.charter}>
            <Textarea id="hire-charter" value={charter} onChange={(e) => setCharter(e.target.value)} rows={5} className="font-mono text-[12px]" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {hire.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

`apps/web/src/components/agents/agents-page.tsx`:
```tsx
"use client";

import { useState } from "react";
import { Bot, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { AgentsTable } from "@/components/agents/agents-table";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";

export function AgentsPage() {
  const company = useCompany();
  const t = useTranslations("agents");
  const agents = useAgents(company.id);
  const [hireOpen, setHireOpen] = useState(false);

  const hireButton = (
    <Button variant="gradient" onClick={() => setHireOpen(true)}>
      <UserPlus />
      {t("hire")}
    </Button>
  );

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} actions={hireButton} />
      {agents.isPending ? (
        <TableSkeleton rows={3} />
      ) : agents.error ? (
        <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.length === 0 ? (
        <EmptyState icon={Bot} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <AgentsTable agents={agents.data} slug={company.slug} />
      )}
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} />
    </PageContainer>
  );
}
```
The empty state carries no second Hire button: the page header already has the one gradient action for this view.

`apps/web/src/app/[locale]/c/[slug]/agents/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AgentsPage } from "@/components/agents/agents-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AgentsPage />;
}
```

- [x] **Step 5: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 36** tests pass (previous 32 + agents page 4); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 6: Visual check**

With `pnpm dev` running, open `/c/acme/agents`: the empty state. Press Hire agent, enter "Casey Morgan" / "CMO", submit: the toast "Casey Morgan hired", the table shows the row with the green Active badge and "No manager". Hire "Wren Ito" / "Staff writer" with Casey as manager: the Manager column reads "Casey Morgan". Try hiring "Casey Morgan" again: the toast shows the server's `Agent slug "casey-morgan" is already in use in this company`. ⌘K now lists both agents under Agents. Check dark mode.

- [x] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the agents table and the Hire agent dialog"
```

---

### Task 6: Agent page: profile, charter editor, context pane, memory scope card, retire

**Files:**
- Create: `apps/web/src/components/agents/agent-page.tsx`, `charter-editor.tsx`, `memory-scope-card.tsx`, `retire-agent-button.tsx`, `apps/web/src/app/[locale]/c/[slug]/agents/[agentId]/page.tsx`
- Test: `apps/web/src/components/agents/agent-page.test.tsx`

- [x] **Step 1: Write the failing test `apps/web/src/components/agents/agent-page.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agentMemory, api, cmo, company, ids, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentPage } from "./agent-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/agents/${ids.writer}`, body: writer() },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/agents/${ids.writer}/memory`, body: agentMemory() },
];

describe("AgentPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  it("renders the profile, the properties pane, and the memory scope card", async () => {
    mockFetch(routes());
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Wren Ito" })).toBeInTheDocument();
    expect(screen.getAllByText("Staff writer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
    expect(await screen.findByRole("combobox", { name: "Manager" })).toHaveTextContent("Casey Morgan");
    expect(screen.getByText("No direct reports")).toBeInTheDocument();

    const card = await screen.findByTestId("memory-scope-card");
    await within(card).findByText("Reads");
    // Twice in the tag lists (reads, writes to) and once more as the default write tag.
    expect(within(card).getAllByText("agent:writer")).toHaveLength(3);
    expect(within(card).getAllByText("team:cmo")).toHaveLength(2);
    expect(within(card).getByText("3")).toBeInTheDocument();
    expect(within(card).getByText("hos-acme")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open in Hindsight" })).toHaveAttribute("href", "http://localhost:3001/banks/hos-acme");
  });

  it("saves the charter", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/agents/${ids.writer}`, body: (body) => writer({ charter: (body as { charter: string }).charter }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    const editor = await screen.findByRole("textbox", { name: "Charter" });
    expect(screen.getByRole("button", { name: "Save charter" })).toBeDisabled();
    await user.type(editor, "Write clearly.");
    await user.click(screen.getByRole("button", { name: "Save charter" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Charter saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ charter: "Write clearly." });
  });

  it("retires the agent after confirmation and names where reports go", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/agents/${ids.writer}/retire`, status: 200, body: writer({ status: "retired", reportsToAgentId: null }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Retire agent" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Retire Wren Ito?" });
    expect(dialog).toHaveTextContent("Direct reports move to Casey Morgan.");
    await user.click(within(dialog).getByRole("button", { name: "Retire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito retired"));
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/retire"))).toBe(true);
    expect(await screen.findAllByText("Retired")).not.toHaveLength(0);
  });

  it("explains when the memory scope needs Hindsight", async () => {
    mockFetch([...routes().slice(0, 2), { path: `${base}/agents/${ids.writer}/memory`, status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "countDocuments" }) }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    expect(await screen.findByText("Hindsight unreachable")).toBeInTheDocument();
    expect(screen.getByText("Hindsight unreachable: connect ECONNREFUSED")).toBeInTheDocument();
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/agents/agent-page`
Expected: FAIL with `Cannot find module './agent-page'`.

- [x] **Step 2: Create the charter editor, the memory scope card, and the retire button**

`apps/web/src/components/agents/charter-editor.tsx`:
```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Textarea } from "@hindsight-os/ui";
import { usePatchAgent } from "@/lib/api/agents";

/** Mount with `key={agent.updatedAt}` so a saved charter resets the draft. Retired agents are read-only (the server rejects edits). */
export function CharterEditor({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.page");
  const patch = usePatchAgent(agent.companyId, agent.id);
  const [draft, setDraft] = useState(agent.charter);
  const dirty = draft !== agent.charter;
  const readOnly = agent.status === "retired";

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("charter")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("charterHint")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-[21px] pt-4">
        <Label htmlFor="charter" className="sr-only">
          {t("charter")}
        </Label>
        <Textarea id="charter" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("charterEmpty")} rows={14} className="font-mono text-[12px]" disabled={readOnly} />
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px] text-muted-foreground">{dirty ? t("unsaved") : ""}</span>
          <Button variant="gradient" disabled={!dirty || readOnly || patch.isPending} onClick={() => patch.mutate({ charter: draft }, { onSuccess: () => toast.success(t("saved")) })}>
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
```

`apps/web/src/components/agents/memory-scope-card.tsx`:
```tsx
"use client";

import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useAgentMemory } from "@/lib/api/memory";
import { PropertyRow } from "@/components/context-pane";

/** Spec §7: read tags, write targets, default write tag, tag-filtered document count, bank id, link to the bank. Reads only GET .../agents/{id}/memory. */
export function MemoryScopeCard({ companyId, agentId }: { companyId: string; agentId: string }) {
  const t = useTranslations("agents.memory");
  const message = useApiErrorMessage();
  const memory = useAgentMemory(companyId, agentId);

  return (
    <Card data-testid="memory-scope-card">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-[21px] pt-4">
        {memory.isPending ? (
          <div data-testid="card-skeleton" aria-busy="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : memory.error ? (
          <div role="status" className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-warning">{t("unavailable")}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{message(memory.error)}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{t("unavailableHint")}</span>
          </div>
        ) : (
          <>
            <TagList label={t("readTags")} tags={memory.data.scope.readTags} />
            <TagList label={t("writeTargets")} tags={memory.data.scope.writeTargets} />
            <dl className="grid grid-cols-2 gap-3">
              <PropertyRow label={t("defaultWrite")}>
                <code className="font-mono text-[12px]">{memory.data.scope.defaultWriteTag}</code>
              </PropertyRow>
              <PropertyRow label={t("documents")}>
                <span className="tabular-nums">{memory.data.documents}</span>
              </PropertyRow>
              <PropertyRow label={t("bank")}>
                <code className="font-mono text-[12px]">{memory.data.bankId}</code>
              </PropertyRow>
            </dl>
            {memory.data.hindsightUrl ? (
              <a href={memory.data.hindsightUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
                <ExternalLink className="size-3.5" />
                {t("open")}
              </a>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function TagList({ label, tags }: { label: string; tags: string[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <Badge key={tag} variant="outline" className="font-mono">
            {tag}
          </Badge>
        ))}
      </div>
    </div>
  );
}
```

`apps/web/src/components/agents/retire-agent-button.tsx`:
```tsx
"use client";

import { UserRoundMinus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { useRetireAgent } from "@/lib/api/agents";

/** Destructive, so always behind an AlertDialog (DESIGN.md). Names where the direct reports go (spec §5 re-parenting). */
export function RetireAgentButton({ agent, managerName }: { agent: Agent; managerName: string | null }) {
  const t = useTranslations("agents.page");
  const retire = useRetireAgent(agent.companyId, agent.id);
  const retired = agent.status === "retired";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" disabled={retired || retire.isPending}>
          <UserRoundMinus />
          {t("retire")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("retireHeading", { name: agent.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("retireDescription", { manager: managerName ?? t("retireNoManager") })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={() => retire.mutate(undefined, { onSuccess: (updated) => toast.success(t("retired", { name: updated.name })) })}
          >
            {t("confirmRetire")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
```

- [x] **Step 3: Create the page and the route**

`apps/web/src/components/agents/agent-page.tsx`:
```tsx
"use client";

import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Avatar, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgent, useAgents, usePatchAgent } from "@/lib/api/agents";
import { PageContainer } from "@/components/app-shell";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ManagerSelect } from "@/components/manager-select";
import { PageSkeleton } from "@/components/page-skeleton";
import { CharterEditor } from "@/components/agents/charter-editor";
import { MemoryScopeCard } from "@/components/agents/memory-scope-card";
import { RetireAgentButton } from "@/components/agents/retire-agent-button";

/** Spec §8 agent page: profile header, charter editor, tasks tab (phase 5), context pane with manager, reports, and the memory scope card. */
export function AgentPage({ agentId }: { agentId: string }) {
  const company = useCompany();
  const t = useTranslations("agents.page");
  const agent = useAgent(company.id, agentId);
  const agents = useAgents(company.id);
  const patch = usePatchAgent(company.id, agentId);

  if (agent.isPending) return <PageSkeleton />;
  if (agent.error) {
    return (
      <PageContainer>
        <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />
      </PageContainer>
    );
  }

  const current = agent.data;
  if (!current) return <PageSkeleton />;
  const all = agents.data ?? [];
  const manager = all.find((candidate) => candidate.id === current.reportsToAgentId) ?? null;
  const reports = all.filter((candidate) => candidate.reportsToAgentId === current.id && candidate.status !== "retired");

  return (
    <PageContainer>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={current.name} size="lg" />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{current.name}</h1>
              <AgentStatusBadge status={current.status} />
            </div>
            <p className="text-[13px] leading-[19px] text-muted-foreground">{current.title}</p>
          </div>
        </div>
        <RetireAgentButton agent={current} managerName={manager?.name ?? null} />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <Tabs defaultValue="charter">
            <TabsList>
              <TabsTrigger value="charter">{t("charter")}</TabsTrigger>
              <TabsTrigger value="tasks">{t("tasks")}</TabsTrigger>
            </TabsList>
            <TabsContent value="charter">
              <CharterEditor key={current.updatedAt} agent={current} />
            </TabsContent>
            <TabsContent value="tasks">
              <EmptyState icon={ListChecks} title={t("tasksSoon")} description={t("tasksSoonHint")} />
            </TabsContent>
          </Tabs>
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("title")}>{current.title}</PropertyRow>
            <PropertyRow label={t("status")}>
              <AgentStatusBadge status={current.status} />
            </PropertyRow>
            <PropertyRow label={t("manager")}>
              <ManagerSelect
                value={current.reportsToAgentId}
                candidates={all}
                excludeId={current.id}
                disabled={current.status === "retired" || patch.isPending}
                onChange={(managerId) => patch.mutate({ reportsToAgentId: managerId }, { onSuccess: () => toast.success(t("managerUpdated")) })}
              />
            </PropertyRow>
            <PropertyRow label={t("reports")}>
              {reports.length === 0 ? (
                <span className="text-muted-foreground">{t("noReports")}</span>
              ) : (
                <ul className="flex flex-col gap-1">
                  {reports.map((report) => (
                    <li key={report.id}>
                      <Link href={`/c/${company.slug}/agents/${report.id}`} className="font-medium text-primary hover:underline">
                        {report.name}
                      </Link>
                      <span className="text-muted-foreground"> · {report.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PropertyRow>
          </ContextPaneSection>
          <MemoryScopeCard companyId={company.id} agentId={current.id} />
        </ContextPane>
      </div>
    </PageContainer>
  );
}
```
A 409 from a cycle-creating manager change reaches the operator as the server's message through the hook's toast ("This reporting line would create a cycle in the org chart"); the select snaps back because the cached agent is unchanged.

`apps/web/src/app/[locale]/c/[slug]/agents/[agentId]/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AgentPage } from "@/components/agents/agent-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; agentId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, agentId } = await params;
  setRequestLocale(locale);
  return <AgentPage agentId={agentId} />;
}
```

- [x] **Step 4: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 41** tests pass (previous 36 + agent page 5); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 5: Visual check**

With `pnpm dev` running, open Wren Ito from the agents table: the large avatar, name, Active badge, title; the Charter tab with the editor; the context pane on the right at desktop width with Title, Status, Manager (Casey Morgan), Direct reports, and the Memory scope card listing `agent:wren-ito`, `team:casey-morgan`, `company` under both Reads and Writes to, `agent:wren-ito` as the default write tag, Documents 0 (the fake), Bank `hos-acme`, and no Hindsight link unless `HOS_HINDSIGHT_UI_URL` is set in `.env` (set it, restart `pnpm dev`, and the "Open in Hindsight" link appears). Narrow the window below 1024px: the pane stacks under the editor. Edit the charter, Save: toast and the button disables again. Change Casey's manager to Wren: the toast shows the server's cycle message and the select snaps back. Retire Wren: the dialog names Casey, the badge turns to Retired, the editor and the select disable. Open Casey: Direct reports no longer lists Wren.

- [x] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the agent page with charter editor, memory scope card, and retire"
```

---

### Task 7: Org chart page

**Files:**
- Create: `apps/web/src/components/org/org-page.tsx`, `org/org-chart-tree.tsx`, `apps/web/src/app/[locale]/c/[slug]/org/page.tsx`
- Test: `apps/web/src/components/org/org-page.test.tsx`

- [x] **Step 1: Write the failing test `apps/web/src/components/org/org-page.test.tsx`**

```tsx
import { screen, within } from "@testing-library/react";
import { api, company, ids, orgChart } from "@/test/fixtures";
import { mockFetch, pendingFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OrgPage } from "./org-page";

const chartPath = api(`/companies/${ids.company}/org-chart`);

describe("OrgPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<OrgPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("points at hiring when the chart is empty", async () => {
    mockFetch([{ path: chartPath, body: { roots: [] } }]);
    renderWithProviders(<OrgPage />, { company: company() });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to agents" })).toHaveAttribute("href", "/c/acme/agents");
  });

  it("renders the tree with reports nested under their manager and links to each agent", async () => {
    mockFetch([{ path: chartPath, body: orgChart() }]);
    renderWithProviders(<OrgPage />, { company: company() });
    const tree = await screen.findByRole("tree");
    const items = within(tree).getAllByRole("treeitem");
    expect(items).toHaveLength(2);
    const root = items[0] as HTMLElement;
    expect(within(root).getByRole("link", { name: /Casey Morgan/ })).toHaveAttribute("href", `/c/acme/agents/${ids.cmo}`);
    expect(within(root).getByRole("group")).toBeInTheDocument();
    expect(within(within(root).getByRole("group")).getByRole("link", { name: /Wren Ito/ })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/org`
Expected: FAIL with `Cannot find module './org-page'`.

- [x] **Step 2: Create the tree and the page**

`apps/web/src/components/org/org-chart-tree.tsx`:
```tsx
"use client";

import type { OrgChartNode } from "@hindsight-os/shared";
import { Avatar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { AgentStatusBadge } from "@/components/agent-status-badge";

/** Spec §8: a vertical tree; clicking a node opens the agent, where the manager can be changed. */
export function OrgChartTree({ roots, slug }: { roots: OrgChartNode[]; slug: string }) {
  return (
    <ul role="tree" className="flex flex-col gap-3">
      {roots.map((node) => (
        <OrgNode key={node.id} node={node} slug={slug} />
      ))}
    </ul>
  );
}

function OrgNode({ node, slug }: { node: OrgChartNode; slug: string }) {
  const hasReports = node.reports.length > 0;
  return (
    <li role="treeitem" aria-expanded={hasReports ? true : undefined} className="flex flex-col gap-2">
      <Link href={`/c/${slug}/agents/${node.id}`} className="inline-flex w-full max-w-[420px] items-center gap-3 rounded-[12px] border border-border bg-card px-4 py-3 transition-colors hover:bg-accent">
        <Avatar name={node.name} size="sm" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium text-foreground">{node.name}</span>
          <span className="truncate text-[12px] text-muted-foreground">{node.title}</span>
        </span>
        <AgentStatusBadge status={node.status} />
      </Link>
      {hasReports ? (
        <ul role="group" className="ml-5 flex flex-col gap-2 border-l border-border pl-5">
          {node.reports.map((report) => (
            <OrgNode key={report.id} node={report} slug={slug} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
```

`apps/web/src/components/org/org-page.tsx`:
```tsx
"use client";

import { Network } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useOrgChart } from "@/lib/api/org-chart";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { OrgChartTree } from "@/components/org/org-chart-tree";

export function OrgPage() {
  const company = useCompany();
  const t = useTranslations("org");
  const chart = useOrgChart(company.id);

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {chart.isPending ? (
        <CardSkeleton className="h-64" />
      ) : chart.error ? (
        <ErrorState error={chart.error} onRetry={() => void chart.refetch()} />
      ) : chart.data.roots.length === 0 ? (
        <EmptyState
          icon={Network}
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <Button variant="gradient" asChild>
              <Link href={`/c/${company.slug}/agents`}>{t("goToAgents")}</Link>
            </Button>
          }
        />
      ) : (
        <OrgChartTree roots={chart.data.roots} slug={company.slug} />
      )}
    </PageContainer>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/org/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { OrgPage } from "@/components/org/org-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "org");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <OrgPage />;
}
```

- [x] **Step 3: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 44** tests pass (previous 41 + org 3); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 4: Visual check**

With `pnpm dev` running and the agents from Task 5 (un-retire is not possible; hire a fresh "Wren Ito 2" under Casey if you retired Wren), open `/c/acme/org`: Casey at the root, the report indented under a hairline connector, status badges on each node. Click a node: the agent page opens. Retired agents do not appear (the server filters them). Check dark mode.

- [x] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the org chart page"
```

---

### Task 8: Settings page: company form, disposition sliders, Memory card with live stats and connection status, delete company

**Files:**
- Rename: `apps/web/src/components/health-status.tsx` → `connection-status.tsx` (and its test)
- Create: `apps/web/src/components/settings/settings-page.tsx`, `company-form.tsx`, `disposition-form.tsx`, `memory-card.tsx`, `delete-company-card.tsx`, `apps/web/src/app/[locale]/c/[slug]/settings/page.tsx`
- Test: `apps/web/src/components/connection-status.test.tsx` (replaces `health-status.test.tsx`), `apps/web/src/components/settings/settings-page.test.tsx`

- [x] **Step 1: Rename the health badges and write their test**

```bash
git mv apps/web/src/components/health-status.tsx apps/web/src/components/connection-status.tsx
git mv apps/web/src/components/health-status.test.tsx apps/web/src/components/connection-status.test.tsx
```

Replace `apps/web/src/components/connection-status.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import { api, health, hindsightDown } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectionStatus } from "./connection-status";

describe("ConnectionStatus", () => {
  it("shows both dependencies up with latency and the Hindsight URL", async () => {
    mockFetch([{ path: api("/health"), body: health() }]);
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("Postgres · 2ms")).toBeInTheDocument();
    expect(screen.getByText("Hindsight · 5ms")).toBeInTheDocument();
    expect(screen.getByText("http://localhost:8888")).toBeInTheDocument();
  });

  it("marks Hindsight down without raising an alert of its own (the shell banner does that)", async () => {
    mockFetch([{ path: api("/health"), body: hindsightDown() }]);
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("Hindsight · down")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks the API down when the request fails", async () => {
    failingFetch();
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("API unreachable")).toBeInTheDocument();
  });
});
```

Replace `apps/web/src/components/connection-status.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { Badge, Skeleton } from "@hindsight-os/ui";
import { useHealth } from "@/lib/api/health";

function DependencyBadge({ label, ok, latencyMs, down }: { label: string; ok: boolean; latencyMs: number; down: string }) {
  return (
    <Badge variant={ok ? "success" : "destructive"} dot>
      {label} · {ok ? `${latencyMs}ms` : down}
    </Badge>
  );
}

/** Live dependency badges from the shared 30-second health poll; shown on the settings Memory card (spec §8 "Hindsight connection status"). */
export function ConnectionStatus() {
  const t = useTranslations("health");
  const { data, error, isPending } = useHealth();
  if (isPending) return <Skeleton className="h-5 w-48" />;
  if (error || !data) {
    return (
      <Badge variant="destructive" dot>
        {t("apiDown")}
      </Badge>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DependencyBadge label={t("postgres")} ok={data.postgres.ok} latencyMs={data.postgres.latencyMs} down={t("down")} />
      <DependencyBadge label={t("hindsight")} ok={data.hindsight.ok} latencyMs={data.hindsight.latencyMs} down={t("down")} />
      <span className="font-mono text-[11px] text-muted-foreground">{data.hindsight.url}</span>
    </div>
  );
}
```

Run: `pnpm --filter @hindsight-os/web test src/components/connection-status`
Expected: 3 tests pass.

- [x] **Step 2: Write the failing settings test `apps/web/src/components/settings/settings-page.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { api, company, companyMemory, health, ids } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SettingsPage } from "./settings-page";

const companyPath = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: api("/health"), body: health() },
  { path: `${companyPath}/memory`, body: companyMemory() },
];

describe("SettingsPage", () => {
  it("saves name, description, and mission as one patch", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: companyPath, body: (body) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Company saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Acme" });
    expect(screen.getByLabelText("Slug")).toHaveAttribute("readonly");
  });

  it("saves the disposition from the sliders", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: companyPath, body: company() }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const skepticism = screen.getByRole("slider", { name: "Skepticism" });
    expect(skepticism).toHaveAttribute("aria-valuenow", "3");
    skepticism.focus();
    await user.keyboard("{ArrowRight}");
    expect(skepticism).toHaveAttribute("aria-valuenow", "4");
    await user.click(screen.getByRole("button", { name: "Save disposition" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Disposition saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } } });
  });

  it("shows live bank stats, the bank id, the connection, and the Hindsight link", async () => {
    mockFetch(routes());
    renderWithProviders(<SettingsPage />, { company: company() });
    const card = await screen.findByTestId("memory-card");
    expect(await within(card).findByTitle("1,200")).toHaveTextContent("1.2k");
    expect(within(card).getByTitle("14")).toHaveTextContent("14");
    expect(within(card).getByText("hos-acme")).toBeInTheDocument();
    expect(within(card).getByText("0 pending · 1 failed")).toBeInTheDocument();
    expect(within(card).getByText("Never")).toBeInTheDocument();
    expect(await within(card).findByText("Hindsight · 5ms")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open in Hindsight" })).toHaveAttribute("href", "http://localhost:3001/banks/hos-acme");
  });

  it("explains when stats need Hindsight", async () => {
    mockFetch([{ path: api("/health"), body: health() }, { path: `${companyPath}/memory`, status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "getBankStats", bankId: "hos-acme" }) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const card = await screen.findByTestId("memory-card");
    expect(await within(card).findByText("Hindsight unreachable")).toBeInTheDocument();
    expect(within(card).getByText("Hindsight unreachable: connect ECONNREFUSED")).toBeInTheDocument();
  });

  it("deletes the company and its bank only when the box is ticked, then goes to the start", async () => {
    const user = userEvent.setup();
    document.cookie = "hos-last-company=acme; path=/";
    const calls = mockFetch([...routes(), { method: "DELETE", path: /\/api\/v1\/companies\/[^/?]+\?deleteBank=(true|false)$/ }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    await user.click(screen.getByRole("button", { name: "Delete company" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Also delete the Hindsight bank hos-acme" }));
    await user.click(within(dialog).getByRole("button", { name: "Delete company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/"));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${companyPath}?deleteBank=true`);
    expect(document.cookie).not.toContain("hos-last-company=acme");
    expect(toast.success).toHaveBeenCalledWith("Acme Video deleted");
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/settings`
Expected: FAIL with `Cannot find module './settings-page'`.

- [x] **Step 3: Create the forms and cards**

`apps/web/src/components/settings/company-form.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company, CompanyPatch } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { usePatchCompany } from "@/lib/api/companies";
import { Field } from "@/components/field";

/** Mount with `key={company.updatedAt}` so a save resets the drafts. Slug and task key are immutable (spec §5) and shown read-only. */
export function CompanyForm({ company }: { company: Company }) {
  const t = useTranslations("settings.company");
  const patch = usePatchCompany(company.id);
  const [name, setName] = useState(company.name);
  const [description, setDescription] = useState(company.description);
  const [mission, setMission] = useState(company.mission);
  const errors = fieldErrors(patch.error);

  const changes: CompanyPatch = {};
  if (name.trim() !== company.name) changes.name = name.trim();
  if (description !== company.description) changes.description = description;
  if (mission !== company.mission) changes.mission = mission;
  const dirty = Object.keys(changes).length > 0 && name.trim().length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || patch.isPending) return;
    patch.mutate(changes, { onSuccess: () => toast.success(t("saved")) });
  };

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
      </CardHeader>
      <CardContent className="p-[21px] pt-4">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="settings-name" label={t("name")} error={errors.name}>
            <Input id="settings-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="settings-slug" label={t("slug")}>
              <Input id="settings-slug" value={company.slug} readOnly className="font-mono text-muted-foreground" />
            </Field>
            <Field id="settings-task-key" label={t("taskKey")}>
              <Input id="settings-task-key" value={company.taskKey} readOnly className="font-mono text-muted-foreground" />
            </Field>
          </div>
          <Field id="settings-description" label={t("description")} error={errors.description}>
            <Textarea id="settings-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} />
          </Field>
          <Field id="settings-mission" label={t("mission")} hint={t("missionHint")} error={errors.mission}>
            <Textarea id="settings-mission" value={mission} onChange={(e) => setMission(e.target.value)} rows={5} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!dirty || patch.isPending}>
              {patch.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
```

`apps/web/src/components/settings/disposition-form.tsx`:
```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company, Disposition } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Slider } from "@hindsight-os/ui";
import { usePatchCompany } from "@/lib/api/companies";

const TRAITS = ["skepticism", "literalism", "empathy"] as const;

/** Spec §8 disposition sliders (1–5 each, spec §5). Saving sends the whole settings object; the server resyncs the bank (spec §7). */
export function DispositionForm({ company }: { company: Company }) {
  const t = useTranslations("settings.disposition");
  const patch = usePatchCompany(company.id);
  const [disposition, setDisposition] = useState<Disposition>(company.settings.disposition);
  const dirty = TRAITS.some((trait) => disposition[trait] !== company.settings.disposition[trait]);

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-[21px] pt-4">
        {TRAITS.map((trait) => (
          <div key={trait} className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[13px]">
              <span id={`disposition-${trait}`} className="font-medium">
                {t(trait)}
              </span>
              <span className="tabular-nums text-muted-foreground">{t("level", { value: disposition[trait] })}</span>
            </div>
            <Slider
              aria-labelledby={`disposition-${trait}`}
              min={1}
              max={5}
              step={1}
              value={[disposition[trait]]}
              onValueChange={(values) => {
                const next = values[0];
                if (next !== undefined) setDisposition((current) => ({ ...current, [trait]: next }));
              }}
            />
          </div>
        ))}
        <div className="flex justify-end">
          <Button variant="outline" disabled={!dirty || patch.isPending} onClick={() => patch.mutate({ settings: { disposition } }, { onSuccess: () => toast.success(t("saved")) })}>
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
```

`apps/web/src/components/settings/memory-card.tsx`:
```tsx
"use client";

import { Activity, Brain, ExternalLink, FileText, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatTile } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCompanyMemory } from "@/lib/api/memory";
import { formatDateTime } from "@/lib/format";
import { ConnectionStatus } from "@/components/connection-status";
import { PropertyRow } from "@/components/context-pane";
import { CardSkeleton } from "@/components/page-skeleton";

/** Spec §8: live bank stats from GET .../memory, the bank id, the connection status, and the Hindsight link when configured. */
export function MemoryCard({ company }: { company: Company }) {
  const t = useTranslations("settings.memory");
  const message = useApiErrorMessage();
  const memory = useCompanyMemory(company.id);
  const tile = "bg-muted/40 p-4";

  return (
    <Card data-testid="memory-card">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-[21px] pt-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          <PropertyRow label={t("bank")}>
            <code className="font-mono text-[12px]">{company.hindsightBankId ?? memory.data?.bankId ?? "—"}</code>
          </PropertyRow>
          <PropertyRow label={t("connection")}>
            <ConnectionStatus />
          </PropertyRow>
        </dl>
        {memory.isPending ? (
          <CardSkeleton className="h-24" />
        ) : memory.error ? (
          <div role="status" className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-warning">{t("unavailable")}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{message(memory.error)}</span>
            <span className="text-[12px] leading-[17px] text-muted-foreground">{t("unavailableHint")}</span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatTile label={t("memories")} value={memory.data.memories} icon={<Brain />} iconBadgeClassName="bg-info/10 text-info" className={tile} />
              <StatTile label={t("documents")} value={memory.data.documents} icon={<FileText />} iconBadgeClassName="bg-chart-observations/10 text-chart-observations" className={tile} />
              <StatTile label={t("observations")} value={memory.data.observations} icon={<Activity />} iconBadgeClassName="bg-chart-semantic/10 text-chart-semantic" className={tile} />
              <StatTile label={t("mentalModels")} value={memory.data.mentalModels} icon={<Sparkles />} iconBadgeClassName="bg-chart-world/10 text-chart-world" className={tile} />
            </div>
            <dl className="grid gap-4 sm:grid-cols-3">
              <PropertyRow label={t("lastWrite")}>{memory.data.lastMemoryWriteAt ? formatDateTime(memory.data.lastMemoryWriteAt) : t("never")}</PropertyRow>
              <PropertyRow label={t("lastConsolidated")}>{memory.data.lastConsolidatedAt ? formatDateTime(memory.data.lastConsolidatedAt) : t("never")}</PropertyRow>
              <PropertyRow label={t("operations")}>{t("operationCounts", { pending: memory.data.pendingOperations, failed: memory.data.failedOperations })}</PropertyRow>
            </dl>
            {memory.data.hindsightUrl ? (
              <a href={memory.data.hindsightUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
                <ExternalLink className="size-3.5" />
                {t("open")}
              </a>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
```

`apps/web/src/components/settings/delete-company-card.tsx`:
```tsx
"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useDeleteCompany } from "@/lib/api/companies";
import { forgetLastCompany } from "@/lib/last-company";

/** Spec §5: the bank goes only when the operator ticks the box in the confirm dialog. */
export function DeleteCompanyCard({ company }: { company: Company }) {
  const t = useTranslations("settings.danger");
  const router = useRouter();
  const remove = useDeleteCompany(company.id);
  const [deleteBank, setDeleteBank] = useState(false);
  const bankId = company.hindsightBankId ?? `hos-${company.slug}`;

  const confirm = () =>
    remove.mutate(
      { deleteBank },
      {
        onSuccess: () => {
          forgetLastCompany();
          toast.success(t("deleted", { name: company.name }));
          router.push("/");
        },
      },
    );

  return (
    <Card className="border-danger/20">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description", { name: company.name })}</CardDescription>
      </CardHeader>
      <CardContent className="p-[21px] pt-4">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={remove.isPending}>
              <Trash2 />
              {t("delete")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("confirmHeading", { name: company.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t("confirmDescription", { bankId })}</AlertDialogDescription>
            </AlertDialogHeader>
            <div className="flex items-center gap-2">
              <Checkbox id="delete-bank" checked={deleteBank} onCheckedChange={(checked) => setDeleteBank(checked === true)} />
              <Label htmlFor="delete-bank" className="text-[13px]">
                {t("deleteBank", { bankId })}
              </Label>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={confirm}>
                {t("confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
```

`apps/web/src/components/settings/settings-page.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { CompanyForm } from "@/components/settings/company-form";
import { DeleteCompanyCard } from "@/components/settings/delete-company-card";
import { DispositionForm } from "@/components/settings/disposition-form";
import { MemoryCard } from "@/components/settings/memory-card";

/** The company comes from the provider's by-slug query, which usePatchCompany updates, so the keyed forms reset after every save. */
export function SettingsPage() {
  const company = useCompany();
  const t = useTranslations("settings");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <CompanyForm key={`company-${company.updatedAt}`} company={company} />
      <DispositionForm key={`disposition-${company.updatedAt}`} company={company} />
      <MemoryCard company={company} />
      <DeleteCompanyCard company={company} />
    </PageContainer>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/settings/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SettingsPage } from "@/components/settings/settings-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "settings");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SettingsPage />;
}
```

- [x] **Step 4: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 49** tests pass (previous 44, health-status 3 replaced by connection-status 3, plus settings 5); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 5: Visual check**

With `pnpm dev` running, open `/c/acme/settings`: the Company card with the slug and task key read-only; the Disposition card with three sliders reading 3 / 5; the Memory card with the bank id, the Postgres and Hindsight badges, four stat tiles at zero (the fake Hindsight), "Never" for both timestamps, "0 pending · 0 failed"; the red-bordered Delete company card. Change the mission and save: toast, the button disables, the page header is unchanged. Move Skepticism to 5 and save: toast. Press Delete company: the dialog names the bank `hos-acme`; cancel. Create a throwaway company, delete it with the box ticked: you land on `/`, which redirects to `/companies/new` (no companies left) or to the first remaining company.

- [x] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the settings page with disposition, live memory card, and delete"
```

---

### Task 9: Placeholder pages, the global error boundary, README, and the full check

**Files:**
- Create: `apps/web/src/components/placeholder-page.tsx`, `apps/web/src/app/[locale]/error.tsx`, `apps/web/src/app/[locale]/c/[slug]/inbox/page.tsx`, `tasks/page.tsx`, `projects/page.tsx`, `goals/page.tsx`
- Modify: `README.md`
- Test: `apps/web/src/components/placeholder-page.test.tsx`, `apps/web/src/components/error-state.test.tsx`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/placeholder-page.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import { company } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { PlaceholderPage } from "./placeholder-page";

describe("PlaceholderPage", () => {
  it.each([
    ["inbox", "Inbox"],
    ["tasks", "Tasks"],
    ["projects", "Projects"],
    ["goals", "Goals"],
  ] as const)("renders %s with the nav label and a pointer to agents", (section, label) => {
    renderWithProviders(<PlaceholderPage section={section} />, { company: company() });
    expect(screen.getByRole("heading", { name: label })).toBeInTheDocument();
    expect(screen.getByText("Arrives in the next phase")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to agents" })).toHaveAttribute("href", "/c/acme/agents");
  });
});
```

`apps/web/src/components/error-state.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiClientError } from "@/lib/api/client";
import { renderWithProviders } from "@/test/render";
import { ErrorState } from "./error-state";

describe("ErrorState", () => {
  it("shows the server's message and retries", async () => {
    const onRetry = jest.fn();
    renderWithProviders(<ErrorState error={new ApiClientError({ code: "not_found", status: 404, message: "Agent not found" })} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Agent not found");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("uses catalog copy for the client-side codes", () => {
    renderWithProviders(<ErrorState error={new ApiClientError({ code: "network", status: 0, message: "The API is unreachable" })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The API is unreachable. Start it with pnpm dev.");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/placeholder-page src/components/error-state`
Expected: the error-state test passes already; the placeholder test FAILS with `Cannot find module './placeholder-page'`.

- [x] **Step 2: Create the placeholder page, its four routes, and the locale error boundary**

`apps/web/src/components/placeholder-page.tsx`:
```tsx
"use client";

import { FolderKanban, Inbox, ListChecks, Target, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";

export type PlaceholderSection = "inbox" | "tasks" | "projects" | "goals";

const ICONS: Record<PlaceholderSection, LucideIcon> = { inbox: Inbox, tasks: ListChecks, projects: FolderKanban, goals: Target };

/** Every sidebar item resolves to a page; phase 5 replaces these bodies without touching routes or nav. */
export function PlaceholderPage({ section }: { section: PlaceholderSection }) {
  const company = useCompany();
  const tn = useTranslations("nav");
  const t = useTranslations("placeholder");
  return (
    <PageContainer>
      <PageHeader title={tn(section)} description={t(section)} />
      <EmptyState
        icon={ICONS[section]}
        title={t("title")}
        description={t("hint")}
        action={
          <Button variant="outline" asChild>
            <Link href={`/c/${company.slug}/agents`}>{t("goToAgents")}</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
```

Four identical route files, differing only in the section. `apps/web/src/app/[locale]/c/[slug]/inbox/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { PlaceholderPage } from "@/components/placeholder-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "inbox");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <PlaceholderPage section="inbox" />;
}
```
Copy it to `tasks/page.tsx`, `projects/page.tsx`, and `goals/page.tsx`, replacing both `"inbox"` occurrences with `"tasks"`, `"projects"`, and `"goals"` respectively.

`apps/web/src/app/[locale]/error.tsx` (spec §10 global error boundary; it renders inside the locale layout, so fonts, theme, and messages are available):
```tsx
"use client";

import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer } from "@/components/app-shell";
import { ErrorState } from "@/components/error-state";

export default function LocaleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("errors");
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <PageContainer className="py-16">
        <ErrorState
          error={error}
          onRetry={reset}
          action={
            <Button variant="outline" asChild>
              <Link href="/">{t("home")}</Link>
            </Button>
          }
        />
      </PageContainer>
    </main>
  );
}
```

- [x] **Step 3: Add the README section**

Insert after the "Run locally" section of `README.md`:
```md
## Web app

`apps/web` is a Next.js App Router app on `:3200`. The browser calls the API same-origin at `/api/v1/*`; `next.config.ts` rewrites that to `HOS_API_URL` (default `http://localhost:4800`, derived from `HOS_SERVER_PORT` by `pnpm dev`), so there is no CORS. `/` redirects to the last company you opened (remembered in a cookie) or to `/companies/new`. Company pages live under `/c/<slug>/` (overview, agents, org, tasks, projects, goals, inbox, settings). Press ⌘K for the command palette. `/dev/design` shows every design-system primitive in the current theme.
```

- [x] **Step 4: Run the whole gate**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0. Test totals: shared 27, db 9, hindsight-client 11, server 61, ui 16, **web 55** (previous 49 + placeholder 4 via `it.each` + error state 2), scripts 7; `token lint: ok (apps/web/src, packages/ui/src)`; `next build` lists `/[locale]`, `/[locale]/companies/new`, `/[locale]/c/[slug]/{overview,agents,agents/[agentId],org,settings,inbox,tasks,projects,goals}`, and `/[locale]/dev/design`.

- [x] **Step 5: Walk the acceptance path end to end**

With `pnpm dev` running (and `pnpm hindsight:dev` optional; without it the banner shows and the memory cards fall back to the fake's zeros only if the server is still on the fake, which it is until phase 6):
1. `http://localhost:3200` → `/companies/new` on a fresh database. Create "Acme Video".
2. Overview shows 0 active agents. Agents → Hire "Casey Morgan / CMO", then "Wren Ito / Staff writer" reporting to Casey. Overview now shows 2.
3. Org chart shows Casey with Wren underneath. Open Wren: the memory scope card lists `agent:wren-ito`, `team:casey-morgan`, `company`.
4. Every sidebar item opens a page: Inbox, Tasks, Projects, Goals show the "Arrives in the next phase" state; Settings shows the Memory card with the connection badges.
5. ⌘K → "Wren" → Enter opens Wren's page. Toggle dark mode on each page.
6. Stop the server (`Ctrl-C` on `pnpm dev`, then `pnpm dev:web` alone): within 30 seconds the banner reads "API unreachable"; the agents page shows the error state with "The API is unreachable. Start it with pnpm dev." and a Try again button. Restart `pnpm dev`; Try again recovers.

- [x] **Step 6: Commit and open the pull request**

```bash
git add apps/web README.md
git commit -m "feat(web): add placeholder pages, the global error boundary, and the web README section"
git log --oneline main..HEAD
```
Expected: nine `feat(web)` commits from Tasks 1–9 in order. Open the PR from `foundation-phase-4` to `main` with a body that lists the task commits; after it merges, change this plan's **Status** line to "Implemented" in a `docs:` commit, as the earlier plans did.

---

## Done when

- `pnpm check` is green locally and in CI (no workflow change is needed: the web tests need no database and no browser).
- `pnpm dev` serves the app on `:3200`; the browser reaches the API through `/api/v1/*` with no CORS configuration; `HOS_API_URL` follows `HOS_SERVER_PORT`.
- `/` redirects to the last company (cookie) or to `/companies/new`; `/companies/new` creates a company with a derived, editable slug and task key and lands on its overview; a Hindsight outage during creation produces the "The company was not created." toast and no navigation.
- The shell matches the shipped Hindsight Cloud chrome: 56px card header with wordmark, "OS", separator, company pill (switcher backed by `GET /companies`), ⌘K palette, theme toggle, avatar; `w-64`/`w-16` sidebar with the gradient active item, remembered per viewer; a dismissible outage banner from the 30-second health poll; `w-80` context pane that stacks below `lg`; light and dark modes.
- `/c/[slug]/agents` lists name, title, status, manager, and a dash for open tasks, with the Hire agent dialog; `/c/[slug]/agents/[agentId]` shows the profile, the charter editor (PATCH), the manager select (PATCH, with the server's cycle message on 409), direct reports, the memory scope card from `GET .../agents/{id}/memory` with the Hindsight link when present, and retire behind a confirm that names where reports go.
- `/c/[slug]/org` renders the tree from `GET .../org-chart`; `/c/[slug]/settings` edits name, description, mission (PATCH), the disposition sliders (PATCH), shows live bank stats and connection status, and deletes the company with the deleteBank checkbox.
- Inbox, Tasks, Projects, Goals, and Overview exist as pages so nothing in the nav 404s; every page has loading, empty (where applicable), error, and populated states, each covered by a Jest test with `fetch` mocked; every component passes the token lint and uses only `packages/ui` primitives and tokens; every string comes from `en.json`.

## Next plan

Phase 5: tasks (list and board, filters, New task dialog, task page with the thread and the shared documents panel), projects, goals, the inbox with reason chips, the overview's live tiles and activity from `GET .../overview`, the inbox count in the sidebar, task search in the palette, and the documents panel on the agent and settings pages, all over the phase 3 routes. Phase 6 replaces the fake Hindsight with the sibling client, which makes the memory cards built here show real numbers, and runs the Playwright flow through these pages.
