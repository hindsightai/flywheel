# P9: the operator UI — the usability gaps against Paperclip, and the plan to close them

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: complete 2026-10-23; P9b (the board) and P9c (every company starts through the wizard) followed the same day.** A live comparison of the sprint board against Paperclip's found cards that still carried the blocked sentence and a priority pill, columns that stretched and rendered every card, empty columns at full width and no drag. `p9b/task-board` rebuilt `tasks/task-board.tsx` on the row vocabulary with fixed tinted columns, sticky glyph headers, paging at ten, lanes that fold to rails (a toolbar toggle folds every lane but In review and Blocked, remembered as `hos-tasks-board-lanes`) and native drag and drop that patches the status through `useMoveTask`. P9c: "Create company" from the switcher, the palette and the root fallback went to a bare form that made an empty company and left the operator on an empty dashboard, while the first-run wizard already hired a CEO, made a goal, a project and a first task and landed on it. Every path now goes to `/onboarding` (`/companies/new` redirects there, the form is gone), the wizard offers a way back to the company just left when one exists, and each step is one large question with its hint beneath, the way Paperclip asks it.  W1–W8 are implemented on `p9/operator-ui` (`28e6fa6` shell, `037776a` vocabulary, `73bfc94` reaction endpoint, `18916b7` tasks, `5487131` dashboard, `f0262be` agents, `10699b5` inbox, `e477ffb` audit hub, `33ba1d1` long tail) and W9's walk was repeated on the seeded Demo Studio company (eight agents, forty tasks over fourteen days, twenty runs, six routines, ten artifacts) at `http://localhost:3200`; screenshots are in `docs/superpowers/research/2026-10-23-p9-before-after/`, and each row below carries its verdict. The walk found one defect, fixed before the merge: the agent page's server route read its section list from a `"use client"` module, which reaches the server as a client reference, so every `/agents/<id>/<section>` address threw. The list now lives in `components/agents/agent-sections.ts`. The walk also tidied the feeds, which printed an absolute and a relative time on the same row. Originally proposed 2026-10-23, after a page-by-page walk of both products in Chrome: Paperclip at `http://localhost:3100` (company "Media Network", 25 agents, 318 tasks, 28 routines, 20+ artifacts) and Hindsight OS at `http://localhost:3200` (company "Marketing Team", 4 agents, 3 tasks, nothing else), both at 1440×900. That first walk also found four message keys the product printed as themselves (`task.tabBrowser` on the task page's fourth tab, two connector blurbs, the invite role picker's label); those are fixed in `ec63b36`, and the jest translation mock now fails any test that asks for a key en.json lacks, so that class of bug cannot ship again.

**Goal:** An operator who has used Paperclip opens Hindsight OS and finds it at least as fast to scan, as quick to act in, and as pleasant to look at — without copying a line of Paperclip's code, copy, assets or names. Concretely: ten things in the sidebar instead of twenty-five; a dashboard that shows who is working on what and how the fortnight went; a task list that reads like a list and a task page that reads like a conversation; agents that look like someone; one visual vocabulary for status, time and identity used identically on every page.

**Architecture:** No server concept changes. Six things change in `apps/web` and `packages/ui`: (1) the shell — the sidebar becomes the brand and company home, with ten entries in three groups, a "New task" and "Search" at the top, recent tasks, and the account at the bottom; the global header goes and each page gets a slim contextual header; (2) a small set of new primitives in `packages/ui` that every list then uses — `StatusGlyph`, `RelativeTime`, `Identity` (the agent mark), `SectionLabel`, `Toolbar`, `SubNav`; (3) the dashboard gains a running-agents strip, four tiles with sub-lines, three fourteen-day charts and a recent-tasks column, fed by one new read endpoint; (4) the task list and task page are rebuilt on the primitives — grouped, dense, glyph-led rows; a conversation thread with a pinned composer and a grouped properties rail; (5) agents get an identity, a list with harness and last run, a detail page with a left sub-nav; (6) the long tail — audit hub, inbox rows, routines, artifacts, skills, connectors — adopt the same vocabulary. A settings area with its own left nav absorbs the eight system pages that are nav items today.

**Tech Stack:** Next 16 app router, next-intl, TanStack Query, Tailwind v4 with the token file in `packages/ui/src/tokens.css`, Radix-based primitives in `packages/ui/src/components`, lucide icons, Jest + Testing Library for the web, Vitest for the server. No new dependency: the three dashboard charts are stacked bars drawn in SVG (decision D4).

---

## What the walk found

Each row is something Paperclip did better when this was written. "Ours" is what Hindsight OS did then; the fix column names the workstream below; the last column is the verdict after W9's walk — `closed` (the gap is gone), `partly` (narrowed, with what remains), `open` (deliberately not done, see Decisions).

