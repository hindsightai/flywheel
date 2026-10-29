# Foundation Phase 5: Tasks, Projects, Goals, Documents Panel, Inbox, Overview, Settings Pages — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `foundation-phase-5`; merged to main.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the work model in front of the operator: the inbox (grouped by reason, with the sidebar count), the overview's live tiles and activity feed, tasks as a list and a board with filters and a New task dialog, the task page with its thread (comments merged with activity), context pane (status, priority, assignee, project, goal, parent, due date, relations, subtasks) and delete, projects (table, New project dialog, project page), goals (tree, New goal dialog, goal page with stage tasks grouped by status), one shared Documents panel (list, markdown view, revise with a summary, revision history with authors, create with a derived key, rename) mounted on the task page, the goal page, the agent page, and the company settings page, the agent page's Tasks tab, and task search in the ⌘K palette. Every page has loading, empty, error, and populated states with a Jest test each; `pnpm check` stays green.

**Architecture:** Unchanged from phase 4. `apps/web/src/lib/api/*` is the only place that knows URLs: per-resource modules export plain fetchers typed by the `@hindsight-os/shared` schemas phase 3 added (`TaskList`, `TaskDetail`, `TaskThread`, `GoalDetail`, `GoalTree`, `DocumentDetail`, `DocumentRevisionList`, `Inbox`, `Overview`, …) plus TanStack Query hooks keyed under `["company", companyId, …]` so one invalidation of `queryKeys.company(id)` refreshes everything a mutation could have changed. Route files under `app/[locale]/c/[slug]/` stay thin server components that render client page components; the page components own their queries, so every state is testable with Testing Library and the phase 4 `mockFetch` route table. The task list is a `useInfiniteQuery` over the server's opaque cursor. One `DocumentsPanel` component takes `ownerKind` and `ownerId` and is mounted in four places. Markdown is rendered by `react-markdown` (see Decisions).

**Tech stack additions (versions verified against npm on 2026-10-18):** `react-markdown` 10.1.0 and `remark-gfm` 4.0.1, pinned exactly, in `apps/web`. Everything else is already installed: Next.js 16.4.2, next-intl 4.14.9, React 19.3.1, @tanstack/react-query 5.104.4, sonner 2.0.8, lucide-react 0.553.0, cmdk 1.1.1 (through `packages/ui`), Jest 29 + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md`, "Suggested implementation phases" item 5. Governing sections: §8 (routes and content for inbox, overview, tasks, task page, projects, goals, the shared Documents panel, settings; the context pane; copy rules), §6 (the routes the pages call), §5 (statuses, priorities, relations, documents and revisions), §10 (web error handling), §11 (web testing).

**Out of scope for this plan (later phases or sub-projects):** the real Hindsight client and live bank stats (phase 6), Playwright (phase 6), metrics and goal measurements (sub-project B), attachments, labels, custom workflows, drag-and-drop on the board (status changes happen on the task page), a per-agent "open tasks" count in the agents table (there is no count endpoint; the column keeps phase 4's dash), URL-synced filters (see Decisions).

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it. `pnpm db:up` and `pnpm dev` must be running for the visual check steps; the Jest steps need neither.
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit. Pages also get a visual check step against `pnpm dev`.
- Design-system compliance is a correctness requirement: tokens and primitives from `packages/ui` only, `pnpm lint:tokens` must pass (no raw hex, `font-bold`, `border-gray-*`, Tailwind palette colors, or emoji). **One gradient button per view**: the page header's create action on list pages, the comment composer's button on the task page, the Save button on editors that are the page's primary action; everything else is `outline` or `ghost`. Status and priority render through the `Badge` three-layer tone system, never ad-hoc colors. Empty states say what to do first. One name per concept: Company, Agent, Task, Project, Goal, Comment, Document, Inbox. Buttons name the action: "Create task", "Create project", "Create goal", "New document", "Save revision", "Delete task".
- Typography from DESIGN.md: page titles `text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]`, card titles `text-[16px] font-semibold tracking-tight`, body `text-[13px] leading-[19px]`, eyebrows `text-[11px] font-semibold uppercase tracking-[1.045px]`, identifiers and keys `font-mono`, counts `tabular-nums`. Cards `rounded-[16px] border border-border bg-card p-[21px]`.
- `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `consistent-type-imports` are on, exactly as in phase 4: declare optional props as `?: X | undefined`, spread Radix props conditionally, `import type` for types, build patch objects with conditional assignment.
- TanStack Query results narrow after `isPending` / `error` branches; where they do not, guard with `if (!query.data)` rather than a non-null assertion.
- All strings come from `apps/web/src/messages/en.json` through next-intl. The Jest `useTranslations` mock (phase 1) substitutes `{name}` placeholders but does not evaluate ICU plural syntax, so no string in this plan uses `{count, plural, …}`; counts are rendered as numbers next to a noun that reads correctly for any count ("Subtasks · 3").
- Server messages shown in toasts are the one exception to the catalog rule (spec §10).

---

## Library facts verified before writing

Checked against the packages installed under `apps/web/node_modules` and `packages/ui/node_modules`, the npm registry, and the hindsight-cloud-ui checkout, not from memory:

