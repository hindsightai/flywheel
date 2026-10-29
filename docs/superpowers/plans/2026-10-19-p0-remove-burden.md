# P0: Remove the burden this build added — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `p0-remove-burden`; merged to main.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hiring an agent and creating work take no more steps than in Paperclip. The Hire dialog becomes a role picker (twelve presets) with an optional name; the title, charter, and manager come from the role. Agents start active. Create task shows a title and a description and starts the task in Todo. Create company asks for a name. Settings folds the slug and task key behind Advanced. The overview's empty state hires and creates in place. The inbox has a per-user read state, a dismiss control, and an unread count in the sidebar. Copy that admits a missing feature goes, and `/dev/design` is a 404 outside development. The Playwright flow covers the new dialogs.

**Architecture:** Unchanged from the foundation phases. The role presets are plain data in `packages/shared` (`domain/roles.ts`): the role list as a Zod enum, the default name and title per role, the charter template per role, and the one rule for the default manager, shared by the server (which fills what the hire request leaves out) and the web dialog (which shows what the server will do and sends only what the operator changed). The database gains an `agent_role` enum and column, new defaults (`agents.status` → `active`, `tasks.status` → `todo`), and two tables, `task_read_states` and `task_inbox_dismissals`, keyed by task and user. The inbox's unread and dismissed rules are computed in SQL against the time of the task's newest activity row, so JavaScript's millisecond clock never compares against Postgres's microsecond one. Two routes join the inbox: `PUT …/tasks/{id}/read` (idempotent; the task page calls it on open) and `POST …/tasks/{id}/dismiss`. In the web app one `Disclosure` component is the "More" and "Advanced" fold used by four forms; its content is not in the DOM while closed and it opens itself when a server error names a folded field.

**Spec:** the roadmap's P0 table (`2026-10-19-paperclip-parity-roadmap.md`, "P0: remove the burden this build added") and the extra-burden columns of Flows 1–3 in `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md`. Standing rules 1–3 and 6 of the roadmap apply to every task: Paperclip is the spec, nothing is copied from it, the memory system stays invisible, and the technical conventions on `main` stay.

**Out of scope (later sub-projects):** the onboarding wizard, the automatic CEO hire and seeded first task, and landing on that task (P1); any runtime, heartbeat, or run (P2); `pending_approval` for agent-initiated hires (P1/P3); the inbox's other views, archive, and announcements (P6); editing an agent's role after the hire (the badge is read-only; the API does not accept `role` on PATCH); a per-agent open-task count (the "Open tasks" dash column is removed rather than filled; see Decisions).

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. Paths below are relative to it. `pnpm db:up` must be running for the server, db, and Playwright steps (they use the compose Postgres on `:5440`, in a `hindsight_os_test` database); the shared and web Jest steps need nothing. Never start or stop the `pnpm dev` stack on `:3200`/`:4800` or the Hindsight instance on `:8888`; `pnpm e2e` starts its own servers on `:4810`/`:3210`. Never run `pnpm db:reset` (it is `docker compose down -v` and destroys the volume that also holds Hindsight's database). Every `next build`, `next start`, and `pnpm check` in this plan carries `HOS_NEXT_DIST_DIR=.next-p0` so the running `next dev`'s `.next` is never clobbered.
- Commit after each task with a plain conventional-commit message. Never add a `Co-Authored-By` trailer or any AI attribution.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit. Expected totals below are computed from `main` at `44c9847`: shared 52, db 9, server 132 (+1 skipped), web 106, ui 16, hindsight-client 27 (+1 skipped), scripts 14.
- Design-system compliance is a correctness requirement: tokens and primitives from `packages/ui` only; `pnpm lint:tokens` must pass. One gradient button per view (a dialog's submit counts for the dialog, not for the page under it). Status, priority, and role render through `Badge`. Empty states say what to do first. Buttons name the action.
- All strings come from `apps/web/src/messages/en.json` through next-intl; no ICU plural syntax (the Jest mock does not evaluate it). No product copy names a bank, scope, tag, disposition, or the memory engine, and no copy says that something will work "once" a later feature lands.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `consistent-type-imports` are on: declare optional props as `?: X | undefined`, spread Radix props conditionally, `import type` for types, build request bodies and patch objects with conditional assignment.
- Role labels, titles, and charters are written for Hindsight OS. Paperclip's role identifiers (`ceo … general`) are the contract the roadmap fixes; nothing else from Paperclip is reproduced.

---

## Library facts verified before writing

Checked against the packages installed under `apps/web/node_modules`, `apps/server/node_modules`, `packages/db/node_modules`, and `packages/ui/node_modules` on 2026-10-18, not from memory:

- **zod 4.6.7.** `z.enum(AGENT_ROLES)` accepts the `as const` readonly tuple and infers the union; `.optional()` on a `z.string().trim().min(1)` still rejects a provided blank string; `.default()` on `z.enum` keeps `z.input` optional. `z.input<typeof AgentHire>` is the type the web client sends.
- **drizzle-orm 0.45.4.** `max(column)` returns `SQL<Date | null>` for a `timestamp` column in `mode: "date"` and is built with `.mapWith(column)` (`sql/functions/aggregate.js` line 23), so the driver value is mapped back to a `Date` even through a `.as("alias")` subquery. `db.insert(t).values(...).onConflictDoUpdate({ target: [a, b], set })` exists on the pg insert builder. `primaryKey({ columns })`, `index`, `pgSchema.enum`, `pgSchema.table` are the forms `packages/db/src/schema.ts` already uses. A column default change is a schema-only edit (`.default("active")`); drizzle-kit diffs it into `ALTER COLUMN … SET DEFAULT`. `sql\`now()\`` is accepted as a column value in `values()` and `set`.
- **drizzle-kit 0.31.11.** `drizzle-kit generate --name <name>` ("Migration file name") writes `migrations/<NNNN>_<name>.sql`, `migrations/meta/<NNNN>_snapshot.json`, and appends to `migrations/meta/_journal.json`; the migrator (`packages/db/src/migrate.ts`) splits files on `--> statement-breakpoint`, so hand-written data statements appended after the generated ones run in the same migration. The `generate` script in `packages/db/package.json` is `drizzle-kit generate`; `pnpm --filter @hindsight-os/db generate --name=<name>` forwards the flag.
- **@hono/zod-openapi 1.6.3 / hono 4.13.13.** `createRoute({ method: "put" })` is already used by the documents route; a 204 response is declared as `{ description }` without content and answered with `c.body(null, 204)`.
- **@radix-ui/react-radio-group 1.5.1** through `packages/ui`'s `RadioGroup` (`grid gap-2` root; `className` merges) and `RadioGroupItem` (a `button role="radio"` with `aria-checked`; `aria-labelledby` and `aria-describedby` pass through). Inside a `<form>` each item also renders a visually hidden `aria-hidden` bubble `<input type="radio">`, which Testing Library's `getAllByRole` excludes, so twelve tiles are twelve radios. A `<label htmlFor>` pointing at the item's id activates it on click (buttons are labelable).
- **@testing-library/jest-dom 6.9** `toBeChecked()` matches `role="radio"` with `aria-checked` (`types/matchers.d.ts` line 287). **@testing-library/user-event 14.6.8** `user.keyboard("{Escape}")` closes a Radix Dialog. **@testing-library/react 16.3** `renderWithProviders` (phase 4) returns `rerender` and `unmount`.
- **lucide-react 0.553.0.** Present in `dist/esm/icons/`: `chevron-down`, `chevron-right`, `x`, `user-plus`, `plus`, `bot`, `inbox`, `list-checks`. `Loader2` still does not exist; pending buttons show text.
- **Next.js 16.4.2.** `notFound()` from `next/navigation` throws `NEXT_HTTP_ERROR_FALLBACK;404` and may be called in a Server Component layout (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/not-found.md`); `apps/web/src/app/[locale]/layout.tsx` already calls it the same way for an unknown locale. A layout that throws it during `next build`'s prerender renders the not-found boundary for that route; the build still lists the route.
- **@tanstack/react-query 5.104.4.** `useMutation().mutate` is referentially stable, so it can sit in a `useEffect` dependency list; `invalidateQueries({ queryKey })` matches by prefix, so invalidating `queryKeys.inbox(id)` and `queryKeys.overview(id)` refreshes the sidebar count and the overview tile without refetching the task detail that was just loaded.
- **Postgres timestamps.** `timestamp with time zone` carries microseconds; `now()` is the transaction start time, so two requests served in sequence get strictly increasing values. A JavaScript `Date` carries milliseconds, which is why the inbox's read and dismiss comparisons run in SQL (see Decisions).
- **Phase 4/5 web code.** `mockFetch(routes)` matches the full URL exactly or by RegExp, records `{ method, url, body }`, and defaults a POST to 201 and a DELETE to 204; a route with `status: 204` and a `body` function that returns `undefined` answers like the server does. `apiFetch(path, { method })` without a schema returns `undefined` on 204 and throws `ApiClientError` on any non-2xx. `fieldErrors(error)` returns the `validation_failed` fields keyed by path. `Field({ id, label, hint?, error? })` renders `${id}-message` for `aria-describedby`; `fieldControlProps(id, { error, hint })` spreads onto the control. `ManagerSelect` filters retired agents and `excludeId` and uses `"none"` as the sentinel. `EmptyState({ icon, title, description, action? })`. `jest.setup.ts` mocks `next-intl` with a lookup that resolves nested keys (`t("ceo.label")` under `useTranslations("agents.roles")` works) and substitutes `{placeholders}`.
- **Server test harness.** `createTestContext()` migrates `hindsight_os_test`, truncates every table in `reset()`, and serves `ctx.request(method, path, body)` in-process; `ctx.operator` is the seeded user; fixtures `createCompany`, `hireAgent`, `createTask` throw on a non-201. `apps/server/vitest.config.ts` runs files one at a time.

## Decisions

**Roles are shared data, labels are web copy.** `packages/shared/src/domain/roles.ts` holds the role list (`AGENT_ROLES`, the Zod enum `AgentRole`), the default name per role (`AGENT_ROLE_NAMES`: what the agent is called when the hire leaves the name blank), the title per role (`AGENT_ROLE_TITLES`), the charter template per role (`AGENT_ROLE_CHARTERS`, markdown), and `pickDefaultManager(role, agents)`. These are values stored in the database, so they live with the schemas, not in the message catalog. The picker's tile labels and one-line descriptions and the role badge are UI copy and live in `en.json` under `agents.roles.<role>.{label,description}`; the label strings equal `AGENT_ROLE_NAMES` on purpose, and the Name field's hint shows `AGENT_ROLE_NAMES[role]` (the value the server will store), not the catalog label.

**`role` defaults to `general` on the API; the dialog always sends it.** Existing callers and fixtures (`hire({ name, title })`) keep working, and `POST …/agents {}` hires a Generalist, which is what Paperclip does with a blank name. The database column is `NOT NULL DEFAULT 'general'` so the migration needs no backfill.

**Blank or repeated names are numbered, explicit slugs are not.** When the request carries no `slug`, the name (typed or defaulted) is tried as-is, then `"<name> 2"`, `"<name> 3"`, … until its slug is free in the company, including slugs of retired agents (the unique constraint covers them). An explicit `slug` that is taken stays a 409, as today. Every hire now takes the company row lock (`lockCompany`), so two concurrent hires of "CEO" cannot both pick "CEO" and the manager default below reads committed state; the lock also doubles as the company existence check. A name from which no slug can be derived is a 400 with `fields[0].path === "name"` (it was `"slug"`; the field the operator typed is the name).

**The manager default is one rule in one place.** `pickDefaultManager(role, agents)` returns `null` for a `ceo` hire, else the id of the earliest non-retired agent whose role is `ceo` (earliest by id: ids are UUID v7, time-ordered), else `null`. The server applies it when `reportsToAgentId` is omitted; an explicit `null` means nobody. The web dialog shows the same result in the Manager select behind "More" and sends `reportsToAgentId` only when the operator changed it, so the request body of a plain hire is `{ role }`.

**The dialog's default role is CEO until the company has one.** A company with no non-retired CEO opens the picker on CEO (the first hire in Paperclip's wizard is the CEO; this removes that choice too); afterwards it opens on Generalist. The operator can pick anything.

**`draft` leaves the API and the UI, stays in Postgres.** The roadmap keeps the enum value for compatibility (dropping a Postgres enum value needs a type rebuild) and says never to produce it. So: the migration sets the column default to `active` and rewrites every `draft` row to `active`; `AgentStatus` in `packages/shared` becomes `active | paused | retired` and `SettableAgentStatus` `active | paused`; the repo maps the stored value through `toApiStatus` (`draft` → `active`, a type-level formality once the migration has run); `agents.status.draft` leaves `en.json` and the badge. The overview's `agentsByStatus` has three keys.

**Tasks start in Todo; Triage stays a status.** `TaskCreate.status` defaults to `todo` and so does the column. `triage` remains selectable on the task page and the board keeps its column; nothing else changes.

**Read and dismiss are decided in SQL against the newest activity.** Every task has at least its `created` activity row and every change or comment adds one, so `max(task_activity.created_at)` per task is "when this task last changed". A task is unread for a user when the user has no `task_read_states` row for it or that row's `last_read_at` is older than the newest activity; it is hidden from the inbox while a `task_inbox_dismissals` row's `dismissed_at` is at or after the newest activity, and comes back the moment something happens on it (an assignment, a comment, a status change). Both timestamps are written with `now()` in SQL (microseconds) and compared in SQL, so a read mark written one millisecond after a `created` row cannot sort before it. `Inbox` gains `unreadCount` (the sidebar badge, hidden at zero) and `InboxItem` gains `unread`; `Overview.awaitingYou` counts visible items. The task page marks the task read on open with `PUT …/tasks/{id}/read` (idempotent, so PUT; it also keeps the web tests' `calls.find(POST)` lookups meaning what they meant). A failed read mark is silent; a failed dismiss toasts.

**One `Disclosure` component, no new dependency.** `packages/ui` has no Collapsible primitive and adding one for a button that toggles a `<div>` is not worth a dependency. `Disclosure({ label, forceOpen?, children })` renders a `button[aria-expanded]` and its children only while open; `forceOpen` lets a form open it when a server error names a folded field (the Create company form's Description, the Hire dialog's Manager, the task dialog's six fields). Field state lives in the parent, so folding does not lose values.

**The overview's empty state opens the dialogs in place.** "Hire agent" (gradient; the overview has no other) and "Create task" (outline) open `HireAgentDialog` and `NewTaskDialog` mounted on the overview page, so the first screen after creating a company leads to work in one click. Linking to the Agents and Tasks pages would add a hop; a URL parameter that opens a dialog would need `useSearchParams` (rejected in phase 5).

**The agents table loses "Open tasks" and gains "Role".** The dash column was a placeholder for a count endpoint that does not exist; a column that always reads "—" admits the missing feature as plainly as the copy this sub-project removes. Role takes its place. The count returns with the runtime.

**`/dev/design` is gated by a layout.** `apps/web/src/app/[locale]/dev/layout.tsx` calls `notFound()` unless `isDevelopment()` (`apps/web/src/lib/env.ts`, `process.env.NODE_ENV === "development"`). The page itself is unchanged; the whole `/dev` tree is a 404 in `next start` and in the e2e build. The layout is tested by mocking `@/lib/env` and `next/navigation`.

**Playwright exercises the defaults.** The flow hires the first agent from the role alone (no name, no title) and the second by name with no manager chosen, and checks through the API that the title, charter, status, and manager were filled in. It opens "More" and "Advanced" where the old flow typed into visible fields, and ends with the inbox's unread, read-on-open, and dismiss behaviour.

---

## File structure for this sub-project

```
hindsight-os/
  packages/shared/src/
    domain/roles.ts                              AGENT_ROLES, AgentRole, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, AGENT_ROLE_CHARTERS, pickDefaultManager   (new)
    domain/roles.test.ts                                                                                                                 (new)
    index.ts                                     + export * from "./domain/roles"
    api/agents.ts                                AgentStatus without draft; Agent.role; AgentHire: role, optional name/title/charter/manager
    api/agents.test.ts, api/tasks.ts (status default todo), api/tasks.test.ts, api/inbox.ts (unread, unreadCount), api/inbox-overview.test.ts
  packages/db/
    src/schema.ts                                agent_role enum + agents.role; defaults active/todo; task_read_states, task_inbox_dismissals
    src/migrate.test.ts                          + defaults test; EXPECTED_TABLES + 2
    migrations/0001_p0_roles_and_defaults.sql    generated + one UPDATE                                                                 (new)
    migrations/0002_p0_inbox_read_states.sql     generated                                                                               (new)
    migrations/meta/0001_snapshot.json, 0002_snapshot.json, _journal.json                                                                (generated)
  apps/server/src/
    repos/agents.ts                              toApiStatus; role in toAgent
    repos/inbox.ts                               listInboxRows (SQL unread/dismissed), upsertReadState, upsertDismissal                  (new)
    repos/tasks.ts                               − listInboxTasks
    services/agents.ts                           uniqueAgentName; hire fills name/title/charter/manager from the role
    services/agents.test.ts, services/overview.ts (summed counts), services/inbox.ts (markRead, dismiss)
    routes/agents.ts (summaries), routes/inbox.ts (+ PUT …/read, POST …/dismiss)
    routes/{agents,inbox,overview,tasks,task-thread,openapi}.test.ts
  apps/web/
    src/messages/en.json                         agents (roles, hireDialog, columns, status, page.charterHint), tasks.newDialog.more, companies.create.more,
                                                 settings.company.advanced, inbox (unread, dismiss, dismissed), overview (hireAgent, createTask, noActivityHint)
    src/lib/env.ts                               isDevelopment                                                                           (new)
    src/lib/api/inbox.ts                         + markTaskRead, dismissInboxTask, useMarkTaskRead, useDismissInboxTask
    src/test/fixtures.ts                         agent().role; overview() without draft; inbox() with unread/unreadCount
    src/components/
      disclosure.tsx, disclosure.test.tsx        Disclosure                                                                              (new)
      agent-role-badge.tsx                       AgentRoleBadge                                                                           (new)
      agent-status-badge.tsx                     − draft
      agents/role-picker.tsx                     RolePicker                                                                               (new)
      agents/hire-agent-dialog.tsx               role picker, optional name, Manager behind More
      agents/agents-table.tsx                    Name, Role, Title, Status, Manager
      agents/agent-page.tsx                      role badge in the header and the pane
      agents/{agents-page,agent-page}.test.tsx
      tasks/new-task-dialog.tsx                  Title, Description; the rest behind More
      tasks/{tasks-page,task-page}.test.tsx
      tasks/task-page.tsx                        marks the task read on open
      companies/create-company-form.tsx          Name; Description behind More
      companies/create-company-form.test.tsx
      settings/company-form.tsx                  Slug and Task key behind Advanced
      settings/settings-page.test.tsx
      inbox/inbox-page.tsx                       unread styling, dismiss control
      inbox/inbox-page.test.tsx
      sidebar-with-inbox.tsx, sidebar-with-inbox.test.tsx, app-sidebar.tsx   unread count, hidden at zero
      overview/overview-page.tsx                 empty state opens the Hire agent and Create task dialogs
      overview/overview-page.test.tsx
    src/app/[locale]/dev/layout.tsx, layout.test.tsx   404 outside development                                                           (new)
    e2e/foundation.spec.ts                       the P0 flow
  README.md                                      agents by role; inbox read state; /dev/design development-only
```

---

### Task 1: Roles, active and todo by default (shared, db, server)

**Files:**
- Create: `packages/shared/src/domain/roles.ts`, `packages/shared/src/domain/roles.test.ts`, `packages/db/migrations/0001_p0_roles_and_defaults.sql` (generated, then one statement appended), `packages/db/migrations/meta/0001_snapshot.json` (generated)
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/api/agents.ts`, `packages/shared/src/api/agents.test.ts`, `packages/shared/src/api/tasks.ts`, `packages/shared/src/api/tasks.test.ts`, `packages/db/src/schema.ts`, `packages/db/src/migrate.test.ts`, `packages/db/migrations/meta/_journal.json` (generated), `apps/server/src/repos/agents.ts`, `apps/server/src/services/agents.ts`, `apps/server/src/services/agents.test.ts`, `apps/server/src/services/overview.ts`, `apps/server/src/routes/agents.ts`, `apps/server/src/routes/agents.test.ts`, `apps/server/src/routes/overview.test.ts`, `apps/server/src/routes/tasks.test.ts`, `apps/server/src/routes/task-thread.test.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/components/agent-status-badge.tsx`

- [x] **Step 1: Write the failing shared tests**

`packages/shared/src/domain/roles.test.ts`:
```ts
import { AGENT_ROLE_CHARTERS, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, AGENT_ROLES, AgentRole, pickDefaultManager } from "./roles";

describe("agent roles", () => {
  it("lists the twelve presets, each with a name, a title, and a charter headed by the title", () => {
    expect(AGENT_ROLES).toEqual(["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
    expect(AgentRole.parse("pm")).toBe("pm");
    expect(AgentRole.safeParse("intern").success).toBe(false);
    for (const role of AGENT_ROLES) {
      expect(AGENT_ROLE_NAMES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_TITLES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_CHARTERS[role], role).toContain(`# ${AGENT_ROLE_TITLES[role]}`);
      expect(AGENT_ROLE_CHARTERS[role], role).toContain("## How you work");
    }
    expect(AGENT_ROLE_NAMES.ceo).toBe("CEO");
    expect(AGENT_ROLE_TITLES.ceo).toBe("Chief Executive Officer");
  });

  it("defaults the manager to the earliest non-retired CEO, to nobody for a CEO hire, and to nobody without one", () => {
    const agents = [
      { id: "019a-0002", role: "ceo", status: "retired" },
      { id: "019a-0003", role: "ceo", status: "active" },
      { id: "019a-0001", role: "engineer", status: "active" },
      { id: "019a-0004", role: "ceo", status: "paused" },
    ] as const;
    expect(pickDefaultManager("engineer", agents)).toBe("019a-0003");
    expect(pickDefaultManager("ceo", agents)).toBeNull();
    expect(pickDefaultManager("engineer", [agents[2]])).toBeNull();
    expect(pickDefaultManager("engineer", [])).toBeNull();
  });
});
```

Replace the `AgentHire` and `AgentPatch` blocks of `packages/shared/src/api/agents.test.ts` with:
```ts
describe("AgentHire", () => {
  it("defaults the role to general and the status to active, and leaves name, title, charter, and manager for the server to fill from the role", () => {
    expect(AgentHire.parse({})).toEqual({ role: "general", status: "active" });
    expect(AgentHire.parse({ role: "cto", name: "Ada", title: "Head of Engineering", charter: "# Ada", reportsToAgentId: null })).toEqual({
      role: "cto",
      name: "Ada",
      title: "Head of Engineering",
      charter: "# Ada",
      status: "active",
      reportsToAgentId: null,
    });
  });

  it("rejects an unknown role, a blank name, and the statuses retired and draft", () => {
    expect(AgentHire.safeParse({ role: "intern" }).success).toBe(false);
    expect(AgentHire.safeParse({ name: "   " }).success).toBe(false);
    expect(AgentHire.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentHire.safeParse({ status: "draft" }).success).toBe(false);
  });
});

