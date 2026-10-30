# Chief of Staff reporting, and project structure — design spec (P10c)

**Status:** draft for approval, 2026-10-24. Fourth version. Review 2 applied.

**Source:** the Boss walked one company (Alpine Pass Media) through the full P10b flow on 2026-10-24.

**Language:** Simplified Technical English. One term has one meaning.

---

## 1. Purpose

This spec defines three changes:

1. The Chief of Staff reports to the Boss without a request.
2. A project becomes work that starts, ends, and delivers a result.
3. One page shows how the company will achieve an objective.

## 2. Scope

**In scope**

- Project structure: parent project, deliverable, start date, target date.
- Temporary agents.
- The objective page and its data endpoint.
- Navigation: objectives move out of the hidden group.
- Status reports from the Chief of Staff.
- Access requests that offer the browser first.
- Chief of Staff availability.

**Not in scope**

- Changes to the objective tree, the key result model, or the evidence model. P10b stays as it is.
- The scoreboard and the levels. These move to P10d.
- A page for one artifact. A deliverable links to its task.

## 3. Terms

| Term | Meaning |
| --- | --- |
| the Boss | The human end user. This person owns the company and sets the objectives. The Chief of Staff is an agent. The Chief of Staff is not the Boss. |
| agent | A software worker that the company employs. |
| Chief of Staff | The agent that has the role `chief_of_staff`. Each company has one. |
| objective | A goal record that has no parent goal. |
| sub-objective | A goal record that has a parent goal. |
| key result | A measured target that belongs to a goal. |
| project | A work container that has a start date, a target date, and a deliverable. |
| sub-project | A project that has a parent project. |
| task | One work item inside a project. |
| temporary agent | An agent that the company hires for one project only. |
| deliverable | The item or the condition that a project supplies when it is complete. |
| status report | A message that the Chief of Staff writes for the Boss. |
| pause | An agent state. A paused agent does not start runs. |

## 4. Problems found

Each problem is a fact from the walk on 2026-10-24.

**P1. A paused Chief of Staff discards the Boss's messages.** *(Partly corrected on `develop` in `29832e2`.)*
The Boss sent three messages to a paused Chief of Staff. Each message created a `commented` wake. The scheduler
refused each wake. Commit `29832e2` makes a Boss comment resume a Chief of Staff that a person paused. A Chief of
Staff that a budget stop or the supervisor paused still discards the messages.

**P2. A budget stop pauses the Chief of Staff.**
`pauseWithin` in `apps/server/src/services/agents.ts:282` has no role test. `decideAdmission` has no role test. A
budget stop therefore stops the agent that can report the stop.

**P3. Projects have no end.**
`apps/server/src/services/org-proposals.ts:116-126` creates one project for each hire with `startDate: null` and
`targetDate: null`. Each project has the name of a key result. No project has a deliverable. The hires added 28
tasks to these four projects in one evening.

**P4. The Chief of Staff files work that needs the Boss as tasks.**
Five tasks need the Boss. Example: task `ALPINE-3`, "Two things I cannot do myself: YouTube Studio access, and an
owner for the April fan-funding numbers". The Chief of Staff sent one access request. She sent no other message
about these five items.

**P5. Objectives are in the hidden navigation group.**
`FOLDED_ITEMS` in `apps/web/src/components/nav-items.ts` contains `goals`, `cases`, and `pipelines`.

**P6. An access request shows the browser button only when a browser connection exists.**
`apps/web/src/components/chief/access-card.tsx:52-54` renders the "Sign in once" button only when
`browserConnectionId` is not null. A new company has no browser connection. The Boss therefore sees one button.
That button opens a list of 1,622 connectors.

**P7. The fake harness wrote its prompt into the Boss conversation.** *(Corrected on `develop` in `bc2068b`.)*
The fake adapter posted the first 500 characters of the prompt as a comment on the conversation task. R6 keeps
this correction.

---