- **react-markdown 10.1.0 and remark-gfm 4.0.1** are the versions hindsight-cloud-ui depends on (`package.json` lines 75 and 78), so the family renders markdown the same way. Both are `"type": "module"` with ESM-only entry points (`exports: "./index.js"`); react-markdown's dependency chain (`unified`, `remark-parse`, `remark-rehype`, `mdast-util-to-hast`, `hast-util-to-jsx-runtime`, `micromark-*`, …) is ESM-only too. react-markdown 10 renders markdown to React elements, never to an HTML string: raw HTML in the source is dropped when `skipHtml` is set (otherwise shown as text), and `urlTransform` defaults to `defaultUrlTransform`, which keeps `http`, `https`, `mailto`, `tel`, and relative URLs and strips everything else (`javascript:` included). Documented props used here: `children` (string), `remarkPlugins`, `components`, `skipHtml`. hindsight-cloud-ui's Jest config maps both packages to CommonJS stubs in `__mocks__/` because `next/jest`'s SWC pipeline does not transform them; this plan does the same (see Decisions).
- **`next/jest` 16.4.2** builds `transformIgnorePatterns` from `transpilePackages` and *appends* any custom patterns (`jest.js` line 225: "Custom config can append to transformIgnorePatterns but not modify it"), with pnpm-aware forms (`/node_modules/.pnpm/(?!(pkg)@)`). The phase 1 pattern `"/node_modules/(?!(cmdk)/)"` therefore ignores every `node_modules` path under pnpm's `.pnpm/<name>@<version>/node_modules/<name>/` layout (the first `/node_modules/` is followed by `.pnpm/`, not `cmdk/`); it is harmless because cmdk ships a CommonJS build that Jest resolves without transforming. Transforming the react-markdown chain through this mechanism would require listing roughly sixty packages; the `moduleNameMapper` stub is the pragmatic route.
- **@tanstack/react-query 5.104.4** exports `useInfiniteQuery` (options `initialPageParam` (required), `getNextPageParam(lastPage, allPages, lastPageParam, allPageParams)`; result `data.pages`, `fetchNextPage`, `hasNextPage`, `isFetchingNextPage`), `useQueries({ queries })`, `useQueryClient`, `keepPreviousData`. `queryClient.setQueryData(key, updater)` accepts an updater returning `undefined` to leave the cache untouched. Query keys containing plain objects are hashed with sorted keys, so a filters object is a stable key.
- **@testing-library/react 16.3** exports `renderHook` and `act`, used for the infinite-query test. `@testing-library/user-event` 14 `user.selectOptions` does not drive Radix `Select`; tests open the trigger with `user.click` and pick the `option` role item, as phase 4's tests do with the manager select.
- **packages/ui** exports (checked in `packages/ui/src/index.ts` and the component files): `Badge` variants `default | success | warning | destructive | info | neutral | outline` with `dot`; `Button` variants `default | destructive | outline | secondary | ghost | link | gradient` and `size` `default | sm | …`; `IconButton` (28×28, variants with `active`); `Tabs`/`TabsList`/`TabsTrigger`/`TabsContent`; `Table` family (border-separate, `TableHead` 11px uppercase); `Select` family including `SelectGroup` and `SelectLabel`, items need non-empty values; `DropdownMenu` family including `DropdownMenuCheckboxItem`; `Dialog`, `AlertDialog` families; `Popover`; `Checkbox` (`onCheckedChange(boolean | "indeterminate")`); `Textarea`, `Input` (passes `type` through, so `type="date"` yields `YYYY-MM-DD`, the `CalendarDate` shape); `Skeleton`; `StatTile` (`label`, `value`, `icon`, `iconBadgeClassName`; the exact value is in `title`); `Avatar` (`name`, `size xs|sm|md|lg`); `Card` family; `CommandDialog`/`CommandInput`/`CommandList`/`CommandEmpty`/`CommandGroup`/`CommandItem`; `cn`, `formatCompact`.
- **cmdk 1.1.1** `CommandInput` takes `value` / `onValueChange`; `CommandItem` takes `value` and `keywords`; the root takes `shouldFilter`. cmdk's built-in filter is a fuzzy match over `value`, so server search results whose `value` contains the identifier and title always survive it; the palette keeps the default filter and does not need `shouldFilter={false}`.
- **lucide-react 0.553.0.** Verified present: `List`, `SquareKanban`, `MessageSquare`, `FileText`, `History`, `Pencil`, `Trash2`, `Plus`, `Link2`, `ListChecks`, `ListFilter`, `Inbox`, `FolderKanban`, `Target`, `Activity`, `Bot`, `Eye`, `CircleCheck`, `Ban`, `RotateCcw`, `ArrowRight`, `X`, `Check`, `Search`, `ChevronsUpDown`, `CornerDownRight`, `Save`, `Hash`. `Loader2` still does not exist; buttons show "Saving…" text while pending, as in phase 4.
- **Shared schemas (phase 3, `packages/shared/src/api/*.ts`).** `TaskStatus.options` is the readonly tuple `["triage","backlog","todo","in_progress","in_review","done","cancelled"]`; `TaskPriority` is `0..4` (0 none, 1 urgent, 2 high, 3 medium, 4 low); `TaskListQuery` reads `status` as a repeated key (`?status=todo&status=done`), `assignee` as `agent:<id>` / `user:<id>` (lowercase UUID), `projectId`, `goalId`, `parentTaskId`, `q` (trimmed, 1–200), `limit` (default 50), `cursor` (opaque, from the previous page's `nextCursor`); `TaskList` is `{ items: Task[], nextCursor: string | null }`; `TaskDetail` adds `parent: TaskSummary | null`, `children: TaskSummary[]`, `relations: TaskRelation[]` (ids only, no summaries of the related tasks); `TaskThread.items` is `ThreadItem[]`, a discriminated union on `type: "comment" | "activity"`, already merged ascending by the server with `commented` rows suppressed; `TaskActivity.data` is `Record<string, unknown>` carrying `{ before, after }` for `status_changed`, `priority_changed`, `assigned` (actors or null), `parent_changed`, `project_changed`; `{ identifier, status, priority, assignee, projectId }` for `created`; `{ relationId, kind, taskId, relatedTaskId }` for `relation_added` / `relation_removed`; `{ commentId }` for `commented`. `GoalDetail.tasks` is `Record<TaskStatus, TaskSummary[]>` with every key present. `GoalTree.roots[].children` is recursive. `DocumentCreate` is `{ ownerKind, ownerId, key?, title, body?, summary? }` and answers 201 `DocumentDetail`; `PUT …/documents/{id}` takes `{ body, summary? }` and answers `DocumentDetail`; `PATCH` takes `{ title }` and answers `Document`; `GET …/revisions` answers `{ items: DocumentRevisionSummary[] }` (no bodies); `GET …/revisions/{n}` answers `DocumentRevision`. `Inbox.items[]` is `{ task: Task, reason: "assigned_to_you" | "awaiting_review" }`, ordered review first. `Overview` is `{ agentsByStatus, tasksByStatus, awaitingYou, recentActivity: { activity, task: TaskSummary }[] }` with 20 rows at most. `POST …/comments` answers 201 `TaskComment`; `PATCH …/comments/{id}` 200; `DELETE …/comments/{id}` 204; `POST …/tasks/{id}/relations` 201 `TaskRelation`; `DELETE …/relations/{id}` 204; `DELETE …/tasks/{id}` 204. Unknown referenced entities are 404 with `details.field`; a duplicate project key or goal slug is 409.
- **Phase 4 web code (`foundation-phase-4` branch, plan Tasks 2–9).** `apiFetch(path, { method, body, schema })`; `ApiClientError`, `isApiError`, `fieldErrors`; `queryKeys` in `lib/api/keys.ts`; `useErrorToast` wired as `onError` in every mutation hook; `renderWithProviders(ui, { company })`; `mockFetch(routes)` matches the full URL (`/api/v1…` plus the query string, exactly or by RegExp) and records calls; `pendingFetch()`, `failingFetch()`, `apiError()`; fixtures `ids`, `api()`, `company()`, `cmo()`, `writer()`, `agentMemory()`, `health()`; `AppShell` (server component rendering `AppSidebar`), `PageContainer`, `PageHeader`, `ContextPane`/`ContextPaneSection`/`PropertyRow`, `EmptyState({ icon, title, description, action? })`, `ErrorState`, `PageSkeleton`/`TableSkeleton`/`CardSkeleton`, `Field`, `useCompany()`, `CompanyProvider`, `CommandPalette`, `AppSidebar({ slug, inboxCount? })`, `AgentPage` with a Tasks tab placeholder, `SettingsPage`, `PlaceholderPage` for inbox/tasks/projects/goals, `OverviewPage` with placeholder tiles. `jest.setup.ts` mocks `next-intl`, `@/i18n/navigation` (`useRouter().push` is a shared `jest.fn`), `next/headers`, and `sonner`; `clearMocks: true`.

## Decisions

**Markdown: `react-markdown` + `remark-gfm`, pinned to hindsight-cloud-ui's versions, no sanitizer.** The brief's preference is also the family precedent. react-markdown produces React elements and never injects HTML: with `skipHtml` raw HTML in a document is dropped, and `defaultUrlTransform` rejects unsafe link protocols, so there is nothing to sanitize and no DOMPurify (which returns its input unsanitized during SSR, where there is no DOM) in the stack. Links open in a new tab with `rel="noreferrer noopener"`. The styling is a `components` map in `components/markdown.tsx` using DESIGN.md's scale and tokens only (no typography plugin, no raw colors). Because both packages are ESM-only and `next/jest` does not transform them (see "Library facts"), `apps/web/jest.config.cjs` maps them to two CommonJS stubs in `apps/web/__mocks__/` exactly as hindsight-cloud-ui does; the stub renders the markdown source inside `<div data-testid="markdown">`, so page tests assert on document bodies as text, and the real rendering is checked in each task's visual step and by the phase 6 Playwright flow. `marked` (now ESM-only as well) plus DOMPurify was considered and rejected for the SSR gap above and for adding a second security-sensitive dependency.

**Filters are page state, not URL state.** Spec §8 asks for list and board views with filters; it does not ask for shareable filter links. Syncing filters into the URL needs `useSearchParams` (a Suspense boundary in Next 16 and a new Jest mock) for no acceptance-test gain, so filters live in `useState` on the tasks page and reset on navigation. The agent page's Tasks tab and the project and goal pages pass fixed filters (`assignee`, `projectId`, `goalId`) to the shared `TaskListView` instead of linking to a filtered list. The list/board choice *is* remembered, in `localStorage` under `hos-tasks-view`, read after mount like the sidebar's collapsed state.

**One infinite query, one list component.** `useTasks(companyId, filters)` is a `useInfiniteQuery` keyed on the filters; `initialPageParam` is `undefined` and `getNextPageParam` returns `nextCursor ?? undefined`, so the next page requests `?…&cursor=<opaque>`. A "Load more" button (not a scroll sentinel: `IntersectionObserver` is absent in jsdom and a button is explicit) appears while `hasNextPage`. `TaskListView` wraps the hook with the loading, error, empty, and populated states and the Load more button, and is used by the tasks page (list mode), the project page, and the agent page's Tasks tab; the board view flattens the same pages into columns, so switching views never refetches.

**Query keys.** Every phase 5 key sits under `["company", companyId, …]`: `tasks/list/<filters>`, `tasks/detail/<id>`, `tasks/by-identifier/<identifier>`, `tasks/detail/<id>/thread`, `projects`, `projects/<id>`, `goals`, `goals/tree`, `goals/<id>`, `goals/by-slug/<slug>`, `documents/<ownerKind>/<ownerId>`, `documents/detail/<id>`, `documents/detail/<id>/revisions`, `documents/detail/<id>/revisions/<n>`, `inbox`, `overview`. Mutations invalidate `queryKeys.company(companyId)`; this over-invalidates (the memory card refetches too) but can never miss a dependent list, the inbox count, or the overview, and matches phase 4's rule. Task patches additionally `setQueryData` into both detail keys (merging the returned `Task` into the cached `TaskDetail`) so the task page updates before the refetch lands.

**Related tasks are resolved by id with `useQueries`.** `TaskDetail.relations` carries ids only. The context pane needs the other task's identifier, so it runs one `GET …/tasks/{id}` per related id through `useQueries` (cached under the detail key, typically one to three requests). Adding `TaskSummary` to `TaskRelation` would be a phase 3 schema change in a plan that is being executed; this stays client-side.

**Tasks are picked by identifier.** Parent, relation, and "related to" inputs take an identifier (`OPS-12`) and resolve it through `GET …/tasks/by-identifier/{identifier}`; an unknown identifier shows the server's 404 message inline. Identifiers are the vocabulary the spec gives tasks, the palette already searches them, and a searchable picker over a paginated list would be a component of its own.

**Actors have one picker and one label resolver.** `ActorSelect` (agents that are not retired, plus the operator from `GET /me`) encodes `agent:<id>` / `user:<id>` as the Radix value with `"none"` as the sentinel and is used for assignee, project lead, goal owner, and the assignee filter. `useActorLabel(companyId)` turns an `Actor | null` into a display name from the cached agents list and `/me`; `ActorChip` renders avatar plus name.

**The thread is the server's merge.** `GET …/tasks/{id}/thread` returns comments and activity already merged ascending with `commented` rows suppressed; the page renders `ThreadItem`s in order. `ActivityLine` renders one activity row per kind with before/after values (status and priority as badges, assignee as names, relations with their kind) and is shared with the overview's feed, where it is prefixed by the task identifier.

**Inbox count in the sidebar.** `AppShell` is a server component and cannot run hooks, so a client component `SidebarWithInbox({ slug })` resolves the company through the cached `useCompanyBySlug(slug)` and `useInbox(company.id)` and renders `AppSidebar` with `inboxCount`. The inbox query sits under the company key, so creating or changing a task refreshes the count.

**Documents panel layout.** Master–detail inside one card: the owner's documents on the left (`lg:grid-cols-[240px_1fr]`, stacked below `lg`), the selected document on the right with its title (rename via `PATCH`, pencil button), the markdown body, "Edit" (textarea plus a revision summary field; "Save revision" does the `PUT`), "History" (revision list with number, author, summary, time; selecting a revision shows that body read-only with a "Back to current" link), and Delete behind an `AlertDialog`. "New document" opens a dialog with title, key derived with `slugify` and overridable, and an optional body; a successful create selects the new document. The panel's buttons are `outline` because every page that mounts it already has its gradient action.

**Goal page sections, not columns.** `GoalDetail.tasks` arrives grouped by status; the goal page renders one section per non-empty status in the fixed status order, each listing its `TaskSummary` rows (identifier link, title, priority, assignee), and one empty state when every group is empty. Status changes (`achieved`, `abandoned`, back to `active`) are buttons in the header; "Abandon goal" is behind an `AlertDialog` because it reads as destructive.

**Project key derivation.** The New project dialog derives the key as `deriveTaskKey(slugify(name))` (the company's own rule, so "Operations" gives `OPERATI` → `OPERAT`) and lets the operator override it; a key equal to the company's task key is flagged inline before the request (the server's 409 message is also shown inline if it slips through).

**Placeholders go last.** Tasks 2–8 each replace one placeholder route body; Task 9 deletes `placeholder-page.tsx`, its test, the `placeholder` namespace, and the overview's `placeholder-tile.tsx`, then runs the whole gate and the walkthrough.

---

## File structure for this phase

```
hindsight-os/
  apps/web/
    package.json                                  + react-markdown 10.1.0, remark-gfm 4.0.1 (exact)
    jest.config.cjs                               + moduleNameMapper for the two markdown stubs
    __mocks__/react-markdown.cjs, remark-gfm.cjs  CommonJS stubs (Jest only)
    src/messages/en.json                          + tasks, task, projects, goals, documents, inbox namespaces; overview, palette, agents.page, settings edits
    src/test/fixtures.ts                          + me(), task(), taskDetail(), taskSummary(), project(), goal(), goalDetail(), goalTree(),
                                                    documentRow(), documentDetail(), revision(), revisionSummary(), comment(), activity(), thread(), inbox(), overview()
    src/lib/
      api/keys.ts                                 + phase 5 keys
      api/tasks.ts                                TaskFilters, buildTaskListSearch, fetchers, useTasks (infinite), useTask, useTaskByIdentifier, useTasksByIds,
                                                  useCreateTask, usePatchTask, useDeleteTask, useThread, useCreateComment, usePatchComment, useDeleteComment,
                                                  useCreateRelation, useDeleteRelation
      api/tasks.test.tsx
      api/projects.ts                             fetchers + useProjects, useProject, useCreateProject, usePatchProject
      api/goals.ts                                fetchers + useGoals, useGoalTree, useGoal, useGoalBySlug, useCreateGoal, usePatchGoal
      api/documents.ts                            fetchers + useDocuments, useDocument, useRevisions, useRevision, useCreateDocument, useReviseDocument, useRenameDocument, useDeleteDocument
      api/documents.test.ts
      api/inbox.ts                                fetchInbox, useInbox
      api/overview.ts                             fetchOverview, useOverview
      activity.ts                                 activityChange, asActor, asString, asNumber (typed readers over TaskActivity.data)
      format.ts                                   + formatDate (CalendarDate)
      task-view.ts                                TASKS_VIEW_KEY, readTasksView, writeTasksView
      use-debounced-value.ts                      useDebouncedValue (palette task search)
    src/components/
      markdown.tsx                                Markdown (react-markdown + remark-gfm, token-styled)
      markdown-field.tsx                          MarkdownField (view / edit / save a markdown string)
      task-status-badge.tsx                       TaskStatusBadge, PriorityBadge, PRIORITY_KEYS
      project-status-badge.tsx, goal-status-badge.tsx
      actor-select.tsx                            ActorSelect ("none" sentinel; agents + operator)
      actor-chip.tsx                              ActorChip, useActorLabel
      activity-line.tsx                           ActivityLine (per-kind rendering with before/after)
      sidebar-with-inbox.tsx                      SidebarWithInbox (feeds AppSidebar inboxCount)
      app-shell.tsx                               renders SidebarWithInbox
      task-table.tsx                              TaskTable (identifier, title, status, priority, assignee, due)
      task-list-view.tsx                          TaskListView (states + Load more over useTasks)
      inbox/inbox-page.tsx
      overview/overview-page.tsx                  live tiles + activity feed (placeholder-tile.tsx deleted in Task 9)
      tasks/tasks-page.tsx, task-filters.tsx, task-board.tsx, new-task-dialog.tsx, task-picker.tsx
      tasks/task-page.tsx, task-title.tsx, task-thread.tsx, comment-composer.tsx, task-properties-pane.tsx, relations-section.tsx, delete-task-button.tsx
      projects/projects-page.tsx, projects-table.tsx, new-project-dialog.tsx, project-page.tsx
      goals/goals-page.tsx, goal-tree.tsx, new-goal-dialog.tsx, goal-page.tsx
      documents/documents-panel.tsx, document-view.tsx, revision-history.tsx, new-document-dialog.tsx
      agents/agent-page.tsx                       Tasks tab → TaskListView; new Documents tab → DocumentsPanel
      settings/settings-page.tsx                   mounts DocumentsPanel (ownerKind company) between Memory and Delete
      command-palette.tsx                         + task search
    src/app/[locale]/c/[slug]/
      inbox/page.tsx, tasks/page.tsx, projects/page.tsx, goals/page.tsx   (placeholder bodies replaced)
      tasks/[identifier]/page.tsx, projects/[projectId]/page.tsx, goals/[goalSlug]/page.tsx   (new)
```

---

### Task 1: Markdown dependency, client modules, hooks, fixtures, and the infinite query

**Files:**
- Modify: `apps/web/package.json`, `apps/web/jest.config.cjs`, `apps/web/src/lib/api/client.ts`, `apps/web/src/lib/api/keys.ts`, `apps/web/src/lib/format.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/test/mock-fetch.ts`
- Create: `apps/web/__mocks__/react-markdown.cjs`, `apps/web/__mocks__/remark-gfm.cjs`, `apps/web/src/lib/api/tasks.ts`, `projects.ts`, `goals.ts`, `documents.ts`, `inbox.ts`, `overview.ts`, `apps/web/src/lib/activity.ts`, `apps/web/src/lib/task-view.ts`, `apps/web/src/components/markdown.tsx`
- Test: `apps/web/src/lib/api/tasks.test.tsx` (JSX for the hook wrapper), `apps/web/src/lib/api/documents.test.ts`

- [x] **Step 1: Allow PUT in the client, add the markdown dependency and the Jest stubs**

In `apps/web/src/lib/api/client.ts` change line 36 from `export type ApiMethod = "GET" | "POST" | "PATCH" | "DELETE";` to:
```ts
export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
```
`PUT …/documents/{id}` (a new revision) is the only PUT in the API; nothing else in `apiFetch` depends on the method.

```bash
pnpm --filter @hindsight-os/web add -E react-markdown@10.1.0 remark-gfm@4.0.1
```
Expected: `apps/web/package.json` gains `"react-markdown": "10.1.0"` and `"remark-gfm": "4.0.1"` under `dependencies` (exact, no caret); `pnpm-lock.yaml` changes.

`apps/web/__mocks__/react-markdown.cjs`:
```js
// Jest-only CommonJS stand-in: react-markdown 10 is ESM-only and next/jest does not transform it
// (see the phase 5 plan, "Library facts"). Renders the source so tests can assert on document bodies as text.
const React = require("react");

function ReactMarkdown({ children }) {
  return React.createElement("div", { "data-testid": "markdown" }, children);
}

module.exports = ReactMarkdown;
module.exports.default = ReactMarkdown;
```

`apps/web/__mocks__/remark-gfm.cjs`:
```js
// Jest-only CommonJS stand-in for the ESM-only remark-gfm plugin; the stub renderer ignores plugins.
function remarkGfm() {
  return undefined;
}

module.exports = remarkGfm;
module.exports.default = remarkGfm;
```

In `apps/web/jest.config.cjs`, add two entries to `moduleNameMapper` (after the `@hindsight-os/shared` line):
```js
    "^react-markdown$": "<rootDir>/__mocks__/react-markdown.cjs",
    "^remark-gfm$": "<rootDir>/__mocks__/remark-gfm.cjs",
```

- [x] **Step 2: Write the failing tests**

`apps/web/src/lib/api/tasks.test.tsx`:
```tsx
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ids, task } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { buildTaskListSearch, flattenTasks, useTasks } from "./tasks";

const tasksPath = api(`/companies/${ids.company}/tasks`);

describe("buildTaskListSearch", () => {
  it("is empty with no filters", () => {
    expect(buildTaskListSearch({})).toBe("");
  });

  it("repeats status, encodes the assignee as kind:id, and drops a blank q", () => {
    expect(buildTaskListSearch({ status: ["todo", "in_progress"], assignee: { kind: "agent", id: ids.writer }, q: "   " })).toBe(
      `?status=todo&status=in_progress&assignee=agent%3A${ids.writer}`,
    );
  });

  it("adds project, goal, parent, a trimmed q, and the cursor last", () => {
    expect(buildTaskListSearch({ projectId: ids.project, goalId: ids.goal, parentTaskId: ids.task1, q: " script " }, "abc")).toBe(
      `?projectId=${ids.project}&goalId=${ids.goal}&parentTaskId=${ids.task1}&q=script&cursor=abc`,
    );
  });
});

describe("useTasks", () => {
  it("pages through the cursor and flattens the pages", async () => {
    const calls = mockFetch([
      { path: `${tasksPath}?status=todo`, body: { items: [task()], nextCursor: "page2" } },
      { path: `${tasksPath}?status=todo&cursor=page2`, body: { items: [task({ id: ids.task2, identifier: "ACME-2" })], nextCursor: null } },
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useTasks(ids.company, { status: ["todo"] }), { wrapper });

    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    expect(flattenTasks(result.current.data).map((t) => t.identifier)).toEqual(["ACME-1", "ACME-2"]);
    expect(calls.map((c) => c.url)).toEqual([`${tasksPath}?status=todo`, `${tasksPath}?status=todo&cursor=page2`]);
  });
});
```
The `.tsx` extension is required for the JSX wrapper; `testMatch` already covers it.

`apps/web/src/lib/api/documents.test.ts`:
```ts
import { api, documentDetail, ids, revisionSummary } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { createDocument, fetchDocuments, fetchRevision, fetchRevisions, reviseDocument } from "./documents";

const base = api(`/companies/${ids.company}/documents`);

describe("documents client", () => {
  it("lists by owner with both query keys and creates with the owner in the body", async () => {
    const calls = mockFetch([
      { path: `${base}?ownerKind=task&ownerId=${ids.task1}`, body: { items: [documentDetail()] } },
      { method: "POST", path: base, body: documentDetail() },
    ]);
    const list = await fetchDocuments(ids.company, { ownerKind: "task", ownerId: ids.task1 });
    expect(list[0]?.key).toBe("script");
    const created = await createDocument(ids.company, { ownerKind: "task", ownerId: ids.task1, title: "Script", key: "script", body: "# Script" });
    expect(created.currentRevision.revisionNumber).toBe(1);
    expect(calls[1]?.body).toEqual({ ownerKind: "task", ownerId: ids.task1, title: "Script", key: "script", body: "# Script" });
  });

  it("revises with PUT and reads revisions and one revision by number", async () => {
    const calls = mockFetch([
      { method: "PUT", path: `${base}/${ids.document}`, body: documentDetail() },
      { path: `${base}/${ids.document}/revisions`, body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2, summary: "tightened" })] } },
      { path: `${base}/${ids.document}/revisions/2`, body: { ...documentDetail().currentRevision, id: ids.revision2, revisionNumber: 2, body: "v2" } },
    ]);
    await reviseDocument(ids.company, ids.document, { body: "v2", summary: "tightened" });
    expect(calls[0]).toMatchObject({ method: "PUT", body: { body: "v2", summary: "tightened" } });
    const revisions = await fetchRevisions(ids.company, ids.document);
    expect(revisions.map((r) => r.revisionNumber)).toEqual([1, 2]);
    expect((await fetchRevision(ids.company, ids.document, 2)).body).toBe("v2");
  });
});
```
`mockFetch` defaults a `PUT` to status 200 only if `MockRoute.method` allows it; extend the type in `apps/web/src/test/mock-fetch.ts`: change `method?: "GET" | "POST" | "PATCH" | "DELETE";` to `method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";` (the status default logic already treats anything that is not POST or DELETE as 200).

Run: `pnpm --filter @hindsight-os/web test src/lib/api`
Expected: FAIL with `Cannot find module './tasks'` and `Cannot find module './documents'` (and `task`, `documentDetail`, `revisionSummary` are not exported from the fixtures).

- [x] **Step 3: Extend the fixtures**

Replace `apps/web/src/test/fixtures.ts` with:
```ts
import type {
  Agent,
  AgentMemory,
  Company,
  CompanyMemory,
  DocumentDetail,
  DocumentRevision,
  DocumentRevisionSummary,
  Document as DocumentRow,
  Goal,
  GoalDetail,
  GoalTree,
  HealthResponse,
  Inbox,
  MeResponse,
  OrgChart,
  Overview,
  Project,
  Task,
  TaskActivity,
  TaskComment,
  TaskDetail,
  TaskStatus,
  TaskSummary,
  TaskThread,
  TasksByStatus,
} from "@hindsight-os/shared";

export const ids = {
  company: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  other: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
  cmo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f60",
  writer: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61",
  retired: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f62",
  operator: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01",
  project: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f70",
  goal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f80",
  childGoal: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f81",
  task1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f90",
  task2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f91",
  task3: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f92",
  relation: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa0",
  comment: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb0",
  activity: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1",
  activity2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb2",
  document: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fc0",
  document2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fc1",
  revision1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fd0",
  revision2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fd1",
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
export const writer = (overrides: Partial<Agent> = {}): Agent => agent({ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: ids.cmo, ...overrides });
export const retiredAgent = (): Agent => agent({ id: ids.retired, slug: "old-hand", name: "Old Hand", title: "Editor", status: "retired" });

export function me(): MeResponse {
  return {
    user: { id: ids.operator, displayName: "Local Operator", email: null, avatarSeed: ids.operator, createdAt: at },
    memberships: [{ companyId: ids.company, companySlug: "acme", companyName: "Acme Video", role: "owner" }],
  };
}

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

// ---- Phase 5: work model ----

export function task(overrides: Partial<Task> = {}): Task {
  return {
    id: ids.task1,
    companyId: ids.company,
    projectId: null,
    identifier: "ACME-1",
    title: "Write the script",
    description: "",
    status: "todo",
    priority: 2,
    assignee: { kind: "agent", id: ids.writer },
    parentTaskId: null,
    goalId: ids.goal,
    dueDate: "2026-11-01",
    createdBy: { kind: "user", id: ids.operator },
    completedAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const secondTask = (): Task => task({ id: ids.task2, identifier: "ACME-2", title: "Record voiceover", status: "in_review", priority: 1, createdAt: "2026-10-18T13:00:00.000Z" });
export const thirdTask = (): Task => task({ id: ids.task3, identifier: "OPS-1", title: "Book the studio", status: "done", priority: 0, assignee: null, projectId: ids.project, goalId: null, dueDate: null });

export function taskSummary(t: Task = task()): TaskSummary {
  return { id: t.id, identifier: t.identifier, title: t.title, status: t.status, priority: t.priority, assignee: t.assignee };
}

export function taskDetail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return { ...task(), parent: null, children: [], relations: [], ...overrides };
}

export function project(overrides: Partial<Project> = {}): Project {
  return {
    id: ids.project,
    companyId: ids.company,
    key: "OPS",
    name: "Operations",
    summary: "Studio, gear, and bookings.",
    status: "active",
    goalId: ids.goal,
    lead: { kind: "agent", id: ids.cmo },
    startDate: "2026-10-01",
    targetDate: null,
    nextTaskNumber: 2,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: ids.goal,
    companyId: ids.company,
    slug: "video-1",
    title: "Launch video 1",
    description: "The first channel video, end to end.",
    status: "active",
    parentGoalId: null,
    owner: { kind: "agent", id: ids.cmo },
    targetDate: "2026-12-01",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function emptyTasksByStatus(): TasksByStatus {
  const out = {} as Record<TaskStatus, TaskSummary[]>;
  for (const status of ["triage", "backlog", "todo", "in_progress", "in_review", "done", "cancelled"] as const) out[status] = [];
  return out;
}

export function goalDetail(overrides: Partial<GoalDetail> = {}): GoalDetail {
  const tasks = emptyTasksByStatus();
  tasks.todo = [taskSummary(task())];
  tasks.in_review = [taskSummary(secondTask())];
  return { ...goal(), tasks, ...overrides };
}

export function goalTree(): GoalTree {
  return {
    roots: [
      {
        id: ids.goal,
        slug: "video-1",
        title: "Launch video 1",
        status: "active",
        targetDate: "2026-12-01",
        children: [{ id: ids.childGoal, slug: "script-approved", title: "Script approved", status: "achieved", targetDate: null, children: [] }],
      },
    ],
  };
}

export function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: ids.document,
    companyId: ids.company,
    ownerKind: "task",
    ownerId: ids.task1,
    key: "script",
    title: "Script",
    format: "markdown",
    currentRevisionId: ids.revision1,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function revision(overrides: Partial<DocumentRevision> = {}): DocumentRevision {
  return {
    id: ids.revision1,
    companyId: ids.company,
    documentId: ids.document,
    revisionNumber: 1,
    body: "# Script\n\nHook first, then the offer.",
    author: { kind: "user", id: ids.operator },
    summary: null,
    createdAt: at,
    ...overrides,
  };
}

export function revisionSummary(overrides: Partial<DocumentRevisionSummary> = {}): DocumentRevisionSummary {
  return { id: ids.revision1, documentId: ids.document, revisionNumber: 1, author: { kind: "user", id: ids.operator }, summary: null, createdAt: at, ...overrides };
}

export function documentDetail(overrides: Partial<DocumentDetail> = {}): DocumentDetail {
  return { ...documentRow(), currentRevision: revision(), ...overrides };
}

export function comment(overrides: Partial<TaskComment> = {}): TaskComment {
  return {
    id: ids.comment,
    companyId: ids.company,
    taskId: ids.task1,
    author: { kind: "user", id: ids.operator },
    body: "Looks good, ship it.",
    createdAt: "2026-10-18T11:00:00.000Z",
    updatedAt: "2026-10-18T11:00:00.000Z",
    editedAt: null,
    ...overrides,
  };
}

export function activity(overrides: Partial<TaskActivity> = {}): TaskActivity {
  return {
    id: ids.activity,
    companyId: ids.company,
    taskId: ids.task1,
    actor: { kind: "user", id: ids.operator },
    kind: "status_changed",
    data: { before: "triage", after: "todo" },
    createdAt: "2026-10-18T10:00:00.000Z",
    ...overrides,
  };
}

/** Ascending: a status change, then the operator's comment, then an assignment by the CMO. */
export function thread(): TaskThread {
  return {
    items: [
      { type: "activity", activity: activity() },
      { type: "comment", comment: comment() },
      { type: "activity", activity: activity({ id: ids.activity2, actor: { kind: "agent", id: ids.cmo }, kind: "assigned", data: { before: null, after: { kind: "agent", id: ids.writer } }, createdAt: "2026-10-18T12:00:00.000Z" }) },
    ],
  };
}

/** Review first, then the operator's own task. */
export function inbox(): Inbox {
  return {
    items: [
      { task: secondTask(), reason: "awaiting_review" },
      { task: task({ assignee: { kind: "user", id: ids.operator } }), reason: "assigned_to_you" },
    ],
  };
}

export function overview(overrides: Partial<Overview> = {}): Overview {
  return {
    agentsByStatus: { draft: 0, active: 2, paused: 0, retired: 1 },
    tasksByStatus: { triage: 1, backlog: 0, todo: 2, in_progress: 1, in_review: 1, done: 3, cancelled: 0 },
    awaitingYou: 4,
    recentActivity: [
      { activity: activity({ id: ids.activity2, kind: "commented", data: { commentId: ids.comment }, createdAt: "2026-10-18T12:30:00.000Z" }), task: taskSummary(task()) },
      { activity: activity(), task: taskSummary(task()) },
    ],
    ...overrides,
  };
}
```

- [x] **Step 4: Extend `keys.ts`, `format.ts`, and add `activity.ts` and `task-view.ts`**

Replace `apps/web/src/lib/api/keys.ts`:
```ts
import type { DocumentOwnerKind } from "@hindsight-os/shared";

/**
 * Company-scoped data lives under ["company", id, ...] so one invalidation of ["company", id]
 * refreshes agents, org chart, memory, tasks, projects, goals, documents, the inbox, and the
 * overview together. The switcher and the slug resolver live under ["companies", ...].
 */
export const queryKeys = {
  health: ["health"] as const,
  me: ["me"] as const,
  /** Prefix of every companies query (list and by-slug); invalidated when a company is deleted. */
  companiesRoot: ["companies"] as const,
  companies: ["companies", "list"] as const,
  companyBySlug: (slug: string) => ["companies", "by-slug", slug] as const,
  company: (companyId: string) => ["company", companyId] as const,
  companyMemory: (companyId: string) => ["company", companyId, "memory"] as const,
  agents: (companyId: string) => ["company", companyId, "agents"] as const,
  agent: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId] as const,
  agentMemory: (companyId: string, agentId: string) => ["company", companyId, "agents", agentId, "memory"] as const,
  orgChart: (companyId: string) => ["company", companyId, "org-chart"] as const,
  // Phase 5
  tasks: (companyId: string, filters: unknown) => ["company", companyId, "tasks", "list", filters] as const,
  task: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId] as const,
  taskByIdentifier: (companyId: string, identifier: string) => ["company", companyId, "tasks", "by-identifier", identifier] as const,
  thread: (companyId: string, taskId: string) => ["company", companyId, "tasks", "detail", taskId, "thread"] as const,
  projects: (companyId: string) => ["company", companyId, "projects"] as const,
  project: (companyId: string, projectId: string) => ["company", companyId, "projects", projectId] as const,
  goals: (companyId: string) => ["company", companyId, "goals"] as const,
  goalTree: (companyId: string) => ["company", companyId, "goals", "tree"] as const,
  goal: (companyId: string, goalId: string) => ["company", companyId, "goals", "detail", goalId] as const,
  goalBySlug: (companyId: string, slug: string) => ["company", companyId, "goals", "by-slug", slug] as const,
  documents: (companyId: string, ownerKind: DocumentOwnerKind, ownerId: string) => ["company", companyId, "documents", ownerKind, ownerId] as const,
  document: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId] as const,
  revisions: (companyId: string, documentId: string) => ["company", companyId, "documents", "detail", documentId, "revisions"] as const,
  revision: (companyId: string, documentId: string, n: number) => ["company", companyId, "documents", "detail", documentId, "revisions", n] as const,
  inbox: (companyId: string) => ["company", companyId, "inbox"] as const,
  overview: (companyId: string) => ["company", companyId, "overview"] as const,
};
```

Append to `apps/web/src/lib/format.ts`:
```ts
const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A `CalendarDate` (`YYYY-MM-DD`, no zone) rendered as "Nov 1, 2026". */
export function formatDate(calendarDate: string): string {
  return dateOnly.format(new Date(`${calendarDate}T00:00:00Z`));
}
```

`apps/web/src/lib/activity.ts`:
```ts
import { Actor, type TaskActivity } from "@hindsight-os/shared";

/** Typed readers over `TaskActivity.data` (`Record<string, unknown>`); each returns null when the value is not what the kind promises. */
export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

export function asActor(value: unknown): Actor | null {
  const parsed = Actor.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** `{ before, after }` as the phase 3 service writes them for status, priority, assignee, parent, and project changes. */
export function activityChange(activity: TaskActivity): { before: unknown; after: unknown } {
  return { before: activity.data.before, after: activity.data.after };
}
```

`apps/web/src/lib/task-view.ts`:
```ts
export type TasksView = "list" | "board";

/** Spec §8: the list/board choice is remembered per viewer. Read after mount, like the sidebar's collapsed state. */
export const TASKS_VIEW_KEY = "hos-tasks-view";

export function readTasksView(): TasksView {
  try {
    return localStorage.getItem(TASKS_VIEW_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export function writeTasksView(view: TasksView): void {
  try {
    localStorage.setItem(TASKS_VIEW_KEY, view);
  } catch {}
}
```

- [x] **Step 5: Create the resource modules**

Every GET fetcher takes a trailing `signal?: AbortSignal` and every query passes `queryFn: ({ signal }) => …`, the convention of main's `companies.ts` and `agents.ts`, so an unmounted page aborts its in-flight request. `signal` is spread conditionally because `ApiRequestOptions.signal` is `?: AbortSignal` under `exactOptionalPropertyTypes`.

`apps/web/src/lib/api/tasks.ts`:
```ts
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Task,
  TaskComment,
  TaskDetail,
  TaskList,
  TaskRelation,
  TaskThread,
  type Actor,
  type TaskCommentCreate,
  type TaskCommentPatch,
  type TaskCreateInput,
  type TaskPatch,
  type TaskRelationCreate,
  type TaskStatus,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** Spec §6 task filters as the page holds them. */
export interface TaskFilters {
  status?: TaskStatus[] | undefined;
  assignee?: Actor | undefined;
  projectId?: string | undefined;
  goalId?: string | undefined;
  parentTaskId?: string | undefined;
  q?: string | undefined;
}

/** The query-string form of an actor the server's `ActorParam` reads: `agent:<id>` or `user:<id>`. */
export const actorParam = (actor: Actor): string => `${actor.kind}:${actor.id}`;

/** `status` is a repeated key, the assignee is `kind:id`, a blank `q` is dropped, the cursor goes last. URLSearchParams encodes `:` as `%3A`; the server decodes it. */
export function buildTaskListSearch(filters: TaskFilters, cursor?: string): string {
  const params = new URLSearchParams();
  for (const status of filters.status ?? []) params.append("status", status);
  if (filters.assignee) params.set("assignee", actorParam(filters.assignee));
  if (filters.projectId) params.set("projectId", filters.projectId);
  if (filters.goalId) params.set("goalId", filters.goalId);
  if (filters.parentTaskId) params.set("parentTaskId", filters.parentTaskId);
  const q = filters.q?.trim();
  if (q) params.set("q", q);
  if (cursor) params.set("cursor", cursor);
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function fetchTasks(companyId: string, filters: TaskFilters, cursor?: string, signal?: AbortSignal): Promise<TaskList> {
  return apiFetch(`/companies/${companyId}/tasks${buildTaskListSearch(filters, cursor)}`, { schema: TaskList, ...(signal ? { signal } : {}) });
}

export function fetchTask(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskDetail> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { schema: TaskDetail, ...(signal ? { signal } : {}) });
}

export function fetchTaskByIdentifier(companyId: string, identifier: string, signal?: AbortSignal): Promise<TaskDetail> {
  return apiFetch(`/companies/${companyId}/tasks/by-identifier/${encodeURIComponent(identifier)}`, { schema: TaskDetail, ...(signal ? { signal } : {}) });
}

export function createTask(companyId: string, input: TaskCreateInput): Promise<Task> {
  return apiFetch(`/companies/${companyId}/tasks`, { method: "POST", body: input, schema: Task });
}

export function patchTask(companyId: string, taskId: string, patch: TaskPatch): Promise<Task> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { method: "PATCH", body: patch, schema: Task });
}

export function deleteTask(companyId: string, taskId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}`, { method: "DELETE" });
}

export function fetchThread(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskThread> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/thread`, { schema: TaskThread, ...(signal ? { signal } : {}) });
}

export function createComment(companyId: string, taskId: string, input: TaskCommentCreate): Promise<TaskComment> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/comments`, { method: "POST", body: input, schema: TaskComment });
}

export function patchComment(companyId: string, commentId: string, patch: TaskCommentPatch): Promise<TaskComment> {
  return apiFetch(`/companies/${companyId}/comments/${commentId}`, { method: "PATCH", body: patch, schema: TaskComment });
}

export function deleteComment(companyId: string, commentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/comments/${commentId}`, { method: "DELETE" });
}

export function createRelation(companyId: string, taskId: string, input: TaskRelationCreate): Promise<TaskRelation> {
  return apiFetch(`/companies/${companyId}/tasks/${taskId}/relations`, { method: "POST", body: input, schema: TaskRelation });
}

export function deleteRelation(companyId: string, relationId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/relations/${relationId}`, { method: "DELETE" });
}

/** The task list as pages over the server's opaque cursor; `flattenTasks` joins them for rendering. */
export function useTasks(companyId: string, filters: TaskFilters = {}, options: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: queryKeys.tasks(companyId, filters),
    queryFn: ({ pageParam, signal }) => fetchTasks(companyId, filters, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options.enabled ?? true,
  });
}

export function flattenTasks(data: { pages: TaskList[] } | undefined): Task[] {
  return data?.pages.flatMap((page) => page.items) ?? [];
}

export function useTask(companyId: string, taskId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.task(companyId, taskId), queryFn: ({ signal }) => fetchTask(companyId, taskId, signal), enabled: options.enabled ?? true });
}

export function useTaskByIdentifier(companyId: string, identifier: string) {
  return useQuery({ queryKey: queryKeys.taskByIdentifier(companyId, identifier), queryFn: ({ signal }) => fetchTaskByIdentifier(companyId, identifier, signal) });
}

/** One detail query per id (relations carry ids only); results are in the same order as `taskIds`. */
export function useTasksByIds(companyId: string, taskIds: string[]) {
  return useQueries({
    queries: taskIds.map((taskId) => ({ queryKey: queryKeys.task(companyId, taskId), queryFn: ({ signal }: { signal: AbortSignal }) => fetchTask(companyId, taskId, signal) })),
  });
}

export function useThread(companyId: string, taskId: string) {
  return useQuery({ queryKey: queryKeys.thread(companyId, taskId), queryFn: ({ signal }) => fetchThread(companyId, taskId, signal) });
}

function invalidateCompany(queryClient: ReturnType<typeof useQueryClient>, companyId: string) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
}

export function useCreateTask(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskCreateInput) => createTask(companyId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

/** Merges the returned Task into both cached details so the page updates before the refetch lands. */
export function usePatchTask(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: TaskPatch) => patchTask(companyId, taskId, patch),
    onSuccess: (updated) => {
      const merge = (prev: TaskDetail | undefined) => (prev ? { ...prev, ...updated } : prev);
      queryClient.setQueryData<TaskDetail>(queryKeys.task(companyId, taskId), merge);
      queryClient.setQueryData<TaskDetail>(queryKeys.taskByIdentifier(companyId, updated.identifier), merge);
      void invalidateCompany(queryClient, companyId);
    },
    onError: (err) => toastError(err),
  });
}

export function useDeleteTask(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => deleteTask(companyId, taskId),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.task(companyId, taskId) });
      void invalidateCompany(queryClient, companyId);
    },
    onError: (err) => toastError(err),
  });
}

export function useCreateComment(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskCommentCreate) => createComment(companyId, taskId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function usePatchComment(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ commentId, patch }: { commentId: string; patch: TaskCommentPatch }) => patchComment(companyId, commentId, patch),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useDeleteComment(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (commentId: string) => deleteComment(companyId, commentId),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useCreateRelation(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: TaskRelationCreate) => createRelation(companyId, taskId, input),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}

export function useDeleteRelation(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (relationId: string) => deleteRelation(companyId, relationId),
    onSuccess: () => void invalidateCompany(queryClient, companyId),
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/projects.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Project, ProjectList, type ProjectCreateInput, type ProjectPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchProjects(companyId: string, signal?: AbortSignal): Promise<Project[]> {
  return (await apiFetch(`/companies/${companyId}/projects`, { schema: ProjectList, ...(signal ? { signal } : {}) })).items;
}

export function fetchProject(companyId: string, projectId: string, signal?: AbortSignal): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects/${projectId}`, { schema: Project, ...(signal ? { signal } : {}) });
}

export function createProject(companyId: string, input: ProjectCreateInput): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects`, { method: "POST", body: input, schema: Project });
}