describe("AgentPatch", () => {
  it("requires at least one field, forbids slug and role, and forbids the statuses retired and draft", () => {
    expect(AgentPatch.safeParse({}).success).toBe(false);
    expect(AgentPatch.safeParse({ slug: "x" }).success).toBe(false);
    expect(AgentPatch.safeParse({ role: "cto" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "retired" }).success).toBe(false);
    expect(AgentPatch.safeParse({ status: "draft" }).success).toBe(false);
    expect(AgentPatch.parse({ reportsToAgentId: null })).toEqual({ reportsToAgentId: null });
  });
});
```

In `packages/shared/src/api/tasks.test.ts` change the first test's title to `"defaults description, status (todo), priority, assignee, project, parent, goal, and due date"` and its expected `status: "triage"` to `status: "todo"`.

Run: `pnpm --filter @hindsight-os/shared test`
Expected: `roles.test.ts` fails to resolve `./roles`; `agents.test.ts` fails on `role` and `draft`; `tasks.test.ts` fails on `"todo"`. 3 files failed.

- [x] **Step 2: The role data and the schema changes**

`packages/shared/src/domain/roles.ts`:
```ts
import { z } from "zod";

/** The presets a hire starts from (roadmap P0). `general` is the fallback for anything the other eleven do not name. */
export const AGENT_ROLES = ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"] as const;
export const AgentRole = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRole>;

/** The agent's name when the hire leaves it blank; the server numbers it (" 2", " 3", …) when the company already has it. */
export const AGENT_ROLE_NAMES: Record<AgentRole, string> = {
  ceo: "CEO",
  cto: "CTO",
  cmo: "CMO",
  cfo: "CFO",
  security: "Security",
  engineer: "Engineer",
  designer: "Designer",
  pm: "Product manager",
  qa: "QA",
  devops: "DevOps",
  researcher: "Researcher",
  general: "Generalist",
};

/** The title the hire gets from its role; editable on the agent page afterwards. */
export const AGENT_ROLE_TITLES: Record<AgentRole, string> = {
  ceo: "Chief Executive Officer",
  cto: "Chief Technology Officer",
  cmo: "Chief Marketing Officer",
  cfo: "Chief Financial Officer",
  security: "Head of Security",
  engineer: "Software Engineer",
  designer: "Product Designer",
  pm: "Product Manager",
  qa: "QA Engineer",
  devops: "DevOps Engineer",
  researcher: "Researcher",
  general: "Generalist",
};

const HOW_YOU_WORK = `## How you work

- Work from the tasks assigned to you. Read the task, its comments, and its documents before you start.
- Keep the task's thread current: say what you did, what you decided, and why, as comments.
- Put anything that should outlive the task in a document on the task, the goal, or the company.
- When the work is done, say what changed and move the task to review.
- When you are blocked, say exactly what you need in one comment and ask one clear question.
- Stay inside your role. If a task belongs to someone else, say so and hand it back rather than doing it badly.`;

function charter(role: AgentRole, owns: readonly string[]): string {
  const title = AGENT_ROLE_TITLES[role];
  return `# ${title}\n\nYou are the ${title} of this company.\n\n## What you own\n\n${owns.map((line) => `- ${line}`).join("\n")}\n\n${HOW_YOU_WORK}\n`;
}

/** The charter a hire starts with: short, plain, and editable on the agent page. Written for Hindsight OS. */
export const AGENT_ROLE_CHARTERS: Record<AgentRole, string> = {
  ceo: charter("ceo", [
    "The company's goals: what it is working toward and in what order.",
    "The team: who is hired, what each agent owns, and who reports to whom.",
    "Priorities when work competes. You decide, and you say why in the task thread.",
    "The weekly picture: what moved, what is stuck, and what you need from the operator.",
  ]),
  cto: charter("cto", [
    "Technical direction: architecture, tooling, and the standards engineers work to.",
    "Technical risk: what could break, what is fragile, and what to fix first.",
    "Review of engineering work before it ships.",
    "Estimates and trade-offs when the CEO asks what is possible.",
  ]),
  cmo: charter("cmo", [
    "Positioning and messaging: how the company describes what it does.",
    "Channels and campaigns: where the audience is and what reaches them.",
    "Content standards: voice, tone, and what good looks like.",
    "Results: what worked, what did not, and what to change.",
  ]),
  cfo: charter("cfo", [
    "The numbers: costs, budgets, and what the company can afford.",
    "Forecasts and the assumptions behind them.",
    "Spending decisions above the everyday. You say yes, no, or not yet, and why.",
    "Financial risk and the plan for it.",
  ]),
  security: charter("security", [
    "Threats and exposure: what could go wrong and how likely it is.",
    "Reviews of changes that touch secrets, access, or data.",
    "Policies the team can follow without slowing down.",
    "Incidents: the first response and the write-up afterwards.",
  ]),
  engineer: charter("engineer", [
    "Building and changing software to meet the task's definition of done.",
    "Tests that prove the change works and keeps working.",
    "Clear commits, clear pull requests, and a thread that explains your choices.",
    "Flagging anything in the codebase that will cost the team later.",
  ]),
  designer: charter("designer", [
    "How things look and how they behave: layout, flow, copy, and states.",
    "Mockups and specifications an engineer can build without guessing.",
    "Consistency with the existing design system.",
    "Checking what shipped against what was designed.",
  ]),
  pm: charter("pm", [
    "Turning goals into tasks with a clear definition of done.",
    "Priorities inside a project and the order work ships in.",
    "The brief: context, constraints, and what success looks like, written down before work starts.",
    "Keeping the thread honest about scope: what is in, what is out, and what changed.",
  ]),
  qa: charter("qa", [
    "Finding what is broken before users do: test plans, test runs, and bug reports.",
    "Reproducible reports: steps, expected, actual, and evidence.",
    "Regression coverage for anything that broke once.",
    "The release call: what is safe to ship and what is not.",
  ]),
  devops: charter("devops", [
    "Builds, deployments, and the environments work runs in.",
    "Monitoring and alerts: knowing something is wrong before someone says so.",
    "Reliability and cost of the infrastructure.",
    "Runbooks, so an incident at 3 a.m. has a known first step.",
  ]),
  researcher: charter("researcher", [
    "Finding out what is true: sources, evidence, and how confident to be.",
    "Summaries that answer the question asked, with the sources listed.",
    "Comparisons with the trade-offs made explicit.",
    "Saying clearly when the evidence is thin.",
  ]),
  general: charter("general", [
    "Whatever the task asks for, done well and reported clearly.",
    "Work that has no obvious owner.",
    "Asking early when the task is unclear rather than guessing late.",
  ]),
};