## 5. Requirements

Each requirement is testable. The test column names the condition that proves it.

### 5.1 Chief of Staff availability

| ID | Requirement | Test |
| --- | --- | --- |
| R1 | `pauseWithin` must not change the status of an agent that has the role `chief_of_staff`. | After each of the three call paths, the agent status stays `active` and `pause_reason` stays null. |
| R2 | The HTTP pause route must return 409 when the target agent has the role `chief_of_staff`. | `POST /companies/{id}/agents/{chiefId}/pause` returns 409. The message contains "Chief of Staff". |
| R3 | The three internal callers must continue and must not raise an error. The callers are `budgets.ts:69`, `supervision.ts:362`, and `portability.ts:559`. | A budget stop over a company with one Chief of Staff and two hires pauses the two hires and returns success. |
| R4 | Each skipped pause must write one log line that names the agent and the reason. | The log contains one entry for the skipped Chief of Staff. |
| R5 | A budget stop must still pause agents that have other roles. | A `general` agent has status `paused` and reason `budget`. |
| R6 | The fake adapter must not write prompt text into a task comment. Regression guard. Shipped in `bc2068b`. | The comment contains the task identifier. The comment contains no prompt text. |
| R7 | Migration 0055 must set every paused Chief of Staff to `active`. | After the migration, no agent row has role `chief_of_staff` and status `paused`. |
| R8 | The agent page must not show a pause control for the Chief of Staff. | The page for a `chief_of_staff` agent contains no pause button. |
| R50 | The interface must call the human "Boss". | `shell.operator` in `apps/web/src/messages/en.json` is "Boss". The access-control tier names (`access.members.role.*`, `access.invites.role.*`) are permission levels, not names for the human, and do not change. |

### 5.2 Project structure

| ID | Requirement | Test |
| --- | --- | --- |
| R9 | A project must accept a parent project in the same company. | `projects.parent_project_id` accepts the id. A parent in another company returns 404. |
| R10 | A project that has a parent must not become a parent. | A create request with such a parent returns 400. |
| R11 | A project must record a deliverable of 1 to 600 characters. | A create request with 601 characters returns 400. The shape enforces the limit. |
| R12 | A project must record the artifact that satisfies the deliverable, or null. | `projects.deliverable_artifact_id` accepts an artifact id or null. |
| R13 | An agent must supply a deliverable, a start date, and a target date to create a project. | A request without these three fields returns 400 and names all three paths. |
| R14 | The target date must be the same as the start date, or after it. | A request with `targetDate` before `startDate` returns 400. |
| R15 | A person must still create a project without dates and without a deliverable. | `POST /companies/{id}/projects` with a key and a name returns 201. |
| R16 | A project must point to a key result, a sub-objective, or nothing. | All three create requests return 201. |
| R17 | The approval step must set the start date to the approval date. | After approval, each hire project has `startDate` equal to the approval date. |
| R18 | The approval step must set the target date to the key result due date, or to the start date plus 28 days when the due date is later than that. | After approval, no hire project has a target date more than 28 days after its start date. |
| R19 | The approval step must set the deliverable to `The first reading of <metric>, and the week-one work that moves it`. | After approval, each hire project deliverable contains its key result metric. |

### 5.3 Temporary agents

| ID | Requirement | Test |
| --- | --- | --- |
| R20 | An agent must record the project that it is hired for, or null. | `agents.hired_for_project_id` accepts a project id or null. |
| R21 | When a project becomes `completed` or `cancelled`, the system must reassign the open tasks of its temporary agents. The new assignee is the project lead. When the project has no lead, the new assignee is the Chief of Staff. | After the status change, each open task has the correct assignee in both cases. |
| R22 | The system must retire the temporary agents after the reassignment. | After the status change, each temporary agent has status `retired` and holds no open task. |
| R23 | The system must not retire permanent agents when a project closes. | The project lead keeps status `active`. |
| R24 | The `Agent` shape must contain `hiredForProjectId`. | The field is present and is nullable. |