export function patchProject(companyId: string, projectId: string, patch: ProjectPatch): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects/${projectId}`, { method: "PATCH", body: patch, schema: Project });
}

export function useProjects(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.projects(companyId), queryFn: ({ signal }) => fetchProjects(companyId, signal), enabled: options.enabled ?? true });
}

export function useProject(companyId: string, projectId: string) {
  return useQuery({ queryKey: queryKeys.project(companyId, projectId), queryFn: ({ signal }) => fetchProject(companyId, projectId, signal) });
}

export function useCreateProject(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: ProjectCreateInput) => createProject(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchProject(companyId: string, projectId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: ProjectPatch) => patchProject(companyId, projectId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.project(companyId, projectId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/goals.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Goal, GoalDetail, GoalList, GoalTree, type GoalCreateInput, type GoalPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchGoals(companyId: string, signal?: AbortSignal): Promise<Goal[]> {
  return (await apiFetch(`/companies/${companyId}/goals`, { schema: GoalList, ...(signal ? { signal } : {}) })).items;
}

export function fetchGoalTree(companyId: string, signal?: AbortSignal): Promise<GoalTree> {
  return apiFetch(`/companies/${companyId}/goals/tree`, { schema: GoalTree, ...(signal ? { signal } : {}) });
}

export function fetchGoal(companyId: string, goalId: string, signal?: AbortSignal): Promise<GoalDetail> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}`, { schema: GoalDetail, ...(signal ? { signal } : {}) });
}

export function fetchGoalBySlug(companyId: string, slug: string, signal?: AbortSignal): Promise<GoalDetail> {
  return apiFetch(`/companies/${companyId}/goals/by-slug/${encodeURIComponent(slug)}`, { schema: GoalDetail, ...(signal ? { signal } : {}) });
}

export function createGoal(companyId: string, input: GoalCreateInput): Promise<Goal> {
  return apiFetch(`/companies/${companyId}/goals`, { method: "POST", body: input, schema: Goal });
}

export function patchGoal(companyId: string, goalId: string, patch: GoalPatch): Promise<Goal> {
  return apiFetch(`/companies/${companyId}/goals/${goalId}`, { method: "PATCH", body: patch, schema: Goal });
}

export function useGoals(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.goals(companyId), queryFn: ({ signal }) => fetchGoals(companyId, signal), enabled: options.enabled ?? true });
}

export function useGoalTree(companyId: string) {
  return useQuery({ queryKey: queryKeys.goalTree(companyId), queryFn: ({ signal }) => fetchGoalTree(companyId, signal) });
}

export function useGoal(companyId: string, goalId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.goal(companyId, goalId), queryFn: ({ signal }) => fetchGoal(companyId, goalId, signal), enabled: options.enabled ?? true });
}

export function useGoalBySlug(companyId: string, slug: string) {
  return useQuery({ queryKey: queryKeys.goalBySlug(companyId, slug), queryFn: ({ signal }) => fetchGoalBySlug(companyId, slug, signal) });
}

export function useCreateGoal(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: GoalCreateInput) => createGoal(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** The goal page holds a GoalDetail (by slug); the patch returns a Goal, merged over it so the tasks grouping survives. */
export function usePatchGoal(companyId: string, goalId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: GoalPatch) => patchGoal(companyId, goalId, patch),
    onSuccess: (updated) => {
      const merge = (prev: GoalDetail | undefined) => (prev ? { ...prev, ...updated } : prev);
      queryClient.setQueryData<GoalDetail>(queryKeys.goal(companyId, goalId), merge);
      queryClient.setQueryData<GoalDetail>(queryKeys.goalBySlug(companyId, updated.slug), merge);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/documents.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Document as DocumentRow,
  DocumentDetail,
  DocumentList,
  DocumentRevision,
  DocumentRevisionList,
  type DocumentCreateInput,
  type DocumentOwnerQuery,
  type DocumentPatch,
  type DocumentRevise,
  type DocumentRevisionSummary,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchDocuments(companyId: string, owner: DocumentOwnerQuery, signal?: AbortSignal): Promise<DocumentRow[]> {
  const params = new URLSearchParams({ ownerKind: owner.ownerKind, ownerId: owner.ownerId });
  return (await apiFetch(`/companies/${companyId}/documents?${params.toString()}`, { schema: DocumentList, ...(signal ? { signal } : {}) })).items;
}

export function fetchDocument(companyId: string, documentId: string, signal?: AbortSignal): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { schema: DocumentDetail, ...(signal ? { signal } : {}) });
}

export function createDocument(companyId: string, input: DocumentCreateInput): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents`, { method: "POST", body: input, schema: DocumentDetail });
}

export function reviseDocument(companyId: string, documentId: string, input: DocumentRevise): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "PUT", body: input, schema: DocumentDetail });
}

export function renameDocument(companyId: string, documentId: string, patch: DocumentPatch): Promise<DocumentRow> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "PATCH", body: patch, schema: DocumentRow });
}

export function deleteDocument(companyId: string, documentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "DELETE" });
}

export async function fetchRevisions(companyId: string, documentId: string, signal?: AbortSignal): Promise<DocumentRevisionSummary[]> {
  return (await apiFetch(`/companies/${companyId}/documents/${documentId}/revisions`, { schema: DocumentRevisionList, ...(signal ? { signal } : {}) })).items;
}

export function fetchRevision(companyId: string, documentId: string, n: number, signal?: AbortSignal): Promise<DocumentRevision> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}/revisions/${n}`, { schema: DocumentRevision, ...(signal ? { signal } : {}) });
}

export function useDocuments(companyId: string, owner: DocumentOwnerQuery) {
  return useQuery({ queryKey: queryKeys.documents(companyId, owner.ownerKind, owner.ownerId), queryFn: ({ signal }) => fetchDocuments(companyId, owner, signal) });
}

export function useDocument(companyId: string, documentId: string | null) {
  return useQuery({
    queryKey: queryKeys.document(companyId, documentId ?? ""),
    queryFn: ({ signal }) => fetchDocument(companyId, documentId ?? "", signal),
    enabled: documentId !== null,
  });
}

export function useRevisions(companyId: string, documentId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.revisions(companyId, documentId), queryFn: ({ signal }) => fetchRevisions(companyId, documentId, signal), enabled: options.enabled ?? true });
}

export function useRevision(companyId: string, documentId: string, n: number | null) {
  return useQuery({
    queryKey: queryKeys.revision(companyId, documentId, n ?? 0),
    queryFn: ({ signal }) => fetchRevision(companyId, documentId, n ?? 0, signal),
    enabled: n !== null,
  });
}