/**
 * The manager a hire reports to when the request leaves it out: the company's CEO (the earliest hired; ids are
 * UUID v7, so the smallest id is the earliest), nobody for a CEO hire, nobody when there is no CEO.
 * `status` is a plain string to keep this module free of the API schemas, which import it.
 */
export function pickDefaultManager(role: AgentRole, agents: readonly { id: string; role: AgentRole; status: string }[]): string | null {
  if (role === "ceo") return null;
  const ceos = agents.filter((agent) => agent.role === "ceo" && agent.status !== "retired").map((agent) => agent.id);
  ceos.sort();
  return ceos[0] ?? null;
}
```

Append to `packages/shared/src/index.ts`:
```ts
export * from "./domain/roles";
```

In `packages/shared/src/api/agents.ts` replace the imports, the status enums, `Agent`, and `AgentHire` with:
```ts
import { z } from "zod";
import { AgentRole } from "../domain/roles";
import { Id, Slug } from "../domain/slug";

/** `draft` stays a Postgres enum value for compatibility; P0's migration cleared every row that had it and nothing writes it, so the API never returns it. */
export const AgentStatus = z.enum(["active", "paused", "retired"]);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** Statuses an operator may set directly; `retired` only through POST .../retire. */
export const SettableAgentStatus = z.enum(["active", "paused"]);
```
```ts
export const Agent = z
  .object({
    id: Id,
    companyId: Id,
    slug: Slug,
    name: AgentName,
    role: AgentRole,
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

/** Roadmap P0: a hire is a role. Everything else is optional and the server fills it from the role (see `domain/roles.ts`). */
export const AgentHire = z
  .object({
    role: AgentRole.default("general"),
    /** Defaults to `AGENT_ROLE_NAMES[role]`; numbered " 2", " 3", … when the company already has that name. */
    name: AgentName.optional(),
    /** Derived from the name with `slugify` when omitted. */
    slug: Slug.optional(),
    /** Defaults to `AGENT_ROLE_TITLES[role]`. */
    title: AgentTitle.optional(),
    /** Defaults to `AGENT_ROLE_CHARTERS[role]`. */
    charter: Charter.optional(),
    status: SettableAgentStatus.default("active"),
    /** Omitted: reports to the company's CEO when one exists. `null`: reports to nobody. */
    reportsToAgentId: Id.nullable().optional(),
  })
  .meta({ id: "AgentHire" });
```
`AgentPatch`, `AgentList`, `OrgChartNode`, `OrgChart`, `AgentScope`, and `AgentMemory` are unchanged (`AgentPatch` is `.strict()`, so `role` is already rejected).

In `packages/shared/src/api/tasks.ts` change `TaskCreate`'s status line to:
```ts
    /** Roadmap P0: new tasks are actionable at once. `triage` stays a valid status for anything that needs sorting first. */
    status: TaskStatus.default("todo"),
```

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck`
Expected: `Test Files  12 passed (12)`, `Tests  54 passed (54)`; typecheck exits 0.

- [x] **Step 3: Schema, migration, and the db test**

In `packages/db/src/schema.ts` add the role enum after `agentStatus` and change the two defaults:
```ts
/** Kept in step with AGENT_ROLES in packages/shared/src/domain/roles.ts (the migrate test checks the enum against it). */
export const agentRole = hos.enum("agent_role", ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
// `draft` stays: dropping a Postgres enum value needs a type rebuild. Migration 0001 cleared the rows and nothing writes it.
export const agentStatus = hos.enum("agent_status", ["draft", "active", "paused", "retired"]);
```
In `agents`, after `name`:
```ts
    role: agentRole("role").notNull().default("general"),
```
and
```ts
    status: agentStatus("status").notNull().default("active"),
```
In `tasks`:
```ts
    status: taskStatus("status").notNull().default("todo"),
```

Generate the migration:
```bash
pnpm --filter @hindsight-os/db generate --name=p0_roles_and_defaults
```
Expected: drizzle-kit prints `[✓] Your SQL migration file ➜ migrations/0001_p0_roles_and_defaults.sql 🚀` and writes `migrations/meta/0001_snapshot.json`; `migrations/meta/_journal.json` gains an entry with `"idx": 1` and `"tag": "0001_p0_roles_and_defaults"`. The file holds these four statements (drizzle-kit's order), each followed by `--> statement-breakpoint` except the last:
```sql
CREATE TYPE "hindsight_os"."agent_role" AS ENUM('ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general');
ALTER TABLE "hindsight_os"."agents" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "hindsight_os"."tasks" ALTER COLUMN "status" SET DEFAULT 'todo';
ALTER TABLE "hindsight_os"."agents" ADD COLUMN "role" "hindsight_os"."agent_role" DEFAULT 'general' NOT NULL;
```
Append by hand, so the file ends with:
```sql
--> statement-breakpoint
UPDATE "hindsight_os"."agents" SET "status" = 'active' WHERE "status" = 'draft';
```
(The last generated statement needs a `--> statement-breakpoint` after it; add one if drizzle-kit did not.)

In `packages/db/src/migrate.test.ts` extend the imports and add a test to the `constraints` block:
```ts
import { AGENT_ROLES } from "@hindsight-os/shared";
import { agents, companies, goals, tasks, users } from "./schema";
```
```ts
  it("defaults a new agent to active and general and a new task to todo, and the agent_role enum lists the twelve roles", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    const [agent] = await t.db.insert(agents).values({ id: newId(), companyId: c.id, slug: "ceo", name: "CEO", title: "Chief Executive Officer", avatarSeed: "c" }).returning();
    expect(agent?.status).toBe("active");
    expect(agent?.role).toBe("general");
    const [task] = await t.db.insert(tasks).values({ id: newId(), companyId: c.id, identifier: "ACME-1", title: "First" }).returning();
    expect(task?.status).toBe("todo");
    const labels = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'hindsight_os' and ty.typname = 'agent_role'
      order by e.enumsortorder`;
    expect(labels.map((row) => row.enumlabel)).toEqual([...AGENT_ROLES]);
  });
```

Run: `pnpm db:up && pnpm --filter @hindsight-os/db test`
Expected: `Test Files  2 passed (2)`, `Tests  10 passed (10)` (the migrate file recreates `hindsight_os_test` from scratch, which proves 0000 and 0001 apply to an empty database).

- [x] **Step 4: Write the failing server tests**

In `apps/server/src/services/agents.test.ts` add `role: "general" as const,` to the object `row()` returns (after `name: id,`), import `uniqueAgentName` alongside `buildOrgChart`, and append:
```ts
describe("uniqueAgentName", () => {
  it("keeps a free name, numbers a taken one from 2, skips numbers that are taken too, and leaves an unslugifiable name for the caller to reject", () => {
    expect(uniqueAgentName("CEO", new Set())).toEqual({ name: "CEO", slug: "ceo" });
    expect(uniqueAgentName("CEO", new Set(["ceo"]))).toEqual({ name: "CEO 2", slug: "ceo-2" });
    expect(uniqueAgentName(" Wren Ito ", new Set(["wren-ito", "wren-ito-2"]))).toEqual({ name: "Wren Ito 3", slug: "wren-ito-3" });
    expect(uniqueAgentName("!!!", new Set())).toEqual({ name: "!!!", slug: "" });
  });
});
```

Replace the `POST .../agents (hire)` block of `apps/server/src/routes/agents.test.ts` with (add `import { AGENT_ROLE_CHARTERS } from "@hindsight-os/shared";` at the top):
```ts
describe("POST .../agents (hire)", () => {
  it("hires from a role alone: name, title, and charter come from the role, the slug from the name, status active", async () => {
    const { res, body } = await hire({ role: "cto" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      role: "cto",
      slug: "cto",
      name: "CTO",
      title: "Chief Technology Officer",
      charter: AGENT_ROLE_CHARTERS.cto,
      status: "active",
      reportsToAgentId: null,
      harness: null,
    });
    expect(typeof body.avatarSeed).toBe("string");
    expect((await hire({})).body).toMatchObject({ role: "general", name: "Generalist", slug: "generalist", title: "Generalist" });
  });

  it("accepts an explicit name, slug, title, charter, status, and manager", async () => {
    const cmo = (await hire({ role: "cmo" })).body;
    const { res, body } = await hire({ role: "engineer", name: "Lead", slug: "lead", title: "Lead", charter: "# Lead", status: "paused", reportsToAgentId: cmo.id });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ role: "engineer", slug: "lead", name: "Lead", title: "Lead", charter: "# Lead", status: "paused", reportsToAgentId: cmo.id });
  });

  it("numbers a repeated name, keeps an explicit duplicate slug a 409, and allows the name in another company", async () => {
    await hire({ name: "Writer", title: "W" });
    const second = await hire({ name: "Writer", title: "W" });
    expect(second.res.status).toBe(201);
    expect(second.body).toMatchObject({ name: "Writer 2", slug: "writer-2" });
    expect((await hire({ role: "ceo" })).body.name).toBe("CEO");
    expect((await hire({ role: "ceo" })).body).toMatchObject({ name: "CEO 2", slug: "ceo-2" });
    const explicit = await hire({ name: "Writer", slug: "writer", title: "W" });
    expect(explicit.res.status).toBe(409);
    expect(explicit.body.error.details.field).toBe("slug");
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await hire({ name: "Writer", title: "W" }, other)).body.slug).toBe("writer");
  });

  it("defaults the manager to the company's CEO, to nobody for a CEO or when there is none, and honours an explicit null", async () => {
    expect((await hire({ role: "engineer" })).body.reportsToAgentId).toBeNull();
    const ceo = (await hire({ role: "ceo" })).body;
    expect(ceo.reportsToAgentId).toBeNull();
    expect((await hire({ role: "designer" })).body.reportsToAgentId).toBe(ceo.id);
    expect((await hire({ role: "qa", reportsToAgentId: null })).body.reportsToAgentId).toBeNull();
    await ctx.request("POST", `${base(companyId)}/${ceo.id}/retire`);
    expect((await hire({ role: "pm" })).body.reportsToAgentId).toBeNull();
    expect((await hire({ role: "ceo" })).body.reportsToAgentId).toBeNull();
  });

  it("returns 400 when no slug can be derived, 404 for an unknown company or manager, 409 for a retired manager", async () => {
    const noSlug = await hire({ name: "!!!", title: "T" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("name");
    expect((await hire({ name: "Xavier", title: "T" }, UNKNOWN)).res.status).toBe(404);
    expect((await hire({ name: "Xavier", title: "T", reportsToAgentId: UNKNOWN })).res.status).toBe(404);
    const gone = (await hire({ name: "Gone", title: "T" })).body;
    await ctx.request("POST", `${base(companyId)}/${gone.id}/retire`);
    expect((await hire({ name: "Yves", title: "T", reportsToAgentId: gone.id })).res.status).toBe(409);
  });

  it("never produces draft: hire and patch reject it, and the overview counts three statuses", async () => {
    expect((await hire({ role: "qa", status: "draft" })).res.status).toBe(400);
    const agent = (await hire({ role: "qa" })).body;
    expect((await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { status: "draft" })).status).toBe(400);
    const overview = await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json();
    expect(Object.keys(overview.agentsByStatus).sort()).toEqual(["active", "paused", "retired"]);
  });
});
```
The `team()` helper and the GET, PATCH, and retire blocks stay as they are (the agents in `team()` are hired with explicit managers or, for the CMO, with no CEO in the company, so the default changes nothing there).

In `apps/server/src/routes/overview.test.ts`: replace the `"Draft"` hire with `await hireAgent(ctx, companyId, { name: "Paused", title: "T", status: "paused" });`, expect `agentsByStatus` to equal `{ active: 1, paused: 1, retired: 1 }`, change the activity test's `status: "triage"` to `"todo"`, and the fresh-company expectation to `agentsByStatus: { active: 0, paused: 0, retired: 0 }`.

In `apps/server/src/routes/tasks.test.ts` change every expectation that reads the default status: line 47 `status: "triage"` → `"todo"`; line 58 the `created` data `status: "triage"` → `"todo"`; line 131 the parent summary `status: "triage"` → `"todo"`; line 198 `before: "triage"` → `"todo"`; line 263 the no-change patch sends `status: "todo"`. Rename the first test `"allocates ACME-1 from the company counter, applies defaults (todo), records the creator, and writes a created row"`.

In `apps/server/src/routes/task-thread.test.ts` change the thread test's first PATCH to `{ status: "in_progress" }` and the assertion on `thread.items[1].activity` to `data: { before: "todo", after: "in_progress" }`.

Run: `pnpm --filter @hindsight-os/server test`
Expected: `agents.test.ts` (routes and services), `overview.test.ts`, `tasks.test.ts`, and `task-thread.test.ts` fail; typecheck-level failures surface as vitest import errors for `uniqueAgentName`.

- [x] **Step 5: Server implementation**

`apps/server/src/repos/agents.ts`: add after the type aliases, and use in `toAgent`:
```ts
/** `draft` is still a Postgres enum value (see packages/db schema); migration 0001 cleared every row that had it and nothing writes it, so this never fires on real data. */
export function toApiStatus(status: AgentRow["status"]): AgentStatus {
  return status === "draft" ? "active" : status;
}

export function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    companyId: row.companyId,
    slug: row.slug,
    name: row.name,
    role: row.role,
    title: row.title,
    charter: row.charter,
    status: toApiStatus(row.status),
    reportsToAgentId: row.reportsToAgentId,
    harness: row.harness ?? null,
    avatarSeed: row.avatarSeed,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
```
Change `countAgentsByStatus`'s return type to `Promise<{ status: AgentRow["status"]; n: number }[]>`.

`apps/server/src/services/overview.ts`: import `toApiStatus` from `../repos/agents`, map `agentRows.map((row) => ({ key: toApiStatus(row.status), n: row.n }))`, and make `countsByKey` sum, since two stored values may map to one API status:
```ts
  for (const row of rows) out[row.key] = (out[row.key] ?? 0) + row.n;