### 5.4 The objective page

| ID | Requirement | Test |
| --- | --- | --- |
| R25 | One endpoint must return all data for the objective page. | `GET /companies/{companyId}/goals/{id}/structure` returns 200 with the shape in section 7.2. |
| R26 | The response must list the sub-objectives depth first. Sibling order is the order of record creation. | The order equals the sibling order that `apps/server/src/services/goals.ts` already uses. |
| R27 | The response must list each project under the node that the project points to. | A project with a key result id appears under the node that owns that key result, and nowhere else. |
| R28 | The response must list projects that point to nothing in the field `objectiveProjects`. | A project with a null goal id and a null key result id appears only in that field. |
| R29 | The response must list the items that wait for the Boss. The rule is the helper `isNeedsYou()`. | Each listed item satisfies `isNeedsYou()`. |
| R30 | The page must show each key result with its kind, its basis, and its marks. | The page shows the kind badge, the basis chip, the stale mark, and the unmeasured mark. |
| R31 | The page must show the text "unowned" when a key result has no owner, and must show no agent name. | The page contains "unowned" and no agent name for that key result. |
| R32 | The page must use the design tokens only. | `pnpm lint:tokens` passes. |
| R33 | The new page must replace the page at `apps/web/src/app/[locale]/c/[slug]/goals/[goalSlug]/page.tsx`. | Only one route renders an objective. |
| R34 | Objectives must be in the `work` navigation group at position 1. | `NAV_ITEMS` contains `goals` in group `work`. `FOLDED_ITEMS` does not contain `goals`. |
| R35 | The navigation label must be "Objectives". The route must stay `/c/{slug}/goals`. | The sidebar link text is "Objectives" and its target is that route. |

### 5.5 Status reports

| ID | Requirement | Test |
| --- | --- | --- |
| R36 | The Chief of Staff must write one status report for each company on each calendar day. | One `readouts` row exists with `created_at` in that day. |
| R37 | A routine must create the task that causes the status report. | A routine with `everyMinutes: 1440` exists and is assigned to the Chief of Staff. |
| R38 | The status report must have the kind `full` when one trigger in section 5.6 matches. | The row has `kind = 'full'`. |
| R39 | The status report must have the kind `quiet` when no trigger matches. | The row has `kind = 'quiet'`. |
| R40 | The status report must name each item that waits for the Boss. | Each item id is in the `items` column. |
| R41 | The status report must mark two items at most as `lead`. | Not more than two entries in `items` have `lead = true`. |
| R42 | The system must not write two status reports with the same fingerprint. The fingerprint is a hash of the calendar date and the item ids. | Two reports on one day do not share a fingerprint. Two quiet reports on two days have different fingerprints. |
| R43 | The status report must appear in the Chief of Staff conversation and on the objective page. Both surfaces must read the same `readouts` row. | Both surfaces show the row with the same id. |
| R44 | The prompt for the status report run must contain the counts from the structure endpoint. | The prompt text contains each count value. |

### 5.6 Status report triggers

The run reads these conditions. The run decides if a report is `full` or `quiet`. The model decides the words only.

| ID | Condition |
| --- | --- |
| T1 | A task or a project waits for the Boss. The rule is `isNeedsYou()`. |
| T2 | A project changed to `completed` or `cancelled` after the last report. |
| T3 | A new finding replaced a finding that a key result uses. |
| T4 | A key result has no measurement source. |
| T5 | An assumption changed to resolved, or its test task closed with no result. |
| T6 | An agent had no actionable task for more than 24 hours. |

### 5.7 Access requests