### Navigation and information architecture

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| N1 | **Ten sidebar entries in three groups.** Top: New task, Search, Dashboard, Inbox (with a count). WORK: Tasks, Projects, Routines, Artifacts. ORG: Agents, Skills, Connectors, Audit. Everything fits at 900px with room to spare. | **Twenty-five entries.** The "system" group (Tools, Environments, Secrets, People, Settings) is below the fold at 900px; the viewer has to scroll the sidebar to find Settings. Inbox, Approvals, Decisions, Overview are four entries for what is one "what needs me" question. Learnings, Status, Goals, Chats, Cases, Pipelines, Activity, Costs each get a top-level slot. | W1  closed — ten entries in three groups; the rest fold into hubs and the settings area |
| N2 | **Secondary surfaces are tabs inside a hub.** Audit → Activity, Runs, Costs, Budgets, Timeline. Agents → list or org chart via a toggle. Projects → Tasks, Configuration, Budget. | Activity, Costs and Org chart are three nav items; Learnings a fourth. Each is a separate page with its own header. | W1, W7  closed — `/audit` has eight tabs; agents list ↔ chart; the old routes redirect |
| N3 | **Settings is a place**: its own left nav (General, Profile, Members, Secrets, Environments, Access, Export, Import, Experimental, Plugins, Adapters) with a "Back to app" link. | Settings is one page with four pill buttons (Export, Import, Plugins, Supervisor) in its header, and five other configuration pages are top-level nav items. | W1  closed — `/settings` has its own left nav (Company, Data, Extend, Instance) and a back link |
| N4 | **The two most frequent actions are in the sidebar**: New task and Search, above the fold, on every page. | Create task exists only on the Tasks page. Search is a header button. | W1  closed — New task (⌘⇧N) and Search (⌘K) sit at the top of the sidebar on every page |
| N5 | **Recent tasks in the sidebar** — the last few opened, one click to return. | Nothing. The command palette remembers nothing either. | W1  closed — the last five opened tasks, per company, in the sidebar and the palette |
| N6 | **The company is the sidebar's header** (avatar, name, switcher) and **the person is its footer** (avatar, name, menu with Settings, Invite, Documentation, theme switch). The content area starts at the top of the window. | A 56px global header carries the wordmark, "OS", the company pill, search, theme, account. The account menu says "No sign-in needed yet". The sidebar below repeats the structure. | W1  closed — company header, account footer, no global header inside a company |
| N7 | **Each page has a slim contextual header**: the section in small caps, a breadcrumb for detail pages (`TASKS › Upload: De Beers … MEDA-168`), and page-level controls on the right (collapse the rail). | The page title is repeated inside the content as an 18px heading with a sentence under it, on every page, including ones where the sentence says nothing ("Every task in the company, newest first."). | W1  closed — `PageHeader` with small-caps section, breadcrumb on detail pages, controls on the right |
| N8 | **Search is a page as well as a palette**: result tabs (All, Tasks, Comments, Documents, Artifacts, Agents, Projects), filter syntax chips, identifier jump. | ⌘K palette over nav items and tasks. | W1 (palette), W7 (page, later)  partly — the palette jumps to identifiers and remembers recents; a search page is W7's later item and not built |

### The dashboard

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| D1 | **A strip of agent cards at the top: who did what, how long ago**, with the task and its identifier, and "46 more active/recent runs". The first thing an operator sees is the company moving. | "Live runs" is an empty-state card unless something is running this second. | W3  closed — the agent strip with the last run's task and "N more runs this week" |
| D2 | **Four tiles with a sub-line each**: 25 Agents enabled / 0 running, 6 paused, 0 errors; 0 Tasks in progress / 31 open, 1 blocked; $0.00 Month spend / Unlimited budget; 1 Pending approvals / Awaiting board review. | Three tiles, no sub-lines: Active agents, Open tasks, Awaiting you. | W3  closed — four tiles, each with a sub-line |
| D3 | **Three fourteen-day charts**: run activity by outcome, tasks by status, success rate. | None. | W3  closed — three fourteen-day SVG charts from `GET …/overview/series` |
| D4 | **Recent activity and recent tasks side by side**, each row with an avatar, actor, verb, task, identifier, relative time. | One full-width activity list with absolute timestamps ("Oct 20, 2026, 5:20 PM"). | W3  closed — activity and recent tasks side by side, faces, relative time; the feed no longer repeats the absolute time |

### Tasks

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| T1 | **Rows are 36px, grouped under day dividers (TODAY), led by a status glyph** (a ring for in progress, a check for done, a dashed ring for backlog), title, then identifier in mono and relative time on the right. Fifteen tasks fit above the fold. | A table with a header row; 60–110px rows because the blocked sentence wraps to three orange lines under the title; status and priority as pill badges; assignee as a chip; a Due column that is "—" for every row. Three tasks fill the fold. | W4  closed — 36px glyph-led rows under day dividers; twenty fit at 900px |
| T2 | **A toolbar of icon buttons**: list / board / tree / columns views, filter, sort, group, plus an inline search. | Search box, Status filter button, three selects (Any assignee, Any project, Any goal), a checkbox, list/board toggle. | W4  closed — search, list/board/tree segment, Filters popover, sort and group menus |
| T3 | **Tree view with collapsible subtasks** (used on the project page). | Flat list; subtasks only visible in the task's rail. | W4  closed — `TaskTree` with collapsible subtasks |
| T4 | **The task page is a conversation.** The description is the first message; each agent turn is a block with avatar, name, time, "Worked ›" disclosure for its run, thumbs up/down and copy; the pending question or approval is a card floating above a composer that says "Message ‹agent› — describe what you want done…" with the agent and model pickers in it. The breadcrumb header carries the identifier. | Back-to-tasks line, title, "Label" chip, a description card, then four tabs (Thread, Documents, Files, Browser) with the thread under the first; the pending question is a full-width form at the top that pushes everything else down; the composer is at the bottom of the thread. "Delete task" is the only button in the header. | W4  closed — description first, agent turns with face, time, folded run, thumbs and copy; pinned composer |
| T5 | **The properties rail is grouped and inline**: WORK (status, assignee, model, project, labels), RELATIONSHIPS (parent, blocked by, blocking, subtasks), EXECUTION (reviewers, approvers, monitor, watchdog), ABOUT (originating, started, created). Values are chips you click; the rail has a Tasks tab and can be hidden or widened. | Six stacked labelled `<select>` controls, then Parent, Due date, Cost, Subtasks. | W4  closed — WORK / RELATIONSHIPS / MONITOR / ABOUT with chip-styled values and a Subtasks tab; rail hides as a sheet |
| T6 | **New task is a quick composer**: a floating popover anywhere in the app with a project picker, one text field, an agent + model picker and a send button. | A modal with Title, Description, "Markdown.", a More disclosure, Cancel / Create task. | W4  closed — `QuickTask` popover with a remembered assignee |