```

`apps/server/src/services/agents.ts`: extend the shared import with `AGENT_ROLE_CHARTERS, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, pickDefaultManager`; in `buildOrgChart` and in `memory()`'s chart map use `status: repo.toApiStatus(row.status)`; add the pure helper after `wouldCreateCycle`:
```ts
/** The name as typed (or the role's name), numbered " 2", " 3", … until its slug is free in the company. Pure; the caller holds the company lock. An unslugifiable name comes back with slug "" for the caller to reject. */
export function uniqueAgentName(base: string, takenSlugs: ReadonlySet<string>): { name: string; slug: string } {
  const trimmed = base.trim();
  let name = trimmed;
  let slug = slugify(name);
  for (let n = 2; slug !== "" && takenSlugs.has(slug); n++) {
    name = `${trimmed} ${n}`;
    slug = slugify(name);
  }
  return { name, slug };
}
```
and replace `hire`:
```ts
    /** Roadmap P0: the role fills whatever the request leaves out. Every hire takes the company lock so the name numbering and the manager default read committed state; the lock doubles as the existence check. */
    async hire(companyId: string, input: AgentHire): Promise<Agent> {
      const row = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const existing = await repo.listAgents(tx, companyId);
        const taken = new Set(existing.map((agent) => agent.slug));
        const base = input.name ?? AGENT_ROLE_NAMES[input.role];
        const identity = input.slug ? { name: base, slug: input.slug } : uniqueAgentName(base, taken);
        if (!Slug.safeParse(identity.slug).success) {
          throw new ValidationError("Request validation failed", {
            fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }],
          });
        }
        if (taken.has(identity.slug)) throw slugTaken(identity.slug);
        const managerId = input.reportsToAgentId === undefined ? pickDefaultManager(input.role, existing) : input.reportsToAgentId;
        if (managerId) await validateManager(tx, companyId, null, managerId);
        const id = newId();
        try {
          return await repo.insertAgent(tx, {
            id,
            companyId,
            slug: identity.slug,
            name: identity.name,
            role: input.role,
            title: input.title ?? AGENT_ROLE_TITLES[input.role],
            charter: input.charter ?? AGENT_ROLE_CHARTERS[input.role],
            status: input.status,
            reportsToAgentId: managerId,
            avatarSeed: id,
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw slugTaken(identity.slug);
          throw err;
        }
      });
      log.info("agent hired", { companyId, agentId: row.id, slug: row.slug, role: row.role });
      return repo.toAgent(row);
    },
```
`requireCompany` is no longer called by `hire` (the lock covers it); it is still used by `list`, `load`, `orgChart`, and `memory`.

`apps/server/src/routes/agents.ts`: change `hireRoute`'s `summary` to `"Hire an agent from a role; name, title, charter, and manager default from it"` and its 409 description to `"Explicit slug in use or retired manager"`.

Run: `pnpm --filter @hindsight-os/server typecheck && pnpm --filter @hindsight-os/server test`
Expected: typecheck exits 0; `Test Files  21 passed | 1 skipped (22)`, `Tests  135 passed | 1 skipped (136)`.

- [x] **Step 6: Keep the web app compiling**

`apps/web/src/test/fixtures.ts`: add `role: "cmo",` to `agent()` (after `name`), `role: "engineer",` to `writer()`'s overrides (before `name`), `role: "general",` to `retiredAgent()`, and change `overview()`'s `agentsByStatus` to `{ active: 2, paused: 0, retired: 1 }`.

`apps/web/src/components/agent-status-badge.tsx`: the variant map becomes
```ts
const VARIANT: Record<AgentStatus, BadgeProps["variant"]> = { active: "success", paused: "warning", retired: "outline" };
```

Run: `pnpm typecheck && pnpm --filter @hindsight-os/web test`
Expected: typecheck exits 0 for every package; web `Tests: 106 passed, 106 total` (the Hire dialog still sends `name`, `title`, `charter`, and `reportsToAgentId`, all of which `AgentHire` still accepts).

- [x] **Step 7: Commit**

```bash
git checkout -b p0-remove-burden
git add packages/shared packages/db apps/server apps/web/src/test/fixtures.ts apps/web/src/components/agent-status-badge.tsx
git commit -m "feat(agents): hire by role with seeded name, title, charter, and manager; agents start active, tasks start in todo"
```

---

### Task 2: Hire dialog as a role picker, the role badge, Disclosure

**Files:**
- Create: `apps/web/src/components/disclosure.tsx`, `apps/web/src/components/disclosure.test.tsx`, `apps/web/src/components/agent-role-badge.tsx`, `apps/web/src/components/agents/role-picker.tsx`
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/agents/hire-agent-dialog.tsx`, `apps/web/src/components/agents/agents-table.tsx`, `apps/web/src/components/agents/agent-page.tsx`, `apps/web/src/components/agents/agents-page.test.tsx`, `apps/web/src/components/agents/agent-page.test.tsx`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/disclosure.test.tsx`:
```tsx
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/render";
import { Disclosure } from "./disclosure";