export function useCreateDocument(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: DocumentCreateInput) => createDocument(companyId, input),
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.document(companyId, created.id), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useReviseDocument(companyId: string, documentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: DocumentRevise) => reviseDocument(companyId, documentId, input),
    onSuccess: (revised) => {
      queryClient.setQueryData(queryKeys.document(companyId, documentId), revised);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useRenameDocument(companyId: string, documentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: DocumentPatch) => renameDocument(companyId, documentId, patch),
    onSuccess: (renamed) => {
      queryClient.setQueryData<DocumentDetail>(queryKeys.document(companyId, documentId), (prev) => (prev ? { ...prev, ...renamed } : prev));
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useDeleteDocument(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (documentId: string) => deleteDocument(companyId, documentId),
    onSuccess: (_void, documentId) => {
      queryClient.removeQueries({ queryKey: queryKeys.document(companyId, documentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}
```

`apps/web/src/lib/api/inbox.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { Inbox } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchInbox(companyId: string, signal?: AbortSignal): Promise<Inbox> {
  return apiFetch(`/companies/${companyId}/inbox`, { schema: Inbox, ...(signal ? { signal } : {}) });
}

/** Spec §6: the current user's open tasks plus every task in review, each with a reason. Also feeds the sidebar count. */
export function useInbox(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.inbox(companyId), queryFn: ({ signal }) => fetchInbox(companyId, signal), enabled: options.enabled ?? true });
}
```

`apps/web/src/lib/api/overview.ts`:
```ts
import { useQuery } from "@tanstack/react-query";
import { Overview } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchOverview(companyId: string, signal?: AbortSignal): Promise<Overview> {
  return apiFetch(`/companies/${companyId}/overview`, { schema: Overview, ...(signal ? { signal } : {}) });
}

export function useOverview(companyId: string) {
  return useQuery({ queryKey: queryKeys.overview(companyId), queryFn: ({ signal }) => fetchOverview(companyId, signal) });
}

/** Tasks that are neither done nor cancelled. */
export function openTaskCount(tasksByStatus: Overview["tasksByStatus"]): number {
  return tasksByStatus.triage + tasksByStatus.backlog + tasksByStatus.todo + tasksByStatus.in_progress + tasksByStatus.in_review;
}
```

- [x] **Step 6: Create the Markdown renderer**

`apps/web/src/components/markdown.tsx`:
```tsx
"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@hindsight-os/ui";

/**
 * Markdown as React elements (never HTML): raw HTML in the source is skipped, and react-markdown's
 * default urlTransform rejects unsafe link protocols, so there is nothing to sanitize. Styled with
 * DESIGN.md's scale and tokens only; headings step down from the card heading size.
 */
export function Markdown({ children, className }: { children: string; className?: string | undefined }) {
  return (
    <div className={cn("flex flex-col gap-3 text-[13px] leading-[19px] text-foreground", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          h1: ({ node: _node, ...props }) => <h1 className="mt-2 text-[16px] font-semibold tracking-tight" {...props} />,
          h2: ({ node: _node, ...props }) => <h2 className="mt-2 text-[13px] font-semibold" {...props} />,
          h3: ({ node: _node, ...props }) => <h3 className="mt-1 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground" {...props} />,
          h4: ({ node: _node, ...props }) => <h4 className="text-[13px] font-semibold" {...props} />,
          p: ({ node: _node, ...props }) => <p {...props} />,
          ul: ({ node: _node, ...props }) => <ul className="flex list-disc flex-col gap-1 pl-5" {...props} />,
          ol: ({ node: _node, ...props }) => <ol className="flex list-decimal flex-col gap-1 pl-5" {...props} />,
          strong: ({ node: _node, ...props }) => <strong className="font-semibold" {...props} />,
          a: ({ node: _node, ...props }) => <a className="font-medium text-primary underline-offset-4 hover:underline" target="_blank" rel="noreferrer noopener" {...props} />,
          code: ({ node: _node, className: codeClassName, ...props }) => (
            <code className={cn("rounded-[6px] bg-muted px-1 py-0.5 font-mono text-[12px]", codeClassName)} {...props} />
          ),
          pre: ({ node: _node, ...props }) => <pre className="overflow-x-auto rounded-[10px] border border-border bg-muted p-3 font-mono text-[12px] leading-[17px] [&>code]:bg-transparent [&>code]:p-0" {...props} />,
          blockquote: ({ node: _node, ...props }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground" {...props} />,
          hr: ({ node: _node, ...props }) => <hr className="border-border" {...props} />,
          table: ({ node: _node, ...props }) => (
            <div className="overflow-x-auto rounded-[10px] border border-border">
              <table className="w-full border-separate border-spacing-0 text-[12px]" {...props} />
            </div>
          ),
          th: ({ node: _node, ...props }) => <th className="border-b border-border bg-muted/40 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" {...props} />,
          td: ({ node: _node, ...props }) => <td className="border-b border-border/40 px-3 py-1.5 align-top" {...props} />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
```
`node` is destructured away so react-markdown's hast node is not spread onto DOM elements; the `_` prefix satisfies the unused-variable lint rule.

- [x] **Step 7: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/web test src/lib/api && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: 15 tests pass in `src/lib/api` (client 9, tasks 4, documents 2); typecheck exits 0; lint exits 0; token lint ok. Whole-suite total afterwards: **web 72** (main's 66 + 6).

- [x] **Step 8: Commit**

```bash
git add apps/web pnpm-lock.yaml
git commit -m "feat(web): add work-model client modules, infinite task query, fixtures, and the markdown renderer"
```

---

### Task 2: Message catalog, status badges, actor labels, activity lines, the inbox page with the sidebar count, and the live overview

**Files:**
- Modify: `apps/web/src/messages/en.json`, `apps/web/src/components/app-shell.tsx`, `apps/web/src/components/overview/overview-page.tsx`, `apps/web/src/app/[locale]/c/[slug]/inbox/page.tsx`
- Create: `apps/web/src/components/task-status-badge.tsx`, `project-status-badge.tsx`, `goal-status-badge.tsx`, `actor-chip.tsx`, `activity-line.tsx`, `sidebar-with-inbox.tsx`, `inbox/inbox-page.tsx`
- Test: `apps/web/src/components/inbox/inbox-page.test.tsx`, `apps/web/src/components/sidebar-with-inbox.test.tsx`, `apps/web/src/components/overview/overview-page.test.tsx` (replace)

- [x] **Step 1: Write every phase 5 string into `apps/web/src/messages/en.json`**

Written once here; Tasks 3–8 reference these namespaces and add nothing. Edits to existing namespaces: `overview` is replaced (the `comingNext` key goes away), `palette` gains `tasks` and `searchHint`, `agents.page` gains `tasksEmpty`, `tasksEmptyHint`, and `documents` (`tasksSoon`/`tasksSoonHint` stay until Task 8 replaces the tab that uses them), `settings` gains `documents`. The `placeholder` namespace stays until Task 9 deletes it. Replace the `overview` object with the one below and add the `inbox`, `tasks`, `task`, `projects`, `goals`, and `documents` objects after it (shown as they sit mid-file; the last object's trailing comma depends on its position):

```json
  "overview": {
    "title": "Overview",
    "subtitle": "What the company is doing right now.",
    "activeAgents": "Active agents",
    "openTasks": "Open tasks",
    "awaitingYou": "Awaiting you",
    "activity": "Recent activity",
    "noActivity": "No activity yet",
    "noActivityHint": "Create a task and the feed starts here: status changes, assignments, and comments.",
    "goToTasks": "Go to tasks"
  },
  "inbox": {
    "title": "Inbox",
    "subtitle": "Tasks assigned to you and tasks waiting for review.",
    "empty": "Nothing needs you",
    "emptyHint": "Tasks assigned to you and tasks in review land here. Create a task or assign one to yourself to start.",
    "goToTasks": "Go to tasks",
    "reason": { "awaiting_review": "Awaiting review", "assigned_to_you": "Assigned to you" }
  },
  "tasks": {
    "title": "Tasks",
    "subtitle": "Every task in the company, newest first.",
    "create": "Create task",
    "empty": "No tasks yet",
    "emptyHint": "Create the first task. Tasks are the stages of a goal and carry the thread and the documents.",
    "noMatch": "No tasks match",
    "noMatchHint": "Clear a filter or search for something else.",
    "clearFilters": "Clear filters",
    "loadMore": "Load more",
    "loadingMore": "Loading…",
    "viewList": "List view",
    "viewBoard": "Board view",
    "search": "Search tasks",
    "searchPlaceholder": "Search by title or identifier",
    "filterStatus": "Status",
    "filterAssignee": "Assignee",
    "filterProject": "Project",
    "filterGoal": "Goal",
    "anyAssignee": "Any assignee",
    "anyProject": "Any project",
    "anyGoal": "Any goal",
    "noProject": "No project",
    "noGoal": "No goal",
    "unassigned": "Unassigned",
    "noPriority": "No priority",
    "noDueDate": "No due date",
    "people": "People",
    "agents": "Agents",
    "someone": "Someone",
    "unknownAgent": "Unknown agent",
    "columns": { "identifier": "ID", "title": "Title", "status": "Status", "priority": "Priority", "assignee": "Assignee", "dueDate": "Due" },
    "status": { "triage": "Triage", "backlog": "Backlog", "todo": "Todo", "in_progress": "In progress", "in_review": "In review", "done": "Done", "cancelled": "Cancelled" },
    "priority": { "none": "None", "urgent": "Urgent", "high": "High", "medium": "Medium", "low": "Low" },
    "relation": { "blocks": "Blocks", "blocked_by": "Blocked by", "relates_to": "Relates to", "duplicates": "Duplicates" },
    "activity": {
      "created": "created this task",
      "status_changed": "changed the status",
      "priority_changed": "changed the priority",
      "assigned": "changed the assignee",
      "parent_changed": "changed the parent task",
      "project_changed": "changed the project",
      "relation_added": "added a relation",
      "relation_removed": "removed a relation",
      "commented": "commented",
      "unassigned": "Unassigned",
      "none": "None"
    },
    "newDialog": {
      "heading": "Create task",
      "description": "Give the task a title. Everything else can change later.",
      "title": "Title",
      "descriptionField": "Description",
      "descriptionHint": "Markdown.",
      "project": "Project",
      "goal": "Goal",
      "priority": "Priority",
      "assignee": "Assignee",
      "parent": "Parent task",
      "dueDate": "Due date",
      "submit": "Create task",
      "submitting": "Creating…",
      "cancel": "Cancel",
      "created": "{identifier} created"
    },
    "picker": {
      "placeholder": "Identifier, e.g. ACME-3",
      "set": "Set",
      "clear": "Clear",
      "add": "Add"
    }
  },
  "task": {
    "editTitle": "Edit title",
    "saveTitle": "Save title",
    "cancel": "Cancel",
    "titleSaved": "Title saved",
    "description": "Description",
    "descriptionEmpty": "No description yet. Add what done looks like.",
    "edit": "Edit",
    "save": "Save",
    "saving": "Saving…",
    "descriptionSaved": "Description saved",
    "tabThread": "Thread",
    "tabDocuments": "Documents",
    "threadEmpty": "No comments yet",
    "threadEmptyHint": "Start the conversation. Activity on the task appears here too.",
    "composerLabel": "Comment",
    "composerPlaceholder": "Write a comment in markdown…",
    "comment": "Comment",
    "commenting": "Posting…",
    "editComment": "Edit comment",
    "deleteComment": "Delete comment",
    "deleteCommentHeading": "Delete this comment?",
    "deleteCommentDescription": "The comment is removed from the thread. This cannot be undone.",
    "confirmDeleteComment": "Delete comment",
    "saveComment": "Save comment",
    "edited": "edited",
    "properties": "Properties",
    "status": "Status",
    "priority": "Priority",
    "assignee": "Assignee",
    "project": "Project",
    "goal": "Goal",
    "parent": "Parent",
    "noParent": "No parent",
    "dueDate": "Due date",
    "updated": "Task updated",
    "relations": "Relations",
    "noRelations": "No relations",
    "relationKind": "Relation",
    "addRelation": "Add relation",
    "removeRelation": "Remove relation",
    "relationAdded": "Relation added",
    "relationRemoved": "Relation removed",
    "subtasks": "Subtasks",
    "noSubtasks": "No subtasks",
    "delete": "Delete task",
    "deleteHeading": "Delete {identifier}?",
    "deleteDescription": "Comments, activity, relations, and documents on this task are removed. This cannot be undone.",
    "confirmDelete": "Delete task",
    "deleted": "{identifier} deleted",
    "notFound": "Task not found",
    "notFoundHint": "There is no task {identifier} in this company.",
    "backToTasks": "Back to tasks"
  },
  "projects": {
    "title": "Projects",
    "subtitle": "Groups of tasks with their own identifier prefix.",
    "create": "Create project",
    "empty": "No projects yet",
    "emptyHint": "Create a project to give its tasks a key like OPS-1.",
    "columns": { "key": "Key", "name": "Name", "status": "Status", "goal": "Goal", "lead": "Lead", "targetDate": "Target" },
    "status": { "planned": "Planned", "active": "Active", "completed": "Completed", "cancelled": "Cancelled" },
    "noLead": "No lead",
    "noGoal": "No goal",
    "newDialog": {
      "heading": "Create project",
      "description": "The key prefixes every task identifier in the project and cannot change later.",
      "name": "Name",
      "key": "Key",
      "keyHint": "2 to 6 uppercase letters, different from the company key {companyKey}.",
      "keyInvalid": "Use 2 to 6 uppercase letters.",
      "keyEqualsCompany": "The company already uses {companyKey}.",
      "summary": "Summary",
      "goal": "Goal",
      "lead": "Lead",
      "submit": "Create project",
      "submitting": "Creating…",
      "cancel": "Cancel",
      "created": "{name} created"
    },
    "page": {
      "tasks": "Tasks",
      "createTask": "Create task",
      "noTasks": "No tasks in this project",
      "noTasksHint": "Create the first task; it gets the identifier {key}-{n}.",
      "summary": "Summary",
      "summaryEmpty": "No summary yet. Describe what the project delivers.",
      "summarySaved": "Summary saved",
      "properties": "Properties",
      "status": "Status",
      "goal": "Goal",
      "lead": "Lead",
      "startDate": "Start",
      "targetDate": "Target",
      "updated": "Project updated",
      "notFound": "Project not found",
      "notFoundHint": "There is no project with this id in the company.",
      "backToProjects": "Back to projects"
    }
  },
  "goals": {
    "title": "Goals",
    "subtitle": "Deliverables, with the tasks that produce them as stages.",
    "create": "Create goal",
    "empty": "No goals yet",
    "emptyHint": "Create a goal for one deliverable, such as one video, then add its stage tasks.",
    "status": { "active": "Active", "achieved": "Achieved", "abandoned": "Abandoned" },
    "target": "Target {date}",
    "newDialog": {
      "heading": "Create goal",
      "description": "A goal is one deliverable. Its slug names its documents and memory tag and cannot change later.",
      "title": "Title",
      "slug": "Slug",
      "slugInvalid": "Use lowercase letters, digits, and single hyphens.",
      "descriptionField": "Description",
      "parent": "Parent goal",
      "noParent": "No parent",
      "owner": "Owner",
      "targetDate": "Target date",
      "submit": "Create goal",
      "submitting": "Creating…",
      "cancel": "Cancel",
      "created": "{title} created"
    },
    "page": {
      "stages": "Stage tasks",
      "createTask": "Create task",
      "noTasks": "No stage tasks yet",
      "noTasksHint": "Create the tasks that produce this deliverable; they appear here grouped by status.",
      "documents": "Documents",
      "projects": "Projects",
      "noProjects": "No projects point at this goal.",
      "description": "Description",
      "descriptionEmpty": "No description yet. Say what done looks like.",
      "descriptionSaved": "Description saved",
      "properties": "Properties",
      "status": "Status",
      "owner": "Owner",
      "noOwner": "No owner",
      "parent": "Parent goal",
      "noParent": "No parent",
      "targetDate": "Target date",
      "achieve": "Mark achieved",
      "abandon": "Abandon goal",
      "reactivate": "Reactivate",
      "abandonHeading": "Abandon {title}?",
      "abandonDescription": "The goal and its tasks stay, marked abandoned. You can reactivate it later.",
      "confirmAbandon": "Abandon goal",
      "cancel": "Cancel",
      "statusChanged": "Goal marked {status}",
      "updated": "Goal updated",
      "notFound": "Goal not found",
      "notFoundHint": "There is no goal {slug} in this company.",
      "backToGoals": "Back to goals"
    }
  },
  "documents": {
    "title": "Documents",
    "new": "New document",
    "empty": "No documents yet",
    "emptyHint": "Create the first document: direction, a fact sheet, a script. Every save is a revision with its author.",
    "select": "Select a document to read it.",
    "list": "Documents",
    "revisionLabel": "Revision {n}",
    "by": "by {author}",
    "current": "Current",
    "edit": "Edit",
    "cancel": "Cancel",
    "body": "Body",
    "summary": "Revision summary",
    "summaryPlaceholder": "What changed (optional)",
    "saveRevision": "Save revision",
    "saving": "Saving…",
    "revised": "Revision {n} saved",
    "history": "History",
    "hideHistory": "Hide history",
    "backToCurrent": "Back to current",
    "viewing": "Viewing revision {n}",
    "rename": "Rename",
    "renameLabel": "Title",
    "saveTitle": "Save title",
    "renamed": "Document renamed",
    "delete": "Delete document",
    "deleteHeading": "Delete {title}?",
    "deleteDescription": "Every revision is removed. This cannot be undone.",
    "confirmDelete": "Delete document",
    "deleted": "{title} deleted",
    "noSummary": "No summary",
    "newDialog": {
      "heading": "New document",
      "description": "Markdown with revision history. The key is derived from the title and cannot change later.",
      "title": "Title",
      "key": "Key",
      "keyInvalid": "Use lowercase letters, digits, and single hyphens.",
      "body": "Body",
      "submit": "Create document",
      "submitting": "Creating…",
      "cancel": "Cancel",
      "created": "{title} created"
    }
  },
```

In the existing `palette` object add:
```json
    "tasks": "Tasks",
    "searchHint": "Type two or more characters to search tasks"
```
In `agents.page` add (keep `tasksSoon` and `tasksSoonHint`; `agent-page.tsx` reads them until Task 8):
```json
      "tasksEmpty": "No tasks assigned",
      "tasksEmptyHint": "Assign a task to {name} from the task page or the Create task dialog.",
      "documents": "Documents"
```
In `settings` add:
```json
    "documents": { "heading": "Documents" }
```
Also change `palette.description` to `"Jump to a page, an agent, a task, or a company"`.

Run: `node -e 'const m=require("./apps/web/src/messages/en.json"); console.log(Object.keys(m).join(","))'`
Expected: the list ends with `…,placeholder,inbox,tasks,task,projects,goals,documents` (order may differ; every name present) and no `SyntaxError`.

- [x] **Step 2: Write the failing tests**

`apps/web/src/components/inbox/inbox-page.test.tsx`:
```tsx
import { screen, within } from "@testing-library/react";
import { api, cmo, company, ids, inbox, me, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = inbox().items): MockRoute[] => [
  { path: `${base}/inbox`, body: { items } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("InboxPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<InboxPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
  });

  it("says nothing needs you and points at tasks when empty", async () => {
    mockFetch(routes([]));
    renderWithProviders(<InboxPage />, { company: company() });
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });

  it("groups items by reason, review first, with a reason chip on every row", async () => {
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(["Awaiting review", "Assigned to you"]);

    const review = screen.getByRole("region", { name: "Awaiting review" });
    expect(within(review).getByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(within(review).getByText("Record voiceover")).toBeInTheDocument();
    expect(within(review).getByText("In review")).toBeInTheDocument();
    expect(within(review).getByText("Urgent")).toBeInTheDocument();
    expect(within(review).getAllByText("Awaiting review")).toHaveLength(2); // heading + chip

    const mine = screen.getByRole("region", { name: "Assigned to you" });
    expect(within(mine).getByRole("link", { name: "ACME-1" })).toBeInTheDocument();
    expect(await within(mine).findByText("Local Operator")).toBeInTheDocument();
  });
});
```

`apps/web/src/components/sidebar-with-inbox.test.tsx`:
```tsx
import { screen, within } from "@testing-library/react";
import { api, company, ids, inbox } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarWithInbox } from "./sidebar-with-inbox";

describe("SidebarWithInbox", () => {
  it("shows the inbox size next to the Inbox link", async () => {
    mockFetch([
      { path: api("/companies/by-slug/acme"), body: company() },
      { path: api(`/companies/${ids.company}/inbox`), body: inbox() },
    ]);
    renderWithProviders(<SidebarWithInbox slug="acme" />);
    const link = await screen.findByRole("link", { name: /Inbox/ });
    expect(await within(link).findByText("2")).toBeInTheDocument();
  });
});
```

Replace `apps/web/src/components/overview/overview-page.test.tsx`:
```tsx
import { screen, within } from "@testing-library/react";
import { api, cmo, company, ids, me, overview, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OverviewPage } from "./overview-page";

const base = api(`/companies/${ids.company}`);
const routes = (data = overview()): MockRoute[] => [
  { path: `${base}/overview`, body: data },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("OverviewPage", () => {
  it("shows tile skeletons while loading", () => {
    pendingFetch();
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(screen.getAllByTestId("card-skeleton").length).toBeGreaterThanOrEqual(3);
  });

  it("renders live counts and the activity feed with before and after values", async () => {
    mockFetch(routes());
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("Active agents")).toBeInTheDocument();
    expect(screen.getByTitle("2")).toHaveTextContent("2"); // active agents
    expect(screen.getByTitle("5")).toHaveTextContent("5"); // open tasks: triage 1 + todo 2 + in_progress 1 + in_review 1
    expect(screen.getByTitle("4")).toHaveTextContent("4"); // awaiting you

    const feed = screen.getByRole("list", { name: "Recent activity" });
    const rows = within(feed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(await within(rows[0] as HTMLElement).findByText("Local Operator")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText("commented")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("changed the status")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Triage")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Todo")).toBeInTheDocument();
  });

  it("explains how the feed starts when there is no activity", async () => {
    mockFetch(routes(overview({ recentActivity: [] })));
    renderWithProviders(<OverviewPage />, { company: company() });
    expect(await screen.findByText("No activity yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/inbox src/components/sidebar-with-inbox src/components/overview`
Expected: FAIL (`./inbox-page` and `./sidebar-with-inbox` do not exist; the overview still renders placeholder tiles and the agents-only count).

- [x] **Step 3: Create the badges, the actor label hook, and the activity line**

`apps/web/src/components/task-status-badge.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { TaskPriority, TaskStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

/** Spec §5 statuses on the Badge tone system; in_progress carries the live dot. */
const STATUS_VARIANT: Record<TaskStatus, BadgeProps["variant"]> = {
  triage: "neutral",
  backlog: "outline",
  todo: "info",
  in_progress: "default",
  in_review: "warning",
  done: "success",
  cancelled: "outline",
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const t = useTranslations("tasks.status");
  return (
    <Badge variant={STATUS_VARIANT[status]} dot={status === "in_progress"}>
      {t(status)}
    </Badge>
  );
}

/** Index = the numeric priority (spec §5: 0 none, 1 urgent, 2 high, 3 medium, 4 low). */
export const PRIORITY_KEYS = ["none", "urgent", "high", "medium", "low"] as const;
export type PriorityKey = (typeof PRIORITY_KEYS)[number];

const PRIORITY_VARIANT: Record<PriorityKey, BadgeProps["variant"]> = { none: "outline", urgent: "destructive", high: "warning", medium: "info", low: "neutral" };

export function priorityKey(priority: number): PriorityKey {
  return PRIORITY_KEYS[priority] ?? "none";
}

/** Renders nothing for priority 0; callers show a dash or "No priority" where a blank would read as missing data. */
export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const t = useTranslations("tasks.priority");
  const key = priorityKey(priority);
  if (key === "none") return null;
  return <Badge variant={PRIORITY_VARIANT[key]}>{t(key)}</Badge>;
}
```

`apps/web/src/components/project-status-badge.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { ProjectStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<ProjectStatus, BadgeProps["variant"]> = { planned: "neutral", active: "default", completed: "success", cancelled: "outline" };

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const t = useTranslations("projects.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
```

`apps/web/src/components/goal-status-badge.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { GoalStatus } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";

const VARIANT: Record<GoalStatus, BadgeProps["variant"]> = { active: "default", achieved: "success", abandoned: "outline" };

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const t = useTranslations("goals.status");
  return (
    <Badge variant={VARIANT[status]} dot={status === "active"}>
      {t(status)}
    </Badge>
  );
}
```

`apps/web/src/components/actor-chip.tsx`:
```tsx
"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import type { Actor } from "@hindsight-os/shared";
import { Avatar } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";

/** Names for the spec §5 actor pattern: agents from the cached company list, the person from /me (local mode has one). */
export function useActorLabel(companyId: string) {
  const t = useTranslations("tasks");
  const agents = useAgents(companyId);
  const me = useMe();
  return useCallback(
    (actor: Actor | null): string | null => {
      if (!actor) return null;
      if (actor.kind === "agent") return agents.data?.find((candidate) => candidate.id === actor.id)?.name ?? t("unknownAgent");
      return me.data?.user.id === actor.id ? me.data.user.displayName : t("someone");
    },
    [agents.data, me.data, t],
  );
}

export function ActorChip({ actor, companyId, size = "xs" }: { actor: Actor | null; companyId: string; size?: "xs" | "sm" | undefined }) {
  const t = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const name = label(actor);
  if (!name) return <span className="text-[13px] text-muted-foreground">{t("unassigned")}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px]">
      <Avatar name={name} size={size} />
      <span className="truncate">{name}</span>
    </span>
  );
}
```

`apps/web/src/components/activity-line.tsx`:
```tsx
"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { TaskStatus, type TaskActivity } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { activityChange, asActor, asNumber, asString } from "@/lib/activity";
import { useProjects } from "@/lib/api/projects";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { priorityKey, TaskStatusBadge } from "@/components/task-status-badge";

function Transition({ before, after }: { before: React.ReactNode; after: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {before}
      <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
      {after}
    </span>
  );
}

/**
 * One activity row, "<actor> <verb> <before → after>", per spec §5 kind. Shared by the task thread
 * and the overview feed. Project ids resolve to keys through the cached project list; parent task
 * ids are not resolved (one request per row would not be worth it for a feed line).
 */
export function ActivityLine({ activity, companyId }: { activity: TaskActivity; companyId: string }) {
  const t = useTranslations("tasks.activity");
  const tt = useTranslations("tasks");
  const tp = useTranslations("tasks.priority");
  const tr = useTranslations("tasks.relation");
  const label = useActorLabel(companyId);
  const projects = useProjects(companyId);
  const actor = label(activity.actor) ?? tt("someone");
  const change = activityChange(activity);

  let detail: React.ReactNode = null;
  switch (activity.kind) {
    case "status_changed": {
      const before = TaskStatus.safeParse(change.before);
      const after = TaskStatus.safeParse(change.after);
      detail = <Transition before={before.success ? <TaskStatusBadge status={before.data} /> : null} after={after.success ? <TaskStatusBadge status={after.data} /> : null} />;
      break;
    }
    case "priority_changed":
      detail = <Transition before={<span>{tp(priorityKey(asNumber(change.before) ?? 0))}</span>} after={<span>{tp(priorityKey(asNumber(change.after) ?? 0))}</span>} />;
      break;
    case "assigned":
      detail = <Transition before={<span>{label(asActor(change.before)) ?? t("unassigned")}</span>} after={<span>{label(asActor(change.after)) ?? t("unassigned")}</span>} />;
      break;
    case "project_changed": {
      const name = (value: unknown) => {
        const id = asString(value);
        return id ? (projects.data?.find((project) => project.id === id)?.key ?? id) : t("none");
      };
      detail = <Transition before={<span className="font-mono">{name(change.before)}</span>} after={<span className="font-mono">{name(change.after)}</span>} />;
      break;
    }
    case "relation_added":
    case "relation_removed": {
      const kind = asString(activity.data.kind);
      detail = kind ? <Badge variant="outline">{tr(kind)}</Badge> : null;
      break;
    }
    case "created": {
      const identifier = asString(activity.data.identifier);
      detail = identifier ? <span className="font-mono">{identifier}</span> : null;
      break;
    }
    default:
      detail = null;
  }

  return (
    <div data-activity-kind={activity.kind} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
      <span className="font-medium text-foreground">{actor}</span>
      <span>{t(activity.kind)}</span>
      {detail}
      <time dateTime={activity.createdAt} className="ml-auto tabular-nums">
        {formatDateTime(activity.createdAt)}
      </time>
    </div>
  );
}
```

- [x] **Step 4: Feed the sidebar count**

`apps/web/src/components/sidebar-with-inbox.tsx`:
```tsx
"use client";

import { useCompanyBySlug } from "@/lib/api/companies";
import { useInbox } from "@/lib/api/inbox";
import { AppSidebar } from "@/components/app-sidebar";

/** Spec §8 "Inbox (with count)". The company comes from the provider's cached by-slug query; the count is the inbox length and refreshes with every task mutation. */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  const inbox = useInbox(companyId, { enabled: companyId !== "" });
  return <AppSidebar slug={slug} inboxCount={inbox.data?.items.length} />;
}
```

In `apps/web/src/components/app-shell.tsx` replace the `AppSidebar` import with `import { SidebarWithInbox } from "@/components/sidebar-with-inbox";` and the sidebar line with `{slug ? <SidebarWithInbox slug={slug} /> : null}`.

- [x] **Step 5: Create the inbox page and its route**

`apps/web/src/components/inbox/inbox-page.tsx`:
```tsx
"use client";

import { Inbox as InboxIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { InboxItem, InboxReason } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useInbox } from "@/lib/api/inbox";
import { ActorChip } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";

/** Spec §6 order: review first. Each group is a region named by its reason. */
const REASONS: readonly InboxReason[] = ["awaiting_review", "assigned_to_you"];

export function InboxPage() {
  const company = useCompany();
  const t = useTranslations("inbox");
  const inbox = useInbox(company.id);

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {inbox.isPending ? (
        <TableSkeleton rows={3} />
      ) : inbox.error ? (
        <ErrorState error={inbox.error} onRetry={() => void inbox.refetch()} />
      ) : inbox.data.items.length === 0 ? (
        <EmptyState
          icon={InboxIcon}
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/tasks`}>{t("goToTasks")}</Link>
            </Button>
          }
        />
      ) : (
        REASONS.map((reason) => <ReasonGroup key={reason} reason={reason} items={inbox.data.items.filter((item) => item.reason === reason)} slug={company.slug} companyId={company.id} />)
      )}
    </PageContainer>
  );
}

function ReasonGroup({ reason, items, slug, companyId }: { reason: InboxReason; items: InboxItem[]; slug: string; companyId: string }) {
  const t = useTranslations("inbox");
  if (items.length === 0) return null;
  const headingId = `inbox-${reason}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 id={headingId} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t(`reason.${reason}`)}
        </h2>
        <span className="text-[11px] tabular-nums text-muted-foreground">{items.length}</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
        {items.map(({ task }) => (
          <li key={task.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
            <Badge variant={reason === "awaiting_review" ? "warning" : "info"}>{t(`reason.${reason}`)}</Badge>
            <Link href={`/c/${slug}/tasks/${task.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
              {task.identifier}
            </Link>
            <Link href={`/c/${slug}/tasks/${task.identifier}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground hover:underline">
              {task.title}
            </Link>
            <PriorityBadge priority={task.priority} />
            <TaskStatusBadge status={task.status} />
            <ActorChip actor={task.assignee} companyId={companyId} />
          </li>
        ))}
      </ul>
    </section>
  );
}
```

Replace `apps/web/src/app/[locale]/c/[slug]/inbox/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { InboxPage } from "@/components/inbox/inbox-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "inbox");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <InboxPage />;
}
```

- [x] **Step 6: Replace the overview page**

`apps/web/src/components/overview/overview-page.tsx`:
```tsx
"use client";

import { Activity, Bot, Inbox, ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { openTaskCount, useOverview } from "@/lib/api/overview";
import { ActivityLine } from "@/components/activity-line";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

/** Spec §8 overview over GET .../overview: three live tiles and the 20 most recent activity rows. */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const overview = useOverview(company.id);

  if (overview.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <div className="grid gap-4 md:grid-cols-3">
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
        </div>
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (overview.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      </PageContainer>
    );
  }
  const data = overview.data;
  const tasksHref = `/c/${company.slug}/tasks`;

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile label={t("activeAgents")} value={data.agentsByStatus.active} icon={<Bot />} />
        <StatTile label={t("openTasks")} value={openTaskCount(data.tasksByStatus)} icon={<ListChecks />} iconBadgeClassName="bg-info/10 text-info" />
        <StatTile label={t("awaitingYou")} value={data.awaitingYou} icon={<Inbox />} iconBadgeClassName="bg-warning/10 text-warning" />
      </div>
      <section className="flex flex-col gap-3">
        <h2 id="overview-activity" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("activity")}
        </h2>
        {data.recentActivity.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={t("noActivity")}
            description={t("noActivityHint")}
            action={
              <Button variant="outline" asChild>
                <Link href={tasksHref}>{t("goToTasks")}</Link>
              </Button>
            }
          />
        ) : (
          <ul aria-labelledby="overview-activity" className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
            {data.recentActivity.map(({ activity, task }) => (
              <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                <Link href={`${tasksHref}/${task.identifier}`} className="shrink-0 font-mono text-[12px] text-muted-foreground hover:underline">
                  {task.identifier}
                </Link>
                <div className="min-w-0 flex-1">
                  <ActivityLine activity={activity} companyId={company.id} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageContainer>
  );
}
```
`placeholder-tile.tsx` is no longer imported; Task 9 deletes the file.

- [x] **Step 7: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 78** tests pass (previous 72, overview 1 replaced by 3, plus inbox 3 and sidebar 1); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 8: Visual check**

With `pnpm dev` running and a company with two agents (from the phase 4 walkthrough): open `/c/acme/overview`: three tiles with real numbers (0 open tasks for now), the "No activity yet" state with a Go to tasks button. Open `/c/acme/inbox`: "Nothing needs you". The sidebar's Inbox item shows no count yet (0 items renders "0"; confirm it reads `0` next to Inbox). Check dark mode.

- [x] **Step 9: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the inbox page with the sidebar count and the live overview"
```

---

### Task 3: Tasks page: list and board views, filters, and the Create task dialog

**Files:**
- Create: `apps/web/src/components/actor-select.tsx`, `task-table.tsx`, `task-list-view.tsx`, `tasks/task-filters.tsx`, `tasks/task-board.tsx`, `tasks/task-picker.tsx`, `tasks/new-task-dialog.tsx`, `tasks/tasks-page.tsx`
- Modify: `apps/web/src/app/[locale]/c/[slug]/tasks/page.tsx`
- Test: `apps/web/src/components/tasks/tasks-page.test.tsx`

- [x] **Step 1: Write the failing test `apps/web/src/components/tasks/tasks-page.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, ids, me, project, secondTask, task, thirdTask, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { TasksPage } from "./tasks-page";

const base = api(`/companies/${ids.company}`);
const tasksPath = `${base}/tasks`;
const routes = (items = [task(), secondTask(), thirdTask()]): MockRoute[] => [
  { path: /\/api\/v1\/companies\/[^/]+\/tasks(\?.*)?$/, body: { items, nextCursor: null } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: api("/me"), body: me() },
];

describe("TasksPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<TasksPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create task" })).toBeInTheDocument();
  });

  it("says what to do first when there are no tasks", async () => {
    mockFetch(routes([]));
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByText("No tasks yet")).toBeInTheDocument();
  });

  it("lists identifier, title, status, priority, assignee, and due date", async () => {
    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "ACME-1" })).closest("tr") as HTMLTableRowElement;
    const cells = within(row);
    expect(cells.getByRole("link", { name: "Write the script" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(cells.getByText("Todo")).toBeInTheDocument();
    expect(cells.getByText("High")).toBeInTheDocument();
    expect(await cells.findByText("Wren Ito")).toBeInTheDocument();
    expect(cells.getByText("Nov 1, 2026")).toBeInTheDocument();
    const unassigned = within(screen.getByRole("link", { name: "OPS-1" }).closest("tr") as HTMLTableRowElement);
    expect(unassigned.getByText("Unassigned")).toBeInTheDocument();
    expect(unassigned.getAllByText("—")).toHaveLength(2); // no priority, no due date
  });

  it("switches to the board, remembers it, and groups tasks by status", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    const first = renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Board view" }));
    expect(screen.queryByRole("table")).toBeNull();
    const todo = screen.getByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("link", { name: /ACME-1/ })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Done" })).getByRole("link", { name: /OPS-1/ })).toBeInTheDocument();
    expect(window.localStorage.getItem("hos-tasks-view")).toBe("board");
    first.unmount();

    mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    expect(await screen.findByRole("region", { name: "In review" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("sends the filters as the server's query string", async () => {
    const user = userEvent.setup();
    const calls = mockFetch(routes());
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    expect(calls.some((c) => c.url === tasksPath)).toBe(true); // agents, me, projects, goals are requested first

    await user.click(screen.getByRole("button", { name: "Status" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Todo" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo`)).toBe(true));

    await user.type(screen.getByRole("textbox", { name: "Search tasks" }), "script{Enter}");
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&q=script`)).toBe(true));

    await user.click(screen.getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: /Wren Ito/ }));
    await waitFor(() => expect(calls.some((c) => c.url === `${tasksPath}?status=todo&assignee=agent%3A${ids.writer}&q=script`)).toBe(true));

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(calls.filter((c) => c.url === tasksPath).length).toBeGreaterThanOrEqual(1));
  });

  it("creates a task from the dialog with the defaults the server expects", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: tasksPath, body: task({ id: ids.task3, identifier: "ACME-3", title: "Edit the cut" }) }]);
    renderWithProviders(<TasksPage />, { company: company() });
    await screen.findByRole("link", { name: "ACME-1" });
    await user.click(screen.getByRole("button", { name: "Create task" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    await user.type(within(dialog).getByLabelText("Title"), "Edit the cut");
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-3 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      title: "Edit the cut",
      description: "",
      priority: 0,
      assignee: null,
      projectId: null,
      goalId: null,
      parentTaskId: null,
      dueDate: null,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/tasks`
Expected: FAIL with `Cannot find module './tasks-page'`.

- [x] **Step 2: Create the shared pieces: `ActorSelect`, `TaskTable`, `TaskListView`**

`apps/web/src/components/actor-select.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { Actor, Agent, User } from "@hindsight-os/shared";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@hindsight-os/ui";

/** Radix Select items cannot have an empty value, so "nobody" is this sentinel. */
const NONE = "none";

export const encodeActor = (actor: Actor | null): string => (actor ? `${actor.kind}:${actor.id}` : NONE);

export function decodeActor(value: string): Actor | null {
  if (value === NONE) return null;
  const separator = value.indexOf(":");
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return kind === "agent" || kind === "user" ? { kind, id } : null;
}

/** The spec §5 actor pattern as one picker: agents that are not retired, plus the operator from /me. Used for assignee, lead, owner, and the assignee filter. */
export function ActorSelect({
  id,
  value,
  onChange,
  agents,
  person,
  noneLabel,
  ariaLabel,
  disabled,
  className,
}: {
  id?: string | undefined;
  value: Actor | null;
  onChange: (actor: Actor | null) => void;
  agents: Agent[];
  person: User | null;
  noneLabel?: string | undefined;
  ariaLabel?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}) {
  const t = useTranslations("tasks");
  const options = agents.filter((agent) => agent.status !== "retired");
  return (
    <Select value={encodeActor(value)} onValueChange={(next) => onChange(decodeActor(next))} {...(disabled ? { disabled: true } : {})}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel ?? t("unassigned")}</SelectItem>
        {options.length > 0 ? (
          <SelectGroup>
            <SelectLabel>{t("agents")}</SelectLabel>
            {options.map((agent) => (
              <SelectItem key={agent.id} value={`agent:${agent.id}`} description={agent.title}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectGroup>
        ) : null}
        {person ? (
          <SelectGroup>
            <SelectLabel>{t("people")}</SelectLabel>
            <SelectItem value={`user:${person.id}`}>{person.displayName}</SelectItem>
          </SelectGroup>
        ) : null}
      </SelectContent>
    </Select>
  );
}
```

`apps/web/src/components/task-table.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { Task } from "@hindsight-os/shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";

/** The list view's table, also used by the project page and the agent page's Tasks tab. */
export function TaskTable({ tasks, slug, companyId }: { tasks: Task[]; slug: string; companyId: string }) {
  const t = useTranslations("tasks.columns");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t("identifier")}</TableHead>
          <TableHead>{t("title")}</TableHead>
          <TableHead>{t("status")}</TableHead>
          <TableHead>{t("priority")}</TableHead>
          <TableHead>{t("assignee")}</TableHead>
          <TableHead className="text-right">{t("dueDate")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tasks.map((task) => {
          const href = `/c/${slug}/tasks/${task.identifier}`;
          return (
            <TableRow key={task.id}>
              <TableCell>
                <Link href={href} className="font-mono text-[12px] text-muted-foreground hover:underline">
                  {task.identifier}
                </Link>
              </TableCell>
              <TableCell>
                <Link href={href} className="text-[13px] font-medium text-foreground hover:underline">
                  {task.title}
                </Link>
              </TableCell>
              <TableCell>
                <TaskStatusBadge status={task.status} />
              </TableCell>
              <TableCell>{task.priority === 0 ? <span className="text-[13px] text-muted-foreground">—</span> : <PriorityBadge priority={task.priority} />}</TableCell>
              <TableCell>
                <ActorChip actor={task.assignee} companyId={companyId} />
              </TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">{task.dueDate ? formatDate(task.dueDate) : "—"}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
```

`apps/web/src/components/task-list-view.tsx`:
```tsx
"use client";

import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { flattenTasks, useTasks, type TaskFilters } from "@/lib/api/tasks";
import type { TasksView } from "@/lib/task-view";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { TaskTable } from "@/components/task-table";
import { TaskBoard } from "@/components/tasks/task-board";

export interface TaskListEmpty {
  title: string;
  description: string;
  action?: React.ReactNode;
}

/** Loading, error, empty, and populated states over the infinite task query, with "Load more" while a next page exists. */
export function TaskListView({ companyId, slug, filters, view = "list", empty }: { companyId: string; slug: string; filters: TaskFilters; view?: TasksView | undefined; empty: TaskListEmpty }) {
  const t = useTranslations("tasks");
  const tasks = useTasks(companyId, filters);

  if (tasks.isPending) return <TableSkeleton rows={4} />;
  if (tasks.error) return <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;
  const items = flattenTasks(tasks.data);
  if (items.length === 0) return <EmptyState icon={ListChecks} title={empty.title} description={empty.description} action={empty.action} />;

  return (
    <div className="flex flex-col gap-3">
      {view === "board" ? <TaskBoard tasks={items} slug={slug} companyId={companyId} /> : <TaskTable tasks={items} slug={slug} companyId={companyId} />}
      {tasks.hasNextPage ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => void tasks.fetchNextPage()} disabled={tasks.isFetchingNextPage}>
            {tasks.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
```

- [x] **Step 3: Create the board, the filters bar, and the identifier picker**

`apps/web/src/components/tasks/task-board.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { TaskStatus, type Task } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { ActorChip } from "@/components/actor-chip";
import { PriorityBadge } from "@/components/task-status-badge";

/** One column per spec §5 status in order; cards link to the task page (status changes happen there, not by dragging). */
export function TaskBoard({ tasks, slug, companyId }: { tasks: Task[]; slug: string; companyId: string }) {
  const ts = useTranslations("tasks.status");
  return (
    <div className="grid auto-cols-[minmax(220px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {TaskStatus.options.map((status) => {
        const column = tasks.filter((task) => task.status === status);
        const headingId = `board-${status}`;
        return (
          <section key={status} aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2 rounded-[16px] border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between px-1">
              <h3 id={headingId} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
                {ts(status)}
              </h3>
              <span className="text-[11px] tabular-nums text-muted-foreground">{column.length}</span>
            </div>
            <ul className="flex flex-col gap-2">
              {column.map((task) => (
                <li key={task.id}>
                  <Link href={`/c/${slug}/tasks/${task.identifier}`} className="flex flex-col gap-1.5 rounded-[10px] border border-border bg-card p-3 transition-colors hover:bg-accent">
                    <span className="font-mono text-[11px] text-muted-foreground">{task.identifier}</span>
                    <span className="text-[13px] font-medium leading-[19px] text-foreground">{task.title}</span>
                    <span className="flex items-center justify-between gap-2">
                      <PriorityBadge priority={task.priority} />
                      <ActorChip actor={task.assignee} companyId={companyId} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
```

`apps/web/src/components/tasks/task-filters.tsx`:
```tsx
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ListFilter, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { TaskStatus, type Agent, type Goal, type Project, type User } from "@hindsight-os/shared";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@hindsight-os/ui";
import type { TaskFilters } from "@/lib/api/tasks";
import { ActorSelect } from "@/components/actor-select";

const ANY = "any";

export function hasFilters(filters: TaskFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined && (!Array.isArray(value) || value.length > 0));
}

/** Spec §8 filters: status (multi), assignee, project, goal, search. The search applies on Enter so each keystroke is not a request. */
export function TaskFiltersBar({
  filters,
  onChange,
  agents,
  person,
  projects,
  goals,
}: {
  filters: TaskFilters;
  onChange: (filters: TaskFilters) => void;
  agents: Agent[];
  person: User | null;
  projects: Project[];
  goals: Goal[];
}) {
  const t = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const [q, setQ] = useState(filters.q ?? "");
  useEffect(() => {
    setQ(filters.q ?? "");
  }, [filters.q]);

  const set = (patch: Partial<TaskFilters>) => onChange({ ...filters, ...patch });
  const toggleStatus = (status: TaskStatus, checked: boolean) => {
    const current = filters.status ?? [];
    const next = checked ? [...current, status] : current.filter((candidate) => candidate !== status);
    set({ status: next.length > 0 ? next : undefined });
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    set({ q: q.trim() || undefined });
  };
  const selectedStatuses = filters.status?.length ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form onSubmit={submitSearch}>
        <Input aria-label={t("search")} placeholder={t("searchPlaceholder")} value={q} onChange={(event) => setQ(event.target.value)} className="w-64" />
      </form>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <ListFilter />
            {t("filterStatus")}
            {selectedStatuses > 0 ? <span className="tabular-nums text-muted-foreground">{selectedStatuses}</span> : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {TaskStatus.options.map((status) => (
            <DropdownMenuCheckboxItem key={status} checked={filters.status?.includes(status) ?? false} onCheckedChange={(checked) => toggleStatus(status, checked === true)}>
              {ts(status)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ActorSelect ariaLabel={t("filterAssignee")} value={filters.assignee ?? null} onChange={(actor) => set({ assignee: actor ?? undefined })} agents={agents} person={person} noneLabel={t("anyAssignee")} className="w-48" />
      <Select value={filters.projectId ?? ANY} onValueChange={(value) => set({ projectId: value === ANY ? undefined : value })}>
        <SelectTrigger aria-label={t("filterProject")} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t("anyProject")}</SelectItem>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id} description={project.name}>
              {project.key}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={filters.goalId ?? ANY} onValueChange={(value) => set({ goalId: value === ANY ? undefined : value })}>
        <SelectTrigger aria-label={t("filterGoal")} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t("anyGoal")}</SelectItem>
          {goals.map((goal) => (
            <SelectItem key={goal.id} value={goal.id}>
              {goal.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hasFilters(filters) ? (
        <Button variant="ghost" size="sm" onClick={() => onChange({})}>
          <X />
          {t("clearFilters")}
        </Button>
      ) : null}
    </div>
  );
}
```

`apps/web/src/components/tasks/task-picker.tsx`:
```tsx
"use client";

import { useState, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, Input } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { fetchTaskByIdentifier } from "@/lib/api/tasks";

/**
 * Picks a task by identifier (spec vocabulary: OPS-12) through GET .../tasks/by-identifier. Not a <form>,
 * so it can sit inside the Create task dialog's form; Enter in the input resolves the identifier.
 */
export function TaskPicker({ companyId, onPick, excludeId, actionLabel, inputLabel }: { companyId: string; onPick: (task: TaskDetail) => void; excludeId?: string | undefined; actionLabel: string; inputLabel: string }) {
  const t = useTranslations("tasks.picker");
  const message = useApiErrorMessage();
  const [identifier, setIdentifier] = useState("");
  const lookup = useMutation({ mutationFn: (value: string) => fetchTaskByIdentifier(companyId, value.trim().toUpperCase()) });

  const resolve = () => {
    if (!identifier.trim() || lookup.isPending) return;
    lookup.mutate(identifier, {
      onSuccess: (found) => {
        if (found.id === excludeId) return;
        onPick(found);
        setIdentifier("");
        lookup.reset();
      },
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      resolve();
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <Input aria-label={inputLabel} value={identifier} onChange={(event) => setIdentifier(event.target.value)} onKeyDown={onKeyDown} placeholder={t("placeholder")} className="font-mono uppercase" />
        <Button type="button" variant="outline" size="sm" onClick={resolve} disabled={!identifier.trim() || lookup.isPending}>
          {actionLabel}
        </Button>
      </div>
      {lookup.error ? (
        <p role="alert" className="text-[12px] leading-[17px] text-danger">
          {message(lookup.error)}
        </p>
      ) : null}
    </div>
  );
}
```

- [x] **Step 4: Create the Create task dialog, the page, and the route**

`apps/web/src/components/tasks/new-task-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Actor, TaskSummary } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { useCreateTask } from "@/lib/api/tasks";
import { ActorSelect } from "@/components/actor-select";
import { Field } from "@/components/field";
import { PRIORITY_KEYS } from "@/components/task-status-badge";
import { TaskPicker } from "@/components/tasks/task-picker";

const NONE = "none";

export interface NewTaskDefaults {
  projectId?: string | null | undefined;
  goalId?: string | null | undefined;
  assignee?: Actor | null | undefined;
}

/** Spec §8 New task dialog: title, description, project, goal, priority, assignee, parent, due date. Status starts at triage (the server default). */
export function NewTaskDialog({ open, onOpenChange, companyId, defaults = {} }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string; defaults?: NewTaskDefaults | undefined }) {
  const t = useTranslations("tasks.newDialog");
  const tp = useTranslations("tasks.priority");
  const tt = useTranslations("tasks");
  const tpick = useTranslations("tasks.picker");
  const create = useCreateTask(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const projects = useProjects(companyId);
  const goals = useGoals(companyId);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [projectId, setProjectId] = useState<string | null>(defaults.projectId ?? null);
  const [goalId, setGoalId] = useState<string | null>(defaults.goalId ?? null);
  const [priority, setPriority] = useState(0);
  const [assignee, setAssignee] = useState<Actor | null>(defaults.assignee ?? null);
  const [parent, setParent] = useState<TaskSummary | null>(null);
  const [dueDate, setDueDate] = useState("");
  const errors = fieldErrors(create.error);
  const canSubmit = title.trim().length > 0 && !create.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setDescription("");
      setProjectId(defaults.projectId ?? null);
      setGoalId(defaults.goalId ?? null);
      setPriority(0);
      setAssignee(defaults.assignee ?? null);
      setParent(null);
      setDueDate("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { title: title.trim(), description, priority, assignee, projectId, goalId, parentTaskId: parent?.id ?? null, dueDate: dueDate || null },
      {
        onSuccess: (created) => {
          toast.success(t("created", { identifier: created.identifier }));
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="task-title" label={t("title")} error={errors.title}>
            <Input id="task-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
          </Field>
          <Field id="task-description" label={t("descriptionField")} hint={t("descriptionHint")} error={errors.description}>
            <Textarea id="task-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={4} className="font-mono text-[12px]" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="task-project" label={t("project")} error={errors.projectId}>
              <Select value={projectId ?? NONE} onValueChange={(value) => setProjectId(value === NONE ? null : value)}>
                <SelectTrigger id="task-project">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tt("noProject")}</SelectItem>
                  {(projects.data ?? []).map((project) => (
                    <SelectItem key={project.id} value={project.id} description={project.name}>
                      {project.key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="task-goal" label={t("goal")} error={errors.goalId}>
              <Select value={goalId ?? NONE} onValueChange={(value) => setGoalId(value === NONE ? null : value)}>
                <SelectTrigger id="task-goal">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tt("noGoal")}</SelectItem>
                  {(goals.data ?? []).map((goal) => (
                    <SelectItem key={goal.id} value={goal.id}>
                      {goal.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="task-priority" label={t("priority")} error={errors.priority}>
              <Select value={String(priority)} onValueChange={(value) => setPriority(Number(value))}>
                <SelectTrigger id="task-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITY_KEYS.map((key, index) => (
                    <SelectItem key={key} value={String(index)}>
                      {tp(key)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="task-assignee" label={t("assignee")} error={errors.assignee}>
              <ActorSelect id="task-assignee" value={assignee} onChange={setAssignee} agents={agents.data ?? []} person={me.data?.user ?? null} />
            </Field>
            <Field id="task-parent" label={t("parent")} error={errors.parentTaskId}>
              {parent ? (
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="font-mono">{parent.identifier}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setParent(null)}>
                    {tpick("clear")}
                  </Button>
                </div>
              ) : (
                <TaskPicker companyId={companyId} onPick={(found) => setParent(found)} actionLabel={tpick("set")} inputLabel={t("parent")} />
              )}
            </Field>
            <Field id="task-due" label={t("dueDate")} error={errors.dueDate}>
              <Input id="task-due" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```
The parent `Field` has no control with `id="task-parent"`; its label still describes the picker visually and the picker's input carries `aria-label`.

`apps/web/src/components/tasks/tasks-page.tsx`:
```tsx
"use client";

import { useEffect, useState } from "react";
import { List, Plus, SquareKanban } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, IconButton } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import type { TaskFilters } from "@/lib/api/tasks";
import { readTasksView, writeTasksView, type TasksView } from "@/lib/task-view";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { TaskListView } from "@/components/task-list-view";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";
import { hasFilters, TaskFiltersBar } from "@/components/tasks/task-filters";

/** Spec §8 /tasks: list and board views (remembered per viewer), filters, and the Create task dialog. */
export function TasksPage() {
  const company = useCompany();
  const t = useTranslations("tasks");
  const [view, setView] = useState<TasksView>("list");
  const [filters, setFilters] = useState<TaskFilters>({});
  const [createOpen, setCreateOpen] = useState(false);
  const agents = useAgents(company.id);
  const me = useMe();
  const projects = useProjects(company.id);
  const goals = useGoals(company.id);

  // Read after mount: the server cannot know the viewer's preference.
  useEffect(() => {
    setView(readTasksView());
  }, []);

  const changeView = (next: TasksView) => {
    setView(next);
    writeTasksView(next);
  };

  const filtered = hasFilters(filters);
  const empty = filtered
    ? {
        title: t("noMatch"),
        description: t("noMatchHint"),
        action: (
          <Button variant="outline" onClick={() => setFilters({})}>
            {t("clearFilters")}
          </Button>
        ),
      }
    : { title: t("empty"), description: t("emptyHint") };

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-border bg-card p-0.5">
              <IconButton aria-label={t("viewList")} aria-pressed={view === "list"} active={view === "list"} onClick={() => changeView("list")}>
                <List />
              </IconButton>
              <IconButton aria-label={t("viewBoard")} aria-pressed={view === "board"} active={view === "board"} onClick={() => changeView("board")}>
                <SquareKanban />
              </IconButton>
            </div>
            <Button variant="gradient" onClick={() => setCreateOpen(true)}>
              <Plus />
              {t("create")}
            </Button>
          </div>
        }
      />
      <TaskFiltersBar filters={filters} onChange={setFilters} agents={agents.data ?? []} person={me.data?.user ?? null} projects={projects.data ?? []} goals={goals.data ?? []} />
      <TaskListView companyId={company.id} slug={company.slug} filters={filters} view={view} empty={empty} />
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}
```

Replace `apps/web/src/app/[locale]/c/[slug]/tasks/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TasksPage } from "@/components/tasks/tasks-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "tasks");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <TasksPage />;
}
```

- [x] **Step 5: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 84** tests pass (previous 78 + tasks page 6); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 6: Visual check**

With `pnpm dev` running, open `/c/acme/tasks`: the empty state "No tasks yet". Create task "Write the script" with priority High and Wren as assignee: toast "ACME-1 created", the row appears with the Todo-less Triage badge, High, and Wren's avatar and name. Create two more. Switch to Board view: seven columns with counts; reload: still the board. Filter Status → In progress: "No tasks match" with Clear filters. Search "script" + Enter: one row. Open the sidebar Inbox: the count is still 0 (nothing assigned to you yet); create a task assigned to Local Operator and watch the count become 1 without a reload. Check dark mode on both views.

- [x] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the tasks page with list and board views, filters, and the Create task dialog"
```

---

### Task 4: The shared Documents panel (list, markdown view, revise with summary, history with authors, create, rename, delete)

**Files:**
- Create: `apps/web/src/components/documents/documents-panel.tsx`, `document-view.tsx`, `revision-history.tsx`, `new-document-dialog.tsx`
- Test: `apps/web/src/components/documents/documents-panel.test.tsx`

The panel is built before the pages that mount it (Task 5 task page, Task 7 goal page, Task 8 agent and settings pages) so each mount is one line.

- [x] **Step 1: Write the failing test `apps/web/src/components/documents/documents-panel.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Document as DocumentRow } from "@hindsight-os/shared";
import { api, cmo, company, documentDetail, documentRow, ids, me, revision, revisionSummary, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DocumentsPanel } from "./documents-panel";

const base = api(`/companies/${ids.company}`);
const docsPath = `${base}/documents`;
const listPath = `${docsPath}?ownerKind=task&ownerId=${ids.task1}`;
const shared = (): MockRoute[] => [
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];
const panel = () => renderWithProviders(<DocumentsPanel ownerKind="task" ownerId={ids.task1} />, { company: company() });

describe("DocumentsPanel", () => {
  it("says what to write first when the owner has no documents", async () => {
    mockFetch([...shared(), { path: listPath, body: { items: [] } }]);
    panel();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New document" })).toBeInTheDocument();
  });

  it("creates a document with a derived key as revision 1 by the operator", async () => {
    const user = userEvent.setup();
    const docs: DocumentRow[] = [];
    const created = documentDetail({
      id: ids.document2,
      key: "fact-sheet",
      title: "Fact sheet",
      currentRevisionId: ids.revision2,
      currentRevision: revision({ id: ids.revision2, documentId: ids.document2, body: "# Facts" }),
    });
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: () => ({ items: docs }) },
      {
        method: "POST",
        path: docsPath,
        body: () => {
          docs.push(documentRow({ id: ids.document2, key: "fact-sheet", title: "Fact sheet", currentRevisionId: ids.revision2 }));
          return created;
        },
      },
      { path: `${docsPath}/${ids.document2}`, body: created },
    ]);
    panel();
    await user.click(await screen.findByRole("button", { name: "New document" }));
    const dialog = await screen.findByRole("dialog", { name: "New document" });
    await user.type(within(dialog).getByLabelText("Title"), "Fact sheet");
    expect(within(dialog).getByLabelText("Key")).toHaveValue("fact-sheet");
    await user.type(within(dialog).getByLabelText("Body"), "# Facts");
    await user.click(within(dialog).getByRole("button", { name: "Create document" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Fact sheet created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ ownerKind: "task", ownerId: ids.task1, title: "Fact sheet", key: "fact-sheet", body: "# Facts" });
    expect(await screen.findByRole("heading", { name: "Fact sheet" })).toBeInTheDocument();
    expect(await screen.findByText("Revision 1")).toBeInTheDocument();
    expect(await screen.findByText("by Local Operator")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Facts"));
  });

  it("saves a new revision with its summary and lists both revisions with their authors", async () => {
    const user = userEvent.setup();
    const revised = documentDetail({
      currentRevisionId: ids.revision2,
      currentRevision: revision({ id: ids.revision2, revisionNumber: 2, body: "# Script v2", summary: "tightened", author: { kind: "agent", id: ids.writer } }),
    });
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow()] } },
      { path: `${docsPath}/${ids.document}`, body: documentDetail() },
      { method: "PUT", path: `${docsPath}/${ids.document}`, body: revised },
      {
        path: `${docsPath}/${ids.document}/revisions`,
        body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2, summary: "tightened", author: { kind: "agent", id: ids.writer } })] },
      },
    ]);
    panel();
    expect(await screen.findByTestId("markdown")).toHaveTextContent("Hook first");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const body = screen.getByLabelText("Body");
    await user.clear(body);
    await user.type(body, "# Script v2");
    await user.type(screen.getByLabelText("Revision summary"), "tightened");
    await user.click(screen.getByRole("button", { name: "Save revision" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Revision 2 saved"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ body: "# Script v2", summary: "tightened" });
    expect(await screen.findByText("Revision 2")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Script v2"));

    await user.click(screen.getByRole("button", { name: "History" }));
    const history = await screen.findByRole("list", { name: "History" });
    const rows = within(history).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Revision 2");
    expect(rows[0]).toHaveTextContent("by Wren Ito");
    expect(rows[0]).toHaveTextContent("tightened");
    expect(rows[0]).toHaveTextContent("Current");
    expect(rows[1]).toHaveTextContent("Revision 1");
    expect(rows[1]).toHaveTextContent("by Local Operator");
  });

  it("renames a document without creating a revision", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow()] } },
      { path: `${docsPath}/${ids.document}`, body: documentDetail() },
      { method: "PATCH", path: `${docsPath}/${ids.document}`, body: documentRow({ title: "Script v2" }) },
    ]);
    panel();
    await screen.findByRole("heading", { name: "Script" });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Title");
    await user.clear(input);
    await user.type(input, "Script v2{Enter}");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Document renamed"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ title: "Script v2" });
    expect(await screen.findByRole("heading", { name: "Script v2" })).toBeInTheDocument();
    expect(await screen.findByText("Revision 1")).toBeInTheDocument();
  });

  it("shows an older revision read-only and returns to the current one", async () => {
    const user = userEvent.setup();
    const current = documentDetail({ currentRevisionId: ids.revision2, currentRevision: revision({ id: ids.revision2, revisionNumber: 2, body: "# Script v2" }) });
    mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow({ currentRevisionId: ids.revision2 })] } },
      { path: `${docsPath}/${ids.document}`, body: current },
      { path: `${docsPath}/${ids.document}/revisions`, body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2 })] } },
      { path: `${docsPath}/${ids.document}/revisions/1`, body: revision() },
    ]);
    panel();
    expect(await screen.findByTestId("markdown")).toHaveTextContent("# Script v2");
    await user.click(screen.getByRole("button", { name: "History" }));
    await user.click(await screen.findByRole("button", { name: /Revision 1/ }));
    expect(await screen.findByText("Viewing revision 1")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("Hook first")); // a skeleton stands in while revision 1 loads
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to current" }));
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Script v2"));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/documents`
Expected: FAIL with `Cannot find module './documents-panel'`.