### Agents

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| A1 | **Every agent has a face**: a two-colour gradient mark with a tiny smile, one of ten palettes, used at every size from the sidebar strip to the detail hero. It makes the company feel inhabited. | Initials on the brand gradient, every agent the same blue-teal. | W2, W5  closed — `Identity`, ten palettes, one drawn mark at every size |
| A2 | **The list shows what runs the agent**: name, role – title, model and harness in mono, last run relative, status pill; tabs All / Active / Paused / Error; a list / org-chart toggle; a count. The whole row is the link. | Name, role badge, title, status, manager. No model, no harness, no last activity, no filters. Only the name is a link. | W5  closed — name, role · title, harness and model in mono, last run, status; tabs; count; the row is the link |
| A3 | **The detail page has a left sub-nav** (AGENT: Overview, Instructions, Skills; RUNTIME: Harness, Secrets & variables, Tools, Channels; GOVERNANCE: Permissions, API keys, Revisions; AUDIT: Activity, Runs, Costs, Budgets), a hero with the face, harness and title, and an action row (Assign task, Run now, Run with trace, Pause, …). Overview opens on the latest run's summary and Identity / Harness cards. | A horizontal tab strip (Charter, Tasks, Runs, Documents, Trust, Tools, Budget), the charter textarea first, Pause / Wake / Retire agent in the header. | W5  closed — hero over a left sub-nav; each section is an address (the route defect found in W9 is fixed) |
| A4 | **The org chart is a pannable graph** of the faces. | An indented card list. | W5 (optional, D6)  open — deferred by D6; `?view=chart` shows the indented tree |

### Inbox, approvals, decisions

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| I1 | **One dense list**: glyph, title, one pill ("Needs decision"), the responsible person, identifier, "stopped 21m". Tabs Mine / Recent / Unread / Blocked / All, a search box, filter / group / columns / sort icon buttons. | Decisions as large cards with a Details disclosure and an Answer button; tasks as cards with five pills each (Needs you, Agent stopped, stopped 2d, Urgent, Blocked). Approvals and Decisions are separate pages and nav items. | W8  closed — one dense list with Mine / Recent / Unread / Blocked / Approvals / Decisions / All and a search box |

### The long tail

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| L1 | **Routines**: rows with name, project dot, agent face, last run + outcome, a Run now button, an On/Off switch, a kebab; folders; sort and group; "View all runs". The detail page has a left sub-nav (Overview, Triggers, Variables, Delivery, Secrets / Runs, Activity), a header with History, Edit, Run now, Active switch, and four stat cards (State, Triggers, Next run, Last run). | "New routine" is a disclosure row that looks like a collapsed section; the list is unverified with data; the detail page exists with sections. | W6  closed — rows with switch, face, last run and outcome, next due, Run now; detail has a left sub-nav |
| L2 | **Artifacts**: a grid of preview cards — image thumbnail or the first lines of text — with a count badge, identifier and task title; type chips. | Filter chips and an empty state; unverified with data. | W6  closed — preview cards grouped by task; verified with the ten seeded artifacts |
| L3 | **Skills**: cards with a coloured letter mark, mono name, source, description, "Enabled for N agents", Installed badge; left sub-nav Installed / Discover / Sources / My skills; sort and source filters. | Installed / Discover pills, three sort pills, an empty state with "Install the shipped set". | W6  partly — left sub-nav Installed / Discover / Sources and the sort row; cards keep the existing layout, and the empty state still shows a filled sort pill beside the primary (V6) |
| L4 | **Connectors**: left sub-nav Browse / Review; source tabs; rows with the provider's logo, one line, a Connect button; connected accounts listed under their provider. | Aggregator cards, then channels, then a browse list of 1,622 services with a "Checking which services you have already connected — 32 of 1567" progress line. | W6  closed — Connections / Browse / Channels / Assistants on a left sub-nav; one primary |
| L5 | **Audit hub**: tabs Activity / Runs / Costs / Budgets / Timeline; Activity vs Agent actions segmented control; a filter row (agent, responsible user, action, entity, from, to); Export CSV; rows with face, actor, verb, entity link, the event name in mono, "View run". | Activity page with Runs / Timeline / Agent actions tabs; the runs table has no agent column and no filters; Costs is a separate page. | W7  partly — the hub, its tabs and the runs table with the agent's face; the filter row and CSV export are not built |

### The visual system

| # | Paperclip | Ours | Fix | After W9 |
|---|---|---|---|---|
| V1 | **Dark by default**, light available from the account menu. Greys are one consistent ramp; surfaces are flat with hairline borders; nothing is rounded past 8px. | Light by default, dark available from a header toggle. Dark mode exists and reads well; light is the one that looks unfinished. Cards are 16px radius with a visible border on a grey page. | W2, D1  closed — one grey ramp, flat surfaces, 12px cards; the theme follows the system by default (D1) and switches from the account menu |
| V2 | **Status is a glyph in lists and a pill only in detail.** The same five glyphs on the dashboard, the list, the inbox, the project tree. | Status is a pill badge everywhere, beside a priority pill, beside an assignee chip. A list row carries three badges. | W2  closed — glyphs in every list, pills only on detail pages |
| V3 | **Time is relative** ("21m ago", "stopped 2h") everywhere a list shows it, absolute on hover. | Absolute everywhere ("Oct 20, 2026, 5:20 PM"), 22 characters per row. | W2  closed — `RelativeTime` in every list, absolute in the title |
| V4 | **Section labels are small caps** (AGENTS, RECENT ACTIVITY, WORK, RELATIONSHIPS) and the only heading style on most pages. | Mixed: 18px page titles with sentences, 11px small caps for some sections, 16px bold for cards, bare sentences for others. | W2  closed — `SectionLabel` is the section heading; the page title lives only in the header |
| V5 | **The active nav item is a quiet filled row.** | The active nav item is the brand gradient at full saturation with white text, the loudest element on every page. | W2  closed — a quiet filled row |
| V6 | **One primary action per screen**, dark on dark. | Several pages have two or three filled teal buttons (Tasks: Create task + the active view toggle; Agents: Hire agent; Skills: Installed pill + Most agents pill + Install the shipped set). Disclosure rows ("› New routine", "› File a case", "› Raise a decision") stand in for buttons. | W2  partly — one filled primary per header, linted; the Skills empty state keeps a filled sort pill beside it |
| V7 | **Blocked reasons are one glyph and one pill in the list**; the sentence lives on the task. | The full blocked sentence (up to three lines, orange) is printed under the title in the list, the inbox, the agents table and the overview. | W2, W4  closed — glyph and pill in lists, the sentence on the task |