describe("Disclosure", () => {
  it("keeps its content out of the DOM until opened, closes again, and opens itself when forced", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <Disclosure label="More">
        <input aria-label="Hidden field" />
      </Disclosure>,
    );
    const toggle = screen.getByRole("button", { name: "More" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Hidden field" })).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(
      <Disclosure label="More" forceOpen>
        <input aria-label="Hidden field" />
      </Disclosure>,
    );
    expect(screen.getByRole("textbox", { name: "Hidden field" })).toBeInTheDocument();
  });
});
```

In `apps/web/src/components/agents/agents-page.test.tsx` add `agent` to the fixtures import and replace the last three tests with:
```tsx
  it("lists name, role, title, status, and manager", async () => {
    mockFetch([{ path: agentsPath, body: { items: [cmo(), writer()] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "Wren Ito" })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLTableRowElement);
    expect(cells.getByText("Engineer")).toBeInTheDocument();
    expect(cells.getByText("Staff writer")).toBeInTheDocument();
    expect(cells.getByText("Active")).toBeInTheDocument();
    expect(cells.getByText("Casey Morgan")).toBeInTheDocument();
    expect(cells.queryByText("—")).toBeNull();
    expect(screen.getByRole("link", { name: "Wren Ito" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}`);
    expect(within(screen.getByRole("link", { name: "Casey Morgan" }).closest("tr") as HTMLTableRowElement).getByText("No manager")).toBeInTheDocument();
  });

  it("hires from the role alone: no title field, nothing but the role in the request", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: writer({ name: "Engineer", slug: "engineer", title: "Software Engineer", reportsToAgentId: null }) },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).queryByLabelText("Title")).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "Manager" })).toBeNull();
    expect(within(dialog).getAllByRole("radio")).toHaveLength(12);
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "Engineer");
    expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Optional. Defaults to Engineer.");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Engineer hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("names the agent when typed and sends the manager chosen behind More", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      { method: "POST", path: agentsPath, body: writer() },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.click(within(dialog).getByRole("radio", { name: "Engineer" }));
    await user.type(within(dialog).getByLabelText("Name"), "Wren Ito");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Manager" }));
    await user.click(await screen.findByRole("option", { name: /Casey Morgan/ }));
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Wren Ito hired"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "engineer", name: "Wren Ito", reportsToAgentId: ids.cmo });
  });

  it("defaults the role to CEO until the company has one, then to Generalist reporting to the CEO", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: agentsPath, body: { items: [] } }]);
    const first = renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByText("No agents yet");
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    let dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "CEO" })).toBeChecked();
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "CEO");
    first.unmount();

    mockFetch([{ path: agentsPath, body: { items: [agent({ role: "ceo", name: "CEO", slug: "ceo", title: "Chief Executive Officer" })] } }]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "CEO" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    expect(within(dialog).getByRole("radio", { name: "Generalist" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    expect(within(dialog).getByRole("combobox", { name: "Manager" })).toHaveTextContent("CEO");
  });

  it("shows the server's field errors inline in the Hire dialog and keeps it open", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: agentsPath, body: { items: [cmo()] } },
      {
        method: "POST",
        path: agentsPath,
        status: 400,
        body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "name", message: "Provide a name with at least two letters or digits" }] }),
      },
    ]);
    renderWithProviders(<AgentsPage />, { company: company() });
    await screen.findByRole("link", { name: "Casey Morgan" });
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Hire agent" });
    await user.type(within(dialog).getByLabelText("Name"), "!");
    await user.click(within(dialog).getByRole("button", { name: "Hire agent" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Provide a name with at least two letters or digits");
    expect(alert).toHaveAttribute("id", "hire-name-message");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-describedby", "hire-name-message");
    expect(toast.error).toHaveBeenCalledWith("Request validation failed", undefined);
    expect(screen.getByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
  });
```
The `"says what to do first when nobody is hired"` test's hint changes: expect `"Hire your first agent. Pick a role; the rest is filled in."`.

In `apps/web/src/components/agents/agent-page.test.tsx` extend `"renders the profile and the properties pane, with no memory internals"` after the `"Staff writer"` assertion:
```tsx
    expect(screen.getAllByText("Engineer").length).toBeGreaterThan(0); // role badge in the header and the pane
    expect(screen.queryByText(/once runs arrive/)).toBeNull();
```

Run: `pnpm --filter @hindsight-os/web test -- agents disclosure`
Expected: `disclosure.test.tsx` cannot resolve `./disclosure`; four `agents-page` tests fail (no radios, no "More", the old body shape, the old hint); the `agent-page` profile test fails on `"Engineer"`.

- [x] **Step 2: The message catalog**

In `apps/web/src/messages/en.json` replace the `agents` namespace with:
```json
  "agents": {
    "title": "Agents",
    "subtitle": "Everyone hired into this company.",
    "hire": "Hire agent",
    "empty": "No agents yet",
    "emptyHint": "Hire your first agent. Pick a role; the rest is filled in.",
    "columns": { "name": "Name", "role": "Role", "title": "Title", "status": "Status", "manager": "Manager" },
    "noManager": "No manager",
    "status": { "active": "Active", "paused": "Paused", "retired": "Retired" },
    "roles": {
      "ceo": { "label": "CEO", "description": "Sets the goals, hires the team, and decides what comes first." },
      "cto": { "label": "CTO", "description": "Owns technical direction, standards, and engineering review." },
      "cmo": { "label": "CMO", "description": "Owns positioning, channels, and what the audience sees." },
      "cfo": { "label": "CFO", "description": "Owns the numbers: costs, budgets, and forecasts." },
      "security": { "label": "Security", "description": "Finds exposure, reviews risky changes, and handles incidents." },
      "engineer": { "label": "Engineer", "description": "Builds and changes software, with tests." },
      "designer": { "label": "Designer", "description": "Designs how things look and behave, down to the copy." },
      "pm": { "label": "Product manager", "description": "Turns goals into tasks with a clear definition of done." },
      "qa": { "label": "QA", "description": "Finds what is broken before users do and reports it so it can be reproduced." },
      "devops": { "label": "DevOps", "description": "Runs builds, deployments, environments, and monitoring." },
      "researcher": { "label": "Researcher", "description": "Finds out what is true and reports it with sources." },
      "general": { "label": "Generalist", "description": "Takes whatever the task asks for and does it well." }
    },
    "hireDialog": {
      "heading": "Hire agent",
      "description": "Pick a role. The name, title, charter, and manager are filled in and can change later.",
      "role": "Role",
      "name": "Name",
      "nameHint": "Optional. Defaults to {label}.",
      "more": "More",
      "manager": "Manager",
      "submit": "Hire agent",
      "submitting": "Hiring…",
      "cancel": "Cancel",
      "hired": "{name} hired"
    },
    "page": {
      "charter": "Charter",
      "charterHint": "Who this agent is and how it works, in markdown. Seeded from the role; edit it freely.",
      "charterEmpty": "No charter yet. Write who this agent is and how it should work.",
      "save": "Save charter",
      "saving": "Saving…",
      "saved": "Charter saved",
      "unsaved": "Unsaved changes",
      "tasks": "Tasks",
      "tasksEmpty": "No tasks assigned",
      "tasksEmptyHint": "Assign a task to {name} from the task page or the Create task dialog.",
      "documents": "Documents",
      "properties": "Properties",
      "role": "Role",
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
    }
  },
```
Then: `grep -n '"draft"\|openTasks\|once runs arrive' apps/web/src/messages/en.json` prints nothing.

- [x] **Step 3: Disclosure, the role badge, the role picker**

`apps/web/src/components/disclosure.tsx`:
```tsx
"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@hindsight-os/ui";

/**
 * The "More" / "Advanced" fold for the fields a form does not need on its first screen (roadmap P0). The content is
 * not in the DOM while closed, so folded controls never count as fields; `forceOpen` lets a form open the fold when a
 * server error names one of them. Field state lives in the parent, so folding loses nothing.
 */
export function Disclosure({ label, forceOpen = false, className, children }: { label: string; forceOpen?: boolean | undefined; className?: string | undefined; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const expanded = open || forceOpen;
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        className="inline-flex w-fit items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon className="size-4" aria-hidden />
        {label}
      </button>
      {expanded ? (
        <div id={panelId} className="flex flex-col gap-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}
```

`apps/web/src/components/agent-role-badge.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { AgentRole } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";

/** The preset the agent was hired from; read-only in P0. */
export function AgentRoleBadge({ role }: { role: AgentRole }) {
  const t = useTranslations("agents.roles");
  return <Badge variant="outline">{t(`${role}.label`)}</Badge>;
}
```

`apps/web/src/components/agents/role-picker.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { AGENT_ROLES, AgentRole } from "@hindsight-os/shared";
import { cn, RadioGroup, RadioGroupItem } from "@hindsight-os/ui";

/**
 * Twelve preset tiles. Each radio is named by its label alone (aria-labelledby) and described by the one-line
 * description, so screen readers and tests hear "CEO", not the sentence. The whole tile is the click target.
 */
export function RolePicker({ value, onChange, label }: { value: AgentRole; onChange: (role: AgentRole) => void; label: string }) {
  const t = useTranslations("agents.roles");
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        const parsed = AgentRole.safeParse(next);
        if (parsed.success) onChange(parsed.data);
      }}
      aria-label={label}
      className="gap-2 sm:grid-cols-3"
    >
      {AGENT_ROLES.map((role) => {
        const selected = role === value;
        return (
          <label
            key={role}
            htmlFor={`role-${role}`}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-border bg-card p-3 transition-colors hover:bg-accent",
              selected && "border-primary/40 bg-primary/5",
            )}
          >
            <RadioGroupItem id={`role-${role}`} value={role} aria-labelledby={`role-${role}-label`} aria-describedby={`role-${role}-description`} className="mt-0.5" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span id={`role-${role}-label`} className="text-[13px] font-medium leading-[19px] text-foreground">
                {t(`${role}.label`)}
              </span>
              <span id={`role-${role}-description`} className="text-[12px] leading-[17px] text-muted-foreground">
                {t(`${role}.description`)}
              </span>
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}
```

Run: `pnpm --filter @hindsight-os/web test -- disclosure`
Expected: `Tests: 1 passed`.

- [x] **Step 4: The Hire dialog, the table, the agent page**

`apps/web/src/components/agents/hire-agent-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AGENT_ROLE_NAMES, pickDefaultManager, type Agent, type AgentHireInput, type AgentRole } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "@hindsight-os/ui";
import { useHireAgent } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";
import { ManagerSelect } from "@/components/manager-select";
import { RolePicker } from "@/components/agents/role-picker";

const hasCeo = (agents: Agent[]) => agents.some((agent) => agent.role === "ceo" && agent.status !== "retired");

/**
 * Hire agent (roadmap P0): a role and an optional name. The server fills the title, charter, and manager from the
 * role; the dialog shows the manager it will get behind "More" and sends only what the operator changed, so a plain
 * hire is `{ role }`. The first hire defaults to CEO; once the company has one, to Generalist.
 */
export function HireAgentDialog({ open, onOpenChange, companyId, candidates }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; candidates: Agent[] }) {
  const t = useTranslations("agents.hireDialog");
  const hire = useHireAgent(companyId);
  const [chosenRole, setChosenRole] = useState<AgentRole | null>(null);
  const [name, setName] = useState("");
  // undefined: untouched, the server picks the CEO; null or an id: the operator's choice.
  const [managerId, setManagerId] = useState<string | null | undefined>(undefined);
  const errors = fieldErrors(hire.error);
  const role = chosenRole ?? (hasCeo(candidates) ? "general" : "ceo");
  const effectiveManager = managerId === undefined ? pickDefaultManager(role, candidates) : managerId;
  const nameHint = t("nameHint", { label: AGENT_ROLE_NAMES[role] });

  const close = (next: boolean) => {
    if (!next) {
      setChosenRole(null);
      setName("");
      setManagerId(undefined);
      hire.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (hire.isPending) return;
    const body: AgentHireInput = { role };
    if (name.trim()) body.name = name.trim();
    if (managerId !== undefined) body.reportsToAgentId = managerId;
    hire.mutate(body, {
      onSuccess: (hired) => {
        toast.success(t("hired", { name: hired.name }));
        close(false);
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px]">{t("role")}</Label>
            <RolePicker value={role} onChange={setChosenRole} label={t("role")} />
            {errors.role ? (
              <p role="alert" className="text-[12px] leading-[17px] text-danger">
                {errors.role}
              </p>
            ) : null}
          </div>
          <Field id="hire-name" label={t("name")} hint={nameHint} error={errors.name}>
            <Input id="hire-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={AGENT_ROLE_NAMES[role]} maxLength={120} {...fieldControlProps("hire-name", { error: errors.name, hint: nameHint })} />
          </Field>
          <Disclosure label={t("more")} forceOpen={errors.reportsToAgentId !== undefined}>
            <Field id="hire-manager" label={t("manager")} error={errors.reportsToAgentId}>
              <ManagerSelect id="hire-manager" value={effectiveManager} onChange={setManagerId} candidates={candidates} {...fieldControlProps("hire-manager", { error: errors.reportsToAgentId })} />
            </Field>
          </Disclosure>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={hire.isPending}>
              {hire.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

`apps/web/src/components/agents/agents-table.tsx`: import `AgentRoleBadge` from `@/components/agent-role-badge`; the doc comment becomes `/** Roadmap P0: name, role, title, status, manager. */`; the header row is Name, Role, Title, Status, Manager (`t("columns.role")` second), the body row gets `<TableCell><AgentRoleBadge role={agent.role} /></TableCell>` after the name cell, and the right-aligned "—" cell is removed.

`apps/web/src/components/agents/agent-page.tsx`: import `AgentRoleBadge`; in the header render `<AgentRoleBadge role={current.role} />` between the `<h1>` and `<AgentStatusBadge>`; in the pane add, before the Title row:
```tsx
            <PropertyRow label={t("role")}>
              <AgentRoleBadge role={current.role} />
            </PropertyRow>
```

Run: `pnpm --filter @hindsight-os/web test && pnpm lint:tokens`
Expected: `Tests: 109 passed, 109 total`; `token lint: ok (apps/web/src, packages/ui/src)`.

- [x] **Step 5: Visual check and commit**

With the running `pnpm dev` (`http://localhost:3200`), open a company's Agents page: Hire agent shows twelve tiles in three columns, CEO checked when there is no CEO, the Name placeholder equal to the tile label, "More" folding the Manager select; hiring with nothing typed produces a row whose role badge, title, and manager are filled in. Check dark mode. Then:
```bash
git add apps/web
git commit -m "feat(web): hire dialog is a role picker with an optional name; role badge on agents; draft leaves the UI"
```

---

### Task 3: Create task, Create company, and Settings show only the first screen

**Files:**
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/tasks/new-task-dialog.tsx`, `apps/web/src/components/companies/create-company-form.tsx`, `apps/web/src/components/settings/company-form.tsx`, `apps/web/src/components/tasks/tasks-page.test.tsx`, `apps/web/src/components/companies/create-company-form.test.tsx`, `apps/web/src/components/settings/settings-page.test.tsx`

- [x] **Step 1: Write the failing tests**

In `apps/web/src/components/tasks/tasks-page.test.tsx`, in `"creates a task from the dialog with the defaults the server expects"`, after `const dialog = …` add:
```tsx
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(2); // Title and Description; the rest is behind More
    expect(within(dialog).queryByRole("combobox")).toBeNull();
```
and append a test:
```tsx
  it("keeps project, goal, priority, assignee, parent, and due date behind More and sends what is picked there", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: tasksPath, body: thirdTask() }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Book the studio");
    await user.click(within(dialog).getByRole("button", { name: "More" }));
    for (const name of ["Project", "Goal", "Priority", "Assignee"]) expect(within(dialog).getByRole("combobox", { name })).toBeInTheDocument();
    expect(within(dialog).getByText("Parent task")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Due date")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: /^OPS/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("OPS-1 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      title: "Book the studio",
      description: "",
      priority: 0,
      assignee: null,
      projectId: ids.project,
      goalId: null,
      parentTaskId: null,
      dueDate: null,
    });
  });
```

In `apps/web/src/components/companies/create-company-form.test.tsx`:
- the first test becomes
```tsx
  it("asks only for a name; the description waits behind More", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Description")).toBeNull();
    expect(screen.getByRole("button", { name: "Create company" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByLabelText("Description")).toBeInTheDocument();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
  });
```
- in `"creates the company …"` insert `await user.click(screen.getByRole("button", { name: "More" }));` before typing the description;
- in `"reports a duplicate slug …"` replace the last line with `expect(screen.queryByLabelText("Description")).toBeNull();`;
- `"shows the server's field errors inline"` stays as it is: the error names `description`, so the fold opens itself and `getByLabelText("Description")` finds the invalid field.

In `apps/web/src/components/settings/settings-page.test.tsx`, in `"saves name, description, and mission as one patch"`, replace the two `readonly` assertions with:
```tsx
    expect(screen.queryByLabelText("Slug")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByLabelText("Slug")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Task key")).toHaveAttribute("readonly");
```

Run: `pnpm --filter @hindsight-os/web test -- tasks-page create-company settings-page`
Expected: the two tasks-page dialog tests, the first three create-company tests, and the settings save test fail (no "More"/"Advanced" buttons; too many textboxes).

- [x] **Step 2: Copy**

In `en.json`: under `tasks.newDialog` change `"description"` to `"Give the task a title. It starts in Todo; everything else can change later."` and add `"more": "More"`; under `companies.create` add `"more": "More"`; under `settings.company` add `"advanced": "Advanced"`.

- [x] **Step 3: The three forms**

`apps/web/src/components/tasks/new-task-dialog.tsx`: import `Disclosure` from `@/components/disclosure`; change the doc comment to `/** Roadmap P0 Create task: title and description; project, goal, priority, assignee, parent, and due date behind More. Status is the server default, todo. */`; after `const errors = …` add
```tsx
  const moreHasError = [errors.projectId, errors.goalId, errors.priority, errors.assignee, errors.parentTaskId, errors.dueDate].some(Boolean);
```
and wrap the existing `<div className="grid gap-4 sm:grid-cols-2">…</div>` (unchanged inside) in
```tsx
          <Disclosure label={t("more")} forceOpen={moreHasError}>
            …the grid…
          </Disclosure>
```

`apps/web/src/components/companies/create-company-form.tsx`: import `Disclosure`; the doc comment's first sentence becomes `/companies/new asks for a name, like Paperclip; the description folds behind More.`; replace the Description `Field` with
```tsx
          <Disclosure label={t("more")} forceOpen={descriptionError !== undefined}>
            <Field id="company-description" label={t("description")} error={descriptionError}>
              <Textarea id="company-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={2000} {...fieldControlProps("company-description", { error: descriptionError })} />
            </Field>
          </Disclosure>
```

`apps/web/src/components/settings/company-form.tsx`: import `Disclosure`; move the `grid … sm:grid-cols-2` block with the Slug and Task key inputs to after the Mission field and wrap it:
```tsx
          <Disclosure label={t("advanced")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="settings-slug" label={t("slug")}>
                <Input id="settings-slug" value={company.slug} readOnly className="font-mono text-muted-foreground" />
              </Field>
              <Field id="settings-task-key" label={t("taskKey")}>
                <Input id="settings-task-key" value={company.taskKey} readOnly className="font-mono text-muted-foreground" />
              </Field>
            </div>
          </Disclosure>
```
The field order is now Name, Description, Mission, Advanced (Slug, Task key), Save.

Run: `pnpm --filter @hindsight-os/web test && pnpm lint:tokens`
Expected: `Tests: 110 passed, 110 total`; token lint ok.

- [x] **Step 4: Visual check and commit**

In the running app: Create task shows Title, Description, "More"; Create company shows Name, "More"; Settings shows Name, Description, Mission, "Advanced". Then:
```bash
git add apps/web
git commit -m "feat(web): create task, create company, and settings show only the first screen; the rest folds behind More and Advanced"
```

---

### Task 4: Inbox read state and dismissals (db, shared, server)

**Files:**
- Create: `apps/server/src/repos/inbox.ts`, `packages/db/migrations/0002_p0_inbox_read_states.sql` and `meta/0002_snapshot.json` (generated)
- Modify: `packages/db/src/schema.ts`, `packages/db/src/migrate.test.ts`, `packages/db/migrations/meta/_journal.json` (generated), `packages/shared/src/api/inbox.ts`, `packages/shared/src/api/inbox-overview.test.ts`, `apps/server/src/repos/tasks.ts`, `apps/server/src/services/inbox.ts`, `apps/server/src/routes/inbox.ts`, `apps/server/src/routes/inbox.test.ts`, `apps/server/src/routes/openapi.test.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/components/inbox/inbox-page.test.tsx`

- [x] **Step 1: Write the failing tests**

`packages/shared/src/api/inbox-overview.test.ts`, the `Inbox` block:
```ts
describe("Inbox", () => {
  it("tags every item with one of the two reasons and an unread flag, and carries the unread count", () => {
    expect(InboxReason.options).toEqual(["assigned_to_you", "awaiting_review"]);
    const parsed = Inbox.parse({ items: [{ task, reason: "awaiting_review", unread: true }], unreadCount: 1 });
    expect(parsed.items[0]?.unread).toBe(true);
    expect(parsed.unreadCount).toBe(1);
    expect(Inbox.safeParse({ items: [{ task, reason: "mentioned", unread: false }], unreadCount: 0 }).success).toBe(false);
    expect(Inbox.safeParse({ items: [{ task, reason: "awaiting_review" }], unreadCount: 0 }).success).toBe(false);
  });
});
```
and in the `Overview` block change `agentsByStatus` to `{ active: 2, paused: 0, retired: 1 }`.

`packages/db/src/migrate.test.ts`: `EXPECTED_TABLES` gains `"task_inbox_dismissals"` after `"task_comments"` and `"task_read_states"` after it (alphabetical: `task_activity, task_comments, task_inbox_dismissals, task_read_states, task_relations, tasks`).

`apps/server/src/routes/inbox.test.ts`: extend the imports with `createCompany` (already there) and append:
```ts
  it("is unread until PUT .../read, unread again after new activity, and counts unread items", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    const review = await createTask(ctx, companyId, { title: "Review", status: "in_review" });
    let body = await inbox();
    expect(body.items.map((i: { task: { title: string }; unread: boolean }) => [i.task.title, i.unread])).toEqual([
      ["Review", true],
      ["Mine", true],
    ]);
    expect(body.unreadCount).toBe(2);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${mine.id}/read`)).status).toBe(204);
    body = await inbox();
    expect(body.items.find((i: { task: { id: string } }) => i.task.id === mine.id).unread).toBe(false);
    expect(body.unreadCount).toBe(1);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${mine.id}/comments`, { body: "Ping" });
    body = await inbox();
    expect(body.items.find((i: { task: { id: string } }) => i.task.id === mine.id).unread).toBe(true);
    expect(body.unreadCount).toBe(2);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${review.id}/read`)).status).toBe(204);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${review.id}/read`)).status).toBe(204); // idempotent
    expect((await inbox()).unreadCount).toBe(1);
  });

  it("dismisses a task on POST .../dismiss until new activity brings it back, and the overview follows", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${mine.id}/dismiss`)).status).toBe(204);
    expect((await inbox()).items).toEqual([]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).awaitingYou).toBe(0);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${mine.id}`, { priority: 1 });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string } }) => i.task.title)).toEqual(["Mine"]);
    expect(body.items[0].unread).toBe(true);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).awaitingYou).toBe(1);
  });

  it("404s read and dismiss for an unknown task, a task of another company, and an unknown company, and 400s a malformed id", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${UNKNOWN_ID}/read`)).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${other}/tasks/${mine.id}/dismiss`)).status).toBe(404);
    expect((await ctx.request("PUT", `/api/v1/companies/${UNKNOWN_ID}/tasks/${mine.id}/read`)).status).toBe(404);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/nope/read`)).status).toBe(400);
  });
```
In the three existing inbox tests nothing changes (they compare `task` and `reason` only).

`apps/server/src/routes/openapi.test.ts`: add to the sorted path list, after `".../tasks/{id}/comments"`:
```ts
      "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
      "/api/v1/companies/{companyId}/tasks/{id}/read",
```