| ID | Requirement | Test |
| --- | --- | --- |
| R45 | The access card must show the browser sign-in action before the connector action. | The first button is "Sign in once". |
| R46 | "Sign in once" must open a browser at the account's sign-in page and send the Boss to the live view. | `POST /companies/{id}/access-requests/{id}/sign-in` opens the company's browser if it has none, makes the saved login for the site, starts the browser on the sign-in task, and answers its identifier. The card then opens `/c/{slug}/tasks/{identifier}?tab=browser`. |
| R46a | An ask that names no sign-in page must ask the Boss for one. | The card shows one field, "Which page do you sign in on?". The endpoint answers 400 without a site. |
| R47 | The connectors page must read the query parameter `q` and must apply it as the browse filter. | `/c/{slug}/connectors?section=browse&q=YouTube` shows only the entries that match "YouTube". |
| R48 | The access card link must carry the account text in the `q` parameter. | The link contains the account text. |

### 5.8 Cost limits

| ID | Requirement | Test |
| --- | --- | --- |
| R49 | `AGENT_ROLE_HEARTBEATS.chief_of_staff` must have `maxDailyRuns: 14` and `maxDailyCostCents: 700`. | The values are present in `packages/shared/src/domain/roles.ts`. |

---

## 6. Data model

One migration: `0055_the_work_takes_shape`. All schema changes are additive.

| Table | Column | Type | Null | Default | Requirement |
| --- | --- | --- | --- | --- | --- |
| `projects` | `parent_project_id` | uuid, FK `projects.id`, on delete set null | yes | null | R9, R10 |
| `projects` | `deliverable` | text | no | `''` | R11 |
| `projects` | `deliverable_artifact_id` | uuid, FK `artifacts.id`, on delete set null | yes | null | R12 |
| `agents` | `hired_for_project_id` | uuid, FK `projects.id`, on delete set null | yes | null | R20 |

New table `readouts`:

| Column | Type | Null | Purpose |
| --- | --- | --- | --- |
| `id` | uuid | no | Primary key. |
| `company_id` | uuid | no | The company. |
| `goal_id` | uuid | yes | The objective. Null when the company has no objective. |
| `author_agent_id` | uuid | no | The agent that wrote the report. |
| `kind` | enum `quiet`, `full` | no | R38, R39. |
| `body` | text | no | The report text. |
| `items` | jsonb | no | Array of `{kind, id, lead}`. R40, R41. |
| `fingerprint` | text | no | Hash of the calendar date and the item ids. R42. |
| `supersedes_id` | uuid | yes | The report that this report replaces. |
| `created_at` | timestamptz | no | R36. |

Data change in the same migration:

```sql
UPDATE "hindsight_os"."agents" SET "status" = 'active', "paused_at" = NULL, "pause_reason" = NULL
  WHERE "role" = 'chief_of_staff' AND "status" = 'paused';
```

---

## 7. API

### 7.1 Changed endpoints

| Method | Path | Change |
| --- | --- | --- |
| POST | `/companies/{companyId}/agents/{id}/pause` | Returns 409 when the agent has the role `chief_of_staff`. R2. |
| POST | `/agents/me/projects` | Requires `deliverable`, `startDate`, `targetDate`. Accepts `parentProjectId`. R13. |
| POST | `/companies/{companyId}/projects` | Accepts the three new fields. All three stay optional. R15. |
| PATCH | `/companies/{companyId}/projects/{id}` | Accepts the three new fields. A change to `completed` or `cancelled` starts R21 and R22. |

The three internal callers of `pauseWithin` do not raise an error for a Chief of Staff. They skip the agent and
write one log line. R1, R3, R4.

### 7.2 New endpoint

`GET /companies/{companyId}/goals/{id}/structure`

```
{
  objective: GoalDetail,
  decision: { decision: ObjectiveDecision, note: string } | null,
  counts: {
    subObjectives: number,
    keyResults: number,
    keyResultsOnFindings: number,
    projectsByStatus: { planned: number, active: number, completed: number, cancelled: number },
    openWithBoss: number
  },
  nodes: [{ goal: GoalTreeNode, keyResults: KeyResult[], projects: StructureProject[] }],
  objectiveProjects: StructureProject[],
  openWithBoss: [{ kind, id, identifier, title, agentName, blockedCode, sinceDays }],
  inFlight: [{ taskId, identifier, title, agentName, dueDate }]
}
```