---

## Deliberately out of scope

| Not in P9 | Why |
|---|---|
| Copying Paperclip's copy, icons, avatar art, colours or component code | Clean-room rule. Every row above describes behaviour; every design below is ours. |
| A search page with result tabs and query syntax (N8) | The palette gets recents and agents now; a page is a later slice once there is content worth searching. |
| Folders for routines | A grouping control over a list of 28; ours has none yet. |
| Mobile layouts | The rail already collapses below `md`; nothing here is mobile-specific. |
| Changing any server concept, route or table | Everything here is presentation and one read endpoint. |

## Conventions for every task

- Work from `/Users/christopher/repos/hindsight-os` on branch `p9/operator-ui`, cut from `develop`. **Never run `pnpm db:reset`.** Never touch ports 3100 or 5432–5436; the dev DB is on 5440. Never kill a process you did not start.
- Gate before every merge to `develop`: `npm run typecheck`, `npx eslint .` (11 pre-existing warnings), `npm run lint:tokens`, `npx jest` in `apps/web`, the server shards if a route changed (one at a time, `NODE_OPTIONS=--max-old-space-size=3072 npx vitest run --shard=k/3`), `npm run build`.
- Every visual change lands with a Jest test that asserts the structure (what is rendered, in what order, with what role), not pixels. The translation mock now fails on a missing key; new copy goes in `en.json` first.
- Commit author `Chris Latimer <chris.latimer@vectorize.io>` via `git -c user.name=… -c user.email=… commit -F <file>`; no trailers of any kind.
- Design values come from `packages/ui/src/tokens.css`. No hex, no raw px in components beyond the sizes the Kit already fixes. `npm run lint:tokens` enforces it.
- Read Paperclip's running UI for behaviour when a row above is unclear; never open its `ui/src` for anything but confirming a behaviour.

## File structure

New in `packages/ui/src/components/` (each with a test):

- `status-glyph.tsx` — the five task-status marks and the four run-status marks, 16px, colour from the status tokens.
- `relative-time.tsx` — `<time dateTime>` with "21m", "2h", "3d", "Oct 12" and the absolute value in `title`; re-renders on a shared one-minute tick.
- `identity.tsx` — the agent mark: a two-stop gradient chosen from ten palette tokens by a stable hash of the agent id, a simple geometric "face" (two dots and an arc, drawn in SVG, ours), sizes xs–xl; people keep initials (`avatar.tsx`).
- `section-label.tsx` — the 11px small-caps heading, optional count, optional trailing action.
- `toolbar.tsx` — a row that holds a search input, segmented icon groups and icon buttons with the Kit's spacing.
- `sub-nav.tsx` — the vertical grouped sub-navigation used by settings, agent detail and routine detail.
- `sparkbar.tsx` — a token-coloured stacked bar chart over N buckets, SVG, no dependency (see D4).

New in `apps/web/src/components/`:

- `shell/sidebar.tsx` (replaces `app-sidebar.tsx`), `shell/sidebar-company.tsx`, `shell/sidebar-account.tsx`, `shell/recent-tasks.tsx`, `shell/page-header.tsx` (replaces `PageHeader` in `app-shell.tsx`), `shell/quick-task.tsx` (the composer popover).
- `settings/settings-layout.tsx` + `app/[locale]/c/[slug]/settings/layout.tsx`.
- `overview/agent-strip.tsx`, `overview/overview-charts.tsx`, `overview/recent-tasks.tsx`.
- `tasks/task-rows.tsx` (replaces `task-table.tsx` for the list), `tasks/task-tree.tsx`, `tasks/task-conversation.tsx` (replaces `task-thread.tsx`), `tasks/task-composer.tsx`, `tasks/task-rail.tsx` (replaces `task-properties-pane.tsx`), `tasks/task-toolbar.tsx`.
- `agents/agent-rows.tsx` (replaces `agents-table.tsx`), `agents/agent-hero.tsx`, `agents/agent-layout.tsx` + `app/[locale]/c/[slug]/agents/[agentId]/[section]/page.tsx`.
- `audit/audit-hub.tsx` (replaces `activity/activity-hub.tsx`), `audit/audit-filters.tsx`.

Modified: `nav-items.ts` (ten items, three groups, a `system` group that becomes the settings sub-nav), `app-shell.tsx` (no header inside a company), `command-palette.tsx` (recents, agents), `inbox/inbox-page.tsx`, `routines/*`, `artifacts/artifacts-page.tsx`, `skills/skills-page.tsx`, `connectors/connectors-page.tsx`, `lib/format.ts` (relative time), `messages/en.json`.

Server: `routes/overview.ts` gains `GET /companies/{id}/overview/series?days=14` (runs by outcome per day, tasks by status per day, success ratio per day) and the overview gains `agentsByStatus.running`, `agentsByStatus.error`, `tasksBlocked`, `spendMonthCents`, `budgetMonthCents`, `pendingApprovals`. One Zod contract in `packages/shared/src/api/overview.ts`; the OpenAPI path and component catalogues updated.

---

## W1: The shell — ten things in the sidebar, no global header

Fixes N1–N7.

### Task 1.1: the nav list

`nav-items.ts` becomes three groups and a settings list:

- **top** (no label): `new-task` (opens the quick composer, Task 4.6; until then the dialog), `search` (opens the palette), `overview` (relabel to "Dashboard"), `inbox` (count).
- **work**: `tasks`, `projects`, `routines`, `artifacts`.
- **company**: `agents`, `skills`, `connectors`, `audit`.
- **settings** (not rendered in the sidebar; the settings layout renders it): `general` (today's settings page), `people` (settings/access), `secrets`, `environments`, `tools`, `export`, `import`, `plugins`, `supervisor`, `instance`.

Where the removed items go (each keeps its route; nothing is deleted):

| Today's item | Reached from |
|---|---|
| Approvals, Decisions | Inbox tabs (W8). The inbox count already includes both. |
| Org chart | Agents page view toggle (W5). |
| Cases, Pipelines | Work group under Projects as a tab ("Pipelines") on the projects page; a case is one request so `/cases` stays and is linked from the pipelines tab. **D2 asks whether Cases earns its own entry.** |
| Learnings, Activity, Costs, Status | Audit hub tabs (W7). Status cards become the audit hub's "Watch" tab. |
| Goals | Projects page tab. |
| Chats | Agents page: a "Chat" action on each agent row and in the hero; `/chats` stays as the list of open chats, linked from the agents toolbar. |
| Tools, Environments, Secrets, People, Settings | Settings area (Task 1.3). |

The command palette keeps a "Go to" group listing **every** route including the folded ones, so nothing becomes unreachable by keyboard.

- [ ] Rewrite `NAV_ITEMS` with the four groups; export `SETTINGS_ITEMS`.
- [ ] Update `nav-items` tests and `app-sidebar.test.tsx`'s list (the test asserts the exact id order).
- [ ] `en.json` `nav.*`: add `dashboard`, `newTask`, `search`, `audit`; keep the others for the palette.

### Task 1.2: the sidebar

`shell/sidebar.tsx`: 240px expanded, 56px collapsed, card surface, hairline right border.

- Header: the company — `Identity`-style square mark from the company name (our own: initial letter on a palette gradient), the name, a chevron; click opens the switcher (today's `company-switcher.tsx` content, plus "Create company", "Invite", "Sign out").
- Top group: New task (pencil icon), Search (with ⌘K hint on hover), Dashboard, Inbox with the count right-aligned in a pill.
- WORK and COMPANY groups with `SectionLabel`.
- RECENT TASKS: the last five task identifiers the viewer opened in this company, stored in `localStorage` under `hos-recent:<companyId>`, written by the task page on mount, rendered as title-only rows that truncate.
- `RunningSignal` stays, above the footer.
- Footer: the person — avatar, name, a flag icon for feedback is **not** copied; instead a single `…` opens the account menu: Settings, Invite people, Documentation, Theme (Light / Dark / System), Sign out. In no-auth local mode the name is "Operator" and the menu's first item is "Create your account".
- The active item: `bg-accent text-foreground font-medium`, no gradient (V5). The brand gradient is reserved for identity and the one primary button.
- Collapse control moves into the page header's left edge (Task 1.4); the sidebar's own footer no longer carries it.

- [ ] Build `sidebar.tsx`, `sidebar-company.tsx`, `sidebar-account.tsx`, `recent-tasks.tsx`; tests for order, count, recents, active state.
- [ ] `app-shell.tsx`: inside a company render no `AppHeader`; outside (onboarding, `/companies/new`, `/me`) keep a bare header with the wordmark.
- [ ] Delete `app-sidebar.tsx`, `app-header.tsx` once nothing imports them.

### Task 1.3: the settings area

`app/[locale]/c/[slug]/settings/layout.tsx` wraps every settings route in `settings-layout.tsx`: a 220px `SubNav` on the left (groups COMPANY: General, People, Secrets, Environments, Tools; DATA: Export, Import; EXTEND: Plugins, Supervisor; INSTANCE: Instance settings, Instance plugins) and the page on the right. A "← Back to ‹company›" link at the top of the sub-nav. The moved pages (`tools`, `environments`, `secrets`) get thin redirect routes from their old URLs to `/settings/<x>`.

- [ ] Routes and redirects; `settings-layout.tsx`; move the four pill buttons off the settings page header.
- [ ] Tests: the sub-nav lists the items; each old URL redirects.

### Task 1.4: the page header

`shell/page-header.tsx`: a 48px row, sticky at the top of `main`, hairline bottom border, card surface. Left: the sidebar collapse toggle (icon only), then the section name in `SectionLabel` style, then a breadcrumb for detail pages (`›`, title, identifier in mono). Right: page actions (icon buttons and at most one primary). The 18px in-content title and its sentence go away on list pages; detail pages keep a proper title in the body (the task title is editable there). The `description` prop is removed; where a sentence was genuinely useful (Environments: "Where this company's work runs.") it moves into the empty state.

- [ ] Build it; convert every page under `/c/[slug]` to use it; delete `PageHeader` from `app-shell.tsx`.
- [ ] `page-header.test.tsx`: breadcrumb order, one primary at most (a test that counts `variant="default"` buttons in `actions`).

### Task 1.5: the palette

`command-palette.tsx`: add a RECENT group (the recents from Task 1.2), an AGENTS group (names, go to the agent), and list every route in GO TO including settings and the folded pages. Typing an identifier (`MARKET-12`) puts "Open MARKET-12" first.

- [ ] Implement; extend `command-palette.test.tsx`.

---

## W2: The vocabulary — six primitives and the rules for using them

Fixes V1–V7 and makes W3–W8 cheap.

### Task 2.1: `StatusGlyph`

Task statuses: `backlog` dashed ring (muted), `todo` ring (muted), `in_progress` ring with a dot (info), `in_review` ring with a dot (a violet `--status-review` token, new), `blocked` ring with a bar (danger), `done` check in a ring (success), `cancelled` ring with a diagonal (muted). Run statuses: queued, running (pulsing dot), succeeded, failed, cancelled. 16px, `aria-label` from `en.json`. `TaskStatusBadge` stays for detail pages and the rail.

- [ ] Tokens: `--status-task-*` and `--status-run-*` in `tokens.css` (light and dark), mapped from the existing semantic colours plus the one new review hue.
- [ ] `status-glyph.tsx` + test (one glyph per status, label present).

### Task 2.2: `RelativeTime`

`formatRelative(iso, now)` in `packages/ui/src/lib/utils.ts`: under a minute "now"; minutes "Nm"; hours "Nh"; days "Nd" up to 7; then the Kit's short date; with `ago` optional. The component renders `<time dateTime title>` and subscribes to a module-level 60-second ticker so a page of 200 rows has one interval. Lists use `RelativeTime`; detail metadata keeps `formatDateTime`.

- [ ] Implement + test (boundaries, title holds the absolute string).

### Task 2.3: `Identity`

Ten palette tokens `--identity-1a/1b … --identity-10a/10b` (ours; chosen for contrast against both themes), `identityPalette(id)` by FNV-1a hash. The mark is a rounded square (not a circle — people are circles) with the gradient and a small SVG face drawn from two 1.5px dots and a 2px arc in `--fg-on-accent` at 70% opacity. Sizes `xs 20 / sm 24 / md 32 / lg 48 / xl 72`. `aria-label` is the agent's name.

- [ ] Tokens, `identity.tsx`, test (stable palette for an id, label).
- [ ] `ActorChip` renders `Identity` for agents and `Avatar` for people.

### Task 2.4: `SectionLabel`, `Toolbar`, `SubNav`

- `SectionLabel`: `h2`, 11px, semibold, `tracking-wide`, uppercase, muted; optional `count` in tabular nums; optional `action` slot right-aligned.
- `Toolbar`: a flex row, 8px gap, with `Toolbar.Search` (an input with the search icon, 240px), `Toolbar.Segment` (a Radix toggle group of icon buttons), `Toolbar.Button` (icon button with tooltip). Used by tasks, inbox, agents, audit, artifacts.
- `SubNav`: groups with `SectionLabel`, items with icon + label, active state as in the sidebar; renders `Link`s.

- [ ] Build the three + tests.

### Task 2.5: the rules, written down and linted

`packages/ui/DESIGN.md` (ours; the code already cites a DESIGN.md that is not in this repo — this makes the reference real):

1. Lists use glyphs and relative time; detail pages use badges and absolute time.
2. One filled primary button per page header; everything else is `outline`, `ghost` or an icon button.
3. Section headings are `SectionLabel`; page titles live in the page header, not the body.
4. A blocked reason is a glyph and a pill in a list; the sentence is on the task page and in the inbox row's `title`.
5. Agents are `Identity`; people are `Avatar`.
6. Cards are 12px radius (`--radius-lg`); surfaces separate by a hairline or by spacing, not both.
7. Nothing but identity and the primary button paints the brand gradient.

`lint:tokens` (`scripts/check-design-tokens.mjs`) gains two checks: no `rounded-[16px]` outside `tokens.css`, and no `bg-primary-gradient` outside `identity.tsx`, `avatar.tsx`, `button.tsx`.

- [ ] Write it; extend `scripts/check-design-tokens.mjs`; fix what it flags (`EmptyState`, `StatTile`, `PageSkeleton` go to 12px).

### Task 2.6: light theme pass

The light theme is where the product looks unfinished (V1). On `tokens.css`: page background one step lighter than card so cards read as surfaces without needing a strong border; `--border` down to 8% ink; `--muted-foreground` to a 4.6:1 grey; input borders at `--border`, not darker. Dark theme untouched except the new tokens. **D1 decides the default.**

- [ ] Adjust tokens; screenshot both themes on five pages into `docs/superpowers/research/2026-10-23-p9-before-after/` for the review in W9.

---

## W3: The dashboard

Fixes D1–D4.

### Task 3.1: the overview series endpoint

`GET /companies/{id}/overview/series?days=14` → `{ days: [{ date, runs: { succeeded, failed, cancelled, other }, tasks: { backlog, todo, in_progress, in_review, blocked, done, cancelled }, successRate: number|null }] }`. Computed from `runs` (by `finishedAt` day) and `task_activity` status transitions (tasks by status at end of each day; fall back to created/updated when activity is sparse). Extend `OverviewSummary` with `agentsByStatus.running|error`, `tasksBlocked`, `spendMonthCents`, `budgetMonthCents|null`, `pendingApprovals`.

- [ ] Contract in `packages/shared/src/api/overview.ts`; service + route; `routes/overview.test.ts` with a seeded fortnight; OpenAPI catalogues; `ROUTE_CAPABILITIES`.

### Task 3.2: the page

Order top to bottom: `AgentStrip` (the four most recent runs: `Identity`, agent name, `StatusGlyph`, task title, identifier, "Finished 21m ago"; "N more" linking to Audit › Runs; when a run is live its card pulses and says "Working on …"); four `StatTile`s with a `sub` line (the tile gains a `sub?: string` prop); three `Sparkbar` charts (Run activity by outcome, Tasks by status, Success rate) each with a legend of token-coloured dots; then RECENT ACTIVITY (left, `ActivityLine` with `Identity` and `RelativeTime`) and RECENT TASKS (right, `TaskRows` compact).

- [ ] `agent-strip.tsx`, `overview-charts.tsx`, `recent-tasks.tsx`; rewrite `overview-page.tsx`; tests for each block and for the empty company (strip shows the empty state that hires and creates, as today).

---

## W4: Tasks

Fixes T1–T6 and V7 in lists.

### Task 4.1: `TaskRows`

Replaces the table on `/tasks`, the project page and the agent Tasks tab. A row: `StatusGlyph`, title (one line, truncates), a `BlockedPill` when blocked (hover shows the sentence), then right-aligned `Identity`/`Avatar` of the assignee (xs), identifier in mono muted, `RelativeTime` of `updatedAt`. 36px. Rows group under day dividers (Today, Yesterday, then the date) by `updatedAt`; grouping is a toolbar option (None / Day / Status / Assignee / Project). The whole row is a link; keyboard focus ring on the row.

- [ ] `task-rows.tsx` + test (grouping, order, truncation, link target); `BlockedReasonLine` leaves lists.

### Task 4.2: `TaskTree`

The same row with a disclosure caret and 20px indent per level, built from `parentId`. Default-expanded one level. Used on the project page and as the "Tree" view on `/tasks`.

- [ ] `task-tree.tsx` + test; `task-view.ts` gains `tree`.

### Task 4.3: the toolbar and views

`task-toolbar.tsx` on `/tasks`: `Toolbar.Search`, view segment (list / board / tree), filter popover (status, assignee, project, goal, "hide routine runs" — the four controls that were inline), sort menu (Updated / Created / Priority / Due), group menu. Quick views as URL `?view=`: Active (todo + in progress + in review + blocked), Backlog, Done, All, Recent — rendered as tabs under the page header, like the inbox.

- [ ] Build; `tasks-page.tsx` uses it; tests for the views and that filters survive a reload (URL).

### Task 4.4: the task page as a conversation

`task-conversation.tsx` replaces `task-thread.tsx`'s rendering (keeps `mergeRuns`):

- The description is the first entry, authored by the creator, with an Edit affordance; collapsed to six lines with "Show more" when long.
- A comment: `Identity`/`Avatar`, author name, `RelativeTime`; body as markdown; on hover a quiet row of icon buttons: copy, thumbs up, thumbs down (a new `POST /tasks/{id}/comments/{commentId}/reaction` that reaches `retainOperatorFeedback` in `services/tasks.ts`, which already turns an operator's comment into memory; the reaction is one sentence naming the comment and the verdict), edit/delete for the viewer's own.
- A run: one line "Worked · 1m 46s · $0.70" with a `StatusGlyph`, a disclosure that opens today's `LiveRunBlock`; live runs are open by default.
- Activity rows stay as today's muted single lines.
- The pending interaction (question, approval, decision) is a card **pinned above the composer**, not at the top of the page; `TaskActionStrip`'s content moves into it.
- `task-composer.tsx` pinned to the bottom of the column: a textarea with the placeholder "Message ‹assignee› — say what you want done", an attach button, the assignee shown as `Identity` + name on the right with a chevron that opens the assignee picker, and a send button. Sending posts a comment; when the task has no assignee the composer offers "Assign and send".
- The Documents, Files and Browser tabs become icon-labelled buttons in the page header's right side that open a side sheet (the `Sheet` primitive) so the conversation keeps the width.
- "Delete task" moves into a `…` menu in the page header with Copy link and Copy identifier.

- [ ] Build; tests: entry order, pinned card, composer placeholder names the assignee, feedback buttons call the route, delete is behind the menu.

### Task 4.5: the rail

`task-rail.tsx` replaces `task-properties-pane.tsx`: 300px, hidden below `lg`, toggled by an icon in the page header. Two tabs: Properties and Subtasks. Properties in four groups with `SectionLabel`: WORK (Status, Assignee, Priority, Project, Goal, Labels, Due), RELATIONSHIPS (Parent, Blocked by, Blocking, Subtasks count), MONITOR (today's `TaskMonitor` sentence and Check now; Cost), ABOUT (Created by, Created, Started, Updated). Each value is a chip-styled button that opens the same `Select`/`Popover` as today; nothing is a bare `<select>`.

- [ ] Build; tests for the group order and that each editable value opens its control.

### Task 4.6: the quick composer

`shell/quick-task.tsx`: the sidebar's New task opens a popover (480px, centred under the top of `main`) with one field ("Describe the task…"), a project chip, an assignee chip (defaults to the last assignee used), and Send; ⌘⇧N opens it from anywhere. Enter sends; Shift+Enter newlines. "More options" switches to today's dialog with the same values carried over. The first line becomes the title when the text has a newline; otherwise the whole text is the title.

- [ ] Build; tests: title splitting, defaults, the hand-off to the dialog.

---

## W5: Agents

Fixes A1–A4.

### Task 5.1: `AgentRows`

Replaces `agents-table.tsx`: `Identity` (md), name with role – title under it, model and harness in mono muted (from `agent.runtime` / harness config), `RelativeTime` of the last run, `AgentStatusBadge`, a `…` with Chat, Pause/Resume, Wake. Tabs All / Active / Paused / Error under the page header; `Toolbar.Segment` for list / org chart; the count; "Hire agent" as the one primary.

- [ ] Build; `agents-page.tsx` uses it; `org-page` content becomes the chart view here (`/org` redirects to `/agents?view=chart`).

### Task 5.2: the agent page layout

`app/[locale]/c/[slug]/agents/[agentId]/[section]/page.tsx` with `agent-layout.tsx`: `agent-hero.tsx` on top (Identity xl, name, role badge, status, title, harness and model in mono; actions: Assign task, Wake, Pause/Resume, Chat, `…` with Retire and New API key), then a 220px `SubNav` (AGENT: Overview, Charter, Skills; RUNTIME: Harness, Secrets, Tools, Where it runs; TRUST: Permissions, API keys; HISTORY: Tasks, Runs, Documents, Costs, Budget) and the section on the right. Overview = the latest run card (its summary sentence, status, task, when), an Identity card (role, title, reports to, direct reports), a Harness card (adapter, model, last run), the monitor sentence if the agent is paused or in error. The existing tab contents become sections; `/agents/[id]` redirects to `/overview`.

- [ ] Routes, layout, hero, overview; tests: sub-nav order, each old tab reachable at its section URL, hero actions.

### Task 5.3: the org chart (optional, see D6)

Keep the indented tree but render each node with `Identity`, name, title and status dot, with connector lines; pan/zoom is deferred.

- [ ] Restyle `org` content; test the node contents.

---

## W6: Routines, artifacts, skills, connectors

Fixes L1–L4.

### Task 6.1: routines

List rows: name, project dot and name, `Identity` + agent, last run `RelativeTime` + `StatusGlyph`, "Run now" (outline), an `Switch` On/Off, `…`. "Create routine" is the one primary in the page header; the "New routine" disclosure goes. The detail page: header with Edit, Run now, the Active switch; four `StatTile`s (State, Triggers, Next run, Last run); the existing sections become a `SubNav`.

- [ ] Restyle `routines-page.tsx`, `routine-page.tsx`; seed a fixture with eight routines for the test and for the screenshots.

### Task 6.2: artifacts

A responsive card grid: image artifacts show the thumbnail; text and documents show the first ~240 characters in the Kit's 13px; files show the icon and name. Footer: identifier in mono, task title, count badge when a task has several, `RelativeTime`. Type chips stay; "Show as one list" becomes a `Toolbar.Segment` (grid / list).

- [ ] Restyle `artifacts-page.tsx`; fixture with mixed types; test the card contents per type.

### Task 6.3: skills

Cards: a coloured letter mark (palette by hash, square, no face — a skill is not someone), the slug in mono, source line, description (two lines), "Enabled for N agents", an Installed badge. Left `SubNav`: Installed, Discover, Sources, Studio. Sort as a `Select`. "New skill" is the primary; "Install the shipped set" only in the empty state.

- [ ] Restyle `skills-page.tsx`; test card contents and the sub-nav.

### Task 6.4: connectors

Left `SubNav`: Browse, Accounts, Channels, Browser (the P4b browser settings), Review (tool approvals). Browse: source tabs (All, Composio, Arcade, Zapier, Executor, Built in), rows with the logo tile, name, one line, Connect / Connected; the "checking which services" progress becomes a quiet line under the search box. Accounts: today's aggregator cards. Channels: today's channel section.

- [ ] Restructure `connectors-page.tsx` into the sub-nav; tests for each section's content.

---

## W7: The audit hub

Fixes L5 and N2.

### Task 7.1: `/audit`

Rename the route (`/activity` redirects). Tabs: Activity, Runs, Costs, Budgets, Timeline, Learnings, Watch (status cards). Activity: a segmented control (All / Agent actions), a filter row (Agent, Person, Action, Entity, From, To) in a `Toolbar`, Export CSV (the server already serves `/audit/agent-actions.csv`), rows as `Identity` + actor + verb + entity link + event name in mono + "View run" + `RelativeTime`. Runs: agent `Identity`, run id short mono, `RunStatusBadge`, trigger, duration, `RelativeTime`; filters Agent and Status. Costs and Budgets are today's pages as tabs. Learnings is today's page as a tab.

- [ ] `audit-hub.tsx`, `audit-filters.tsx`; move `costs`, `learnings`, `status` under it; redirects; tests for the tab set and the filter row.

---

## W8: Inbox, approvals, decisions

Fixes I1.

### Task 8.1: inbox rows

One list: `StatusGlyph`, title, one pill naming the reason (Needs you / Needs decision / Review / Yours / Waiting), the assignee `Identity`, identifier in mono, "stopped 21m" as `RelativeTime` with the prefix; the blocked sentence in the row's `title` and in the task page. Tabs: Mine, Recent, Unread, Blocked, Approvals, Decisions, All. `Toolbar.Search` filters by title and identifier client-side. The Decisions tab renders today's `DecisionList`; Approvals today's approvals list. `/approvals` and `/decisions` redirect to the inbox tabs; their detail routes stay.

- [ ] Restyle `inbox-page.tsx`; redirects; tests for the row contents and the seven tabs.

---

## W9: Review

### Task 9.1: the walk, repeated

Open both products on the same twelve pages at 1440×900 and 1280×800, light and dark, with the seeded demo company (a fixture script `scripts/seed-demo-company.mjs` that creates eight agents, forty tasks over fourteen days with runs and comments, six routines, ten artifacts — needed so our pages are judged with data, not empty states). Save the screenshots under `docs/superpowers/research/2026-10-23-p9-before-after/`. For each row in "What the walk found", record `closed` / `partly` / `open` in this document.

- [x] Seed script (`scripts/seed-demo-company.mjs`); fifteen screenshots (eleven pages light, four dark); the tables above carry the verdicts.

### Task 9.2: close

- [x] The gate; merge `p9/operator-ui` to `develop`; this plan's status line; the roadmap row in `RESUME.md`.

---

## Decisions for Chris

| # | Question | Recommendation |
|---|---|---|
| D1 | **Default theme.** Paperclip is dark by default. Ours is light. | Default to the system preference; make dark the default when the system has no preference. Do the light pass (Task 2.6) regardless. |
| D2 | **Which of today's twenty-five entries survive in the sidebar.** The plan folds fifteen. Cases/Pipelines is the one I am least sure of: a company that lives in pipelines would want Cases at the top level. | Fold as planned; add a per-company setting later ("Show in sidebar") if it is missed. |
| D3 | **Dropping the global header inside a company.** The wordmark moves into the sidebar's footer area (small, under the account) or disappears inside a company. | The company owns the top of the sidebar; the wordmark shows on the bare shell (onboarding, `/companies/new`) and as a 20px mark beside the account in the footer. |
| D4 | **Charts: a dependency or hand-rolled SVG.** Three stacked bar charts over fourteen buckets need no axis library. | Hand-rolled `Sparkbar` (Task 2.4's list). Revisit if a line chart is ever needed. |
| D5 | **Agent identity.** A gradient square with a minimal geometric face, ten palettes by hash. The face is what makes the company feel inhabited; it is also the element closest in spirit to Paperclip's. | Do it, drawn from scratch (two dots and an arc), and let the operator upload a picture per agent later. |
| D6 | **Org chart as a graph** with pan and zoom. | Defer. Restyle the tree with identities now (Task 5.3). |
| D7 | **Message feedback (thumbs) writes to memory.** Operator comments already become memory through `retainOperatorFeedback`; the thumbs make that a one-click act and need one small route. | Do it in W4; it is the cheapest way the operator teaches the company. |

## Order of work

W1 and W2 first and together (the shell and the vocabulary; everything else inherits both), then W4 (tasks are where the operator spends the day), W3 (the dashboard is the first thing they see), W5, W8, W7, W6, W9. Each workstream merges to `develop` green on its own; W1+W2 is the only one that touches every page, so it lands before anything else starts.