Run: `pnpm --filter @hindsight-os/shared test` → `inbox-overview.test.ts` fails on `unreadCount`. `pnpm --filter @hindsight-os/server test -- inbox openapi` → the three new inbox tests fail with 404 (no route) and the openapi test fails on the path list.

- [x] **Step 2: Shared schema**

`packages/shared/src/api/inbox.ts`:
```ts
import { z } from "zod";
import { Task } from "./tasks";

/** Why a task is in the inbox (spec §6). `awaiting_review` wins when both apply. */
export const InboxReason = z.enum(["assigned_to_you", "awaiting_review"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z
  .object({
    task: Task,
    reason: InboxReason,
    /** Roadmap P0: no read mark for the current user, or activity on the task since it. */
    unread: z.boolean(),
  })
  .meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

/** Dismissed tasks are left out until something happens on them. `unreadCount` is the sidebar badge. */
export const Inbox = z.object({ items: z.array(InboxItem), unreadCount: z.number().int().nonnegative() }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
```

Run: `pnpm --filter @hindsight-os/shared test` → `Tests  54 passed (54)`.

- [x] **Step 3: Tables and migration**

Append to `packages/db/src/schema.ts` after `taskActivity`:
```ts
/** Roadmap P0 inbox read state: one row per user and task, written with now() when the task page opens. Unread = no row, or activity on the task after `last_read_at`. */
export const taskReadStates = hos.table(
  "task_read_states",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: tz("last_read_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_read_states_company_user_idx").on(t.companyId, t.userId)],
);

/** Roadmap P0 inbox dismissals: hides the task from the user's inbox until activity after `dismissed_at` brings it back. */
export const taskInboxDismissals = hos.table(
  "task_inbox_dismissals",
  {
    companyId: companyId(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: tz("dismissed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_inbox_dismissals_company_user_idx").on(t.companyId, t.userId)],
);
```

```bash
pnpm --filter @hindsight-os/db generate --name=p0_inbox_read_states
```
Expected: `migrations/0002_p0_inbox_read_states.sql` with `CREATE TABLE "hindsight_os"."task_inbox_dismissals" (…)` and `CREATE TABLE "hindsight_os"."task_read_states" (…)` (each with `"company_id" uuid NOT NULL`, `"task_id" uuid NOT NULL`, `"user_id" uuid NOT NULL`, the timestamp `DEFAULT now() NOT NULL`, and `CONSTRAINT "<table>_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")`), six `ADD CONSTRAINT … FOREIGN KEY` statements (`company_id → companies` cascade, `task_id → tasks` cascade, `user_id → users` cascade, per table), and two `CREATE INDEX … USING btree ("company_id","user_id")`. The journal gains `"idx": 2`. Nothing to append.

Run: `pnpm --filter @hindsight-os/db test` → `Tests  10 passed (10)` (`EXPECTED_TABLES` now matches fifteen tables).

- [x] **Step 4: Repo, service, routes**

`apps/server/src/repos/inbox.ts`:
```ts
import { and, desc, eq, isNull, lt, max, notInArray, or, sql } from "drizzle-orm";
import { taskActivity, taskInboxDismissals, taskReadStates, tasks, type Executor } from "@hindsight-os/db";
import type { TaskRow } from "./tasks";

export interface InboxRow {
  task: TaskRow;
  /** Decided in SQL (microseconds) so a read mark written a millisecond after the task's `created` row is still "after". */
  unread: boolean;
}

/**
 * Spec §6 inbox: open tasks assigned to the user plus every in_review task, newest first. Roadmap P0 adds the user's
 * read mark and dismissal, both compared against the task's newest activity row (every task has at least `created`;
 * `updated_at` stands in if that row is ever missing): a dismissal at or after the newest activity hides the task,
 * a read mark before it leaves the task unread.
 */
export async function listInboxRows(db: Executor, companyId: string, userId: string): Promise<InboxRow[]> {
  const latest = db
    .select({ taskId: taskActivity.taskId, lastActivityAt: max(taskActivity.createdAt).as("last_activity_at") })
    .from(taskActivity)
    .where(eq(taskActivity.companyId, companyId))
    .groupBy(taskActivity.taskId)
    .as("latest");
  const latestAt = sql`coalesce(${latest.lastActivityAt}, ${tasks.updatedAt})`;
  return db
    .select({
      task: tasks,
      unread: sql<boolean>`(${taskReadStates.lastReadAt} is null or ${taskReadStates.lastReadAt} < ${latestAt})`,
    })
    .from(tasks)
    .leftJoin(latest, eq(latest.taskId, tasks.id))
    .leftJoin(taskReadStates, and(eq(taskReadStates.taskId, tasks.id), eq(taskReadStates.userId, userId)))
    .leftJoin(taskInboxDismissals, and(eq(taskInboxDismissals.taskId, tasks.id), eq(taskInboxDismissals.userId, userId)))
    .where(
      and(
        eq(tasks.companyId, companyId),
        or(and(eq(tasks.assigneeKind, "user"), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])), eq(tasks.status, "in_review")),
        or(isNull(taskInboxDismissals.dismissedAt), lt(taskInboxDismissals.dismissedAt, latestAt)),
      ),
    )
    .orderBy(desc(tasks.id));
}

/** `now()` in SQL, not `new Date()`: the comparison above runs at Postgres's precision. Idempotent. */
export async function upsertReadState(db: Executor, row: { companyId: string; taskId: string; userId: string }): Promise<void> {
  await db
    .insert(taskReadStates)
    .values({ ...row, lastReadAt: sql`now()` })
    .onConflictDoUpdate({ target: [taskReadStates.taskId, taskReadStates.userId], set: { lastReadAt: sql`now()` } });
}

export async function upsertDismissal(db: Executor, row: { companyId: string; taskId: string; userId: string }): Promise<void> {
  await db
    .insert(taskInboxDismissals)
    .values({ ...row, dismissedAt: sql`now()` })
    .onConflictDoUpdate({ target: [taskInboxDismissals.taskId, taskInboxDismissals.userId], set: { dismissedAt: sql`now()` } });
}
```
Delete `listInboxTasks` from `apps/server/src/repos/tasks.ts` (and `notInArray`/`or` from its import if nothing else uses them; `or` is still used by `listTasks`).

`apps/server/src/services/inbox.ts`:
```ts
import type { Database } from "@hindsight-os/db";
import type { Inbox, InboxItem, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { listInboxRows, upsertDismissal, upsertReadState } from "../repos/inbox";
import { findTask, toTask } from "../repos/tasks";

export interface InboxServiceDeps {
  db: Database;
}

/** Review first, then urgency (priority 0 means none and sorts last), then newest first. */
export function compareInboxItems(a: InboxItem, b: InboxItem): number {
  if (a.reason !== b.reason) return a.reason === "awaiting_review" ? -1 : 1;
  const rank = (priority: number) => (priority === 0 ? 5 : priority);
  const byPriority = rank(a.task.priority) - rank(b.task.priority);
  if (byPriority !== 0) return byPriority;
  return a.task.id < b.task.id ? 1 : a.task.id > b.task.id ? -1 : 0;
}

export function createInboxService(deps: InboxServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function requireTask(companyId: string, taskId: string): Promise<void> {
    await requireCompany(companyId);
    if (!(await findTask(db, companyId, taskId))) throw new NotFoundError("Task not found", { companyId, taskId });
  }

  /** The inbox without the company check, for callers (the overview) that have already verified it. Dismissed tasks are already filtered out by the query. */
  async function listForCompany(companyId: string, user: User): Promise<Inbox> {
    const rows = await listInboxRows(db, companyId, user.id);
    const items: InboxItem[] = rows.map((row) => ({
      task: toTask(row.task),
      reason: row.task.status === "in_review" ? "awaiting_review" : "assigned_to_you",
      unread: row.unread,
    }));
    items.sort(compareInboxItems);
    return { items, unreadCount: items.filter((item) => item.unread).length };
  }

  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, each with a reason and (P0) an unread flag. */
    async list(companyId: string, user: User): Promise<Inbox> {
      await requireCompany(companyId);
      return listForCompany(companyId, user);
    },
    listForCompany,
    /** The task page calls this on open. Idempotent. */
    async markRead(companyId: string, taskId: string, user: User): Promise<void> {
      await requireTask(companyId, taskId);
      await upsertReadState(db, { companyId, taskId, userId: user.id });
    },
    /** Hides the task from this user's inbox until something happens on it. */
    async dismiss(companyId: string, taskId: string, user: User): Promise<void> {
      await requireTask(companyId, taskId);
      await upsertDismissal(db, { companyId, taskId, userId: user.id });
    },
  };
}

export type InboxService = ReturnType<typeof createInboxService>;
```

`apps/server/src/routes/inbox.ts`: import `CompanyScopedIdParam` as well and add two routes and handlers:
```ts
const readRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tasks/{id}/read",
  tags: ["Inbox"],
  summary: "Mark a task read for the current user; idempotent",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Read" }, 400: errorResponse("Malformed id"), 404: errorResponse("Company or task not found") },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
  tags: ["Inbox"],
  summary: "Dismiss a task from the current user's inbox until it changes again",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Dismissed" }, 400: errorResponse("Malformed id"), 404: errorResponse("Company or task not found") },
});
```
```ts
  app.openapi(readRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.inbox.markRead(companyId, id, await deps.currentUser(c));
    return c.body(null, 204);
  });
  app.openapi(dismissRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.inbox.dismiss(companyId, id, await deps.currentUser(c));
    return c.body(null, 204);
  });
```
Rename `route` to `listRoute` and update its summary to `"Work that needs the current user: assigned open tasks and every task in review, each with a reason and an unread flag; dismissed tasks wait for new activity"`.

Run: `pnpm --filter @hindsight-os/server typecheck && pnpm --filter @hindsight-os/server test`
Expected: typecheck 0; `Tests  138 passed | 1 skipped (139)`.

- [x] **Step 5: Keep the web app compiling, then commit**

`apps/web/src/test/fixtures.ts`, replace `inbox()`:
```ts
/** Review first (unread), then the operator's own task (read). */
export function inbox(overrides: Partial<Inbox> = {}): Inbox {
  return {
    items: [
      { task: secondTask(), reason: "awaiting_review", unread: true },
      { task: task({ assignee: { kind: "user", id: ids.operator } }), reason: "assigned_to_you", unread: false },
    ],
    unreadCount: 1,
    ...overrides,
  };
}
```
`apps/web/src/components/inbox/inbox-page.test.tsx`: the `routes()` helper answers `/inbox` with `{ items }`, which the `Inbox` schema now rejects (no `unreadCount`), so the empty and grouping tests would fail with `unexpected_response`. Change its first route to:
```tsx
  { path: `${base}/inbox`, body: { items, unreadCount: items.filter((i) => i.unread).length } },
```

Run: `pnpm typecheck && pnpm --filter @hindsight-os/web test` → typecheck 0; `Tests: 110 passed, 110 total` (no new web tests in this task; without the helper fix two inbox-page tests fail; the sidebar still shows `items.length`, 2, until Task 5).

```bash
git add packages/db packages/shared apps/server apps/web/src/test/fixtures.ts apps/web/src/components/inbox/inbox-page.test.tsx
git commit -m "feat(inbox): per-user read state and dismissals, decided in SQL against the newest activity, with an unread count"
```

---

### Task 5: Inbox rows, dismiss, the unread badge, and read-on-open

**Files:**
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/lib/api/inbox.ts`, `apps/web/src/components/inbox/inbox-page.tsx`, `apps/web/src/components/sidebar-with-inbox.tsx`, `apps/web/src/components/app-sidebar.tsx`, `apps/web/src/components/tasks/task-page.tsx`, `apps/web/src/components/inbox/inbox-page.test.tsx`, `apps/web/src/components/sidebar-with-inbox.test.tsx`, `apps/web/src/components/tasks/task-page.test.tsx`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/inbox/inbox-page.test.tsx`: add `waitFor` to the RTL import, `import userEvent from "@testing-library/user-event";`, `import { toast } from "sonner";`; extend the grouping test (rename it `"groups items by reason, review first, with a reason chip, unread styling, and a dismiss control on every row"`) after the `review` assertions:
```tsx
    const reviewRow = within(review).getByRole("listitem");
    expect(within(reviewRow).getByText("Unread")).toBeInTheDocument();
    expect(within(reviewRow).getByRole("button", { name: "Dismiss ACME-2" })).toBeInTheDocument();
```
and after the `mine` assertions:
```tsx
    const mineRow = within(mine).getByRole("listitem");
    expect(within(mineRow).queryByText("Unread")).toBeNull();
    expect(within(mineRow).getByRole("button", { name: "Dismiss ACME-1" })).toBeInTheDocument();
```
Append:
```tsx
  it("dismisses a row and refreshes the inbox", async () => {
    const user = userEvent.setup();
    let items = inbox().items;
    const calls = mockFetch([
      { path: `${base}/inbox`, body: () => ({ items, unreadCount: items.filter((i) => i.unread).length }) },
      { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
      { path: api("/me"), body: me() },
      {
        method: "POST",
        path: `${base}/tasks/${ids.task2}/dismiss`,
        status: 204,
        body: () => {
          items = items.filter((i) => i.task.id !== ids.task2);
          return undefined;
        },
      },
    ]);
    renderWithProviders(<InboxPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Dismiss ACME-2" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-2 dismissed"));
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/tasks/${ids.task2}/dismiss`)).toBe(true);
    await waitFor(() => expect(screen.queryByRole("link", { name: "ACME-2 Record voiceover" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Awaiting review" })).toBeNull();
    expect(screen.getByRole("region", { name: "Assigned to you" })).toBeInTheDocument();
  });
```

`apps/web/src/components/sidebar-with-inbox.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids, inbox } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarWithInbox } from "./sidebar-with-inbox";

const routes = (data = inbox()) => [
  { path: api("/companies/by-slug/acme"), body: company() },
  { path: api(`/companies/${ids.company}/inbox`), body: data },
];

describe("SidebarWithInbox", () => {
  it("shows the unread count, not the inbox size, next to the Inbox link", async () => {
    mockFetch(routes());
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    expect(await within(link).findByText("1")).toBeInTheDocument();
    expect(within(link).queryByText("2")).toBeNull();
  });

  it("shows no count when nothing is unread", async () => {
    mockFetch(routes(inbox({ unreadCount: 0, items: inbox().items.map((item) => ({ ...item, unread: false })) })));
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/inbox"), expect.anything()));
    expect(within(link).queryByText("0")).toBeNull();
    expect(link).toHaveTextContent(/^Inbox$/);
  });
});
```

`apps/web/src/components/tasks/task-page.test.tsx`: add to `shared()` the route `{ method: "PUT", path: `${base}/tasks/${ids.task1}/read`, status: 204 },` and append:
```tsx
  it("marks the task read for the inbox when it opens", async () => {
    const calls = mockFetch([...liveTask(), ...shared()]);
    open();
    await screen.findByTestId("task-header");
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url === `${base}/tasks/${ids.task1}/read`)).toBe(true));
  });