`StructureProject` is a new shape. The name `ProjectSummary` is already a string type in
`packages/shared/src/api/projects.ts:10`. `StructureProject` contains the project fields, the three new fields,
and the task counts by status.

---

## 8. User interface

### 8.1 Objective page, route `/c/{slug}/goals/{goalSlug}`

This page replaces the current page at that route. R33.

Parts, from the top:

1. **Objective header.** Title, decision badge, decision note, horizon date, and the values from `counts`.
2. **Status report.** The newest `readouts` row.
3. **Objective projects.** Projects that point to no goal and no key result.
4. **Sub-objective sections.** One section for each node, in the order from R26. Each section shows the goal
   title, the goal description, the key results, and the projects.
5. **Side panel.** Three parts: the items that wait for the Boss, the items in progress, and a message box that
   posts to the Chief of Staff conversation.

### 8.2 Key result display

Each key result shows: the metric name, the current value, the target value, the unit, the due date, the kind
badge, the basis chip, and the owner name. The page shows "unowned" when there is no owner. The page shows
"unmeasured" when there is no measurement source. The page shows "stale" when a finding changed.

### 8.3 Project display

Each project shows: the name, the status, the start date, the target date, the deliverable, the agents, and the
task counts by status. A temporary agent has a different badge from a permanent agent.

### 8.4 Navigation

`goals` moves from `FOLDED_ITEMS` to `NAV_ITEMS`, group `work`, position 1. The label becomes "Objectives".

---

## 9. Cost

Measured data from the walk on 2026-10-24: 17 runs and 1,302 cents in total. The Chief of Staff used 8 runs and
548 cents. The mean cost of one Chief of Staff run is 69 cents.

The current limits are `maxDailyRuns: 12` and `maxDailyCostCents: 500`. The Chief of Staff used more than the cost
limit on the walk day.

One status report each day adds one run. R49 sets the limits to 14 runs and 700 cents. The company budget stop of
2,500 cents does not change.

An agent that does not run has no cost. The run is the unit of cost. A pause therefore saves no money when the
agent has no work. R1 has one cost effect: after a budget stop, the Chief of Staff can use up to 69 cents to tell
the Boss about the stop.

---

## 10. Acceptance criteria

The phase is complete when all conditions are true:

1. R1 to R50 pass.
2. The gate passes: typecheck, eslint with 0 errors, token lint, all package test suites, the web test suite, the
   three server shards, the script tests, and the build.
3. The Boss opens a company that has an objective. The objective page shows the sub-objectives, the key results,
   and the projects. The Boss opens no other page to see the structure.
4. The Boss sends a message to a Chief of Staff. The Chief of Staff answers. No pause control exists for her.
5. The Chief of Staff writes one status report each day without a request.

Manual acceptance items. These are not automated:

- The objective page is correct in light mode and in dark mode.
- The status report text is clear to the Boss.

---

## 11. Delivery order

| Slice | Content | Requirements | Risk |
| --- | --- | --- | --- |
| P10c-a | Migration, Chief of Staff availability, project structure, temporary agents, the objective page, navigation, the name. | R1 to R35, R50 | None. No agent behaviour changes. No new runs. |
| P10c-b | Access requests. | R45 to R48 | None. Interface and plumbing only. |
| P10c-c | Status reports and the cost limits. | R36 to R44, R49 | Cost. One more run each day for each company. Needs a live test. |

P10c-a is first. The status report describes the projects that P10c-a creates.

---

## 12. Open items

None.

---

## 13. Reference

Interface prototype of the objective page: https://claude.ai/artifact/Ws4aGU1bbogfgX4WvdDNLr