- [x] **Step 2: Create the revision history and the New document dialog**

`apps/web/src/components/documents/revision-history.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { Badge, Skeleton } from "@hindsight-os/ui";
import { useRevisions } from "@/lib/api/documents";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { ErrorState } from "@/components/error-state";

/** Spec §5: every revision with its author, newest first; the current one is marked. Selecting a row shows that revision read-only. */
export function RevisionHistory({ companyId, documentId, currentNumber, viewing, onSelect }: { companyId: string; documentId: string; currentNumber: number; viewing: number | null; onSelect: (n: number) => void }) {
  const t = useTranslations("documents");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const revisions = useRevisions(companyId, documentId);

  if (revisions.isPending) return <Skeleton className="h-16 w-full" />;
  if (revisions.error) return <ErrorState error={revisions.error} onRetry={() => void revisions.refetch()} />;
  const rows = [...revisions.data].sort((a, b) => b.revisionNumber - a.revisionNumber);

  return (
    <ol aria-label={t("history")} className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-[10px] border border-border">
      {rows.map((row) => {
        const selected = viewing === row.revisionNumber || (viewing === null && row.revisionNumber === currentNumber);
        return (
          <li key={row.id}>
            <button
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(row.revisionNumber)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[12px] leading-[17px] transition-colors hover:bg-accent aria-[current=true]:bg-accent/60"
            >
              <span className="font-mono font-medium">{t("revisionLabel", { n: row.revisionNumber })}</span>
              <span className="text-muted-foreground">{t("by", { author: label(row.author) ?? tt("someone") })}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.summary ?? t("noSummary")}</span>
              {row.revisionNumber === currentNumber ? <Badge variant="success">{t("current")}</Badge> : null}
              <time dateTime={row.createdAt} className="tabular-nums text-muted-foreground">
                {formatDateTime(row.createdAt)}
              </time>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
```

`apps/web/src/components/documents/new-document-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Slug, slugify, type DocumentDetail, type DocumentOwnerKind } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Textarea } from "@hindsight-os/ui";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateDocument } from "@/lib/api/documents";
import { Field } from "@/components/field";

/** Spec §5: the key is derived from the title with `slugify` (overridable) and immutable after creation; the create makes revision 1. */
export function NewDocumentDialog({
  open,
  onOpenChange,
  companyId,
  ownerKind,
  ownerId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  ownerKind: DocumentOwnerKind;
  ownerId: string;
  onCreated: (created: DocumentDetail) => void;
}) {
  const t = useTranslations("documents.newDialog");
  const create = useCreateDocument(companyId);
  const [title, setTitle] = useState("");
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const key = keyDraft ?? slugify(title);
  const keyValid = Slug.safeParse(key).success;
  const canSubmit = title.trim().length > 0 && keyValid && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") ? create.error.message : undefined;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setKeyDraft(null);
      setBody("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { ownerKind, ownerId, title: title.trim(), key, body },
      {
        onSuccess: (created) => {
          toast.success(t("created", { title: created.title }));
          onCreated(created);
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="document-title" label={t("title")} error={serverFields.title}>
            <Input id="document-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
          </Field>
          <Field id="document-key" label={t("key")} error={serverFields.key ?? conflict ?? (key && !keyValid ? t("keyInvalid") : undefined)}>
            <Input id="document-key" value={key} onChange={(event) => setKeyDraft(event.target.value)} className="font-mono" maxLength={64} />
          </Field>
          <Field id="document-new-body" label={t("body")} error={serverFields.body}>
            <Textarea id="document-new-body" value={body} onChange={(event) => setBody(event.target.value)} rows={10} className="font-mono text-[12px]" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [x] **Step 3: Create the document view**

`apps/web/src/components/documents/document-view.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { History, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { DocumentDetail } from "@hindsight-os/shared";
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
  IconButton,
  Input,
  Label,
  Skeleton,
  Textarea,
} from "@hindsight-os/ui";
import { useDeleteDocument, useDocument, useRenameDocument, useReviseDocument, useRevision } from "@/lib/api/documents";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { RevisionHistory } from "@/components/documents/revision-history";

/** The selected document: title (rename), current body as markdown, edit → new revision with a summary, history, delete. */
export function DocumentView({ companyId, documentId, onDeleted }: { companyId: string; documentId: string; onDeleted: () => void }) {
  const t = useTranslations("documents");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const doc = useDocument(companyId, documentId);
  const revise = useReviseDocument(companyId, documentId);
  const rename = useRenameDocument(companyId, documentId);
  const remove = useDeleteDocument(companyId);
  const [editing, setEditing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const older = useRevision(companyId, documentId, viewing);

  if (doc.isPending) return <CardSkeleton className="h-48" />;
  if (doc.error) return <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />;
  const current = doc.data;
  const shown = viewing === null ? current.currentRevision : older.data;

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const title = titleDraft.trim();
    if (!title || rename.isPending) return;
    rename.mutate(
      { title },
      {
        onSuccess: () => {
          toast.success(t("renamed"));
          setRenaming(false);
        },
      },
    );
  };

  const save = (body: string, summary: string) => {
    revise.mutate(
      { body, ...(summary ? { summary } : {}) },
      {
        onSuccess: (revised: DocumentDetail) => {
          toast.success(t("revised", { n: revised.currentRevision.revisionNumber }));
          setEditing(false);
          setViewing(null);
        },
      },
    );
  };

  return (
    <article className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        {renaming ? (
          <form onSubmit={submitRename} className="flex items-center gap-2">
            <Input aria-label={t("renameLabel")} value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} autoFocus maxLength={200} className="w-64" />
            <Button type="submit" variant="outline" size="sm" disabled={rename.isPending || !titleDraft.trim()}>
              {t("saveTitle")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(false)}>
              {t("cancel")}
            </Button>
          </form>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-[16px] font-semibold tracking-tight">{current.title}</h3>
            <IconButton
              aria-label={t("rename")}
              onClick={() => {
                setTitleDraft(current.title);
                setRenaming(true);
              }}
            >
              <Pencil />
            </IconButton>
          </div>
        )}
        <div className="flex items-center gap-1">
          {!editing && viewing === null ? (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil />
              {t("edit")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setHistoryOpen((value) => !value)}>
            <History />
            {historyOpen ? t("hideHistory") : t("history")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <IconButton aria-label={t("delete")} disabled={remove.isPending}>
                <Trash2 />
              </IconButton>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("deleteHeading", { title: current.title })}</AlertDialogTitle>
                <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={() =>
                    remove.mutate(documentId, {
                      onSuccess: () => {
                        toast.success(t("deleted", { title: current.title }));
                        onDeleted();
                      },
                    })
                  }
                >
                  {t("confirmDelete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
        {viewing !== null ? (
          <>
            <span className="font-medium text-warning">{t("viewing", { n: viewing })}</span>
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setViewing(null)}>
              {t("backToCurrent")}
            </Button>
          </>
        ) : (
          <>
            <span className="font-mono font-medium text-foreground">{t("revisionLabel", { n: current.currentRevision.revisionNumber })}</span>
            <span>{t("by", { author: label(current.currentRevision.author) ?? tt("someone") })}</span>
            <time dateTime={current.currentRevision.createdAt} className="tabular-nums">
              {formatDateTime(current.currentRevision.createdAt)}
            </time>
            {current.currentRevision.summary ? <span className="truncate">{current.currentRevision.summary}</span> : null}
          </>
        )}
      </div>

      {historyOpen ? <RevisionHistory companyId={companyId} documentId={documentId} currentNumber={current.currentRevision.revisionNumber} viewing={viewing} onSelect={(n) => setViewing(n === current.currentRevision.revisionNumber ? null : n)} /> : null}

      {editing ? (
        <DocumentEditor initialBody={current.currentRevision.body} isPending={revise.isPending} onSave={save} onCancel={() => setEditing(false)} />
      ) : viewing !== null && older.error ? (
        <ErrorState error={older.error} onRetry={() => void older.refetch()} />
      ) : !shown ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <Markdown>{shown.body}</Markdown>
      )}
    </article>
  );
}

function DocumentEditor({ initialBody, isPending, onSave, onCancel }: { initialBody: string; isPending: boolean; onSave: (body: string, summary: string) => void; onCancel: () => void }) {
  const t = useTranslations("documents");
  const [body, setBody] = useState(initialBody);
  const [summary, setSummary] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(body, summary.trim());
      }}
      className="flex flex-col gap-3"
    >
      <Label htmlFor="document-body" className="sr-only">
        {t("body")}
      </Label>
      <Textarea id="document-body" value={body} onChange={(event) => setBody(event.target.value)} rows={16} className="font-mono text-[12px]" />
      <Input aria-label={t("summary")} placeholder={t("summaryPlaceholder")} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={500} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button type="submit" variant="outline" disabled={isPending || body === initialBody}>
          {isPending ? t("saving") : t("saveRevision")}
        </Button>
      </div>
    </form>
  );
}
```

- [x] **Step 4: Create the panel**

`apps/web/src/components/documents/documents-panel.tsx`:
```tsx
"use client";