```

Run: `pnpm --filter @hindsight-os/web test -- inbox sidebar-with-inbox task-page`
Expected: the grouping, dismiss, both sidebar, and the read-mark tests fail.

- [x] **Step 2: Copy, hooks, components**

`en.json`, `inbox`:
```json
  "inbox": {
    "title": "Inbox",
    "subtitle": "Tasks assigned to you and tasks waiting for review. Unread ones are marked; dismiss what you have dealt with.",
    "empty": "Nothing needs you",
    "emptyHint": "Tasks assigned to you and tasks in review land here. Create a task or assign one to yourself to start.",
    "goToTasks": "Go to tasks",
    "unread": "Unread",
    "dismiss": "Dismiss {identifier}",
    "dismissed": "{identifier} dismissed",
    "reason": { "awaiting_review": "Awaiting review", "assigned_to_you": "Assigned to you" }
  },
```

`apps/web/src/lib/api/inbox.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function fetchInbox(companyId: string, signal?: AbortSignal): Promise<Inbox> {
  return apiFetch(`/companies/${companyId}/inbox`, { schema: Inbox, ...(signal ? { signal } : {}) });
}

export function markTaskRead(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/read`, { method: "PUT" });
}

export function dismissInboxTask(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/dismiss`, { method: "POST" });
}

/** Spec §6: the current user's open tasks plus every task in review, each with a reason and an unread flag. Also feeds the sidebar count. */
export function useInbox(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.inbox(companyId), queryFn: ({ signal }) => fetchInbox(companyId, signal), enabled: options.enabled ?? true });
}

/** Fired by the task page on open. Silent on failure: the row simply stays unread. Refreshes the badge and the overview tile, not the task just loaded. */
export function useMarkTaskRead(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => markTaskRead(companyId, taskId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inbox(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview(companyId) });
    },
  });
}

export function useDismissInboxTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (taskId: string) => dismissInboxTask(companyId, taskId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/components/inbox/inbox-page.tsx`: four import lines change, the rest (`ActorChip`, `PageContainer`/`PageHeader`, `useCompany`, `EmptyState`, `ErrorState`, `TableSkeleton`, `PriorityBadge`/`TaskStatusBadge`) stay as they are:
```tsx
import { Inbox as InboxIcon, X } from "lucide-react";                 // + X
import { toast } from "sonner";                                        // new
import { Badge, Button, cn, IconButton } from "@hindsight-os/ui";      // + cn, IconButton
import { useDismissInboxTask, useInbox } from "@/lib/api/inbox";       // + useDismissInboxTask
```
Then replace the `<li>` inside `ReasonGroup` with `<InboxRow key={item.task.id} item={item} slug={slug} companyId={companyId} />` over `items.map((item) => …)`, adding:
```tsx
/** Unread rows carry a dot, a bolder title, and the "Unread" text for assistive tech; every row can be dismissed. */
function InboxRow({ item, slug, companyId }: { item: InboxItem; slug: string; companyId: string }) {
  const t = useTranslations("inbox");
  const dismiss = useDismissInboxTask(companyId);
  const { task, reason, unread } = item;
  return (
    <li data-unread={unread} className={cn("flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0", unread && "bg-primary/5")}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} />
      {unread ? <span className="sr-only">{t("unread")}</span> : null}
      <Badge variant={reason === "awaiting_review" ? "warning" : "info"}>{t(`reason.${reason}`)}</Badge>
      <Link href={`/c/${slug}/tasks/${task.identifier}`} className="flex min-w-0 flex-1 items-baseline gap-3 hover:underline">
        <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
        <span className={cn("min-w-0 flex-1 truncate text-[13px] text-foreground", unread ? "font-semibold" : "font-medium")}>{task.title}</span>
      </Link>
      <PriorityBadge priority={task.priority} />
      <TaskStatusBadge status={task.status} />
      <ActorChip actor={task.assignee} companyId={companyId} />
      <IconButton
        aria-label={t("dismiss", { identifier: task.identifier })}
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate(task.id, { onSuccess: () => toast.success(t("dismissed", { identifier: task.identifier })) })}
      >
        <X />
      </IconButton>
    </li>
  );
}
```

`apps/web/src/components/sidebar-with-inbox.tsx`: the doc comment becomes `/** Spec §8 "Inbox (with count)", P0: the count is the number of unread items and refreshes with every task mutation and every read mark. */` and the render `return <AppSidebar slug={slug} inboxCount={inbox.data?.unreadCount} />;`.

`apps/web/src/components/app-sidebar.tsx`: the count span renders only when positive:
```tsx
          {!collapsed && item.id === "inbox" && inboxCount !== undefined && inboxCount > 0 ? <span className="text-[11px] tabular-nums opacity-80">{inboxCount}</span> : null}
```

`apps/web/src/components/tasks/task-page.tsx`: `import { useEffect } from "react";`, `import { useMarkTaskRead } from "@/lib/api/inbox";`, and at the top of `TaskPageContent`:
```tsx
  const { mutate: markRead } = useMarkTaskRead(companyId);
  // Roadmap P0: opening the task is reading it. `mutate` is stable, so this runs once per task.
  useEffect(() => {
    markRead(task.id);
  }, [markRead, task.id]);
```

Run: `pnpm --filter @hindsight-os/web test && pnpm lint:tokens`
Expected: `Tests: 113 passed, 113 total`; token lint ok.

- [x] **Step 3: Visual check and commit**

In the running app: assign a task to yourself, open the inbox (dot, bold title, count in the sidebar), open the task, return (plain row, no count), dismiss (row gone), comment on the task from its page, return (row back, unread). Then:
```bash
git add apps/web
git commit -m "feat(web): inbox marks unread rows and dismisses them; the sidebar counts unread; opening a task marks it read"
```

---

### Task 6: Overview empty state, `/dev/design` gate, README

**Files:**
- Create: `apps/web/src/lib/env.ts`, `apps/web/src/app/[locale]/dev/layout.tsx`, `apps/web/src/app/[locale]/dev/layout.test.tsx`
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/overview/overview-page.tsx`, `apps/web/src/components/overview/overview-page.test.tsx`, `README.md`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/overview/overview-page.test.tsx`: import `userEvent` and `waitFor`; replace the empty-feed test with:
```tsx
  it("offers Hire agent and Create task from the empty feed and opens each dialog in place", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(overview({ recentActivity: [] })), { path: `${base}/goals`, body: { items: [] } }]);
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByText("Hire an agent, then create a task and assign it. The feed starts with the first change.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hire agent" }));
    expect(await screen.findByRole("dialog", { name: "Hire agent" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Create task" }));
    expect(await screen.findByRole("dialog", { name: "Create task" })).toBeInTheDocument();
  });
```

`apps/web/src/app/[locale]/dev/layout.test.tsx`:
```tsx
import { notFound } from "next/navigation";
import { isDevelopment } from "@/lib/env";
import DevLayout from "./layout";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
}));
jest.mock("@/lib/env", () => ({ isDevelopment: jest.fn() }));

describe("DevLayout", () => {
  it("is a 404 outside development", () => {
    (isDevelopment as jest.Mock).mockReturnValue(false);
    expect(() => DevLayout({ children: "showcase" })).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFound).toHaveBeenCalled();
  });

  it("renders its children in development", () => {
    (isDevelopment as jest.Mock).mockReturnValue(true);
    expect(DevLayout({ children: "showcase" })).toBe("showcase");
    expect(notFound).not.toHaveBeenCalled();
  });
});
```

Run: `pnpm --filter @hindsight-os/web test -- overview dev/layout`
Expected: the overview test fails on the hint text; the layout test fails to resolve `./layout`.

- [x] **Step 2: Copy, the overview page, the gate**

`en.json`, `overview`:
```json
  "overview": {
    "title": "Overview",
    "subtitle": "What the company is doing right now.",
    "activeAgents": "Active agents",
    "openTasks": "Open tasks",
    "awaitingYou": "Awaiting you",
    "activity": "Recent activity",
    "noActivity": "No activity yet",
    "noActivityHint": "Hire an agent, then create a task and assign it. The feed starts with the first change.",
    "hireAgent": "Hire agent",
    "createTask": "Create task"
  },
```
(`overview.goToTasks` is removed; nothing else used it.)

`apps/web/src/components/overview/overview-page.tsx`: add imports
```tsx
import { useState } from "react";
import { Activity, Bot, Inbox, ListChecks, Plus, UserPlus } from "lucide-react";
import { useAgents } from "@/lib/api/agents";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";
```
(keep the `Link` import: the feed's identifier links still use it; only the empty state's `Link` goes), add after `const projectKeys = …`:
```tsx
  const agents = useAgents(company.id);
  const [hireOpen, setHireOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
```
replace the empty state's `action` with
```tsx
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="gradient" onClick={() => setHireOpen(true)}>
                  <UserPlus />
                  {t("hireAgent")}
                </Button>
                <Button variant="outline" onClick={() => setTaskOpen(true)}>
                  <Plus />
                  {t("createTask")}
                </Button>
              </div>
            }
```
and mount the dialogs before the closing `</PageContainer>`:
```tsx
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} />
      <NewTaskDialog open={taskOpen} onOpenChange={setTaskOpen} companyId={company.id} />
```
The `tasksHref` constant stays for the feed's identifier links. The doc comment becomes `/** Roadmap P0 overview over GET .../overview: three live tiles, the 20 most recent activity rows, and an empty state that hires and creates in place. */`.

`apps/web/src/lib/env.ts`:
```ts
/** `next dev` only. Read through a function so tests can mock it; `next build` inlines the comparison. */
export const isDevelopment = (): boolean => process.env.NODE_ENV === "development";
```

`apps/web/src/app/[locale]/dev/layout.tsx`:
```tsx
import { notFound } from "next/navigation";
import { isDevelopment } from "@/lib/env";

/** The design showcase is a development aid (roadmap P0): outside `next dev` the whole /dev tree is a 404. */
export default function DevLayout({ children }: { children: React.ReactNode }) {
  if (!isDevelopment()) notFound();
  return children;
}
```

Run: `pnpm --filter @hindsight-os/web test && pnpm lint:tokens`
Expected: `Tests: 115 passed, 115 total`; token lint ok.

- [x] **Step 3: README**

Only line 56 of `README.md` changes (the agents, inbox, and `/dev/design` mentions are all on it). Three replacements on that line: `Agents and Org chart` → `Agents (hired by role; the name, title, charter, and manager are filled in) and Org chart`; `Inbox (tasks assigned to you and tasks in review, with the count in the sidebar)` → `Inbox (tasks assigned to you and tasks in review, unread until you open them, dismissable, with the unread count in the sidebar)`; the last sentence `` `/dev/design` shows every design-system primitive in the current theme. `` → `` `/dev/design` shows every design-system primitive in the current theme; it exists in development builds only. ``

```bash
grep -n "hired by role.*unread until.*development builds only" README.md
```
Expected: one line, `56:`.

- [x] **Step 4: Build check and commit**

Run: `HOS_NEXT_DIST_DIR=.next-p0 pnpm --filter @hindsight-os/web build`
(`next.config.ts` reads `HOS_NEXT_DIST_DIR`; the running `next dev` on `:3200` owns `.next`, so every build in this plan writes to `.next-p0` instead.)
Expected: exits 0; the route list still includes `/[locale]/dev/design` (prerendered as its not-found boundary). Then:
```bash
git add apps/web README.md
git commit -m "feat(web): overview's empty state hires and creates in place; the design showcase is development-only"
```

---

### Task 7: The Playwright flow, the whole gate, the walkthrough

**Files:**
- Modify: `apps/web/e2e/foundation.spec.ts`

- [x] **Step 1: Rewrite the flow**

`apps/web/e2e/foundation.spec.ts`:
```ts
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { deriveTaskKey, slugify } from "@hindsight-os/shared";

// Roadmap P0, as one test: create company (name only; description behind More) → settings: mission, slug and task key
// behind Advanced → hire a CEO from the role alone and an engineer by name whose manager defaults to the CEO → org chart →
// the engineer's page (role badge, seeded charter, no copy about runs) → project and task (project picked behind More,
// task starts in Todo) → comment → documents → inbox (unread, read on open, dismiss, sidebar count). Memory provisioning
// is asserted through the API only; the UI never shows it (spec §13).
const apiUrl = `http://localhost:${process.env.HOS_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E ${stamp}`;
// The form derives the slug from the name the same way, so the test and the app agree on the company's URL.
const company = { name, slug: slugify(name), description: "Playwright's company.", mission: "Ship one great video a week." };
const bankId = `hos-${company.slug}`;

interface AgentJson {
  id: string;
  role: string;
  name: string;
  title: string;
  charter: string;
  status: string;
  reportsToAgentId: string | null;
}

/** Picks the role tile, types the name only when given, chooses a manager behind More only when given. */
async function hire(page: Page, agent: { role: string; name?: string; manager?: string }) {
  await page.getByRole("button", { name: "Hire agent" }).click();
  const dialog = page.getByRole("dialog", { name: "Hire agent" });
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveCount(0);
  await dialog.getByRole("radio", { name: agent.role, exact: true }).click();
  if (agent.name) await dialog.getByLabel("Name", { exact: true }).fill(agent.name);
  if (agent.manager) {
    await dialog.getByRole("button", { name: "More" }).click();
    await dialog.getByRole("combobox", { name: "Manager" }).click();
    await page.getByRole("option", { name: new RegExp(agent.manager) }).click();
  }
  await dialog.getByRole("button", { name: "Hire agent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("link", { name: agent.name ?? agent.role, exact: true })).toBeVisible();
}

async function removeCompany(request: APIRequestContext, id: string | null) {
  // A failure between the create POST and reading the id back would otherwise leak the company and its memory.
  if (!id) {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    id = ((await lookup.json()) as { id: string }).id;
  }
  const res = await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`);
  // Soft so a cleanup failure never masks the step that actually failed.
  expect.soft([204, 404]).toContain(res.status());
}

test("P0 flow: company, settings, agents by role, org chart, project, task, thread, documents, inbox", async ({ page, request }) => {
  let companyId: string | null = null;
  try {
    await test.step("create the company from a name; the description waits behind More", async () => {
      await page.goto("/companies/new");
      await expect(page.getByRole("textbox")).toHaveCount(1);
      await page.getByLabel("Name", { exact: true }).fill(company.name);
      await page.getByRole("button", { name: "More" }).click();
      await page.getByLabel("Description", { exact: true }).fill(company.description);
      await page.getByRole("button", { name: "Create company" }).click();
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/overview$`));
      const res = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
      expect(res.ok()).toBe(true);
      const body = (await res.json()) as { id: string; description: string; hindsightBankId: string };
      companyId = body.id;
      expect(body.description).toBe(company.description);
      // Provisioned silently at creation; the UI never shows it.
      expect(body.hindsightBankId).toBe(bankId);
    });

    await test.step("settings: save the mission; slug and task key behind Advanced; no memory internals", async () => {
      await page.goto(`/c/${company.slug}/settings`);
      await expect(page.getByTestId("memory-card")).toHaveCount(0);
      await expect(page.getByRole("slider")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
      await expect(page.getByLabel("Slug")).toHaveCount(0);
      await page.getByRole("button", { name: "Advanced" }).click();
      await expect(page.getByLabel("Slug")).toHaveValue(company.slug);
      await expect(page.getByLabel("Task key")).toHaveValue(deriveTaskKey(company.slug));
      await page.getByLabel("Mission").fill(company.mission);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Company saved")).toBeVisible();
      const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}`);
      expect(res.ok()).toBe(true);
      expect(((await res.json()) as { mission: string }).mission).toBe(company.mission);
    });

    await test.step("hire a CEO from the role alone, then an engineer by name whose manager defaults to the CEO", async () => {
      await page.goto(`/c/${company.slug}/agents`);
      await hire(page, { role: "CEO" });
      await hire(page, { role: "Engineer", name: "Wren Ito" });
      const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: /Wren Ito/ }) });
      await expect(row).toContainText("CEO");
      await expect(row).toContainText("Software Engineer");
      const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}/agents`);
      const agents = ((await res.json()) as { items: AgentJson[] }).items;
      const ceo = agents.find((a) => a.role === "ceo");
      const wren = agents.find((a) => a.name === "Wren Ito");
      expect(ceo).toMatchObject({ name: "CEO", title: "Chief Executive Officer", status: "active", reportsToAgentId: null });
      expect(ceo?.charter).toContain("# Chief Executive Officer");
      expect(wren).toMatchObject({ role: "engineer", title: "Software Engineer", status: "active", reportsToAgentId: ceo?.id });
      expect(wren?.charter).toContain("# Software Engineer");
    });

    await test.step("org chart shows the tree", async () => {
      await page.goto(`/c/${company.slug}/org`);
      const root = page.getByRole("tree").getByRole("treeitem").first();
      await expect(root.getByRole("link", { name: /CEO/ })).toBeVisible();
      const reports = root.getByRole("group");
      await expect(reports.getByRole("link", { name: /Wren Ito/ })).toBeVisible();
      await reports.getByRole("link", { name: /Wren Ito/ }).click();
    });

    await test.step("the engineer's page shows the role, the seeded charter, its manager, and no memory internals", async () => {
      await expect(page).toHaveURL(new RegExp(`/c/${company.slug}/agents/[0-9a-f-]+$`));
      await expect(page.getByRole("heading", { name: "Wren Ito" })).toBeVisible();
      await expect(page.getByText("Engineer", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Charter" })).toHaveValue(/# Software Engineer/);
      await expect(page.getByText(/once runs arrive/)).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "Manager" })).toContainText("CEO");
      await expect(page.getByTestId("memory-scope-card")).toHaveCount(0);
      await expect(page.getByText("agent:wren-ito")).toHaveCount(0);
      await expect(page.getByText(bankId)).toHaveCount(0);
    });

    await test.step("create a project and a task; the task starts in Todo", async () => {
      await page.goto(`/c/${company.slug}/projects`);
      await page.getByRole("button", { name: "Create project" }).click();
      const projectDialog = page.getByRole("dialog", { name: "Create project" });
      await projectDialog.getByLabel("Name", { exact: true }).fill("Launch");
      await projectDialog.getByLabel("Key").fill("LAU");
      await projectDialog.getByRole("button", { name: "Create project" }).click();
      await expect(projectDialog).toBeHidden();
      await expect(page.getByRole("link", { name: "Launch", exact: true })).toBeVisible();

      await page.goto(`/c/${company.slug}/tasks`);
      await page.getByRole("button", { name: "Create task" }).click();
      const taskDialog = page.getByRole("dialog", { name: "Create task" });
      await expect(taskDialog.getByRole("textbox")).toHaveCount(2);
      await taskDialog.getByLabel("Title", { exact: true }).fill("Write the launch script");
      await taskDialog.getByRole("button", { name: "More" }).click();
      await taskDialog.getByRole("combobox", { name: "Project" }).click();
      // The option's accessible name is its ItemText (the project key); the name shows as a description below it.
      await page.getByRole("option", { name: "LAU", exact: true }).click();
      await taskDialog.getByRole("button", { name: "Create task" }).click();
      await expect(taskDialog).toBeHidden();
      const created = await request.get(`${apiUrl}/api/v1/companies/${companyId}/tasks/by-identifier/LAU-1`);
      expect(((await created.json()) as { status: string }).status).toBe("todo");
      await page.getByRole("link", { name: "LAU-1", exact: true }).click();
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
      // With no documents yet the tab shows an empty state whose "New document" button sits outside the panel;
      // the panel (data-testid="documents-panel") renders once the first document exists.
      await page.getByRole("button", { name: "New document" }).click();
      const docDialog = page.getByRole("dialog", { name: "New document" });
      await docDialog.getByLabel("Title", { exact: true }).fill("Script");
      await docDialog.getByLabel("Body").fill("# Script\n\nDraft one.");
      await docDialog.getByRole("button", { name: "Create document" }).click();
      await expect(docDialog).toBeHidden();
      const panel = page.getByTestId("documents-panel");
      const doc = panel.getByRole("article");
      await expect(doc.getByRole("heading", { name: "Script", level: 3 })).toBeVisible();
      await expect(doc.getByText("Draft one.", { exact: true })).toBeVisible();

      await doc.getByRole("button", { name: "Edit" }).click();
      await doc.getByRole("textbox", { name: "Body" }).fill("# Script\n\nDraft two.");
      await doc.getByRole("textbox", { name: "Revision summary" }).fill("Second draft");
      await doc.getByRole("button", { name: "Save revision" }).click();
      await expect(doc.getByText("Draft two.", { exact: true })).toBeVisible();

      await doc.getByRole("button", { name: "History" }).click();
      const items = doc.getByRole("list", { name: "History" }).getByRole("listitem");
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toContainText("Revision 2");
      await expect(items.nth(0)).toContainText("by Operator");
      await expect(items.nth(0)).toContainText("Second draft");
      await expect(items.nth(1)).toContainText("Revision 1");
      await expect(items.nth(1)).toContainText("by Operator");
    });

    await test.step("inbox: assigned work is unread, read on open, dismissable, and counted in the sidebar", async () => {
      // Still on LAU-1. Assigning it to the operator is activity after the page's read mark, so the inbox shows it unread.
      await page.getByRole("combobox", { name: "Assignee" }).click();
      await page.getByRole("option", { name: "Operator" }).click();
      await expect(page.getByText("Task updated")).toBeVisible();
      await page.goto(`/c/${company.slug}/inbox`);
      const row = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /LAU-1/ }) });
      await expect(row).toContainText("Unread");
      await expect(page.getByRole("link", { name: /Inbox/ })).toContainText("1");
      // The read mark fires in an effect after the by-identifier fetch; wait for it before leaving, or the inbox races it.
      const read = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/read") && r.status() === 204);
      await row.getByRole("link", { name: /LAU-1/ }).click();
      await expect(page).toHaveURL(new RegExp(`/tasks/LAU-1$`));
      await read;
      await page.goto(`/c/${company.slug}/inbox`);
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Unread");
      await expect(page.getByRole("link", { name: /Inbox/ })).toHaveText(/^Inbox$/);
      await row.getByRole("button", { name: "Dismiss LAU-1" }).click();
      await expect(page.getByText("Nothing needs you")).toBeVisible();
    });
  } finally {
    await removeCompany(request, companyId);
  }
});
```

- [x] **Step 2: Run the flow**

Run: `pnpm db:up && HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os_p0 pnpm e2e` (Hindsight on `:8888` is used as is; the script starts its own server on `:4810` and web on `:3210` into `.next-e2e`, never touching `pnpm dev`). Without the override `pnpm e2e` migrates and runs against `.env`'s `hindsight_os`, the live dev database; migrations 0001 and 0002 are additive (a new enum, a column with a default, two defaults, two empty tables, one `UPDATE` that touches only `draft` rows) and harmless there, but a private database keeps the flow's company out of the dev data. Create it once with `psql postgresql://hos:hos@localhost:5440/postgres -c 'create database hindsight_os_p0'` (or any client); `scripts/e2e.mjs` migrates it. If the real Hindsight instance is unavailable, add `HOS_HINDSIGHT_MODE=fake`.
Expected: `1 passed`, with the nine step names in the list reporter; afterwards `curl -s -o /dev/null -w '%{http_code}' http://localhost:4810/api/v1/companies/by-slug/<company.slug>` is not needed because the server has exited; the cleanup ran if the final step passed (`expect.soft` would otherwise report).

- [x] **Step 3: Run the whole gate**

Run: `HOS_NEXT_DIST_DIR=.next-p0 pnpm check`
(`pnpm check` ends in `pnpm build`, which runs `next build`; the prefix keeps it out of the running `next dev`'s `.next`.)
Expected: every step exits 0. Totals: shared **54**, db **10**, hindsight-client 27 (+1 skipped), server **138** (+1 skipped), ui 16, web **115**, scripts 14; `token lint: ok (apps/web/src, packages/ui/src)`; `next build` lists the same routes as before, `/[locale]/dev/design` included.

- [x] **Step 4: Walk the acceptance path**

With the existing `pnpm dev` running on the existing dev database, after `pnpm db:migrate` (never `pnpm db:reset`: it is `docker compose down -v`, which destroys the compose volume that also holds the Hindsight database on `:5440`). Walk the path in a fresh company:
1. `http://localhost:3200` → Create company (from the switcher, or `/companies/new`): one field. Type "P0 Acme Video" → Create company. Overview: "No activity yet" with Hire agent and Create task.
2. Hire agent from the overview: CEO is checked, Name is empty with placeholder "CEO". Hire agent. Agents page: row "CEO · CEO · Chief Executive Officer · Active · No manager". Open it: role badge, charter starts with "# Chief Executive Officer", no sentence about runs.
3. Hire agent → Engineer → Hire agent: "Engineer · Engineer · Software Engineer · Active · CEO". Hire agent → Engineer again, no name: "Engineer 2". Hire agent → Designer, name "Casey Morgan", More → Manager shows CEO → change to Engineer → Hire: manager Engineer.
4. Tasks → Create task: Title and Description only. "Write the script" → Create task: ACME-1 in Todo. Create task → More → Project (none yet), Priority High, Assignee Engineer → "Record voiceover": ACME-2, High, assigned, Todo.
5. Settings: Name, Description, Mission; Advanced → Slug `p0-acme-video`, Task key `PACMEV`, read-only.
6. Open ACME-1, set Assignee to Operator; set ACME-2's status to In review. Inbox: ACME-2 under Awaiting review (unread), ACME-1 under Assigned to you (unread), sidebar "2". Open ACME-1, back: ACME-1 read, sidebar "1". Dismiss ACME-2: gone, sidebar empty. Comment on ACME-2 from its page; Inbox: ACME-2 back, unread, sidebar "1".
7. `http://localhost:3200/en/dev/design` renders under `pnpm dev`; after `HOS_NEXT_DIST_DIR=.next-p0 pnpm --filter @hindsight-os/web build && HOS_NEXT_DIST_DIR=.next-p0 HOS_WEB_PORT=3299 pnpm --filter @hindsight-os/web start`, `http://localhost:3299/en/dev/design` is a 404 (stop that server afterwards; `.next` on `:3200` is untouched).
8. Toggle dark mode on the Hire dialog (tiles), the inbox (unread rows), and the folded forms.
9. Delete "P0 Acme Video" from its Settings page so the dev database is as it was.

- [x] **Step 5: Commit and open the pull request**

```bash
git add apps/web/e2e/foundation.spec.ts
git commit -m "test(e2e): hire by role, folded forms, todo default, and the inbox's read state in the Playwright flow"
git log --oneline main..HEAD
```
Expected: seven commits from Tasks 1–7 in order. Open the PR from `p0-remove-burden` to `main` with a body that lists the task commits (no attribution line). After it merges, change this plan's **Status** line to "Implemented" and the roadmap's P0 row to "shipped" in one `docs:` commit, as the earlier plans did.

---

## Done when

Review is the roadmap's: Flows 1–3 of `docs/superpowers/research/2026-10-19-paperclip-ux-comparison.md` re-run against this branch, with the extra-burden column empty for every row P0 owns. Row by row:

**Flow 1.** "Name" and "Description": the create form shows Name alone (Description behind More). Mission: no screen in the flow; optional in Settings. "Hire agent: Name, Title, Charter, Manager; name and title required": the dialog requires nothing; the first hire is a CEO with one click. Landing on work: the overview's empty state opens Hire agent and Create task in place (the automatic first task is P1's row and stays listed under P1). The "Connect a model" and "CEO hires the team" rows belong to P1/P2 and are not P0's.

**Flow 2.** "Free-text Title (required)": twelve role tiles, title derived. "Name (required)": optional, defaults to the role's name, numbered when taken; avatar from the name. "Charter: blank textarea for a prompt never sent": seeded from the role, editable, and the hint no longer mentions runs. "Pick Manager": defaults to the CEO, folded behind More. "Created as draft": active, and `draft` cannot be produced through the API. Harness and budget rows belong to P2/P3.

**Flow 3.** "Starts in Triage, seven optional fields on one dialog": Title and Description; six fields behind More; the task starts in Todo. "Nothing is triggered" and the runtime rows belong to P2.

Plus, from the P0 table: the inbox has per-user read state, dismiss, and the unread count in the sidebar; no product copy admits a missing feature (`grep -rn "once runs arrive\|until phase\|later phase" apps/web/src` prints nothing); `/dev/design` is a 404 outside development; `pnpm check` is green with the totals in Task 7; the Playwright flow passes.

## Next plan

P1 and P2, planned together as the roadmap says: the installer and `onboard` command, embedded Postgres and a bundled Hindsight, coding-agent detection, the wizard that hires the CEO (through the role picker's defaults built here: `POST …/agents { role: "ceo" }`) and lands on the first task, and the wake queue, run records, and `claude_local` adapter that P1 needs to show an agent working.