import { useState } from "react";
import { FileText, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { DocumentOwnerKind } from "@hindsight-os/shared";
import { Button, cn } from "@hindsight-os/ui";
import { useDocuments } from "@/lib/api/documents";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { DocumentView } from "@/components/documents/document-view";
import { NewDocumentDialog } from "@/components/documents/new-document-dialog";

/**
 * Spec §8: one panel for the four document owners (task, goal, agent, company). Master–detail:
 * the owner's documents on the left, the selected one on the right; stacked below `lg`.
 * Its buttons are `outline`: every page that mounts it already carries the view's gradient action.
 */
export function DocumentsPanel({ ownerKind, ownerId, heading }: { ownerKind: DocumentOwnerKind; ownerId: string; heading?: string | undefined }) {
  const company = useCompany();
  const t = useTranslations("documents");
  const documents = useDocuments(company.id, { ownerKind, ownerId });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const list = documents.data ?? [];
  const selected = selectedId ?? list[0]?.id ?? null;

  const dialog = <NewDocumentDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} ownerKind={ownerKind} ownerId={ownerId} onCreated={(created) => setSelectedId(created.id)} />;
  const newButton = (
    <Button variant="outline" size="sm" onClick={() => setCreateOpen(true)}>
      <Plus />
      {t("new")}
    </Button>
  );

  if (documents.isPending) return <CardSkeleton className="h-48" />;
  if (documents.error) return <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />;
  if (list.length === 0) {
    return (
      <>
        <EmptyState icon={FileText} title={t("empty")} description={t("emptyHint")} action={newButton} />
        {dialog}
      </>
    );
  }

  return (
    <section data-testid="documents-panel" className="flex flex-col gap-4 rounded-[16px] border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold tracking-tight">{heading ?? t("title")}</h2>
        {newButton}
      </div>
      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        <nav aria-label={t("list")} className="flex flex-col gap-1 lg:border-r lg:border-border/60 lg:pr-4">
          {list.map((doc) => (
            <button
              key={doc.id}
              type="button"
              aria-current={doc.id === selected ? "true" : undefined}
              onClick={() => setSelectedId(doc.id)}
              className={cn(
                "flex flex-col items-start gap-0.5 rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-accent",
                doc.id === selected ? "bg-accent/60 text-foreground" : "text-muted-foreground",
              )}
            >
              <span className="text-[13px] font-medium leading-[19px]">{doc.title}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{doc.key}</span>
            </button>
          ))}
        </nav>
        {selected ? <DocumentView key={selected} companyId={company.id} documentId={selected} onDeleted={() => setSelectedId(null)} /> : <p className="text-[13px] text-muted-foreground">{t("select")}</p>}
      </div>
      {dialog}
    </section>
  );
}
```
`key={selected}` resets the view's edit, rename, and history state when the selection changes.

- [x] **Step 5: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 89** tests pass (previous 84 + documents panel 5); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the shared documents panel with revisions, history, rename, and delete"
```
No visual step yet: the panel has no mount until Task 5.

---

### Task 5: Task page: title and description editors, thread with composer, context pane with relations and subtasks, Documents tab, delete

**Files:**
- Create: `apps/web/src/components/markdown-field.tsx`, `tasks/task-title.tsx`, `tasks/comment-composer.tsx`, `tasks/task-thread.tsx`, `tasks/task-properties-pane.tsx`, `tasks/relations-section.tsx`, `tasks/delete-task-button.tsx`, `tasks/task-page.tsx`, `apps/web/src/app/[locale]/c/[slug]/tasks/[identifier]/page.tsx`
- Test: `apps/web/src/components/tasks/task-page.test.tsx`

- [x] **Step 1: Write the failing test `apps/web/src/components/tasks/task-page.test.tsx`**

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, comment, company, goal, ids, me, project, secondTask, task, taskDetail, thread, writer } from "@/test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { TaskPage } from "./task-page";

const base = api(`/companies/${ids.company}`);
const at = "2026-10-18T12:00:00.000Z";

/** The by-identifier route answers with the latest state so a PATCH is not undone by the refetch that follows it. */
function liveTask(initial: TaskDetail = taskDetail()) {
  let current = initial;
  const routes: MockRoute[] = [
    { path: `${base}/tasks/by-identifier/ACME-1`, body: () => current },
    {
      method: "PATCH",
      path: `${base}/tasks/${ids.task1}`,
      body: (patch) => {
        current = { ...current, ...(patch as Partial<TaskDetail>) };
        return task(current);
      },
    },
  ];
  return routes;
}

const shared = (): MockRoute[] => [
  { path: `${base}/tasks/${ids.task1}/thread`, body: thread() },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: api("/me"), body: me() },
];

const open = () => renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
const row = (rows: HTMLElement[], index: number) => rows[index] as HTMLElement;

describe("TaskPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    open();
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  it("explains an unknown identifier with a way back", async () => {
    mockFetch([...shared(), { path: `${base}/tasks/by-identifier/ACME-1`, status: 404, body: apiError("not_found", "Task not found") }]);
    open();
    expect(await screen.findByText("Task not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });

  it("renders the thread in order: activity with before and after, then the comment, then the assignment", async () => {
    mockFetch([...shared(), ...liveTask()]);
    open();
    expect(await screen.findByRole("heading", { name: "Write the script" })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Thread" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(await within(row(rows, 0)).findByText("Local Operator")).toBeInTheDocument();
    expect(row(rows, 0)).toHaveTextContent("changed the status");
    expect(within(row(rows, 0)).getByText("Triage")).toBeInTheDocument();
    expect(within(row(rows, 0)).getByText("Todo")).toBeInTheDocument();
    expect(row(rows, 1)).toHaveTextContent("Looks good, ship it.");
    expect(row(rows, 2)).toHaveTextContent("Casey Morgan");
    expect(row(rows, 2)).toHaveTextContent("changed the assignee");
    expect(row(rows, 2)).toHaveTextContent("Unassigned");
    expect(row(rows, 2)).toHaveTextContent("Wren Ito");
  });

  it("posts a comment and clears the composer", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask(), { method: "POST", path: `${base}/tasks/${ids.task1}/comments`, body: (body) => ({ ...comment(), ...(body as object) }) }]);
    open();
    const box = await screen.findByRole("textbox", { name: "Comment" });
    await user.type(box, "On it.");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ body: "On it." }));
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("edits and deletes the operator's own comment", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...shared(),
      ...liveTask(),
      { method: "PATCH", path: `${base}/comments/${ids.comment}`, body: (body) => ({ ...comment(), ...(body as object), editedAt: at }) },
      { method: "DELETE", path: `${base}/comments/${ids.comment}` },
    ]);
    open();
    await user.click(await screen.findByRole("button", { name: "Edit comment" }));
    const box = screen.getByRole("textbox", { name: "Edit comment" });
    await user.clear(box);
    await user.type(box, "Looks great.");
    await user.click(screen.getByRole("button", { name: "Save comment" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH" && c.url.includes("/comments/"))?.body).toEqual({ body: "Looks great." }));

    await user.click(await screen.findByRole("button", { name: "Delete comment" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this comment?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/comments/${ids.comment}`)).toBe(true));
  });

  it("changes the status from the context pane and keeps the header in step", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask()]);
    open();
    await screen.findByRole("heading", { name: "Write the script" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "In progress" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Task updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "in_progress" });
    await waitFor(() => expect(screen.getAllByText("In progress").length).toBeGreaterThan(0));
  });

  it("lists relations with the other task's identifier, adds one by identifier, and removes one", async () => {
    const user = userEvent.setup();
    const withRelation = taskDetail({ relations: [{ id: ids.relation, companyId: ids.company, taskId: ids.task1, relatedTaskId: ids.task2, kind: "blocks", createdAt: at }] });
    const calls = mockFetch([
      ...shared(),
      ...liveTask(withRelation),
      { path: `${base}/tasks/${ids.task2}`, body: { ...secondTask(), parent: null, children: [], relations: [] } },
      { path: `${base}/tasks/by-identifier/ACME-3`, body: taskDetail({ id: ids.task3, identifier: "ACME-3", title: "Book the studio" }) },
      { method: "POST", path: `${base}/tasks/${ids.task1}/relations`, body: { id: ids.activity, companyId: ids.company, taskId: ids.task1, relatedTaskId: ids.task3, kind: "blocks", createdAt: at } },
      { method: "DELETE", path: `${base}/relations/${ids.relation}` },
    ]);
    open();
    expect(await screen.findByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(screen.getAllByText("Blocks").length).toBeGreaterThan(0); // the row badge (the kind select also reads "Blocks")

    await user.type(screen.getByRole("textbox", { name: "Add relation" }), "ACME-3");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Relation added"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ relatedTaskId: ids.task3, kind: "blocks" });

    await user.click(screen.getByRole("button", { name: "Remove relation ACME-2" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Relation removed"));
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/relations/${ids.relation}`)).toBe(true);
  });

  it("deletes the task after confirmation and returns to the list", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask(), { method: "DELETE", path: `${base}/tasks/${ids.task1}` }]);
    open();
    await user.click(await screen.findByRole("button", { name: "Delete task" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete ACME-1?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete task" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks"));
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/tasks/${ids.task1}`)).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("ACME-1 deleted");
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/tasks/task-page`
Expected: FAIL with `Cannot find module './task-page'`.

- [x] **Step 2: Create the markdown field and the title editor**

`apps/web/src/components/markdown-field.tsx`:
```tsx
"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import { Markdown } from "@/components/markdown";

/** A markdown string shown rendered, with Edit → textarea → Save. Used for the task description, the project summary, and the goal description. */
export function MarkdownField({
  id,
  label,
  value,
  emptyLabel,
  isPending,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  emptyLabel: string;
  isPending: boolean;
  /** Call `done` when the save succeeded to leave edit mode. */
  onSave: (next: string, done: () => void) => void;
}) {
  const t = useTranslations("task");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  return (
    <section className="flex flex-col gap-3 rounded-[16px] border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{label}</h2>
        {!editing ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            <Pencil />
            {t("edit")}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSave(draft, () => setEditing(false));
          }}
          className="flex flex-col gap-3"
        >
          <Label htmlFor={id} className="sr-only">
            {label}
          </Label>
          <Textarea id={id} value={draft} onChange={(event) => setDraft(event.target.value)} rows={10} autoFocus className="font-mono text-[12px]" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={isPending || draft === value}>
              {isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      ) : value ? (
        <Markdown>{value}</Markdown>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{emptyLabel}</p>
      )}
    </section>
  );
}
```

`apps/web/src/components/tasks/task-title.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, IconButton, Input } from "@hindsight-os/ui";
import { usePatchTask } from "@/lib/api/tasks";

/** The page title with an inline editor (PATCH { title }). */
export function TaskTitle({ task, companyId }: { task: TaskDetail; companyId: string }) {
  const t = useTranslations("task");
  const patch = usePatchTask(companyId, task.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title || title === task.title) {
      setEditing(false);
      return;
    }
    patch.mutate(
      { title },
      {
        onSuccess: () => {
          toast.success(t("titleSaved"));
          setEditing(false);
        },
      },
    );
  };

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{task.title}</h1>
        <IconButton
          aria-label={t("editTitle")}
          onClick={() => {
            setDraft(task.title);
            setEditing(true);
          }}
        >
          <Pencil />
        </IconButton>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <Input aria-label={t("editTitle")} value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus maxLength={200} className="max-w-xl text-[16px] font-semibold" />
      <Button type="submit" variant="outline" size="sm" disabled={patch.isPending}>
        {t("saveTitle")}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
        {t("cancel")}
      </Button>
    </form>
  );
}
```

- [x] **Step 3: Create the thread and the composer**

`apps/web/src/components/tasks/comment-composer.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import { useCreateComment } from "@/lib/api/tasks";

/** The thread's composer; its button is the task page's one gradient action. */
export function CommentComposer({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const create = useCreateComment(companyId, taskId);
  const [body, setBody] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ body: trimmed }, { onSuccess: () => setBody("") });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
      <Label htmlFor="comment-body" className="sr-only">
        {t("composerLabel")}
      </Label>
      <Textarea id="comment-body" value={body} onChange={(event) => setBody(event.target.value)} placeholder={t("composerPlaceholder")} rows={3} />
      <div className="flex justify-end">
        <Button type="submit" variant="gradient" disabled={!body.trim() || create.isPending}>
          {create.isPending ? t("commenting") : t("comment")}
        </Button>
      </div>
    </form>
  );
}
```

`apps/web/src/components/tasks/task-thread.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskComment } from "@hindsight-os/shared";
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
  Avatar,
  Button,
  buttonVariants,
  IconButton,
  Label,
  Textarea,
} from "@hindsight-os/ui";
import { useMe } from "@/lib/api/me";
import { useDeleteComment, usePatchComment, useThread } from "@/lib/api/tasks";
import { formatDateTime } from "@/lib/format";
import { ActivityLine } from "@/components/activity-line";
import { useActorLabel } from "@/components/actor-chip";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { CommentComposer } from "@/components/tasks/comment-composer";

/** Spec §5 thread: comments and activity merged ascending by the server; `commented` rows are already suppressed. */
export function TaskThread({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const thread = useThread(companyId, taskId);
  const me = useMe();

  if (thread.isPending) return <CardSkeleton className="h-40" />;
  if (thread.error) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const items = thread.data.items;
  const own = (comment: TaskComment) => comment.author?.kind === "user" && comment.author.id === me.data?.user.id;

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 ? (
        <EmptyState icon={MessageSquare} title={t("threadEmpty")} description={t("threadEmptyHint")} />
      ) : (
        <ol aria-label={t("tabThread")} className="flex flex-col gap-3">
          {items.map((item) =>
            item.type === "comment" ? (
              <li key={`comment-${item.comment.id}`}>
                <CommentItem comment={item.comment} companyId={companyId} own={own(item.comment)} />
              </li>
            ) : (
              <li key={`activity-${item.activity.id}`} className="px-[21px]">
                <ActivityLine activity={item.activity} companyId={companyId} />
              </li>
            ),
          )}
        </ol>
      )}
      <CommentComposer companyId={companyId} taskId={taskId} />
    </div>
  );
}

function CommentItem({ comment, companyId, own }: { comment: TaskComment; companyId: string; own: boolean }) {
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const patch = usePatchComment(companyId);
  const remove = useDeleteComment(companyId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const author = label(comment.author) ?? tt("someone");

  const save = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || patch.isPending) return;
    patch.mutate({ commentId: comment.id, patch: { body } }, { onSuccess: () => setEditing(false) });
  };

  return (
    <article aria-label={author} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
      <header className="flex items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <Avatar name={author} size="xs" />
        <span className="font-medium text-foreground">{author}</span>
        <time dateTime={comment.createdAt} className="tabular-nums">
          {formatDateTime(comment.createdAt)}
        </time>
        {comment.editedAt ? <span>· {t("edited")}</span> : null}
        {own && !editing ? (
          <span className="ml-auto flex items-center gap-1">
            <IconButton
              aria-label={t("editComment")}
              onClick={() => {
                setDraft(comment.body);
                setEditing(true);
              }}
            >
              <Pencil />
            </IconButton>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <IconButton aria-label={t("deleteComment")} disabled={remove.isPending}>
                  <Trash2 />
                </IconButton>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("deleteCommentHeading")}</AlertDialogTitle>
                  <AlertDialogDescription>{t("deleteCommentDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                  <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate(comment.id)}>
                    {t("confirmDeleteComment")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </span>
        ) : null}
      </header>
      {editing ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <Label htmlFor={`comment-${comment.id}`} className="sr-only">
            {t("editComment")}
          </Label>
          <Textarea id={`comment-${comment.id}`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={4} autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={patch.isPending || !draft.trim()}>
              {t("saveComment")}
            </Button>
          </div>
        </form>
      ) : (
        <Markdown>{comment.body}</Markdown>
      )}
    </article>
  );
}
```

- [x] **Step 4: Create the context pane, the relations section, and the delete button**

`apps/web/src/components/tasks/relations-section.tsx`:
```tsx
"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskRelationKind, type TaskDetail, type TaskRelation } from "@hindsight-os/shared";
import { Badge, IconButton, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCreateRelation, useDeleteRelation, useTasksByIds } from "@/lib/api/tasks";
import { ContextPaneSection } from "@/components/context-pane";
import { TaskPicker } from "@/components/tasks/task-picker";

/** Spec §5 relations: `blocks` is directional (read from this task's side), `relates_to` and `duplicates` are symmetric. The other task is resolved by id for its identifier. */
export function RelationsSection({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const tr = useTranslations("tasks.relation");
  const tpick = useTranslations("tasks.picker");
  const create = useCreateRelation(companyId, task.id);
  const remove = useDeleteRelation(companyId);
  const [kind, setKind] = useState<TaskRelationKind>("blocks");
  const otherIds = task.relations.map((relation) => (relation.taskId === task.id ? relation.relatedTaskId : relation.taskId));
  const others = useTasksByIds(companyId, otherIds);

  const describe = (relation: TaskRelation): string => {
    if (relation.kind === "blocks") return relation.taskId === task.id ? tr("blocks") : tr("blocked_by");
    return tr(relation.kind);
  };

  return (
    <ContextPaneSection title={t("relations")}>
      <div className="flex flex-col gap-3">
        {task.relations.length === 0 ? (
          <span className="text-[13px] text-muted-foreground">{t("noRelations")}</span>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {task.relations.map((relation, index) => {
              const other = others[index]?.data;
              return (
                <li key={relation.id} className="flex items-center gap-2 text-[13px]">
                  <Badge variant="outline">{describe(relation)}</Badge>
                  {other ? (
                    <Link href={`/c/${slug}/tasks/${other.identifier}`} className="min-w-0 flex-1 truncate font-mono text-[12px] text-primary hover:underline">
                      {other.identifier}
                    </Link>
                  ) : (
                    <Skeleton className="h-4 flex-1" />
                  )}
                  <IconButton
                    aria-label={other ? `${t("removeRelation")} ${other.identifier}` : t("removeRelation")}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(relation.id, { onSuccess: () => toast.success(t("relationRemoved")) })}
                  >
                    <X />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-col gap-2">
          <Select
            value={kind}
            onValueChange={(value) => {
              const parsed = TaskRelationKind.safeParse(value);
              if (parsed.success) setKind(parsed.data);
            }}
          >
            <SelectTrigger aria-label={t("relationKind")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TaskRelationKind.options.map((option) => (
                <SelectItem key={option} value={option}>
                  {tr(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <TaskPicker
            companyId={companyId}
            excludeId={task.id}
            actionLabel={tpick("add")}
            inputLabel={t("addRelation")}
            onPick={(found) => create.mutate({ relatedTaskId: found.id, kind }, { onSuccess: () => toast.success(t("relationAdded")) })}
          />
        </div>
      </div>
    </ContextPaneSection>
  );
}
```

`apps/web/src/components/tasks/task-properties-pane.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, type TaskDetail, type TaskPatch } from "@hindsight-os/shared";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { usePatchTask } from "@/lib/api/tasks";
import { ActorSelect } from "@/components/actor-select";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { PRIORITY_KEYS, TaskStatusBadge } from "@/components/task-status-badge";
import { RelationsSection } from "@/components/tasks/relations-section";
import { TaskPicker } from "@/components/tasks/task-picker";

const NONE = "none";

/** Spec §8 task context pane: status, priority, assignee, project, goal, parent, due date, relations, and the subtasks summary. Every change is one PATCH. */
export function TaskPropertiesPane({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const tt = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const tp = useTranslations("tasks.priority");
  const tpick = useTranslations("tasks.picker");
  const patch = usePatchTask(companyId, task.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const projects = useProjects(companyId);
  const goals = useGoals(companyId);
  const busy = patch.isPending;
  const update = (changes: TaskPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const disabled = busy ? { disabled: true } : {};

  return (
    <ContextPane label={t("properties")}>
      <ContextPaneSection title={t("properties")}>
        <PropertyRow label={t("status")}>
          <Select
            value={task.status}
            onValueChange={(value) => {
              const parsed = TaskStatus.safeParse(value);
              if (parsed.success) update({ status: parsed.data });
            }}
            {...disabled}
          >
            <SelectTrigger aria-label={t("status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TaskStatus.options.map((status) => (
                <SelectItem key={status} value={status}>
                  {ts(status)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("priority")}>
          <Select value={String(task.priority)} onValueChange={(value) => update({ priority: Number(value) })} {...disabled}>
            <SelectTrigger aria-label={t("priority")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITY_KEYS.map((key, index) => (
                <SelectItem key={key} value={String(index)}>
                  {tp(key)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("assignee")}>
          <ActorSelect ariaLabel={t("assignee")} value={task.assignee} onChange={(actor) => update({ assignee: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} disabled={busy} />
        </PropertyRow>
        <PropertyRow label={t("project")}>
          <Select value={task.projectId ?? NONE} onValueChange={(value) => update({ projectId: value === NONE ? null : value })} {...disabled}>
            <SelectTrigger aria-label={t("project")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tt("noProject")}</SelectItem>
              {(projects.data ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id} description={project.name}>
                  {project.key}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("goal")}>
          <Select value={task.goalId ?? NONE} onValueChange={(value) => update({ goalId: value === NONE ? null : value })} {...disabled}>
            <SelectTrigger aria-label={t("goal")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tt("noGoal")}</SelectItem>
              {(goals.data ?? []).map((goal) => (
                <SelectItem key={goal.id} value={goal.id}>
                  {goal.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("parent")}>
          {task.parent ? (
            <div className="flex items-center justify-between gap-2">
              <Link href={`/c/${slug}/tasks/${task.parent.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                {task.parent.identifier}
              </Link>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => update({ parentTaskId: null })}>
                {tpick("clear")}
              </Button>
            </div>
          ) : (
            <TaskPicker companyId={companyId} excludeId={task.id} actionLabel={tpick("set")} inputLabel={t("parent")} onPick={(found) => update({ parentTaskId: found.id })} />
          )}
        </PropertyRow>
        <PropertyRow label={t("dueDate")}>
          <Input type="date" aria-label={t("dueDate")} value={task.dueDate ?? ""} onChange={(event) => update({ dueDate: event.target.value || null })} disabled={busy} />
        </PropertyRow>
      </ContextPaneSection>

      <RelationsSection task={task} companyId={companyId} slug={slug} />

      <ContextPaneSection title={`${t("subtasks")} · ${task.children.length}`}>
        <div className="text-[13px] leading-[19px]">
          {task.children.length === 0 ? (
            <span className="text-muted-foreground">{t("noSubtasks")}</span>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {task.children.map((child) => (
                <li key={child.id} className="flex items-center gap-2">
                  <Link href={`/c/${slug}/tasks/${child.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                    {child.identifier}
                  </Link>
                  <span className="min-w-0 flex-1 truncate">{child.title}</span>
                  <TaskStatusBadge status={child.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </ContextPaneSection>
    </ContextPane>
  );
}
```
A parent change that would form a cycle, or an unknown project, surfaces as the server's message through the hook's toast; the select snaps back because the cached task is unchanged.

`apps/web/src/components/tasks/delete-task-button.tsx`:
```tsx
"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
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
import { useRouter } from "@/i18n/navigation";
import { useDeleteTask } from "@/lib/api/tasks";

/** Spec §5: deleting a task cascades comments, activity, relations, and documents, so it is always behind a confirm. */
export function DeleteTaskButton({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const router = useRouter();
  const remove = useDeleteTask(companyId, task.id);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={remove.isPending}>
          <Trash2 />
          {t("delete")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("deleteHeading", { identifier: task.identifier })}</AlertDialogTitle>
          <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  toast.success(t("deleted", { identifier: task.identifier }));
                  router.push(`/c/${slug}/tasks`);
                },
              })
            }
          >
            {t("confirmDelete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
```

- [x] **Step 5: Create the page and the route**

`apps/web/src/components/tasks/task-page.tsx`:
```tsx
"use client";

import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { usePatchTask, useTaskByIdentifier } from "@/lib/api/tasks";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";
import { DeleteTaskButton } from "@/components/tasks/delete-task-button";
import { TaskPropertiesPane } from "@/components/tasks/task-properties-pane";
import { TaskThread } from "@/components/tasks/task-thread";
import { TaskTitle } from "@/components/tasks/task-title";

/** Spec §8 /tasks/[identifier]: resolved through GET .../tasks/by-identifier so the URL carries the task's own name. */
export function TaskPage({ identifier }: { identifier: string }) {
  const company = useCompany();
  const t = useTranslations("task");
  const task = useTaskByIdentifier(company.id, identifier);

  if (task.isPending) return <PageSkeleton />;
  if (isApiError(task.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={ListChecks}
          title={t("notFound")}
          description={t("notFoundHint", { identifier })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/tasks`}>{t("backToTasks")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (task.error) {
    return (
      <PageContainer>
        <ErrorState error={task.error} onRetry={() => void task.refetch()} />
      </PageContainer>
    );
  }
  return <TaskPageContent task={task.data} companyId={company.id} slug={company.slug} />;
}

function TaskPageContent({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  const t = useTranslations("task");
  const patch = usePatchTask(companyId, task.id);

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/tasks`} className="hover:underline">
            {t("backToTasks")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{task.identifier}</span>
          <TaskStatusBadge status={task.status} />
          <PriorityBadge priority={task.priority} />
          <div className="flex-1" />
          <DeleteTaskButton task={task} companyId={companyId} slug={slug} />
        </div>
        <TaskTitle task={task} companyId={companyId} />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <MarkdownField
            id="task-description"
            label={t("description")}
            value={task.description}
            emptyLabel={t("descriptionEmpty")}
            isPending={patch.isPending}
            onSave={(next, done) =>
              patch.mutate(
                { description: next },
                {
                  onSuccess: () => {
                    toast.success(t("descriptionSaved"));
                    done();
                  },
                },
              )
            }
          />
          <Tabs defaultValue="thread">
            <TabsList>
              <TabsTrigger value="thread">{t("tabThread")}</TabsTrigger>
              <TabsTrigger value="documents">{t("tabDocuments")}</TabsTrigger>
            </TabsList>
            <TabsContent value="thread">
              <TaskThread companyId={companyId} taskId={task.id} />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel ownerKind="task" ownerId={task.id} />
            </TabsContent>
          </Tabs>
        </div>
        <TaskPropertiesPane task={task} companyId={companyId} slug={slug} />
      </div>
    </PageContainer>
  );
}
```

`apps/web/src/app/[locale]/c/[slug]/tasks/[identifier]/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TaskPage } from "@/components/tasks/task-page";

type Params = Promise<{ locale: string; slug: string; identifier: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { identifier } = await params;
  return { title: decodeURIComponent(identifier) };
}

export default async function Page({ params }: { params: Params }) {
  const { locale, identifier } = await params;
  setRequestLocale(locale);
  return <TaskPage identifier={decodeURIComponent(identifier)} />;
}
```

- [x] **Step 6: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 97** tests pass (previous 89 + task page 8); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 7: Visual check**

With `pnpm dev` running, open ACME-1 from the tasks list: the breadcrumb with the identifier and badges, the title with its pencil, the Description card ("No description yet…"), the Thread tab with the `created` activity row and the composer, the context pane with Status, Priority, Assignee, Project, Goal, Parent (picker), Due date, Relations, Subtasks · 0. Change Status to In progress: toast, badge updates, the thread gains a status row. Comment "On it.": appears with your name and the Comment button's gradient; edit it; delete it. Set ACME-2 as parent: the pane shows a link; open ACME-2: Subtasks · 1 lists ACME-1. Add a `blocks` relation to ACME-3; open ACME-3: "Blocked by ACME-1". Documents tab: create "Script" with a `# Script` body, see it rendered as a heading (the real react-markdown), edit it with a summary, open History: two revisions by Local Operator. Narrow the window below `lg`: the pane stacks under the tabs. Delete a throwaway task: back on the list. Dark mode.

- [x] **Step 8: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the task page with thread, context pane, relations, documents tab, and delete"
```

---

### Task 6: Projects: table, Create project dialog, and the project page

**Files:**
- Create: `apps/web/src/components/projects/projects-page.tsx`, `projects-table.tsx`, `new-project-dialog.tsx`, `project-page.tsx`, `apps/web/src/app/[locale]/c/[slug]/projects/[projectId]/page.tsx`
- Modify: `apps/web/src/app/[locale]/c/[slug]/projects/page.tsx`
- Test: `apps/web/src/components/projects/projects-page.test.tsx`, `apps/web/src/components/projects/project-page.test.tsx`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/projects/projects-page.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, ids, me, project, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ProjectsPage } from "./projects-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = [project()]): MockRoute[] => [
  { path: `${base}/projects`, body: { items } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("ProjectsPage", () => {
  it("shows a table skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<ProjectsPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create project" })).toBeInTheDocument();
  });

  it("says what to do first when there are no projects", async () => {
    mockFetch(routes([]));
    renderWithProviders(<ProjectsPage />, { company: company() });
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });

  it("lists key, name, status, goal, lead, and target", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectsPage />, { company: company() });
    const row = (await screen.findByRole("link", { name: "OPS" })).closest("tr") as HTMLTableRowElement;
    expect(screen.getByRole("link", { name: "OPS" })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(within(row).getByRole("link", { name: "Operations" })).toBeInTheDocument();
    expect(within(row).getByText("Active")).toBeInTheDocument();
    expect(await within(row).findByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    expect(await within(row).findByText("Casey Morgan")).toBeInTheDocument();
    expect(within(row).getByText("—")).toBeInTheDocument();
  });

  it("creates a project with a key derived from the name", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes([]), { method: "POST", path: `${base}/projects`, body: project({ key: "OPERAT", goalId: null, lead: null }) }]);
    renderWithProviders(<ProjectsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create project" }));
    const dialog = await screen.findByRole("dialog", { name: "Create project" });
    await user.type(within(dialog).getByLabelText("Name"), "Operations");
    expect(within(dialog).getByLabelText("Key")).toHaveValue("OPERAT");
    await user.clear(within(dialog).getByLabelText("Key"));
    await user.type(within(dialog).getByLabelText("Key"), "acme");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The company already uses ACME.");
    await user.clear(within(dialog).getByLabelText("Key"));
    await user.type(within(dialog).getByLabelText("Key"), "operat");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Operations created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ key: "OPERAT", name: "Operations", summary: "", goalId: null, lead: null });
  });
});
```

`apps/web/src/components/projects/project-page.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, ids, me, project, thirdTask, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ProjectPage } from "./project-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/projects/${ids.project}`, body: project() },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/tasks?projectId=${ids.project}`, body: { items: [thirdTask()], nextCursor: null } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("ProjectPage", () => {
  it("shows the project, its goal, and its tasks", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(screen.getAllByText("OPS").length).toBeGreaterThan(0);
    expect(await screen.findByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    const row = (await screen.findByRole("link", { name: "OPS-1" })).closest("tr") as HTMLTableRowElement;
    expect(within(row).getByText("Book the studio")).toBeInTheDocument();
    expect(within(row).getByText("Done")).toBeInTheDocument();
    expect(screen.getByTestId("markdown")).toHaveTextContent("Studio, gear, and bookings.");
  });

  it("changes the status from the context pane", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ status: "completed" }) }]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByRole("heading", { name: "Operations" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Completed" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "completed" });
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/projects`
Expected: FAIL with `Cannot find module './projects-page'` and `'./project-page'`.

- [x] **Step 2: Create the table and the dialog**

`apps/web/src/components/projects/projects-table.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { Goal, Project } from "@hindsight-os/shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { ProjectStatusBadge } from "@/components/project-status-badge";

export function ProjectsTable({ projects, goals, slug, companyId }: { projects: Project[]; goals: Goal[]; slug: string; companyId: string }) {
  const t = useTranslations("projects");
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t("columns.key")}</TableHead>
          <TableHead>{t("columns.name")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>{t("columns.goal")}</TableHead>
          <TableHead>{t("columns.lead")}</TableHead>
          <TableHead className="text-right">{t("columns.targetDate")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((project) => {
          const href = `/c/${slug}/projects/${project.id}`;
          const goal = project.goalId ? goalById.get(project.goalId) : undefined;
          return (
            <TableRow key={project.id}>
              <TableCell>
                <Link href={href} className="font-mono text-[12px] font-medium text-foreground hover:underline">
                  {project.key}
                </Link>
              </TableCell>
              <TableCell>
                <Link href={href} className="text-[13px] font-medium text-foreground hover:underline">
                  {project.name}
                </Link>
              </TableCell>
              <TableCell>
                <ProjectStatusBadge status={project.status} />
              </TableCell>
              <TableCell className="text-[13px]">
                {goal ? (
                  <Link href={`/c/${slug}/goals/${goal.slug}`} className="text-primary hover:underline">
                    {goal.title}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">{t("noGoal")}</span>
                )}
              </TableCell>
              <TableCell>{project.lead ? <ActorChip actor={project.lead} companyId={companyId} /> : <span className="text-[13px] text-muted-foreground">{t("noLead")}</span>}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">{project.targetDate ? formatDate(project.targetDate) : "—"}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
```

`apps/web/src/components/projects/new-project-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { deriveTaskKey, slugify, TaskKey, type Actor, type Company } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useCreateProject } from "@/lib/api/projects";
import { ActorSelect } from "@/components/actor-select";
import { Field } from "@/components/field";

const NONE = "none";

/** Spec §5: the key is 2–6 uppercase letters, unique, immutable, and must differ from the company task key. Derived like the company key (letters of the slug) and overridable. */
export function NewProjectDialog({ open, onOpenChange, company }: { open: boolean; onOpenChange: (open: boolean) => void; company: Company }) {
  const t = useTranslations("projects.newDialog");
  const tp = useTranslations("projects");
  const create = useCreateProject(company.id);
  const agents = useAgents(company.id);
  const me = useMe();
  const goals = useGoals(company.id);
  const [name, setName] = useState("");
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [goalId, setGoalId] = useState<string | null>(null);
  const [lead, setLead] = useState<Actor | null>(null);

  const key = keyDraft ?? deriveTaskKey(slugify(name));
  const keyValid = TaskKey.safeParse(key).success;
  const keyClash = key === company.taskKey;
  const canSubmit = name.trim().length > 0 && keyValid && !keyClash && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") ? create.error.message : undefined;
  const keyError = serverFields.key ?? conflict ?? (keyClash ? t("keyEqualsCompany", { companyKey: company.taskKey }) : key && !keyValid ? t("keyInvalid") : undefined);

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setKeyDraft(null);
      setSummary("");
      setGoalId(null);
      setLead(null);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { key, name: name.trim(), summary, goalId, lead },
      {
        onSuccess: (created) => {
          toast.success(t("created", { name: created.name }));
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
          <Field id="project-name" label={t("name")} error={serverFields.name}>
            <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={120} />
          </Field>
          <Field id="project-key" label={t("key")} hint={t("keyHint", { companyKey: company.taskKey })} error={keyError}>
            <Input id="project-key" value={key} onChange={(event) => setKeyDraft(event.target.value.toUpperCase())} className="font-mono uppercase" maxLength={6} />
          </Field>
          <Field id="project-summary" label={t("summary")} error={serverFields.summary}>
            <Textarea id="project-summary" value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="project-goal" label={t("goal")} error={serverFields.goalId}>
              <Select value={goalId ?? NONE} onValueChange={(value) => setGoalId(value === NONE ? null : value)}>
                <SelectTrigger id="project-goal">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tp("noGoal")}</SelectItem>
                  {(goals.data ?? []).map((goal) => (
                    <SelectItem key={goal.id} value={goal.id}>
                      {goal.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="project-lead" label={t("lead")} error={serverFields.lead}>
              <ActorSelect id="project-lead" value={lead} onChange={setLead} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tp("noLead")} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [x] **Step 3: Create the pages and the routes**

`apps/web/src/components/projects/projects-page.tsx`:
```tsx
"use client";

import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useGoals } from "@/lib/api/goals";
import { useProjects } from "@/lib/api/projects";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";
import { ProjectsTable } from "@/components/projects/projects-table";

export function ProjectsPage() {
  const company = useCompany();
  const t = useTranslations("projects");
  const projects = useProjects(company.id);
  const goals = useGoals(company.id);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("create")}
          </Button>
        }
      />
      {projects.isPending ? (
        <TableSkeleton rows={3} />
      ) : projects.error ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : projects.data.length === 0 ? (
        <EmptyState icon={FolderKanban} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ProjectsTable projects={projects.data} goals={goals.data ?? []} slug={company.slug} companyId={company.id} />
      )}
      <NewProjectDialog open={createOpen} onOpenChange={setCreateOpen} company={company} />
    </PageContainer>
  );
}
```

`apps/web/src/components/projects/project-page.tsx`:
```tsx
"use client";

import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ProjectStatus, type Project, type ProjectPatch } from "@hindsight-os/shared";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { isApiError } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { usePatchProject, useProject } from "@/lib/api/projects";
import { ActorSelect } from "@/components/actor-select";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { ProjectStatusBadge } from "@/components/project-status-badge";
import { TaskListView } from "@/components/task-list-view";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

const NONE = "none";

/** Spec §8 project page: the project's tasks and its goal, with editable fields in the context pane. */
export function ProjectPage({ projectId }: { projectId: string }) {
  const company = useCompany();
  const t = useTranslations("projects.page");
  const project = useProject(company.id, projectId);

  if (project.isPending) return <PageSkeleton />;
  if (isApiError(project.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={FolderKanban}
          title={t("notFound")}
          description={t("notFoundHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/projects`}>{t("backToProjects")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (project.error) {
    return (
      <PageContainer>
        <ErrorState error={project.error} onRetry={() => void project.refetch()} />
      </PageContainer>
    );
  }
  return <ProjectPageContent project={project.data} companyId={company.id} slug={company.slug} />;
}

function ProjectPageContent({ project, companyId, slug }: { project: Project; companyId: string; slug: string }) {
  const t = useTranslations("projects.page");
  const tp = useTranslations("projects");
  const ts = useTranslations("projects.status");
  const patch = usePatchProject(companyId, project.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const [createOpen, setCreateOpen] = useState(false);
  const goal = project.goalId ? goals.data?.find((candidate) => candidate.id === project.goalId) : undefined;
  const update = (changes: ProjectPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const disabled = patch.isPending ? { disabled: true } : {};

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/projects`} className="hover:underline">
            {t("backToProjects")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{project.key}</span>
          <ProjectStatusBadge status={project.status} />
        </div>
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{project.name}</h1>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <MarkdownField
            id="project-summary-field"
            label={t("summary")}
            value={project.summary}
            emptyLabel={t("summaryEmpty")}
            isPending={patch.isPending}
            onSave={(next, done) =>
              patch.mutate(
                { summary: next },
                {
                  onSuccess: () => {
                    toast.success(t("summarySaved"));
                    done();
                  },
                },
              )
            }
          />
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("tasks")}</h2>
              <Button variant="gradient" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus />
                {t("createTask")}
              </Button>
            </div>
            <TaskListView companyId={companyId} slug={slug} filters={{ projectId: project.id }} empty={{ title: t("noTasks"), description: t("noTasksHint", { key: project.key, n: project.nextTaskNumber }) }} />
          </section>
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("status")}>
              <Select
                value={project.status}
                onValueChange={(value) => {
                  const parsed = ProjectStatus.safeParse(value);
                  if (parsed.success) update({ status: parsed.data });
                }}
                {...disabled}
              >
                <SelectTrigger aria-label={t("status")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ProjectStatus.options.map((status) => (
                    <SelectItem key={status} value={status}>
                      {ts(status)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("goal")}>
              <div className="flex flex-col gap-2">
                {goal ? (
                  <Link href={`/c/${slug}/goals/${goal.slug}`} className="font-medium text-primary hover:underline">
                    {goal.title}
                  </Link>
                ) : null}
                <Select value={project.goalId ?? NONE} onValueChange={(value) => update({ goalId: value === NONE ? null : value })} {...disabled}>
                  <SelectTrigger aria-label={t("goal")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{tp("noGoal")}</SelectItem>
                    {(goals.data ?? []).map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </PropertyRow>
            <PropertyRow label={t("lead")}>
              <ActorSelect ariaLabel={t("lead")} value={project.lead} onChange={(actor) => update({ lead: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tp("noLead")} disabled={patch.isPending} />
            </PropertyRow>
            <PropertyRow label={t("startDate")}>
              <Input type="date" aria-label={t("startDate")} value={project.startDate ?? ""} onChange={(event) => update({ startDate: event.target.value || null })} disabled={patch.isPending} />
            </PropertyRow>
            <PropertyRow label={t("targetDate")}>
              <Input type="date" aria-label={t("targetDate")} value={project.targetDate ?? ""} onChange={(event) => update({ targetDate: event.target.value || null })} disabled={patch.isPending} />
            </PropertyRow>
          </ContextPaneSection>
        </ContextPane>
      </div>
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={companyId} defaults={{ projectId: project.id, goalId: project.goalId }} />
    </PageContainer>
  );
}
```
The goal link renders twice in the DOM only when the goal is set: once as the link above the select (what the test asserts) and as the select's value text; `findByRole("link", …)` targets the link.

Replace `apps/web/src/app/[locale]/c/[slug]/projects/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ProjectsPage } from "@/components/projects/projects-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "projects");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ProjectsPage />;
}
```

`apps/web/src/app/[locale]/c/[slug]/projects/[projectId]/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { ProjectPage } from "@/components/projects/project-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; projectId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "projects");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, projectId } = await params;
  setRequestLocale(locale);
  return <ProjectPage projectId={projectId} />;
}
```

- [x] **Step 4: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 103** tests pass (previous 97 + projects page 4 + project page 2); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 5: Visual check**

With `pnpm dev` running, open `/c/acme/projects`: empty state. Create project "Operations": the key reads `OPERAT`; change it to `ACME`: the inline error names the company key; set `OPS`, pick Casey as lead, submit: toast and the row. Open it: breadcrumb with `OPS` and the Active badge once you set it, the summary editor, "No tasks in this project" naming `OPS-1`, the context pane. Create task from the page: the dialog has the project preselected; the new task shows as `OPS-1` in the table. Dark mode.

- [x] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the projects table, Create project dialog, and project page"
```

---

### Task 7: Goals: tree, Create goal dialog, and the goal page with stage tasks, documents, projects, and status changes

**Files:**
- Create: `apps/web/src/components/goals/goals-page.tsx`, `goal-tree.tsx`, `new-goal-dialog.tsx`, `goal-page.tsx`, `apps/web/src/app/[locale]/c/[slug]/goals/[goalSlug]/page.tsx`
- Modify: `apps/web/src/app/[locale]/c/[slug]/goals/page.tsx`
- Test: `apps/web/src/components/goals/goals-page.test.tsx`, `apps/web/src/components/goals/goal-page.test.tsx`

- [x] **Step 1: Write the failing tests**

`apps/web/src/components/goals/goals-page.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, goalTree, ids, me, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { GoalsPage } from "./goals-page";

const base = api(`/companies/${ids.company}`);
const routes = (tree = goalTree()): MockRoute[] => [
  { path: `${base}/goals/tree`, body: tree },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("GoalsPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<GoalsPage />, { company: company() });
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
  });

  it("says what to do first when there are no goals", async () => {
    mockFetch(routes({ roots: [] }));
    renderWithProviders(<GoalsPage />, { company: company() });
    expect(await screen.findByText("No goals yet")).toBeInTheDocument();
  });

  it("renders the tree with statuses, targets, and nested children", async () => {
    mockFetch(routes());
    renderWithProviders(<GoalsPage />, { company: company() });
    const root = (await screen.findByRole("link", { name: "Launch video 1" })).closest("li") as HTMLLIElement;
    expect(screen.getByRole("link", { name: "Launch video 1" })).toHaveAttribute("href", "/c/acme/goals/video-1");
    expect(within(root).getByText("Target Dec 1, 2026")).toBeInTheDocument();
    const child = within(root).getByRole("link", { name: "Script approved" });
    expect(child).toHaveAttribute("href", "/c/acme/goals/script-approved");
    expect(within(child.closest("li") as HTMLLIElement).getByText("Achieved")).toBeInTheDocument();
  });

  it("creates a goal with a derived slug", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes({ roots: [] }), { method: "POST", path: `${base}/goals`, body: goal({ slug: "launch-video-2", title: "Launch video 2" }) }]);
    renderWithProviders(<GoalsPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Create goal" }));
    const dialog = await screen.findByRole("dialog", { name: "Create goal" });
    await user.type(within(dialog).getByLabelText("Title"), "Launch video 2");
    expect(within(dialog).getByLabelText("Slug")).toHaveValue("launch-video-2");
    await user.click(within(dialog).getByRole("button", { name: "Create goal" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Launch video 2 created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Launch video 2", slug: "launch-video-2", description: "", parentGoalId: null, owner: null, targetDate: null });
  });
});
```

`apps/web/src/components/goals/goal-page.test.tsx`:
```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, goal, goalDetail, ids, me, project, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { GoalPage } from "./goal-page";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: `${base}/goals/by-slug/video-1`, body: goalDetail() },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/documents?ownerKind=goal&ownerId=${ids.goal}`, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("GoalPage", () => {
  it("groups stage tasks by status and shows documents and projects", async () => {
    mockFetch(routes());
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    const todo = await screen.findByRole("region", { name: "Todo" });
    expect(within(todo).getByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(within(todo).getByText("Write the script")).toBeInTheDocument();
    const review = screen.getByRole("region", { name: "In review" });
    expect(within(review).getByRole("link", { name: "ACME-2" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Done" })).toBeNull();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /OPS/ })).toHaveAttribute("href", `/c/acme/projects/${ids.project}`);
    expect(screen.getByTestId("markdown")).toHaveTextContent("The first channel video, end to end.");
  });

  it("marks the goal achieved", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: `${base}/goals/${ids.goal}`, body: goal({ status: "achieved" }) }]);
    renderWithProviders(<GoalPage goalSlug="video-1" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Mark achieved" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Goal marked Achieved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "achieved" });
  });
});
```

Run: `pnpm --filter @hindsight-os/web test src/components/goals`
Expected: FAIL with `Cannot find module './goals-page'` and `'./goal-page'`.

- [x] **Step 2: Create the tree and the dialog**

`apps/web/src/components/goals/goal-tree.tsx`:
```tsx
"use client";

import { useTranslations } from "next-intl";
import type { GoalTreeNode } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { GoalStatusBadge } from "@/components/goal-status-badge";

/** Spec §8: the goal tree as nested lists; each row links to the goal page. */
export function GoalTree({ roots, slug }: { roots: GoalTreeNode[]; slug: string }) {
  return (
    <div className="rounded-[16px] border border-border bg-card p-[21px]">
      <GoalBranch nodes={roots} slug={slug} depth={0} />
    </div>
  );
}

function GoalBranch({ nodes, slug, depth }: { nodes: GoalTreeNode[]; slug: string; depth: number }) {
  const t = useTranslations("goals");
  return (
    <ul className={depth === 0 ? "flex flex-col gap-1" : "ml-4 flex flex-col gap-1 border-l border-border/60 pl-4"}>
      {nodes.map((node) => (
        <li key={node.id} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] px-2 py-1.5 transition-colors hover:bg-accent">
            <Link href={`/c/${slug}/goals/${node.slug}`} className="text-[13px] font-medium text-foreground hover:underline">
              {node.title}
            </Link>
            <GoalStatusBadge status={node.status} />
            {node.targetDate ? <span className="text-[12px] tabular-nums text-muted-foreground">{t("target", { date: formatDate(node.targetDate) })}</span> : null}
          </div>
          {node.children.length > 0 ? <GoalBranch nodes={node.children} slug={slug} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}
```

`apps/web/src/components/goals/new-goal-dialog.tsx`:
```tsx
"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Slug, slugify, type Actor } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateGoal, useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { ActorSelect } from "@/components/actor-select";
import { Field } from "@/components/field";

const NONE = "none";

/** Spec §5: the slug is derived from the title and immutable (it names documents and the `goal:` memory tag). */
export function NewGoalDialog({ open, onOpenChange, companyId }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string }) {
  const t = useTranslations("goals.newDialog");
  const tg = useTranslations("goals.page");
  const create = useCreateGoal(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const [title, setTitle] = useState("");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [parentGoalId, setParentGoalId] = useState<string | null>(null);
  const [owner, setOwner] = useState<Actor | null>(null);
  const [targetDate, setTargetDate] = useState("");

  const slug = slugDraft ?? slugify(title);
  const slugValid = Slug.safeParse(slug).success;
  const canSubmit = title.trim().length > 0 && slugValid && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") ? create.error.message : undefined;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setSlugDraft(null);
      setDescription("");
      setParentGoalId(null);
      setOwner(null);
      setTargetDate("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { title: title.trim(), slug, description, parentGoalId, owner, targetDate: targetDate || null },
      {
        onSuccess: (created) => {
          toast.success(t("created", { title: created.title }));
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
          <Field id="goal-title" label={t("title")} error={serverFields.title}>
            <Input id="goal-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
          </Field>
          <Field id="goal-slug" label={t("slug")} error={serverFields.slug ?? conflict ?? (slug && !slugValid ? t("slugInvalid") : undefined)}>
            <Input id="goal-slug" value={slug} onChange={(event) => setSlugDraft(event.target.value)} className="font-mono" maxLength={64} />
          </Field>
          <Field id="goal-description" label={t("descriptionField")} error={serverFields.description}>
            <Textarea id="goal-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="goal-parent" label={t("parent")} error={serverFields.parentGoalId}>
              <Select value={parentGoalId ?? NONE} onValueChange={(value) => setParentGoalId(value === NONE ? null : value)}>
                <SelectTrigger id="goal-parent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("noParent")}</SelectItem>
                  {(goals.data ?? []).map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="goal-owner" label={t("owner")} error={serverFields.owner}>
              <ActorSelect id="goal-owner" value={owner} onChange={setOwner} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tg("noOwner")} />
            </Field>
            <Field id="goal-target" label={t("targetDate")} error={serverFields.targetDate}>
              <Input id="goal-target" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [x] **Step 3: Create the pages and the routes**

`apps/web/src/components/goals/goals-page.tsx`:
```tsx
"use client";

import { useState } from "react";
import { Plus, Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useGoalTree } from "@/lib/api/goals";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GoalTree } from "@/components/goals/goal-tree";
import { NewGoalDialog } from "@/components/goals/new-goal-dialog";
import { CardSkeleton } from "@/components/page-skeleton";

export function GoalsPage() {
  const company = useCompany();
  const t = useTranslations("goals");
  const tree = useGoalTree(company.id);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("create")}
          </Button>
        }
      />
      {tree.isPending ? (
        <CardSkeleton />
      ) : tree.error ? (
        <ErrorState error={tree.error} onRetry={() => void tree.refetch()} />
      ) : tree.data.roots.length === 0 ? (
        <EmptyState icon={Target} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <GoalTree roots={tree.data.roots} slug={company.slug} />
      )}
      <NewGoalDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}
```

`apps/web/src/components/goals/goal-page.tsx`:
```tsx
"use client";

import { useState } from "react";
import { Ban, CircleCheck, ListChecks, Plus, RotateCcw, Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, type GoalDetail, type GoalPatch, type GoalStatus } from "@hindsight-os/shared";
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
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { isApiError } from "@/lib/api/client";
import { useGoalBySlug, useGoals, usePatchGoal } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { ActorChip } from "@/components/actor-chip";
import { ActorSelect } from "@/components/actor-select";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GoalStatusBadge } from "@/components/goal-status-badge";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { ProjectStatusBadge } from "@/components/project-status-badge";
import { PriorityBadge } from "@/components/task-status-badge";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

const NONE = "none";

/** Spec §8 goal page: stage tasks grouped by status (from GoalDetail), its documents, its projects, and status changes. */
export function GoalPage({ goalSlug }: { goalSlug: string }) {
  const company = useCompany();
  const t = useTranslations("goals.page");
  const goal = useGoalBySlug(company.id, goalSlug);

  if (goal.isPending) return <PageSkeleton />;
  if (isApiError(goal.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={Target}
          title={t("notFound")}
          description={t("notFoundHint", { slug: goalSlug })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/goals`}>{t("backToGoals")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (goal.error) {
    return (
      <PageContainer>
        <ErrorState error={goal.error} onRetry={() => void goal.refetch()} />
      </PageContainer>
    );
  }
  return <GoalPageContent goal={goal.data} companyId={company.id} slug={company.slug} />;
}

function GoalPageContent({ goal, companyId, slug }: { goal: GoalDetail; companyId: string; slug: string }) {
  const t = useTranslations("goals.page");
  const tg = useTranslations("goals.status");
  const ts = useTranslations("tasks.status");
  const patch = usePatchGoal(companyId, goal.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const projects = useProjects(companyId);
  const [createOpen, setCreateOpen] = useState(false);
  const linkedProjects = (projects.data ?? []).filter((project) => project.goalId === goal.id);
  const groups = TaskStatus.options.map((status) => ({ status, tasks: goal.tasks[status] })).filter((group) => group.tasks.length > 0);
  const update = (changes: GoalPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const setStatus = (status: GoalStatus) => patch.mutate({ status }, { onSuccess: () => toast.success(t("statusChanged", { status: tg(status) })) });
  const busy = patch.isPending;

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/goals`} className="hover:underline">
            {t("backToGoals")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{goal.slug}</span>
          <GoalStatusBadge status={goal.status} />
          <div className="flex-1" />
          {goal.status === "active" ? (
            <>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("achieved")}>
                <CircleCheck />
                {t("achieve")}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={busy}>
                    <Ban />
                    {t("abandon")}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("abandonHeading", { title: goal.title })}</AlertDialogTitle>
                    <AlertDialogDescription>{t("abandonDescription")}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                    <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => setStatus("abandoned")}>
                      {t("confirmAbandon")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("active")}>
              <RotateCcw />
              {t("reactivate")}
            </Button>
          )}
        </div>
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{goal.title}</h1>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <MarkdownField
            id="goal-description-field"
            label={t("description")}
            value={goal.description}
            emptyLabel={t("descriptionEmpty")}
            isPending={busy}
            onSave={(next, done) =>
              patch.mutate(
                { description: next },
                {
                  onSuccess: () => {
                    toast.success(t("descriptionSaved"));
                    done();
                  },
                },
              )
            }
          />

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("stages")}</h2>
              <Button variant="gradient" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus />
                {t("createTask")}
              </Button>
            </div>
            {groups.length === 0 ? (
              <EmptyState icon={ListChecks} title={t("noTasks")} description={t("noTasksHint")} />
            ) : (
              groups.map((group) => (
                <section key={group.status} aria-labelledby={`stage-${group.status}`} className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
                  <div className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-[21px] py-2">
                    <h3 id={`stage-${group.status}`} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
                      {ts(group.status)}
                    </h3>
                    <span className="text-[11px] tabular-nums text-muted-foreground">{group.tasks.length}</span>
                  </div>
                  <ul>
                    {group.tasks.map((task) => (
                      <li key={task.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
                          {task.identifier}
                        </Link>
                        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground hover:underline">
                          {task.title}
                        </Link>
                        <PriorityBadge priority={task.priority} />
                        <ActorChip actor={task.assignee} companyId={companyId} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </section>

          <DocumentsPanel ownerKind="goal" ownerId={goal.id} heading={t("documents")} />

          <section className="flex flex-col gap-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("projects")}</h2>
            {linkedProjects.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("noProjects")}</p>
            ) : (
              <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
                {linkedProjects.map((project) => (
                  <li key={project.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                    <Link href={`/c/${slug}/projects/${project.id}`} className="flex min-w-0 flex-1 items-center gap-3 hover:underline">
                      <span className="font-mono text-[12px] text-muted-foreground">{project.key}</span>
                      <span className="truncate text-[13px] font-medium text-foreground">{project.name}</span>
                    </Link>
                    <ProjectStatusBadge status={project.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("status")}>
              <GoalStatusBadge status={goal.status} />
            </PropertyRow>
            <PropertyRow label={t("owner")}>
              <ActorSelect ariaLabel={t("owner")} value={goal.owner} onChange={(actor) => update({ owner: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={t("noOwner")} disabled={busy} />
            </PropertyRow>
            <PropertyRow label={t("parent")}>
              <Select value={goal.parentGoalId ?? NONE} onValueChange={(value) => update({ parentGoalId: value === NONE ? null : value })} {...(busy ? { disabled: true } : {})}>
                <SelectTrigger aria-label={t("parent")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("noParent")}</SelectItem>
                  {(goals.data ?? [])
                    .filter((candidate) => candidate.id !== goal.id)
                    .map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.title}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("targetDate")}>
              <Input type="date" aria-label={t("targetDate")} value={goal.targetDate ?? ""} onChange={(event) => update({ targetDate: event.target.value || null })} disabled={busy} />
            </PropertyRow>
          </ContextPaneSection>
        </ContextPane>
      </div>
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={companyId} defaults={{ goalId: goal.id }} />
    </PageContainer>
  );
}
```
A cycle-creating parent is a 409 whose message reaches the operator through the hook's toast; the select snaps back.

Replace `apps/web/src/app/[locale]/c/[slug]/goals/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { GoalsPage } from "@/components/goals/goals-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "goals");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <GoalsPage />;
}
```

`apps/web/src/app/[locale]/c/[slug]/goals/[goalSlug]/page.tsx`:
```tsx
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { GoalPage } from "@/components/goals/goal-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; goalSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "goals");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, goalSlug } = await params;
  setRequestLocale(locale);
  return <GoalPage goalSlug={goalSlug} />;
}
```

- [x] **Step 4: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 109** tests pass (previous 103 + goals page 4 + goal page 2); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 5: Visual check**

With `pnpm dev` running, open `/c/acme/goals`: empty state. Create goal "Launch video 1" (slug `launch-video-1`, target date next month, owner Casey): toast; the tree shows the row with the Active badge and the target. Create "Script approved" with "Launch video 1" as parent: nested under it. Open "Launch video 1": breadcrumb with the slug, the Mark achieved and Abandon goal buttons, the description editor, "No stage tasks yet", the Documents panel, "No projects point at this goal.", the context pane. Create task from the page: the dialog has the goal preselected; the task appears under Triage. Set the Operations project's goal to this goal on the project page; back on the goal page the project is listed. Mark achieved: badge turns green, buttons change to Reactivate. Dark mode.

- [x] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): add the goal tree, Create goal dialog, and goal page with stage tasks, documents, and projects"
```

---

### Task 8: Agent page Tasks and Documents tabs, the settings Documents mount, and task search in the palette

**Files:**
- Create: `apps/web/src/lib/use-debounced-value.ts`
- Modify: `apps/web/src/components/agents/agent-page.tsx`, `apps/web/src/components/settings/settings-page.tsx`, `apps/web/src/components/command-palette.tsx`, `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/agents/agent-page.test.tsx` (add 2), `apps/web/src/components/settings/settings-page.test.tsx` (add 1), `apps/web/src/components/command-palette.test.tsx` (add 1)

- [x] **Step 1: Write the failing tests**

Append to the `describe("AgentPage", …)` block in `apps/web/src/components/agents/agent-page.test.tsx` (the `routes()` helper and imports already exist; add `task` and `userEvent` to the imports if they are not there yet):
```tsx
  it("lists the tasks assigned to the agent on the Tasks tab", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/tasks?assignee=agent%3A${ids.writer}`, body: { items: [task()], nextCursor: null } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("tab", { name: "Tasks" }));
    expect(await screen.findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByText("Write the script")).toBeInTheDocument();
  });

  it("shows the agent's documents on the Documents tab", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/documents?ownerKind=agent&ownerId=${ids.writer}`, body: { items: [] } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<AgentPage agentId={ids.writer} />, { company: company() });
    await user.click(await screen.findByRole("tab", { name: "Documents" }));
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });
```
Also add `me` and `task` to the fixtures import line of that file.

Append to `describe("SettingsPage", …)` in `apps/web/src/components/settings/settings-page.test.tsx`:
```tsx
  it("mounts the company's documents panel", async () => {
    mockFetch([...routes(), { path: `${companyPath}/documents?ownerKind=company&ownerId=${ids.company}`, body: { items: [] } }, { path: api("/me"), body: me() }, { path: `${companyPath}/agents`, body: { items: [] } }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });
```
Add `me` to that file's fixtures import.

Append to `describe("CommandPalette", …)` in `apps/web/src/components/command-palette.test.tsx`:
```tsx
  it("searches tasks by title or identifier through the tasks route", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo()] } },
      { path: api(`/companies/${ids.company}/tasks?q=script`), body: { items: [task()], nextCursor: null } },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.type(await screen.findByPlaceholderText("Jump to…"), "script");
    expect(await screen.findByText("ACME-1")).toBeInTheDocument();
    expect(calls.some((c) => c.url === api(`/companies/${ids.company}/tasks?q=script`))).toBe(true);
    await user.click(screen.getByText("Write the script"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/ACME-1");
  });
```
Add `task` to that file's fixtures import.

Run: `pnpm --filter @hindsight-os/web test src/components/agents/agent-page src/components/settings src/components/command-palette`
Expected: FAIL: the agent page has no Documents tab and its Tasks tab shows the placeholder copy; the settings page renders no documents panel; the palette shows no task.

- [x] **Step 2: Agent page tabs**

In `apps/web/src/components/agents/agent-page.tsx`:
- Replace the import `import { ListChecks } from "lucide-react";` and the `EmptyState` import with:
  ```tsx
  import { DocumentsPanel } from "@/components/documents/documents-panel";
  import { TaskListView } from "@/components/task-list-view";
  ```
  (keep the other imports; `ListChecks` and `EmptyState` were only used by the placeholder tab).
- Replace the `<Tabs defaultValue="charter">…</Tabs>` block with:
  ```tsx
          <Tabs defaultValue="charter">
            <TabsList>
              <TabsTrigger value="charter">{t("charter")}</TabsTrigger>
              <TabsTrigger value="tasks">{t("tasks")}</TabsTrigger>
              <TabsTrigger value="documents">{t("documents")}</TabsTrigger>
            </TabsList>
            <TabsContent value="charter">
              {/* Keyed on the id, not updatedAt: a manager change must not discard an unsaved charter draft. */}
              <CharterEditor key={current.id} agent={current} />
            </TabsContent>
            <TabsContent value="tasks">
              <TaskListView
                companyId={company.id}
                slug={company.slug}
                filters={{ assignee: { kind: "agent", id: current.id } }}
                empty={{ title: t("tasksEmpty"), description: t("tasksEmptyHint", { name: current.name }) }}
              />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel ownerKind="agent" ownerId={current.id} />
            </TabsContent>
          </Tabs>
  ```

- Delete `tasksSoon` and `tasksSoonHint` from `agents.page` in `apps/web/src/messages/en.json` (nothing reads them now):
  ```bash
  grep -rn "tasksSoon" apps/web/src
  ```
  Expected: nothing.

- [x] **Step 3: Settings mount**

In `apps/web/src/components/settings/settings-page.tsx`, add `import { DocumentsPanel } from "@/components/documents/documents-panel";` and render the panel between the Memory card and the Delete card:
```tsx
      <MemoryCard company={company} />
      <DocumentsPanel ownerKind="company" ownerId={company.id} heading={t("documents.heading")} />
      <DeleteCompanyCard company={company} />
```

- [x] **Step 4: Palette task search**

`apps/web/src/lib/use-debounced-value.ts`:
```ts
import { useEffect, useState } from "react";

/** The value as it was `delayMs` ago; typing settles before a request is sent. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(handle);
  }, [value, delayMs]);
  return debounced;
}
```

In `apps/web/src/components/command-palette.tsx`:
- Add imports: `import { ListChecks } from "lucide-react";` (extend the existing lucide import to `Bot, Building2, ListChecks, Plus, Search`), `import { flattenTasks, useTasks } from "@/lib/api/tasks";`, `import { useDebouncedValue } from "@/lib/use-debounced-value";`.
- After `const agents = useAgents(…)` add:
  ```tsx
  const [query, setQuery] = useState("");
  const q = useDebouncedValue(query.trim(), 150);
  // Spec §8: task search. Two characters or more, debounced, through GET .../tasks?q=.
  const search = useTasks(companyId, { q }, { enabled: companyId !== "" && q.length >= 2 });
  const tasks = flattenTasks(search.data);
  ```
- Change `const go = (href: string) => { setOpen(false); router.push(href); };` to also `setQuery("")`, and reset the query when the dialog closes: `<CommandDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }} …>`.
- Change `<CommandInput placeholder={t("placeholder")} />` to `<CommandInput placeholder={t("placeholder")} value={query} onValueChange={setQuery} />`.
- Add a Tasks group after the Agents group:
  ```tsx
          {slug && tasks.length > 0 ? (
            <CommandGroup heading={t("tasks")}>
              {tasks.map((task) => (
                <CommandItem key={task.id} value={`task ${task.identifier} ${task.title}`} onSelect={() => go(`/c/${slug}/tasks/${task.identifier}`)}>
                  <ListChecks />
                  <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
                  <span>{task.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
  ```
- Update the file's doc comment to say navigation, agents, tasks, and companies.

- [x] **Step 5: Run tests, typecheck, lint, token lint**

Run: `pnpm --filter @hindsight-os/web test && pnpm --filter @hindsight-os/web typecheck && pnpm lint && pnpm lint:tokens`
Expected: **web 113** tests pass (previous 109 + agent page 2 + settings 1 + palette 1); typecheck exits 0; lint exits 0; token lint ok.

- [x] **Step 6: Visual check**

With `pnpm dev` running: open Wren Ito: the Tasks tab lists ACME-1 (assigned earlier); the Documents tab shows the panel; create "Style notes" there. Settings: the Documents panel sits between Memory and Delete company; create "Direction" with a markdown body and confirm it renders. ⌘K, type "scr": the Tasks group lists "ACME-1 Write the script"; Enter opens the task. Type "ACME-2": the identifier match works too.

- [x] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat(web): add agent tasks and documents tabs, the settings documents panel, and palette task search"
```

---

### Task 9: Remove the placeholders, run the whole gate, walk the acceptance path

**Files:**
- Delete: `apps/web/src/components/placeholder-page.tsx`, `apps/web/src/components/placeholder-page.test.tsx`, `apps/web/src/components/overview/placeholder-tile.tsx`
- Modify: `apps/web/src/messages/en.json` (delete the `placeholder` namespace), `README.md`

- [x] **Step 1: Delete the placeholders and their copy**

```bash
git rm apps/web/src/components/placeholder-page.tsx apps/web/src/components/placeholder-page.test.tsx apps/web/src/components/overview/placeholder-tile.tsx
grep -rn "placeholder-page\|placeholder-tile\|PlaceholderPage\|PlaceholderTile" apps/web/src
```
Expected: `git rm` lists the three files; the grep prints nothing (the four routes were replaced in Tasks 2, 3, 6, and 7).

Delete the `placeholder` object from `apps/web/src/messages/en.json`, then:
```bash
grep -n '"placeholder"' apps/web/src/messages/en.json; grep -rn 'useTranslations("placeholder")' apps/web/src
```
Expected: both print nothing.

- [x] **Step 2: Update the README**

Replace the "Web app" paragraph's route list in `README.md` with:
```md
Company pages live under `/c/<slug>/`: Inbox (tasks assigned to you and tasks in review, with the count in the sidebar), Overview (live counts and the activity feed), Agents and Org chart, Tasks (list and board, filters, task pages with the thread, documents, relations, and subtasks), Projects, Goals (tree, goal pages with stage tasks grouped by status), and Settings (company, disposition, memory, documents, delete). Press ⌘K for the command palette: pages, agents, tasks (search by title or identifier), and companies. Markdown documents with revision history live on tasks, goals, agents, and the company.
```

- [x] **Step 3: Run the whole gate**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0. Test totals: shared 52, db 9, hindsight-client 12, server 126, ui 16, **web 109** (113 from Task 8 minus the placeholder `it.each` 4), scripts 7; `token lint: ok (apps/web/src, packages/ui/src)`; `next build` lists `/[locale]`, `/[locale]/companies/new`, `/[locale]/c/[slug]/{overview,inbox,agents,agents/[agentId],org,tasks,tasks/[identifier],projects,projects/[projectId],goals,goals/[goalSlug],settings}`, and `/[locale]/dev/design`. (Server, shared, db, hindsight-client, ui, and scripts totals are the ones phases 3 and 4 left; if either merged with a different count, use the count on `main`.)

- [x] **Step 4: Walk the acceptance path end to end**

With `pnpm dev` running (and `pnpm hindsight:dev` optional) on a fresh database:
1. `http://localhost:3200` → create "Acme Video". Hire "Casey Morgan / CMO" and "Wren Ito / Staff writer" reporting to Casey.
2. Goals → Create goal "Launch video 1", target next month, owner Casey. Projects → Create project "Operations" (`OPS`), lead Casey, goal "Launch video 1".
3. Tasks → Create task "Write the script" (goal Launch video 1, priority High, assignee Wren): `ACME-1`. From the project page create "Book the studio": `OPS-1`. From the goal page create "Record voiceover": `ACME-2` under Triage.
4. Open ACME-1: set Status to In review; comment "Draft attached."; Documents tab → create "Script" with a `# Script` body; edit it with the summary "tightened intro"; History shows revisions 1 and 2 by Local Operator. Set ACME-2's parent to ACME-1 (on ACME-2's page); ACME-1 shows Subtasks · 1. Add a `blocks` relation from ACME-1 to OPS-1.
5. Inbox: "Awaiting review" lists ACME-1; the sidebar shows 1. Assign OPS-1 to Local Operator: the inbox and the count update.
6. Overview: Active agents 2, Open tasks 3, Awaiting you 2; the feed shows the comment, the status change, the assignment, and the relation rows with before/after values, each linking to its task.
7. Board view: ACME-1 under In review, ACME-2 under Triage, OPS-1 under Triage; reload keeps the board. Filter Assignee → Wren: ACME-1 only.
8. Wren's page: Tasks tab lists ACME-1; Documents tab: create "Style notes". Settings: create "Direction" under Documents. Goal page: Mark achieved; then Reactivate.
9. ⌘K → "voice" → ACME-2 → Enter opens it. Delete ACME-2 after confirming; ACME-1's Subtasks reads 0.
10. Toggle dark mode on the inbox, task page (thread, documents), board, goal page, and settings.

- [x] **Step 5: Commit and open the pull request**

```bash
git add -A apps/web README.md
git commit -m "chore(web): remove phase 4 placeholders now that every section has its page"
git log --oneline main..HEAD
```
Expected: nine commits from Tasks 1–9 in order. Open the PR from `foundation-phase-5` to `main` with a body that lists the task commits; after it merges, change this plan's **Status** line to "Implemented" in a `docs:` commit, as the earlier plans did.

---

## Done when

- `pnpm check` is green locally and in CI with the totals above; the web tests still need no database and no browser.
- `/c/[slug]/inbox` groups the items of `GET …/inbox` by reason, review first, with a reason chip on every row, and the sidebar's Inbox item shows the inbox size, refreshed by every task mutation.
- `/c/[slug]/overview` shows active agents, open tasks (not done or cancelled), and awaiting-you from `GET …/overview`, plus the 20 most recent activity rows rendered per kind with before/after values and a link to each task.
- `/c/[slug]/tasks` offers list and board views (remembered per viewer in `localStorage`), filters for status (multi), assignee (agent or person), project, goal, and search that reach the server as `status=…&status=…`, `assignee=kind:id`, `projectId`, `goalId`, `q`, pages through the cursor with Load more, and creates tasks through the Create task dialog (title, description, project, goal, priority, assignee, parent by identifier, due date).
- `/c/[slug]/tasks/[identifier]` resolves by identifier; edits title and description; shows the thread (the server's merge of comments and activity, ascending) with a composer and edit/delete of the operator's own comments; the context pane changes status, priority, assignee, project, goal, parent, and due date with one PATCH each, lists relations with the other task's identifier and adds/removes them with a kind, and summarizes subtasks; the Documents tab mounts the shared panel; delete is behind a confirm and returns to the list.
- `/c/[slug]/projects` lists key, name, status, goal, lead, target with the Create project dialog (key derived and overridable, must differ from the company key); `/c/[slug]/projects/[projectId]` shows the summary editor, the project's tasks (with Create task preset to the project), its goal, and editable status, goal, lead, and dates.
- `/c/[slug]/goals` renders the tree from `GET …/goals/tree` with the Create goal dialog (slug derived, parent, owner, target date); `/c/[slug]/goals/[goalSlug]` shows stage tasks grouped by status from `GET …/goals/by-slug`, the goal's documents, its projects, the description editor, owner/parent/target in the pane, and achieve/abandon/reactivate.
- One `DocumentsPanel` lists an owner's documents, renders the current revision as markdown (react-markdown + remark-gfm, no raw HTML, safe link protocols, token-only styling), creates a document with a derived key as revision 1, saves new revisions with an optional summary, lists revisions with their authors and marks the current one, shows an older revision read-only, renames via PATCH, and deletes behind a confirm; it is mounted on the task page, the goal page, the agent page, and the settings page.
- The agent page's Tasks tab lists tasks assigned to the agent through the `assignee` filter; ⌘K searches tasks by title or identifier through `GET …/tasks?q=` and opens the task.
- Every page has loading, empty, error, and populated states covered by Jest with `fetch` mocked; every component passes the token lint, renders status and priority through the `Badge` tone system, and carries at most one gradient button per view; every string is in `en.json`; no placeholder page or copy remains.

## Next plan

Phase 6: replace `createFakeHindsight()` with the client over the sibling checkout (`link:` dependency, `ensureBank`, bank stats, `countDocuments`) so the memory cards built in phase 4 show real numbers, add the health banner's live behaviour against a real outage, and run the Playwright flow through the pages built here: create company → settings memory card shows live bank stats → hire two agents with a reporting line → org chart → the report's memory scope card → create project and task → comment → thread shows comment and activity → Documents tab, create a document, write a second revision → revision history shows the operator as the author of both.
