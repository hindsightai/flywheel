# Foundation Phase 3: Goals, Projects, Tasks, Relations, Comments, Activity, Documents and Revisions, Inbox, Overview — Implementation Plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

**Status:** Implemented on branch `foundation-phase-3`; merged to main.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Hindsight-OS its work model end to end on the tables phase 2 already migrated: Zod schemas in `packages/shared` for goals, projects, tasks, relations, comments, activity, thread items, documents and revisions, inbox items, and the overview; and Hono routes in `apps/server` under `/api/v1/companies/{companyId}` for goals (with tree and by-slug), projects, tasks (filters, cursor pagination, identifier allocation under `FOR UPDATE`, parent cycle check, relation normalization, activity rows in the same transaction, `completed_at`), the task thread, comments, relations, documents with authored revisions (numbered under `FOR UPDATE`), the inbox, and the overview, all tested against the compose Postgres.

**Architecture:** Unchanged from phase 2: `packages/shared` (Zod schemas, pure helpers) → `packages/db` (Drizzle schema; **no schema change in this phase**) → `apps/server` (repositories over Drizzle → services → `OpenAPIHono<AppEnv>` route modules). Every write that spans rows runs in one `db.transaction`; every cross-table rule the schema cannot express (actor existence, owner existence, same-company references, cycles, project key ≠ company key) lives in a service. Row locks: the project row (or the company row for project-less tasks) for identifier allocation, the document row for revision numbers, the company row for task re-parenting, exactly as the agent service already locks it for org-chart writes.

**Tech stack (no additions):** `drizzle-orm` 0.45.4, `zod` 4.6.7, `hono` 4.13.13, `@hono/zod-openapi` 1.6.3, `postgres` 3.4.9, `vitest` 5.0.5, TypeScript 5.9.3, Node 22.19.0, pnpm 10.16.0. All already installed; `pnpm install --frozen-lockfile` is enough.

**Spec:** `docs/superpowers/specs/2026-10-18-foundation-design.md`, "Suggested implementation phases" item 3. Governing sections: §5 (data model: goals, documents, document_revisions, projects, tasks, task_relations, task_comments, task_activity, hindsight_links, deliberate simplifications), §6 (API rows Goals, Documents, Projects, Tasks, Inbox, Overview), §7a (naming only: goal slug and document key shapes), §10 (errors), §11 (testing).

**Out of scope for this plan (later phases or sub-projects):** any web UI (phases 4–5), the real Hindsight client and live bank stats (phase 6), mirroring documents or retaining comments into Hindsight (sub-project B; `hindsight_links` stays empty but is cleaned up on delete), metrics and goal measurements (sub-project B), review records and approvals (sub-project D), file attachments, labels, custom workflows.

**Conventions for every task:**
- Work from the repo root `/Users/christopher/repos/hindsight-os`. All paths below are relative to it.
- Commit after each task with a plain conventional-commit message. Never add a co-author trailer or any AI attribution.
- TDD per task: write the failing test, run it and watch it fail, implement, run it green, commit.
- Route modules bind `OpenAPIHono<AppEnv>`; failures throw the `DomainError` classes from `apps/server/src/errors.ts` and reach the client through `toErrorResponse` as `{ error: { code, message, details?, requestId } }`. Unknown referenced entities named in a request body (project, goal, parent task, related task, document owner, actor) are `NotFoundError` (404) with `details.field`, the rule phase 2 set for an unknown manager; cycles, self-references that depend on state, and duplicates are `ConflictError` (409); malformed input is 400 from the route schema or a `ValidationError`.
- Response schemas carry `.meta({ id })` so `/openapi.json` names them as components. Request schemas carry `.meta({ id })` too, except query objects (a query object's properties become parameters, not a component).
- Type-only imports use `import type`. Optional response fields are added with a conditional spread, never set to `undefined`. Repository "changes" objects are built with conditional assignment (`exactOptionalPropertyTypes` is on).
- Every write is attributed to the resolved current user (`deps.currentUser(c)`): `created_by`, activity `actor`, comment `author`, revision `author`. Request bodies never carry an author.
- Integration tests need Postgres: `pnpm db:up` first. Tests use the `hindsight_os_test` database through `createTestContext()` exactly as phase 2 does.

---

## Library facts verified before writing

Checked on 2026-10-18 by running scratch scripts against the packages installed in this repo (`pnpm install --frozen-lockfile`, then `tsx` from `apps/server/node_modules/.bin`) and the compose Postgres (`hindsight_os_test`), not from memory:

- **Hono 4.13.13 query parsing.** `hono/dist/validator/validator.js` builds the `query` value from `c.req.queries()` and unwraps a key that appears once to a plain string (`v.length === 1 ? [k, v[0]] : [k, v]`). So `?status=todo` arrives as `"todo"` and `?status=todo&status=done` as `["todo","done"]`. `z.preprocess((v) => (typeof v === "string" ? [v] : v), z.array(TaskStatus)).optional()` accepts both, is absent when the key is missing, rejects `?status=nope` with issue path `["status", 0]`, and `@hono/zod-openapi` 1.6.3 renders it in `/openapi.json` as `{ name: "status", in: "query", required: false, schema: { type: "array", items: { type: "string", enum: [...] } } }`. `z.coerce.number().int().min(1).max(200).default(50)` for `limit` renders as an integer parameter with `default: 50` and rejects `?limit=abc` with 400.
- **postgres.js timestamps lose microseconds.** `timestamp(..., { withTimezone: true, mode: "date" })` columns come back as JavaScript `Date`s with millisecond precision while Postgres stores microseconds. `select count(*) where created_at = $1::timestamptz` with the row's own `createdAt.toISOString()` matched **0** rows. A `(created_at, id)` keyset cursor built from the serialized `Date` would therefore skip or repeat rows at a page boundary. UUID v7 ids are time-ordered and minted monotonically by `newId()`, so this plan orders lists by `id` and cursors on the id alone (see Decisions).
- **drizzle-orm 0.45.4.** `select().from(t).where(...).for("update")` emits `FOR UPDATE` (`LockStrength = 'update' | 'no key update' | 'share' | 'key share'`); 12 concurrent transactions each doing lock → read `next_task_number` → update → insert produced `OPS-1` … `OPS-12` with no gaps or duplicates and left `next_task_number = 13`, through a pool of `max: 4` connections (waiters queue in postgres.js; no deadlock). `and(...)` drops `undefined` members; `or`, `inArray`, `notInArray`, `ilike`, `lt`, `desc`, `asc`, `isNull` are exported from `drizzle-orm`. `count()` is `sql\`count(*)\`.mapWith(Number)` so grouped counts are `number`s; `max(integerColumn)` maps through the column and is a `number`. `date("x")` without a mode is the string builder: a `date` column reads back as `"2026-11-01"` and accepts the same string on insert. The self-relation check fires SQLSTATE `23514`. Deleting a task sets `parent_task_id` of its children to null (FK `set null`) and cascades `task_comments`, `task_activity`, and `task_relations`; deleting a `documents` row with the circular `current_revision_id` ↔ `document_id` foreign keys succeeds and cascades its revisions. `hindsight_links` has no FK and must be deleted explicitly.
- **Zod 4.6.7.** `z.iso.date()` accepts `"2026-10-18"` and rejects `"2026-13-40"` and a full datetime. `Actor.nullable().default(null)` yields `null` for a missing key; `Actor.nullable().optional()` yields no key. The recursive-getter pattern (`get children(): z.ZodArray<typeof GoalTreeNode>`) parses nested input and renders as a `$ref` component, as `OrgChartNode` already does. `z.discriminatedUnion("type", [...]).meta({ id })` renders as a `oneOf` component with `$ref`s to the member components. `z.record(z.enum([...]), z.number())` requires **every** enum key (a partial object fails) and renders as an object with one property per key. `z.string().transform((v, ctx) => { ctx.addIssue({ code: "custom", message }); return z.NEVER; })` reports a custom issue. `z.enum([...]).options` is the readonly tuple of values. `.strict()` followed by `.refine()` and `.meta()` typechecks and rejects unknown keys.
- **Node 22.19.** `Buffer.from(s).toString("base64url")` and `Buffer.from(cursor, "base64url")` round-trip; decoding garbage does not throw (JSON.parse afterwards does), so the cursor decoder wraps both in one `try`.

## Decisions

**Cursor pagination: opaque base64url of the last row's id, lists ordered by `id DESC`.** The brief suggested `(created_at, id)`; the verified millisecond truncation of `Date` makes that cursor lossy unless the server also round-trips a microsecond text form of `created_at`, which doubles the cursor logic for no gain: ids are UUID v7, minted by `newId()` in creation order (RFC 9562 §6.2 monotonic within a millisecond), so `ORDER BY id DESC` *is* newest-first and `id < $cursor` is an exact keyset. The cursor is `base64url(JSON.stringify({ id }))` so it can grow later without a format change; a cursor that does not decode to a UUID is a 400 on field `cursor`. The list fetches `limit + 1` rows to know whether a next page exists and returns `nextCursor: string | null`.

**`q` searches title and identifier with `ILIKE`.** `q` becomes `%<escaped q>%` (escaping `\`, `%`, `_`) and matches `tasks.title ILIKE p OR tasks.identifier ILIKE p`, so typing `OPS-1` finds `OPS-1`, `OPS-10`, `OPS-12` and typing `thumbnail` finds by title. Full-text search is not warranted at this scale; the identifier match is what the command palette (phase 5) needs.

**Goal `get` groups tasks by status in the service.** Services already return API shapes (phase 2); `GoalDetail` is `Goal` plus `tasks: Record<TaskStatus, TaskSummary[]>` with every status key present (empty arrays included, which `z.record(TaskStatus, …)` enforces), built by a pure `groupTasksByStatus(rows)` in `services/goals.ts`. Routes stay one-line bindings. `GET …/goals/by-slug/{slug}` returns the same `GoalDetail`, since the web app resolves its `[goalSlug]` route with it and would otherwise need a second call.

**One actor validator.** `validateActor(db, companyId, actor, field)` in `apps/server/src/services/actors.ts` is the only place actor existence is checked (spec §5: no FK across the two tables). An `agent` actor must be an agent row of the company (any status; retiring an assignee is a workflow question for a later phase). A `user` actor must be a **member** of the company (`company_members`), which is the only meaning "the user" can have inside a company-scoped route; the operator is always the owner of companies it creates, so the local flow is unaffected. Failure is a 404 `details: { field, actor }`. The pure column mappers `toActor`, `actorPair`, and `sameActor` live in `apps/server/src/db/actors.ts` so repositories can import them without depending on a service. Goals (`owner`), projects (`lead`), tasks (`assignee`), comments and revisions (author = current user, so no validation needed) all go through it.

**`status` filter is a repeated query key.** Spec §6 writes `status[]`; the plan reads that as "multi-valued". The server accepts `?status=todo&status=in_progress` (the form Hono, URLSearchParams, and the OpenAPI array parameter all agree on) rather than the PHP-style bracket key. The web client (phase 5) is typed from the same `TaskListQuery` schema.

**Writes are attributed to the resolved current user; bodies never name an author.** `TaskCreate` has no `createdBy`, `TaskCommentCreate` no `author`, `DocumentCreate`/`DocumentRevise` no `author`: the route resolves the user with `deps.currentUser(c)` and passes `{ kind: "user", id }` to the service. When sub-project C runs agents through this API, the resolver is what changes, not the schemas, which is the swap spec §5 designed the resolver for.

**Relation activity is written on both tasks; a self-relation is a 400.** `relation_added` and `relation_removed` rows carry `{ relationId, kind, taskId, relatedTaskId }` and are inserted for the task the route was called on *and* the related task, so each task's thread is complete without a join; the overview feed shows two rows for one relation, which is acceptable and truthful. `relatedTaskId === id` is rejected as `validation_failed` on field `relatedTaskId` before any query (the request is malformed independent of state); the DB check `task_relations_not_self` is the backstop. A duplicate `(task_id, related_task_id, kind)` after normalization is a 409.

**Deleting a comment keeps its `commented` activity row.** Spec §5 says activity is append-only and that `commented` rows exist for the overview feed. The row stays with `data.commentId` pointing at a comment that no longer exists; the thread suppresses `commented` rows anyway, and the overview consumer treats a missing comment as deleted.

**Tree helpers are generic and new; the agent service is untouched.** `services/tree.ts` exports `wouldCreateCycle(nodeId, parentId, rows)` and `nest(rows, make)` with the same semantics as `wouldCreateCycle`/`buildOrgChart` in `services/agents.ts` (missing parent → root; loop members promoted to roots). Goals and tasks use the generic ones. Rewriting the agent service to share them would touch tested, merged code for no behaviour change, so it is left alone.

**`lockCompany` moves to the companies repository and returns the row.** The task service needs the locked company row's `task_key` and `next_task_number`, so `lockCompany(tx, id): Promise<CompanyRow | null>` lives in `repos/companies.ts`; the agent service keeps its private `lockCompany(tx, companyId): Promise<void>` wrapper that calls it and throws 404, so its behaviour and tests do not change. Lock order is fixed as company → project → document: every per-company write transaction takes the company row first (identifier allocation locks the company before the project even for project tasks), so a create holding the project row and needing `KEY SHARE` on the company row can never wait on a patch holding the company row and needing `KEY SHARE` on the project row.

**Activity kinds are the spec's fixed set.** Title, description, due date, and goal changes write no activity row (there is no kind for them); `created` carries `{ identifier, status, priority, assignee, projectId }` and no separate `assigned` row is written at creation. `completed_at` is set to `now()` when a status change lands on `done` (including creation with `status: "done"`) and set to null on a change to any other status.

**Inbox reasons and order.** A task appears once. Reason `awaiting_review` when `status = in_review` (regardless of assignee), otherwise `assigned_to_you` when the assignee is the current user and the status is neither `done` nor `cancelled`. Items are ordered review first, then by priority with `0` (none) last, then newest id first. `awaitingYou` on the overview is the inbox length.

**Document list requires the owner.** `GET …/documents` without `ownerKind` and `ownerId` is a 400; the owner is validated like on create (404 when it is not in the company). Revision lists return `DocumentRevisionSummary` rows without the body (author, number, summary, time); `GET …/revisions/{n}` returns the full body.

---

## File structure for this phase

```
hindsight-os/
  packages/shared/src/
    domain/dates.ts                     CalendarDate (YYYY-MM-DD, Postgres `date`)
    api/actors.ts                       ActorKind, Actor
    api/goals.ts                        GoalStatus, Goal, GoalCreate, GoalPatch, GoalList, TasksByStatus, GoalDetail, GoalTreeNode, GoalTree
    api/projects.ts                     ProjectStatus, Project, ProjectCreate, ProjectPatch, ProjectList
    api/tasks.ts                        TaskStatus, TaskPriority, TaskIdentifier, Task, TaskSummary, TaskCreate, TaskPatch, ActorParam,
                                        TaskListQuery, TaskList, TaskRelationKind, TaskRelation, TaskRelationCreate, TaskDetail,
                                        TaskComment, TaskCommentCreate, TaskCommentPatch, TaskActivityKind, TaskActivity, ThreadItem, TaskThread
    api/documents.ts                    DocumentOwnerKind, DocumentFormat, DocumentKey, Document, DocumentRevision, DocumentRevisionSummary,
                                        DocumentDetail, DocumentCreate, DocumentRevise, DocumentPatch, DocumentList, DocumentRevisionList, DocumentOwnerQuery
    api/inbox.ts                        InboxReason, InboxItem, Inbox
    api/overview.ts                     ActivityFeedItem, Overview
    index.ts                            + re-exports
  apps/server/src/
    app.ts                              mounts goals, projects, tasks, documents, inbox, overview
    db/actors.ts                        toActor, actorPair, sameActor (pure column mappers)
    db/cursor.ts                        encodeCursor, decodeCursor
    repos/companies.ts                  + lockCompany (returns the row), setCompanyNextTaskNumber
    repos/agents.ts                     + countAgentsByStatus
    repos/goals.ts, projects.ts, tasks.ts, task-relations.ts, task-comments.ts, task-activity.ts, documents.ts, hindsight-links.ts
    services/agents.ts                  lockCompany wrapper now calls the repository
    services/actors.ts                  validateActor, userActor
    services/tree.ts                    wouldCreateCycle, nest
    services/goals.ts, projects.ts, tasks.ts, documents.ts, inbox.ts, overview.ts
    routes/params.ts                    + CompanyScopedSlugParam, CompanyScopedIdentifierParam, RevisionParam
    routes/goals.ts, projects.ts, tasks.ts, documents.ts, inbox.ts, overview.ts
    routes/org-chart.test.ts            OpenAPI path assertion relaxed to "contains the phase 2 paths"
    test/fixtures.ts                    createCompany, hireAgent, createGoal, createProject, createTask
    *.test.ts                           goals, projects, tasks, task-relations, task-thread, documents, inbox, overview, task-delete, openapi; services/tree
```

---

### Task 1: `packages/shared` schemas for the work model

**Files:**
- Create: `packages/shared/src/domain/dates.ts`, `packages/shared/src/api/actors.ts`, `packages/shared/src/api/goals.ts`, `packages/shared/src/api/projects.ts`, `packages/shared/src/api/tasks.ts`, `packages/shared/src/api/documents.ts`, `packages/shared/src/api/inbox.ts`, `packages/shared/src/api/overview.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/api/goals.test.ts`, `packages/shared/src/api/projects.test.ts`, `packages/shared/src/api/tasks.test.ts`, `packages/shared/src/api/documents.test.ts`, `packages/shared/src/api/inbox-overview.test.ts`

- [x] **Step 1: Write the failing tests**

`packages/shared/src/api/goals.test.ts`:
```ts
import { GoalCreate, GoalPatch, GoalTree } from "./goals";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("GoalCreate", () => {
  it("defaults description, status, parent, owner, and target date", () => {
    expect(GoalCreate.parse({ title: "Launch video 1" })).toEqual({
      title: "Launch video 1",
      description: "",
      status: "active",
      parentGoalId: null,
      owner: null,
      targetDate: null,
    });
  });

  it("rejects a bad slug, a bad date, and a bad owner kind", () => {
    expect(GoalCreate.safeParse({ title: "x", slug: "Bad Slug" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", targetDate: "2026-13-40" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", targetDate: "2026-10-18T00:00:00Z" }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", owner: { kind: "robot", id: ID } }).success).toBe(false);
    expect(GoalCreate.safeParse({ title: "x", owner: { kind: "agent", id: ID }, targetDate: "2026-12-01" }).success).toBe(true);
  });
});

describe("GoalPatch", () => {
  it("requires at least one field, forbids the slug, and accepts null owner and parent", () => {
    expect(GoalPatch.safeParse({}).success).toBe(false);
    expect(GoalPatch.safeParse({ slug: "other" }).success).toBe(false);
    expect(GoalPatch.parse({ owner: null, parentGoalId: null })).toEqual({ owner: null, parentGoalId: null });
    expect(GoalPatch.parse({ status: "achieved" })).toEqual({ status: "achieved" });
  });
});

describe("GoalTree", () => {
  it("parses nested nodes", () => {
    const node = { id: ID, slug: "video-1", title: "Video 1", status: "active", targetDate: null };
    const tree = GoalTree.parse({ roots: [{ ...node, children: [{ ...node, slug: "script", children: [] }] }] });
    expect(tree.roots[0]?.children[0]?.slug).toBe("script");
  });
});
```

`packages/shared/src/api/projects.test.ts`:
```ts
import { Project, ProjectCreate, ProjectPatch } from "./projects";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("ProjectCreate", () => {
  it("defaults summary, status, goal, lead, and dates, and validates the key", () => {
    expect(ProjectCreate.parse({ key: "OPS", name: "Operations" })).toEqual({
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "planned",
      goalId: null,
      lead: null,
      startDate: null,
      targetDate: null,
    });
    for (const bad of ["ops", "O", "OPERATIONS", "OP1"]) expect(ProjectCreate.safeParse({ key: bad, name: "x" }).success, bad).toBe(false);
  });
});

describe("ProjectPatch", () => {
  it("requires at least one field and forbids the key", () => {
    expect(ProjectPatch.safeParse({}).success).toBe(false);
    expect(ProjectPatch.safeParse({ key: "NEW" }).success).toBe(false);
    expect(ProjectPatch.parse({ status: "active", lead: { kind: "user", id: ID } })).toEqual({ status: "active", lead: { kind: "user", id: ID } });
  });
});

describe("Project", () => {
  it("round-trips the §5 shape with dates and a lead", () => {
    const p = Project.parse({
      id: ID,
      companyId: ID,
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "active",
      goalId: null,
      lead: { kind: "agent", id: ID },
      startDate: "2026-10-01",
      targetDate: null,
      nextTaskNumber: 1,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
    });
    expect(p.lead?.kind).toBe("agent");
  });
});
```

`packages/shared/src/api/tasks.test.ts`:
```ts
import {
  TaskCommentPatch,
  TaskCreate,
  TaskIdentifier,
  TaskListQuery,
  TaskPatch,
  TaskRelationCreate,
  ThreadItem,
} from "./tasks";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("TaskCreate", () => {
  it("defaults description, status, priority, assignee, project, parent, goal, and due date", () => {
    expect(TaskCreate.parse({ title: "Write the script" })).toEqual({
      title: "Write the script",
      description: "",
      status: "triage",
      priority: 0,
      assignee: null,
      projectId: null,
      parentTaskId: null,
      goalId: null,
      dueDate: null,
    });
  });

  it("rejects a priority outside 0-4, an unknown status, and a bad due date", () => {
    expect(TaskCreate.safeParse({ title: "x", priority: 5 }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", priority: 1.5 }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", status: "blocked" }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", dueDate: "tomorrow" }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", priority: 4, status: "done", dueDate: "2026-11-01" }).success).toBe(true);
  });
});

describe("TaskPatch", () => {
  it("requires at least one field, forbids the identifier, and accepts nulls for assignee, project, parent, goal, and due date", () => {
    expect(TaskPatch.safeParse({}).success).toBe(false);
    expect(TaskPatch.safeParse({ identifier: "OPS-9" }).success).toBe(false);
    expect(TaskPatch.parse({ assignee: null, projectId: null, parentTaskId: null, goalId: null, dueDate: null })).toEqual({
      assignee: null,
      projectId: null,
      parentTaskId: null,
      goalId: null,
      dueDate: null,
    });
  });
});

describe("TaskIdentifier", () => {
  it("accepts KEY-N and rejects other shapes", () => {
    expect(TaskIdentifier.parse("OPS-12")).toBe("OPS-12");
    expect(TaskIdentifier.parse("ACMEVI-1")).toBe("ACMEVI-1");
    for (const bad of ["ops-12", "OPS-0", "OPS12", "OPS-", "O-1", "OPS-01"]) expect(TaskIdentifier.safeParse(bad).success, bad).toBe(false);
  });
});

describe("TaskListQuery", () => {
  it("accepts a single or repeated status, coerces limit, and parses the assignee as an actor", () => {
    expect(TaskListQuery.parse({})).toEqual({ limit: 50 });
    expect(TaskListQuery.parse({ status: "todo" }).status).toEqual(["todo"]);
    expect(TaskListQuery.parse({ status: ["todo", "done"], limit: "10" })).toMatchObject({ status: ["todo", "done"], limit: 10 });
    expect(TaskListQuery.parse({ assignee: `agent:${ID}` }).assignee).toEqual({ kind: "agent", id: ID });
    expect(TaskListQuery.safeParse({ assignee: "robot:x" }).success).toBe(false);
    expect(TaskListQuery.safeParse({ assignee: `agent:${ID.toUpperCase()}` }).success).toBe(false);
    expect(TaskListQuery.safeParse({ status: "nope" }).success).toBe(false);
    expect(TaskListQuery.safeParse({ limit: 500 }).success).toBe(false);
    expect(TaskListQuery.safeParse({ q: "   " }).success).toBe(false);
  });
});

describe("TaskRelationCreate", () => {
  it("accepts the three kinds only", () => {
    expect(TaskRelationCreate.parse({ relatedTaskId: ID, kind: "blocks" }).kind).toBe("blocks");
    expect(TaskRelationCreate.safeParse({ relatedTaskId: ID, kind: "parent" }).success).toBe(false);
  });
});

describe("ThreadItem", () => {
  it("discriminates comments from activity", () => {
    const comment = { id: ID, companyId: ID, taskId: ID, author: null, body: "hi", createdAt: "2026-10-18T00:00:00.000Z", updatedAt: "2026-10-18T00:00:00.000Z", editedAt: null };
    const activity = { id: ID, companyId: ID, taskId: ID, actor: { kind: "user", id: ID }, kind: "status_changed", data: { before: "todo", after: "done" }, createdAt: "2026-10-18T00:00:00.000Z" };
    expect(ThreadItem.parse({ type: "comment", comment }).type).toBe("comment");
    expect(ThreadItem.parse({ type: "activity", activity }).type).toBe("activity");
    expect(ThreadItem.safeParse({ type: "note", comment }).success).toBe(false);
  });
});

describe("TaskCommentPatch", () => {
  it("requires a non-blank body and nothing else", () => {
    expect(TaskCommentPatch.safeParse({ body: "   " }).success).toBe(false);
    expect(TaskCommentPatch.safeParse({ body: "ok", author: { kind: "user", id: ID } }).success).toBe(false);
    expect(TaskCommentPatch.parse({ body: " ok " })).toEqual({ body: "ok" });
  });
});
```

`packages/shared/src/api/documents.test.ts`:
```ts
import { DocumentCreate, DocumentDetail, DocumentPatch, DocumentRevise } from "./documents";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("DocumentCreate", () => {
  it("defaults the body, leaves the key optional, and rejects an unknown owner kind", () => {
    expect(DocumentCreate.parse({ ownerKind: "task", ownerId: ID, title: "Script" })).toEqual({ ownerKind: "task", ownerId: ID, title: "Script", body: "" });
    expect(DocumentCreate.parse({ ownerKind: "goal", ownerId: ID, title: "Direction", key: "direction", body: "# Hi", summary: "first" }).key).toBe("direction");
    expect(DocumentCreate.safeParse({ ownerKind: "project", ownerId: ID, title: "x" }).success).toBe(false);
    expect(DocumentCreate.safeParse({ ownerKind: "task", ownerId: ID, title: "x", key: "Bad Key" }).success).toBe(false);
  });
});

describe("DocumentRevise and DocumentPatch", () => {
  it("revise requires a body with an optional summary; patch is title only", () => {
    expect(DocumentRevise.safeParse({}).success).toBe(false);
    expect(DocumentRevise.parse({ body: "v2" })).toEqual({ body: "v2" });
    expect(DocumentRevise.parse({ body: "v2", summary: "tightened intro" }).summary).toBe("tightened intro");
    expect(DocumentPatch.safeParse({ body: "x" }).success).toBe(false);
    expect(DocumentPatch.safeParse({ title: "" }).success).toBe(false);
    expect(DocumentPatch.parse({ title: "New" })).toEqual({ title: "New" });
  });
});

describe("DocumentDetail", () => {
  it("round-trips the document with its current revision and author", () => {
    const d = DocumentDetail.parse({
      id: ID,
      companyId: ID,
      ownerKind: "task",
      ownerId: ID,
      key: "script",
      title: "Script",
      format: "markdown",
      currentRevisionId: ID,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
      currentRevision: { id: ID, companyId: ID, documentId: ID, revisionNumber: 1, body: "# Script", author: { kind: "user", id: ID }, summary: null, createdAt: "2026-10-18T00:00:00.000Z" },
    });
    expect(d.currentRevision.author?.kind).toBe("user");
  });
});
```

`packages/shared/src/api/inbox-overview.test.ts`:
```ts
import { Inbox, InboxReason } from "./inbox";
import { Overview } from "./overview";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const task = {
  id: ID,
  companyId: ID,
  projectId: null,
  identifier: "ACME-1",
  title: "Script",
  description: "",
  status: "in_review",
  priority: 2,
  assignee: null,
  parentTaskId: null,
  goalId: null,
  dueDate: null,
  createdBy: { kind: "user", id: ID },
  completedAt: null,
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z",
};

describe("Inbox", () => {
  it("tags every item with one of the two reasons", () => {
    expect(InboxReason.options).toEqual(["assigned_to_you", "awaiting_review"]);
    expect(Inbox.parse({ items: [{ task, reason: "awaiting_review" }] }).items[0]?.reason).toBe("awaiting_review");
    expect(Inbox.safeParse({ items: [{ task, reason: "mentioned" }] }).success).toBe(false);
  });
});

describe("Overview", () => {
  it("requires a count for every agent and task status", () => {
    const full = {
      agentsByStatus: { draft: 0, active: 2, paused: 0, retired: 1 },
      tasksByStatus: { triage: 1, backlog: 0, todo: 0, in_progress: 0, in_review: 1, done: 0, cancelled: 0 },
      awaitingYou: 1,
      recentActivity: [],
    };
    expect(Overview.parse(full).awaitingYou).toBe(1);
    expect(Overview.safeParse({ ...full, tasksByStatus: { triage: 1 } }).success).toBe(false);
  });
});
```

- [x] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/shared test`
Expected: FAIL with `Cannot find module './goals'`, `'./projects'`, `'./tasks'`, `'./documents'`, `'./inbox'`, `'./overview'`.

- [x] **Step 3: Create `packages/shared/src/domain/dates.ts` and `packages/shared/src/api/actors.ts`**

`packages/shared/src/domain/dates.ts`:
```ts
import { z } from "zod";

/** A calendar date, `YYYY-MM-DD`, as Postgres `date` columns read and write it (no time, no zone). */
export const CalendarDate = z.iso.date();
export type CalendarDate = z.infer<typeof CalendarDate>;
```

`packages/shared/src/api/actors.ts`:
```ts
import { z } from "zod";
import { Id } from "../domain/slug";

export const ActorKind = z.enum(["agent", "user"]);
export type ActorKind = z.infer<typeof ActorKind>;

/**
 * Spec §5 actor pattern: an agent or a person, stored as `<name>_kind` + `<name>_id`.
 * There is no foreign key; the server validates existence on every write.
 */
export const Actor = z.object({ kind: ActorKind, id: Id }).meta({ id: "Actor" });
export type Actor = z.infer<typeof Actor>;
```

- [x] **Step 4: Create `packages/shared/src/api/tasks.ts`**

```ts
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

export const TaskStatus = z.enum(["triage", "backlog", "todo", "in_progress", "in_review", "done", "cancelled"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low (spec §5). */
export const TaskPriority = z.number().int().min(0).max(4);
export type TaskPriority = z.infer<typeof TaskPriority>;

/** `KEY-N`: a company task key or project key, a hyphen, and a 1-based number without leading zeros. */
export const TaskIdentifier = z.string().regex(/^[A-Z]{2,6}-[1-9][0-9]*$/, "Use the form KEY-N");
export type TaskIdentifier = z.infer<typeof TaskIdentifier>;

const TaskTitle = z.string().trim().min(1).max(200);
const TaskDescription = z.string().max(50000);

const taskShape = {
  id: Id,
  companyId: Id,
  projectId: Id.nullable(),
  identifier: TaskIdentifier,
  title: TaskTitle,
  description: TaskDescription,
  status: TaskStatus,
  priority: TaskPriority,
  assignee: Actor.nullable(),
  parentTaskId: Id.nullable(),
  goalId: Id.nullable(),
  dueDate: CalendarDate.nullable(),
  createdBy: Actor.nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Task = z.object(taskShape).meta({ id: "Task" });
export type Task = z.infer<typeof Task>;

/** The slice of a task other resources embed (goal groups, parent and children, inbox-free feeds). */
export const TaskSummary = z
  .object({ id: Id, identifier: TaskIdentifier, title: TaskTitle, status: TaskStatus, priority: TaskPriority, assignee: Actor.nullable() })
  .meta({ id: "TaskSummary" });
export type TaskSummary = z.infer<typeof TaskSummary>;

/** `created_by` is the resolved current user, never part of the body. The identifier is allocated by the server. */
export const TaskCreate = z
  .object({
    title: TaskTitle,
    description: TaskDescription.default(""),
    status: TaskStatus.default("triage"),
    priority: TaskPriority.default(0),
    assignee: Actor.nullable().default(null),
    projectId: Id.nullable().default(null),
    parentTaskId: Id.nullable().default(null),
    goalId: Id.nullable().default(null),
    dueDate: CalendarDate.nullable().default(null),
  })
  .meta({ id: "TaskCreate" });
export type TaskCreate = z.infer<typeof TaskCreate>;
export type TaskCreateInput = z.input<typeof TaskCreate>;

/** The identifier is immutable; moving a task to another project keeps it (spec §5). */
export const TaskPatch = z
  .object({
    title: TaskTitle.optional(),
    description: TaskDescription.optional(),
    status: TaskStatus.optional(),
    priority: TaskPriority.optional(),
    assignee: Actor.nullable().optional(),
    projectId: Id.nullable().optional(),
    parentTaskId: Id.nullable().optional(),
    goalId: Id.nullable().optional(),
    dueDate: CalendarDate.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "TaskPatch" });
export type TaskPatch = z.infer<typeof TaskPatch>;

/** Query-string form of an actor: `agent:<id>` or `user:<id>`. Ids are minted lowercase, so the pattern is case-sensitive and renders cleanly into the OpenAPI `pattern`. */
export const ActorParam = z
  .string()
  .regex(/^(agent|user):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "Use agent:<id> or user:<id>")
  .transform((value, ctx) => {
    const separator = value.indexOf(":");
    const parsed = Actor.safeParse({ kind: value.slice(0, separator), id: value.slice(separator + 1) });
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Use agent:<id> or user:<id>" });
      return z.NEVER;
    }
    return parsed.data;
  });

/** Hono hands a repeated query key through as an array and a single one as a string; accept both. */
const StatusFilter = z.preprocess((value) => (typeof value === "string" ? [value] : value), z.array(TaskStatus).min(1));

/** Spec §6 task filters. No `.meta`: query objects become OpenAPI parameters, not a component. */
export const TaskListQuery = z.object({
  status: StatusFilter.optional(),
  assignee: ActorParam.optional(),
  projectId: Id.optional(),
  goalId: Id.optional(),
  parentTaskId: Id.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Opaque; returned as `nextCursor` by the previous page. */
  cursor: z.string().min(1).optional(),
});
export type TaskListQuery = z.infer<typeof TaskListQuery>;

export const TaskList = z.object({ items: z.array(Task), nextCursor: z.string().nullable() }).meta({ id: "TaskList" });
export type TaskList = z.infer<typeof TaskList>;

export const TaskRelationKind = z.enum(["blocks", "relates_to", "duplicates"]);
export type TaskRelationKind = z.infer<typeof TaskRelationKind>;

/** `blocks` reads "taskId blocks relatedTaskId"; `relates_to` and `duplicates` are stored once with taskId < relatedTaskId. */
export const TaskRelation = z
  .object({ id: Id, companyId: Id, taskId: Id, relatedTaskId: Id, kind: TaskRelationKind, createdAt: z.iso.datetime() })
  .meta({ id: "TaskRelation" });
export type TaskRelation = z.infer<typeof TaskRelation>;

export const TaskRelationCreate = z.object({ relatedTaskId: Id, kind: TaskRelationKind }).meta({ id: "TaskRelationCreate" });
export type TaskRelationCreate = z.infer<typeof TaskRelationCreate>;

/** Spec §6 task `get`: the task with its relations, parent, and children summary. */
export const TaskDetail = z
  .object({ ...taskShape, parent: TaskSummary.nullable(), children: z.array(TaskSummary), relations: z.array(TaskRelation) })
  .meta({ id: "TaskDetail" });
export type TaskDetail = z.infer<typeof TaskDetail>;

const CommentBody = z.string().trim().min(1).max(50000);

export const TaskComment = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    author: Actor.nullable(),
    body: CommentBody,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "TaskComment" });
export type TaskComment = z.infer<typeof TaskComment>;

export const TaskCommentCreate = z.object({ body: CommentBody }).meta({ id: "TaskCommentCreate" });
export type TaskCommentCreate = z.infer<typeof TaskCommentCreate>;

export const TaskCommentPatch = z.object({ body: CommentBody }).strict().meta({ id: "TaskCommentPatch" });
export type TaskCommentPatch = z.infer<typeof TaskCommentPatch>;

export const TaskActivityKind = z.enum([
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
export type TaskActivityKind = z.infer<typeof TaskActivityKind>;

/** Append-only (spec §5). `data` carries before/after values, or the comment id, or the relation ends. */
export const TaskActivity = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    actor: Actor.nullable(),
    kind: TaskActivityKind,
    data: z.record(z.string(), z.unknown()),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "TaskActivity" });
export type TaskActivity = z.infer<typeof TaskActivity>;

/** Spec §5 thread view: comments and activity merged by time, ascending; `commented` rows are suppressed because the comment itself is shown. */
export const ThreadItem = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("comment"), comment: TaskComment }),
    z.object({ type: z.literal("activity"), activity: TaskActivity }),
  ])
  .meta({ id: "ThreadItem" });
export type ThreadItem = z.infer<typeof ThreadItem>;

export const TaskThread = z.object({ items: z.array(ThreadItem) }).meta({ id: "TaskThread" });
export type TaskThread = z.infer<typeof TaskThread>;
```

- [x] **Step 5: Create `packages/shared/src/api/goals.ts` and `packages/shared/src/api/projects.ts`**

`packages/shared/src/api/goals.ts`:
```ts
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { TaskStatus, TaskSummary } from "./tasks";

export const GoalStatus = z.enum(["active", "achieved", "abandoned"]);
export type GoalStatus = z.infer<typeof GoalStatus>;

const GoalTitle = z.string().trim().min(1).max(200);
const GoalDescription = z.string().max(20000);

const goalShape = {
  id: Id,
  companyId: Id,
  /** Immutable; used in document paths and the `goal:` memory tag (spec §5, §7a). */
  slug: Slug,
  title: GoalTitle,
  description: GoalDescription,
  status: GoalStatus,
  parentGoalId: Id.nullable(),
  owner: Actor.nullable(),
  targetDate: CalendarDate.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Goal = z.object(goalShape).meta({ id: "Goal" });
export type Goal = z.infer<typeof Goal>;

export const GoalCreate = z
  .object({
    title: GoalTitle,
    /** Derived from the title with `slugify` when omitted. */
    slug: Slug.optional(),
    description: GoalDescription.default(""),
    status: GoalStatus.default("active"),
    parentGoalId: Id.nullable().default(null),
    owner: Actor.nullable().default(null),
    targetDate: CalendarDate.nullable().default(null),
  })
  .meta({ id: "GoalCreate" });
export type GoalCreate = z.infer<typeof GoalCreate>;
export type GoalCreateInput = z.input<typeof GoalCreate>;

/** The slug is immutable; `.strict()` turns an attempt into a 400. */
export const GoalPatch = z
  .object({
    title: GoalTitle.optional(),
    description: GoalDescription.optional(),
    status: GoalStatus.optional(),
    parentGoalId: Id.nullable().optional(),
    owner: Actor.nullable().optional(),
    targetDate: CalendarDate.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "GoalPatch" });
export type GoalPatch = z.infer<typeof GoalPatch>;

export const GoalList = z.object({ items: z.array(Goal) }).meta({ id: "GoalList" });
export type GoalList = z.infer<typeof GoalList>;

/** Every status key is present, empty arrays included, so the goal page can render fixed columns. */
export const TasksByStatus = z.record(TaskStatus, z.array(TaskSummary)).meta({ id: "TasksByStatus" });
export type TasksByStatus = z.infer<typeof TasksByStatus>;

/** Spec §6 goal `get`: the goal with its stage tasks (linked through `tasks.goal_id` only) grouped by status. */
export const GoalDetail = z.object({ ...goalShape, tasks: TasksByStatus }).meta({ id: "GoalDetail" });
export type GoalDetail = z.infer<typeof GoalDetail>;

export const GoalTreeNode = z
  .object({
    id: Id,
    slug: Slug,
    title: GoalTitle,
    status: GoalStatus,
    targetDate: CalendarDate.nullable(),
    get children(): z.ZodArray<typeof GoalTreeNode> {
      return z.array(GoalTreeNode);
    },
  })
  .meta({ id: "GoalTreeNode" });
export type GoalTreeNode = z.infer<typeof GoalTreeNode>;

export const GoalTree = z.object({ roots: z.array(GoalTreeNode) }).meta({ id: "GoalTree" });
export type GoalTree = z.infer<typeof GoalTree>;
```

`packages/shared/src/api/projects.ts`:
```ts
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, TaskKey } from "../domain/slug";
import { Actor } from "./actors";

export const ProjectStatus = z.enum(["planned", "active", "completed", "cancelled"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

const ProjectName = z.string().trim().min(1).max(120);
const ProjectSummary = z.string().max(20000);

export const Project = z
  .object({
    id: Id,
    companyId: Id,
    /** Immutable, unique per company, and never equal to the company's task key (spec §5). */
    key: TaskKey,
    name: ProjectName,
    summary: ProjectSummary,
    status: ProjectStatus,
    goalId: Id.nullable(),
    lead: Actor.nullable(),
    startDate: CalendarDate.nullable(),
    targetDate: CalendarDate.nullable(),
    nextTaskNumber: z.number().int().min(1),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Project" });
export type Project = z.infer<typeof Project>;

export const ProjectCreate = z
  .object({
    key: TaskKey,
    name: ProjectName,
    summary: ProjectSummary.default(""),
    status: ProjectStatus.default("planned"),
    goalId: Id.nullable().default(null),
    lead: Actor.nullable().default(null),
    startDate: CalendarDate.nullable().default(null),
    targetDate: CalendarDate.nullable().default(null),
  })
  .meta({ id: "ProjectCreate" });
export type ProjectCreate = z.infer<typeof ProjectCreate>;
export type ProjectCreateInput = z.input<typeof ProjectCreate>;

export const ProjectPatch = z
  .object({
    name: ProjectName.optional(),
    summary: ProjectSummary.optional(),
    status: ProjectStatus.optional(),
    goalId: Id.nullable().optional(),
    lead: Actor.nullable().optional(),
    startDate: CalendarDate.nullable().optional(),
    targetDate: CalendarDate.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "ProjectPatch" });
export type ProjectPatch = z.infer<typeof ProjectPatch>;

export const ProjectList = z.object({ items: z.array(Project) }).meta({ id: "ProjectList" });
export type ProjectList = z.infer<typeof ProjectList>;
```

- [x] **Step 6: Create `packages/shared/src/api/documents.ts`, `packages/shared/src/api/inbox.ts`, `packages/shared/src/api/overview.ts`**

`packages/shared/src/api/documents.ts`:
```ts
import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";

export const DocumentOwnerKind = z.enum(["company", "agent", "goal", "task"]);
export type DocumentOwnerKind = z.infer<typeof DocumentOwnerKind>;

export const DocumentFormat = z.enum(["markdown"]);
export type DocumentFormat = z.infer<typeof DocumentFormat>;

/** Slug-like, unique per owner, immutable; the last segment of the Hindsight document id in §7a. */
export const DocumentKey = Slug;
export type DocumentKey = z.infer<typeof DocumentKey>;

const DocumentTitle = z.string().trim().min(1).max(200);
const DocumentBody = z.string().max(500000);
const RevisionSummary = z.string().trim().min(1).max(500);

const documentShape = {
  id: Id,
  companyId: Id,
  ownerKind: DocumentOwnerKind,
  ownerId: Id,
  key: DocumentKey,
  title: DocumentTitle,
  format: DocumentFormat,
  /** Null only inside the transaction that inserts revision 1 (spec §5); the API never returns null. */
  currentRevisionId: Id.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Document = z.object(documentShape).meta({ id: "Document" });
export type Document = z.infer<typeof Document>;

export const DocumentRevision = z
  .object({
    id: Id,
    companyId: Id,
    documentId: Id,
    revisionNumber: z.number().int().min(1),
    body: DocumentBody,
    author: Actor.nullable(),
    summary: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "DocumentRevision" });
export type DocumentRevision = z.infer<typeof DocumentRevision>;

/** The revision list omits bodies; `GET .../revisions/{n}` returns one in full. */
export const DocumentRevisionSummary = z
  .object({ id: Id, documentId: Id, revisionNumber: z.number().int().min(1), author: Actor.nullable(), summary: z.string().nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "DocumentRevisionSummary" });
export type DocumentRevisionSummary = z.infer<typeof DocumentRevisionSummary>;

/** Spec §6 document `get`: the current body and the author of the current revision. */
export const DocumentDetail = z.object({ ...documentShape, currentRevision: DocumentRevision }).meta({ id: "DocumentDetail" });
export type DocumentDetail = z.infer<typeof DocumentDetail>;

/** Creates the document and revision 1 in one transaction. The author is the resolved current user. */
export const DocumentCreate = z
  .object({
    ownerKind: DocumentOwnerKind,
    ownerId: Id,
    /** Derived from the title with `slugify` when omitted. */
    key: DocumentKey.optional(),
    title: DocumentTitle,
    body: DocumentBody.default(""),
    summary: RevisionSummary.optional(),
  })
  .meta({ id: "DocumentCreate" });
export type DocumentCreate = z.infer<typeof DocumentCreate>;
export type DocumentCreateInput = z.input<typeof DocumentCreate>;

/** `PUT .../documents/{id}`: a new revision; nothing is edited in place. */
export const DocumentRevise = z.object({ body: DocumentBody, summary: RevisionSummary.optional() }).meta({ id: "DocumentRevise" });
export type DocumentRevise = z.infer<typeof DocumentRevise>;

/** `PATCH .../documents/{id}`: title only, no revision (spec §5). */
export const DocumentPatch = z.object({ title: DocumentTitle }).strict().meta({ id: "DocumentPatch" });
export type DocumentPatch = z.infer<typeof DocumentPatch>;

export const DocumentList = z.object({ items: z.array(Document) }).meta({ id: "DocumentList" });
export type DocumentList = z.infer<typeof DocumentList>;

export const DocumentRevisionList = z.object({ items: z.array(DocumentRevisionSummary) }).meta({ id: "DocumentRevisionList" });
export type DocumentRevisionList = z.infer<typeof DocumentRevisionList>;

/** `GET .../documents?ownerKind=&ownerId=`; both are required. No `.meta`: it is a query object. */
export const DocumentOwnerQuery = z.object({ ownerKind: DocumentOwnerKind, ownerId: Id });
export type DocumentOwnerQuery = z.infer<typeof DocumentOwnerQuery>;
```

`packages/shared/src/api/inbox.ts`:
```ts
import { z } from "zod";
import { Task } from "./tasks";

/** Why a task is in the inbox (spec §6). `awaiting_review` wins when both apply. */
export const InboxReason = z.enum(["assigned_to_you", "awaiting_review"]);
export type InboxReason = z.infer<typeof InboxReason>;

export const InboxItem = z.object({ task: Task, reason: InboxReason }).meta({ id: "InboxItem" });
export type InboxItem = z.infer<typeof InboxItem>;

export const Inbox = z.object({ items: z.array(InboxItem) }).meta({ id: "Inbox" });
export type Inbox = z.infer<typeof Inbox>;
```

`packages/shared/src/api/overview.ts`:
```ts
import { z } from "zod";
import { AgentStatus } from "./agents";
import { TaskActivity, TaskStatus, TaskSummary } from "./tasks";

/** One activity row with the task it belongs to, so the overview feed needs no second query. */
export const ActivityFeedItem = z.object({ activity: TaskActivity, task: TaskSummary }).meta({ id: "ActivityFeedItem" });
export type ActivityFeedItem = z.infer<typeof ActivityFeedItem>;

const Count = z.number().int().nonnegative();

/** Spec §6 overview: counts (every status key present) and the 20 most recent activity rows. */
export const Overview = z
  .object({
    agentsByStatus: z.record(AgentStatus, Count),
    tasksByStatus: z.record(TaskStatus, Count),
    /** The current user's inbox size. */
    awaitingYou: Count,
    recentActivity: z.array(ActivityFeedItem),
  })
  .meta({ id: "Overview" });
export type Overview = z.infer<typeof Overview>;

export const OVERVIEW_ACTIVITY_LIMIT = 20;
```

- [x] **Step 7: Export from `packages/shared/src/index.ts`**

```ts
export * from "./api/health";
export * from "./api/errors";
export * from "./api/users";
export * from "./api/companies";
export * from "./api/agents";
export * from "./api/actors";
export * from "./api/goals";
export * from "./api/projects";
export * from "./api/tasks";
export * from "./api/documents";
export * from "./api/inbox";
export * from "./api/overview";
export * from "./errors/describe";
export * from "./domain/slug";
export * from "./domain/scope";
export * from "./domain/dates";
```

- [x] **Step 8: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/shared test && pnpm --filter @hindsight-os/shared typecheck && pnpm lint`
Expected: 52 tests pass across 11 files (previous 32 + goals 4, projects 3, tasks 8, documents 3, inbox-overview 2); typecheck exits 0; lint exits 0.

- [x] **Step 9: Commit**

```bash
git add packages/shared/src
git commit -m "feat(shared): add goal, project, task, relation, comment, activity, document, inbox, and overview schemas"
```

---

### Task 2: Actor validation, company lock in the repository, tree helpers, goals

**Files:**
- Create: `apps/server/src/db/actors.ts`, `apps/server/src/services/actors.ts`, `apps/server/src/services/tree.ts`, `apps/server/src/repos/goals.ts`, `apps/server/src/repos/tasks.ts` (mappers and the goal query only; Task 4 extends it), `apps/server/src/services/goals.ts`, `apps/server/src/routes/goals.ts`, `apps/server/src/test/fixtures.ts`
- Modify: `apps/server/src/repos/companies.ts`, `apps/server/src/services/agents.ts`, `apps/server/src/routes/params.ts`, `apps/server/src/app.ts`, `apps/server/src/routes/org-chart.test.ts`
- Test: `apps/server/src/services/tree.test.ts`, `apps/server/src/routes/goals.test.ts`

- [x] **Step 1: Write the failing tests**

`apps/server/src/services/tree.test.ts`:
```ts
import { nest, wouldCreateCycle, type TreeRow } from "./tree";

const row = (id: string, parentId: string | null): TreeRow => ({ id, parentId });
const shape = (r: TreeRow, children: unknown[]): Record<string, unknown[]> => ({ [r.id]: children });

describe("wouldCreateCycle", () => {
  it("detects when the new parent is the node itself or one of its descendants", () => {
    const rows = [row("a", null), row("b", "a"), row("c", "b")];
    expect(wouldCreateCycle("a", "c", rows)).toBe(true);
    expect(wouldCreateCycle("a", "a", rows)).toBe(true);
    expect(wouldCreateCycle("c", "a", rows)).toBe(false);
    expect(wouldCreateCycle("b", "unknown", rows)).toBe(false);
  });

  it("stops on a pre-existing loop instead of spinning", () => {
    expect(wouldCreateCycle("z", "x", [row("x", "y"), row("y", "x")])).toBe(false);
  });
});

describe("nest", () => {
  it("nests children in input order, roots rows with a missing parent, and keeps loop members", () => {
    expect(nest([row("a", null), row("b", "a"), row("c", "a"), row("d", "missing")], shape)).toEqual([{ a: [{ b: [] }, { c: [] }] }, { d: [] }]);
    expect(nest([row("x", "y"), row("y", "x"), row("solo", null)], shape)).toEqual([{ solo: [] }, { x: [{ y: [] }] }]);
  });
});
```

`apps/server/src/routes/goals.test.ts`:
```ts
import { newId, users } from "@hindsight-os/db";
import { createCompany, createGoal, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/goals`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/goals`, body);
  return { res, body: await res.json() };
}

type Node = { slug: string; children: Node[] };
const shape = (n: Node): unknown => ({ [n.slug]: n.children.map(shape) });

describe("POST .../goals", () => {
  it("creates an active goal with a slug derived from the title and the §5 defaults", async () => {
    const { res, body } = await post({ title: "Launch Video 1" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      slug: "launch-video-1",
      title: "Launch Video 1",
      description: "",
      status: "active",
      parentGoalId: null,
      owner: null,
      targetDate: null,
    });
  });

  it("accepts an explicit slug, an agent owner, a parent, and a target date", async () => {
    const parent = await createGoal(ctx, companyId, { title: "Channel" });
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const { res, body } = await post({ title: "Video 1", slug: "video-1", owner: { kind: "agent", id: agent.id }, parentGoalId: parent.id, targetDate: "2026-12-01" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ slug: "video-1", owner: { kind: "agent", id: agent.id }, parentGoalId: parent.id, targetDate: "2026-12-01" });
  });

  it("rejects a duplicate slug with 409, an underivable slug with 400, and an unknown company or parent with 404", async () => {
    await post({ title: "Video 1" });
    const dupe = await post({ title: "Video 1" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("slug");
    const noSlug = await post({ title: "!!!" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("slug");
    expect((await post({ title: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const parent = await post({ title: "y", parentGoalId: UNKNOWN_ID });
    expect(parent.res.status).toBe(404);
    expect(parent.body.error.details.field).toBe("parentGoalId");
  });

  it("validates the owner: an agent of this company or a member user, else 404 naming the field", async () => {
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const bad = await post({ title: "x", owner: { kind: "agent", id: foreign.id } });
    expect(bad.res.status).toBe(404);
    expect(bad.body.error.details.field).toBe("owner");
    const strangerId = newId();
    await ctx.db.insert(users).values({ id: strangerId, displayName: "Stranger", email: null, avatarSeed: strangerId });
    expect((await post({ title: "y", owner: { kind: "user", id: strangerId } })).res.status).toBe(404);
    const mine = await post({ title: "z", owner: { kind: "user", id: ctx.operator.id } });
    expect(mine.res.status).toBe(201);
    expect(mine.body.owner).toEqual({ kind: "user", id: ctx.operator.id });
  });
});

describe("GET .../goals, .../goals/{id}, .../goals/by-slug/{slug}", () => {
  it("lists goals by title and returns the detail with every status group, by id and by slug", async () => {
    await createGoal(ctx, companyId, { title: "Zeta" });
    const alpha = await createGoal(ctx, companyId, { title: "Alpha" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((g: { slug: string }) => g.slug)).toEqual(["alpha", "zeta"]);
    const byId = await ctx.request("GET", `${base()}/${alpha.id}`);
    expect(byId.status).toBe(200);
    const detail = await byId.json();
    expect(detail).toMatchObject(alpha);
    expect(Object.keys(detail.tasks).sort()).toEqual(["backlog", "cancelled", "done", "in_progress", "in_review", "todo", "triage"]);
    expect(Object.values(detail.tasks)).toEqual([[], [], [], [], [], [], []]);
    expect(await (await ctx.request("GET", `${base()}/by-slug/alpha`)).json()).toEqual(detail);
  });

  it("404s for an unknown id, slug, or company, and 400s on a malformed id", async () => {
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/by-slug/nope`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/goals`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/not-a-uuid`)).status).toBe(400);
  });
});

describe("PATCH .../goals/{id}", () => {
  it("edits fields, clears the owner, and rejects an empty patch, a slug change, or an unknown goal", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1", owner: { kind: "agent", id: agent.id } });
    const res = await ctx.request("PATCH", `${base()}/${goal.id}`, { title: "Video One", status: "achieved", targetDate: "2026-12-24", owner: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "video-1", title: "Video One", status: "achieved", targetDate: "2026-12-24", owner: null });
    expect((await ctx.request("PATCH", `${base()}/${goal.id}`, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${goal.id}`, { slug: "x" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { title: "x" })).status).toBe(404);
  });

  it("rejects self-parenting and cycles with 409 and a parent from another company with 404", async () => {
    const a = await createGoal(ctx, companyId, { title: "A" });
    const b = await createGoal(ctx, companyId, { title: "B", parentGoalId: a.id });
    const c = await createGoal(ctx, companyId, { title: "C", parentGoalId: b.id });
    expect((await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: a.id })).status).toBe(409);
    const cycle = await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: c.id });
    expect(cycle.status).toBe(409);
    expect((await cycle.json()).error.message).toMatch(/cycle/i);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createGoal(ctx, other.id, { title: "Foreign" });
    expect((await ctx.request("PATCH", `${base()}/${a.id}`, { parentGoalId: foreign.id })).status).toBe(404);
    const cleared = await ctx.request("PATCH", `${base()}/${c.id}`, { parentGoalId: null });
    expect((await cleared.json()).parentGoalId).toBeNull();
  });
});

describe("GET .../goals/tree", () => {
  it("nests goals under their parents in title order and 404s for an unknown company", async () => {
    const channel = await createGoal(ctx, companyId, { title: "Channel" });
    await createGoal(ctx, companyId, { title: "Video 2", parentGoalId: channel.id });
    await createGoal(ctx, companyId, { title: "Video 1", parentGoalId: channel.id });
    await createGoal(ctx, companyId, { title: "Admin" });
    const res = await ctx.request("GET", `${base()}/tree`);
    expect(res.status).toBe(200);
    expect((await res.json()).roots.map(shape)).toEqual([{ admin: [] }, { channel: [{ "video-1": [] }, { "video-2": [] }] }]);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/goals/tree`)).status).toBe(404);
  });
});
```

- [x] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/server test src/services/tree src/routes/goals`
Expected: FAIL with `Cannot find module './tree'` and `Cannot find module '../test/fixtures'`.

- [x] **Step 3: Create `src/db/actors.ts`, `src/services/actors.ts`, `src/services/tree.ts`**

`apps/server/src/db/actors.ts`:
```ts
import type { Actor, ActorKind } from "@hindsight-os/shared";

/** The two actor columns → an API actor. The DB check guarantees both or neither. */
export function toActor(kind: ActorKind | null, id: string | null): Actor | null {
  return kind !== null && id !== null ? { kind, id } : null;
}

/** An API actor → the two columns, for inserts and updates. */
export function actorPair(actor: Actor | null): { kind: ActorKind | null; id: string | null } {
  return actor ? { kind: actor.kind, id: actor.id } : { kind: null, id: null };
}

export function sameActor(a: Actor | null, b: Actor | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.id === b.id;
}
```

`apps/server/src/services/actors.ts`:
```ts
import { and, eq } from "drizzle-orm";
import { agents, companyMembers, type Executor } from "@hindsight-os/db";
import type { Actor, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";

/**
 * Spec §5: actor columns have no foreign key, so existence is checked here on every write.
 * An agent must belong to the company; a user must be a member of it. A failed check is a 404
 * naming the field, the rule the agent service set for an unknown manager.
 */
export async function validateActor(db: Executor, companyId: string, actor: Actor | null, field: string): Promise<void> {
  if (!actor) return;
  if (actor.kind === "agent") {
    const [row] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.id, actor.id)))
      .limit(1);
    if (!row) throw new NotFoundError("Agent not found in this company", { field, actor });
    return;
  }
  const [member] = await db
    .select({ userId: companyMembers.userId })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, actor.id)))
    .limit(1);
  if (!member) throw new NotFoundError("User is not a member of this company", { field, actor });
}

/** The acting user as an actor; every write in the foundation is attributed this way. */
export const userActor = (user: User): Actor => ({ kind: "user", id: user.id });
```

`apps/server/src/services/tree.ts`:
```ts
export interface TreeRow {
  id: string;
  parentId: string | null;
}

/** True when walking up from `parentId` reaches `nodeId`. A pre-existing loop elsewhere is not ours to fix here. */
export function wouldCreateCycle(nodeId: string, parentId: string, rows: readonly TreeRow[]): boolean {
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));
  const seen = new Set<string>();
  let cursor: string | null = parentId;
  while (cursor) {
    if (cursor === nodeId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return false;
}

/**
 * Nests rows under their parents, keeping input order among siblings. A row whose parent is not
 * in `rows` becomes a root. Members of a parent loop have no path from any root, so after the
 * normal pass every unvisited row is promoted to a root and the visited set breaks the loop
 * below it (the same rule as `buildOrgChart`).
 */
export function nest<R extends TreeRow, N>(rows: readonly R[], make: (row: R, children: N[]) => N): N[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string | null, R[]>();
  for (const row of rows) {
    const parent = row.parentId && ids.has(row.parentId) ? row.parentId : null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(row);
    childrenOf.set(parent, siblings);
  }
  const visited = new Set<string>();
  const build = (row: R): N => {
    visited.add(row.id);
    const children = (childrenOf.get(row.id) ?? []).filter((child) => !visited.has(child.id)).map(build);
    return make(row, children);
  };
  const roots = (childrenOf.get(null) ?? []).map(build);
  for (const row of rows) if (!visited.has(row.id)) roots.push(build(row));
  return roots;
}
```

- [x] **Step 4: Move the company lock into `src/repos/companies.ts` and point the agent service at it**

Append to `apps/server/src/repos/companies.ts`:
```ts
/**
 * `SELECT ... FOR UPDATE` on the company row. Serializes per-company writes that must see committed
 * state (org-chart edits, task re-parenting) and guards `next_task_number` for project-less tasks.
 * Null when there is no such company, so callers double it as the existence check.
 */
export async function lockCompany(tx: Executor, id: string): Promise<CompanyRow | null> {
  const [row] = await tx.select().from(companies).where(eq(companies.id, id)).for("update");
  return row ?? null;
}

/** Call under `lockCompany`: the counter is read and written in one transaction (spec §5). */
export async function setCompanyNextTaskNumber(tx: Executor, id: string, next: number): Promise<void> {
  await tx.update(companies).set({ nextTaskNumber: next }).where(eq(companies.id, id));
}
```

In `apps/server/src/services/agents.ts`, replace the first two import lines
```ts
import { eq } from "drizzle-orm";
import { companies, newId, type Database, type Executor } from "@hindsight-os/db";
```
with
```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
```
replace
```ts
import { findCompanyById, type CompanyRow } from "../repos/companies";
```
with
```ts
import { findCompanyById, lockCompany as lockCompanyRow, type CompanyRow } from "../repos/companies";
```
and replace the body of the private `lockCompany` helper (keep its doc comment) with:
```ts
  async function lockCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompanyRow(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
  }
```
Nothing else in the file changes; `agents.test.ts` and `org-chart.test.ts` keep passing.

- [x] **Step 5: Create `src/repos/goals.ts` and the first slice of `src/repos/tasks.ts`**

`apps/server/src/repos/goals.ts`:
```ts
import { and, asc, eq } from "drizzle-orm";
import { goals, type Executor } from "@hindsight-os/db";
import type { ActorKind, Goal, GoalStatus, GoalTreeNode } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type GoalRow = typeof goals.$inferSelect;
export type NewGoalRow = typeof goals.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface GoalChanges {
  title?: string;
  description?: string;
  status?: GoalStatus;
  parentGoalId?: string | null;
  ownerKind?: ActorKind | null;
  ownerId?: string | null;
  targetDate?: string | null;
}

export function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    companyId: row.companyId,
    slug: row.slug,
    title: row.title,
    description: row.description,
    status: row.status,
    parentGoalId: row.parentGoalId,
    owner: toActor(row.ownerKind, row.ownerId),
    targetDate: row.targetDate,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toGoalTreeNode(row: GoalRow, children: GoalTreeNode[]): GoalTreeNode {
  return { id: row.id, slug: row.slug, title: row.title, status: row.status, targetDate: row.targetDate, children };
}

export async function listGoals(db: Executor, companyId: string): Promise<GoalRow[]> {
  return db.select().from(goals).where(eq(goals.companyId, companyId)).orderBy(asc(goals.title), asc(goals.slug));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findGoal(db: Executor, companyId: string, id: string): Promise<GoalRow | null> {
  const [row] = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.id, id))).limit(1);
  return row ?? null;
}

export async function findGoalBySlug(db: Executor, companyId: string, slug: string): Promise<GoalRow | null> {
  const [row] = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.slug, slug))).limit(1);
  return row ?? null;
}

export async function insertGoal(db: Executor, row: NewGoalRow): Promise<GoalRow> {
  const [inserted] = await db.insert(goals).values(row).returning();
  if (!inserted) throw new Error("insert into goals returned no row");
  return inserted;
}

export async function updateGoal(db: Executor, companyId: string, id: string, changes: GoalChanges): Promise<GoalRow | null> {
  const [row] = await db
    .update(goals)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(goals.companyId, companyId), eq(goals.id, id)))
    .returning();
  return row ?? null;
}
```

`apps/server/src/repos/tasks.ts` (Task 4 adds the rest):
```ts
import { and, asc, eq } from "drizzle-orm";
import { tasks, type Executor } from "@hindsight-os/db";
import type { Task, TaskSummary } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type TaskRow = typeof tasks.$inferSelect;
export type NewTaskRow = typeof tasks.$inferInsert;

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    identifier: row.identifier,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    parentTaskId: row.parentTaskId,
    goalId: row.goalId,
    dueDate: row.dueDate,
    createdBy: toActor(row.createdByKind, row.createdById),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTaskSummary(row: TaskRow): TaskSummary {
  return { id: row.id, identifier: row.identifier, title: row.title, status: row.status, priority: row.priority, assignee: toActor(row.assigneeKind, row.assigneeId) };
}

/** A goal's stage tasks (linked through `goal_id` only, spec §5) in creation order; ids are time-ordered. */
export async function listTasksByGoal(db: Executor, companyId: string, goalId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goalId))).orderBy(asc(tasks.id));
}
```

- [x] **Step 6: Create `src/services/goals.ts`**

```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import { Slug, slugify, TaskStatus, type Goal, type GoalCreate, type GoalDetail, type GoalPatch, type GoalTree, type TasksByStatus } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany } from "../repos/companies";
import * as repo from "../repos/goals";
import { listTasksByGoal, toTaskSummary, type TaskRow } from "../repos/tasks";
import { validateActor } from "./actors";
import { nest, wouldCreateCycle } from "./tree";

export interface GoalServiceDeps {
  db: Database;
  log: Logger;
}

/** Every status key present, empty arrays included; rows arrive in creation order. */
export function groupTasksByStatus(rows: readonly TaskRow[]): TasksByStatus {
  const groups = {} as TasksByStatus;
  for (const status of TaskStatus.options) groups[status] = [];
  for (const row of rows) groups[row.status].push(toTaskSummary(row));
  return groups;
}

/** A goal referenced from a project or task must exist in the company; the 404 names the field. */
export async function requireGoal(db: Executor, companyId: string, goalId: string, field = "goalId"): Promise<repo.GoalRow> {
  const row = await repo.findGoal(db, companyId, goalId);
  if (!row) throw new NotFoundError("Goal not found in this company", { field, goalId });
  return row;
}

export function createGoalService(deps: GoalServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** Serializes goal-tree writes per company so two concurrent re-parents cannot form a cycle. */
  async function requireLockedCompany(tx: Executor, companyId: string): Promise<void> {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const slugTaken = (slug: string) => new ConflictError(`Goal slug "${slug}" is already in use in this company`, { field: "slug" });

  /** Spec §5: the parent is a goal of the same company and must not close a cycle. Call under the company lock. */
  async function validateParent(tx: Executor, companyId: string, goalId: string | null, parentId: string): Promise<void> {
    if (parentId === goalId) throw new ConflictError("A goal cannot be its own parent", { field: "parentGoalId" });
    if (!(await repo.findGoal(tx, companyId, parentId))) {
      throw new NotFoundError("Parent goal not found in this company", { field: "parentGoalId", parentGoalId: parentId });
    }
    if (goalId) {
      const rows = (await repo.listGoals(tx, companyId)).map((row) => ({ id: row.id, parentId: row.parentGoalId }));
      if (wouldCreateCycle(goalId, parentId, rows)) {
        throw new ConflictError("This parent would create a cycle in the goal tree", { field: "parentGoalId", parentGoalId: parentId });
      }
    }
  }

  async function detail(companyId: string, row: repo.GoalRow): Promise<GoalDetail> {
    return { ...repo.toGoal(row), tasks: groupTasksByStatus(await listTasksByGoal(db, companyId, row.id)) };
  }

  return {
    async list(companyId: string): Promise<Goal[]> {
      await requireCompany(companyId);
      return (await repo.listGoals(db, companyId)).map(repo.toGoal);
    },

    async create(companyId: string, input: GoalCreate): Promise<Goal> {
      await requireCompany(companyId);
      const slug = input.slug ?? slugify(input.title);
      if (!Slug.safeParse(slug).success) {
        throw new ValidationError("Request validation failed", {
          fields: [{ path: "slug", message: "Provide a slug; one could not be derived from the title" }],
        });
      }
      if (await repo.findGoalBySlug(db, companyId, slug)) throw slugTaken(slug);
      const row = await db.transaction(async (tx) => {
        await requireLockedCompany(tx, companyId);
        await validateActor(tx, companyId, input.owner, "owner");
        if (input.parentGoalId) await validateParent(tx, companyId, null, input.parentGoalId);
        const owner = actorPair(input.owner);
        try {
          return await repo.insertGoal(tx, {
            id: newId(),
            companyId,
            slug,
            title: input.title,
            description: input.description,
            status: input.status,
            parentGoalId: input.parentGoalId,
            ownerKind: owner.kind,
            ownerId: owner.id,
            targetDate: input.targetDate,
          });
        } catch (err) {
          if (isUniqueViolation(err)) throw slugTaken(slug);
          throw err;
        }
      });
      log.info("goal created", { companyId, goalId: row.id, slug });
      return repo.toGoal(row);
    },

    async get(companyId: string, id: string): Promise<GoalDetail> {
      await requireCompany(companyId);
      const row = await repo.findGoal(db, companyId, id);
      if (!row) throw new NotFoundError("Goal not found", { companyId, goalId: id });
      return detail(companyId, row);
    },

    async getBySlug(companyId: string, slug: string): Promise<GoalDetail> {
      await requireCompany(companyId);
      const row = await repo.findGoalBySlug(db, companyId, slug);
      if (!row) throw new NotFoundError("Goal not found", { companyId, slug });
      return detail(companyId, row);
    },

    async patch(companyId: string, id: string, patch: GoalPatch): Promise<Goal> {
      const row = await db.transaction(async (tx) => {
        await requireLockedCompany(tx, companyId);
        const current = await repo.findGoal(tx, companyId, id);
        if (!current) throw new NotFoundError("Goal not found", { companyId, goalId: id });
        const changes: repo.GoalChanges = {};
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.description !== undefined) changes.description = patch.description;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.targetDate !== undefined) changes.targetDate = patch.targetDate;
        if (patch.owner !== undefined) {
          await validateActor(tx, companyId, patch.owner, "owner");
          const owner = actorPair(patch.owner);
          changes.ownerKind = owner.kind;
          changes.ownerId = owner.id;
        }
        if (patch.parentGoalId !== undefined) {
          if (patch.parentGoalId !== null) await validateParent(tx, companyId, id, patch.parentGoalId);
          changes.parentGoalId = patch.parentGoalId;
        }
        const updated = await repo.updateGoal(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Goal not found", { companyId, goalId: id });
        return updated;
      });
      return repo.toGoal(row);
    },

    async tree(companyId: string): Promise<GoalTree> {
      await requireCompany(companyId);
      const rows = (await repo.listGoals(db, companyId)).map((row) => ({ ...row, parentId: row.parentGoalId }));
      return { roots: nest(rows, (row, children) => repo.toGoalTreeNode(row, children)) };
    },
  };
}

export type GoalService = ReturnType<typeof createGoalService>;
```

- [x] **Step 7: Add params and create `src/routes/goals.ts`**

Append to `apps/server/src/routes/params.ts`:
```ts
export const CompanyScopedSlugParam = z.object({ companyId: z.uuid(), slug: z.string().min(1) });
export const CompanyScopedIdentifierParam = z.object({ companyId: z.uuid(), identifier: z.string().min(1) });
export const RevisionParam = z.object({ companyId: z.uuid(), id: z.uuid(), n: z.coerce.number().int().min(1) });
```

`apps/server/src/routes/goals.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Goal, GoalCreate, GoalDetail, GoalList, GoalPatch, GoalTree } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { GoalService } from "../services/goals";
import { CompanyIdParam, CompanyScopedIdParam, CompanyScopedSlugParam } from "./params";
import { errorResponse } from "./responses";

export interface GoalRouteDeps {
  goals: GoalService;
}

const tags = ["Goals"];
const goalJson = (description: string) => ({ description, content: { "application/json": { schema: Goal } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: GoalDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals",
  tags,
  summary: "List a company's goals",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Goal list", content: { "application/json": { schema: GoalList } } },
    404: errorResponse("Company not found"),
  },
});

const createGoalRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/goals",
  tags,
  summary: "Create a goal (a deliverable); its tasks are the stages that produce it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: GoalCreate } } } },
  responses: {
    201: goalJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, parent goal, or owner not found"),
    409: errorResponse("Slug in use"),
  },
});

const treeRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/tree",
  tags,
  summary: "The goal tree",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Goal tree", content: { "application/json": { schema: GoalTree } } },
    404: errorResponse("Company not found"),
  },
});

const bySlugRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/by-slug/{slug}",
  tags,
  summary: "Resolve a goal by slug, with its tasks grouped by status",
  request: { params: CompanyScopedSlugParam },
  responses: { 200: detailJson("Goal"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/{id}",
  tags,
  summary: "Get a goal with its tasks grouped by status",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Goal"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/goals/{id}",
  tags,
  summary: "Edit a goal; parent changes are cycle-checked",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: GoalPatch } } } },
  responses: {
    200: goalJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Goal, parent goal, or owner not found"),
    409: errorResponse("Self-parent or cycle"),
  },
});

export function goalRoutes(deps: GoalRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.goals.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createGoalRoute, async (c) => c.json(await deps.goals.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // Static segments before `{id}`, as the company routes order `by-slug` before `{id}`.
  app.openapi(treeRoute, async (c) => c.json(await deps.goals.tree(c.req.valid("param").companyId), 200));
  app.openapi(bySlugRoute, async (c) => {
    const { companyId, slug } = c.req.valid("param");
    return c.json(await deps.goals.getBySlug(companyId, slug), 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.goals.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.goals.patch(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
```

- [x] **Step 8: Create `src/test/fixtures.ts`, mount in `src/app.ts`, relax the OpenAPI path assertion**

`apps/server/src/test/fixtures.ts`:
```ts
import type { TestContext } from "./harness";

export const UNKNOWN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** POST and parse; a non-201 throws so a broken fixture fails at the call site, not three assertions later. */
async function created(ctx: TestContext, path: string, body: unknown) {
  const res = await ctx.request("POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path} failed with ${res.status}: ${await res.text()}`);
  return res.json();
}

export const createCompany = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) => created(ctx, "/api/v1/companies", body);
export const hireAgent = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/agents`, body);
export const createGoal = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/goals`, body);
export const createProject = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/projects`, body);
export const createTask = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/tasks`, body);
```

In `apps/server/src/app.ts` add the imports
```ts
import { goalRoutes } from "./routes/goals";
import { createGoalService } from "./services/goals";
```
and, after the `agentRoutes` mount:
```ts
  const goals = createGoalService({ db: deps.db, log: deps.log });
  app.route("/", goalRoutes({ goals }));
```

In `apps/server/src/routes/org-chart.test.ts`, the "OpenAPI document" test asserts the exact path set, which every task in this phase would otherwise break. Replace
```ts
    expect(Object.keys(doc.paths).sort()).toEqual([
```
with
```ts
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining([
```
and close the array with `]));` instead of `]);`. Rename the test to `"names every phase 2 response schema as a component, references OrgChartNode recursively, and keeps every phase 2 path"`. Task 9 adds `openapi.test.ts` with the complete list.

- [x] **Step 9: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 76 tests pass across 11 files (previous 64 + tree 3 + goals 9); typecheck exits 0; lint exits 0.

- [x] **Step 10: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add goal routes with tree, by-slug, owner validation, and cycle check"
```

---

### Task 3: Projects: repository, service, routes, key rules

**Files:**
- Create: `apps/server/src/repos/projects.ts`, `apps/server/src/services/projects.ts`, `apps/server/src/routes/projects.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/routes/projects.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/projects.test.ts`**

```ts
import { createCompany, createGoal, createProject, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string; // task key ACME
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/projects`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/projects`, body);
  return { res, body: await res.json() };
}

describe("POST .../projects", () => {
  it("creates a planned project with the §5 defaults and a fresh task counter", async () => {
    const { res, body } = await post({ key: "OPS", name: "Operations" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      key: "OPS",
      name: "Operations",
      summary: "",
      status: "planned",
      goalId: null,
      lead: null,
      startDate: null,
      targetDate: null,
      nextTaskNumber: 1,
    });
  });

  it("accepts a lead, a goal, a status, a summary, and dates", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const goal = await createGoal(ctx, companyId, { title: "Channel" });
    const { res, body } = await post({
      key: "VID",
      name: "Videos",
      summary: "All videos",
      status: "active",
      lead: { kind: "agent", id: agent.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: "2026-12-31",
    });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ summary: "All videos", status: "active", lead: { kind: "agent", id: agent.id }, goalId: goal.id, startDate: "2026-10-01", targetDate: "2026-12-31" });
  });

  it("rejects the company task key and a duplicate key with 409, a malformed key with 400, and allows the key in another company", async () => {
    const clash = await post({ key: "ACME", name: "Clash" });
    expect(clash.res.status).toBe(409);
    expect(clash.body.error.details).toEqual({ field: "key", taskKey: "ACME" });
    await post({ key: "OPS", name: "Operations" });
    const dupe = await post({ key: "OPS", name: "Again" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("key");
    expect((await post({ key: "ops", name: "x" })).res.status).toBe(400);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await post({ key: "OPS", name: "Operations" }, other.id)).res.status).toBe(201);
  });

  it("404s for an unknown company, a lead outside the company, or a goal outside the company", async () => {
    expect((await post({ key: "OPS", name: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignAgent = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const lead = await post({ key: "OPS", name: "x", lead: { kind: "agent", id: foreignAgent.id } });
    expect(lead.res.status).toBe(404);
    expect(lead.body.error.details.field).toBe("lead");
    const foreignGoal = await createGoal(ctx, other.id, { title: "Foreign" });
    const goal = await post({ key: "OPS", name: "x", goalId: foreignGoal.id });
    expect(goal.res.status).toBe(404);
    expect(goal.body.error.details.field).toBe("goalId");
  });
});

describe("GET .../projects and .../projects/{id}", () => {
  it("lists projects by key and gets one, scoped to the company", async () => {
    const vid = await createProject(ctx, companyId, { key: "VID", name: "Videos" });
    await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((p: { key: string }) => p.key)).toEqual(["OPS", "VID"]);
    const res = await ctx.request("GET", `${base()}/${vid.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(vid);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/projects/${vid.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/projects`)).status).toBe(404);
  });
});

describe("PATCH .../projects/{id}", () => {
  it("edits fields, sets and clears the lead and goal, and keeps the key", async () => {
    const goal = await createGoal(ctx, companyId, { title: "Channel" });
    const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const res = await ctx.request("PATCH", `${base()}/${project.id}`, {
      name: "Ops",
      summary: "s",
      status: "completed",
      lead: { kind: "user", id: ctx.operator.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: null,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      key: "OPS",
      name: "Ops",
      summary: "s",
      status: "completed",
      lead: { kind: "user", id: ctx.operator.id },
      goalId: goal.id,
      startDate: "2026-10-01",
      targetDate: null,
    });
    const cleared = await (await ctx.request("PATCH", `${base()}/${project.id}`, { lead: null, goalId: null })).json();
    expect(cleared).toMatchObject({ lead: null, goalId: null });
  });

  it("rejects an empty patch, a key change, a foreign lead or goal, and an unknown project", async () => {
    const project = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const url = `${base()}/${project.id}`;
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { key: "NEW" })).status).toBe(400);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignAgent = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const foreignGoal = await createGoal(ctx, other.id, { title: "Foreign" });
    expect((await ctx.request("PATCH", url, { lead: { kind: "agent", id: foreignAgent.id } })).status).toBe(404);
    expect((await ctx.request("PATCH", url, { goalId: foreignGoal.id })).status).toBe(404);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { name: "x" })).status).toBe(404);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/projects`
Expected: FAIL; every `/projects` request returns 404 `not_found` (no route).

- [x] **Step 3: Create `src/repos/projects.ts`**

```ts
import { and, asc, eq } from "drizzle-orm";
import { projects, type Executor } from "@hindsight-os/db";
import type { ActorKind, Project, ProjectStatus } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ProjectRow = typeof projects.$inferSelect;
export type NewProjectRow = typeof projects.$inferInsert;

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface ProjectChanges {
  name?: string;
  summary?: string;
  status?: ProjectStatus;
  goalId?: string | null;
  leadKind?: ActorKind | null;
  leadId?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    summary: row.summary,
    status: row.status,
    goalId: row.goalId,
    lead: toActor(row.leadKind, row.leadId),
    startDate: row.startDate,
    targetDate: row.targetDate,
    nextTaskNumber: row.nextTaskNumber,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listProjects(db: Executor, companyId: string): Promise<ProjectRow[]> {
  return db.select().from(projects).where(eq(projects.companyId, companyId)).orderBy(asc(projects.key));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findProject(db: Executor, companyId: string, id: string): Promise<ProjectRow | null> {
  const [row] = await db.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.id, id))).limit(1);
  return row ?? null;
}

export async function findProjectByKey(db: Executor, companyId: string, key: string): Promise<ProjectRow | null> {
  const [row] = await db.select().from(projects).where(and(eq(projects.companyId, companyId), eq(projects.key, key))).limit(1);
  return row ?? null;
}

export async function insertProject(db: Executor, row: NewProjectRow): Promise<ProjectRow> {
  const [inserted] = await db.insert(projects).values(row).returning();
  if (!inserted) throw new Error("insert into projects returned no row");
  return inserted;
}

export async function updateProject(db: Executor, companyId: string, id: string, changes: ProjectChanges): Promise<ProjectRow | null> {
  const [row] = await db
    .update(projects)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)))
    .returning();
  return row ?? null;
}

/** `SELECT ... FOR UPDATE` on the project row: task identifiers read and increment `next_task_number` under it (spec §5). Always take `lockCompany` first (lock order company → project → document). */
export async function lockProject(tx: Executor, companyId: string, id: string): Promise<ProjectRow | null> {
  const [row] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, id)))
    .for("update");
  return row ?? null;
}

/** Call under `lockProject`; the counter is not a user-visible edit, so `updated_at` is untouched. */
export async function setProjectNextTaskNumber(tx: Executor, id: string, next: number): Promise<void> {
  await tx.update(projects).set({ nextTaskNumber: next }).where(eq(projects.id, id));
}
```

- [x] **Step 4: Create `src/services/projects.ts`**

```ts
import { newId, type Database } from "@hindsight-os/db";
import type { Project, ProjectCreate, ProjectPatch } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, type CompanyRow } from "../repos/companies";
import * as repo from "../repos/projects";
import { validateActor } from "./actors";
import { requireGoal } from "./goals";

export interface ProjectServiceDeps {
  db: Database;
  log: Logger;
}

export function createProjectService(deps: ProjectServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<CompanyRow> {
    const company = await findCompanyById(db, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    return company;
  }

  const keyTaken = (key: string) => new ConflictError(`Project key "${key}" is already in use in this company`, { field: "key" });

  return {
    async list(companyId: string): Promise<Project[]> {
      await requireCompany(companyId);
      return (await repo.listProjects(db, companyId)).map(repo.toProject);
    },

    async create(companyId: string, input: ProjectCreate): Promise<Project> {
      const company = await requireCompany(companyId);
      // Spec §5: a project key equal to the company task key would let the two counters mint the same identifier.
      if (input.key === company.taskKey) {
        throw new ConflictError(`Project key "${input.key}" is this company's task key`, { field: "key", taskKey: company.taskKey });
      }
      if (await repo.findProjectByKey(db, companyId, input.key)) throw keyTaken(input.key);
      const row = await db.transaction(async (tx) => {
        await validateActor(tx, companyId, input.lead, "lead");
        if (input.goalId) await requireGoal(tx, companyId, input.goalId);
        const lead = actorPair(input.lead);
        try {
          return await repo.insertProject(tx, {
            id: newId(),
            companyId,
            key: input.key,
            name: input.name,
            summary: input.summary,
            status: input.status,
            goalId: input.goalId,
            leadKind: lead.kind,
            leadId: lead.id,
            startDate: input.startDate,
            targetDate: input.targetDate,
          });
        } catch (err) {
          // Lost a race with a concurrent create of the same key; the pre-check above handles the common case.
          if (isUniqueViolation(err)) throw keyTaken(input.key);
          throw err;
        }
      });
      log.info("project created", { companyId, projectId: row.id, key: row.key });
      return repo.toProject(row);
    },

    async get(companyId: string, id: string): Promise<Project> {
      await requireCompany(companyId);
      const row = await repo.findProject(db, companyId, id);
      if (!row) throw new NotFoundError("Project not found", { companyId, projectId: id });
      return repo.toProject(row);
    },

    async patch(companyId: string, id: string, patch: ProjectPatch): Promise<Project> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findProject(tx, companyId, id);
        if (!current) throw new NotFoundError("Project not found", { companyId, projectId: id });
        const changes: repo.ProjectChanges = {};
        if (patch.name !== undefined) changes.name = patch.name;
        if (patch.summary !== undefined) changes.summary = patch.summary;
        if (patch.status !== undefined) changes.status = patch.status;
        if (patch.startDate !== undefined) changes.startDate = patch.startDate;
        if (patch.targetDate !== undefined) changes.targetDate = patch.targetDate;
        if (patch.lead !== undefined) {
          await validateActor(tx, companyId, patch.lead, "lead");
          const lead = actorPair(patch.lead);
          changes.leadKind = lead.kind;
          changes.leadId = lead.id;
        }
        if (patch.goalId !== undefined) {
          if (patch.goalId !== null) await requireGoal(tx, companyId, patch.goalId);
          changes.goalId = patch.goalId;
        }
        const updated = await repo.updateProject(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Project not found", { companyId, projectId: id });
        return updated;
      });
      return repo.toProject(row);
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
```

- [x] **Step 5: Create `src/routes/projects.ts` and mount it**

`apps/server/src/routes/projects.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Project, ProjectCreate, ProjectList, ProjectPatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ProjectService } from "../services/projects";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ProjectRouteDeps {
  projects: ProjectService;
}

const tags = ["Projects"];
const projectJson = (description: string) => ({ description, content: { "application/json": { schema: Project } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/projects",
  tags,
  summary: "List a company's projects",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Project list", content: { "application/json": { schema: ProjectList } } },
    404: errorResponse("Company not found"),
  },
});

const createProjectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/projects",
  tags,
  summary: "Create a project; its key prefixes the identifiers of its tasks",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ProjectCreate } } } },
  responses: {
    201: projectJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, lead, or goal not found"),
    409: errorResponse("Key in use or equal to the company task key"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/projects/{id}",
  tags,
  summary: "Get a project",
  request: { params: CompanyScopedIdParam },
  responses: { 200: projectJson("Project"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/projects/{id}",
  tags,
  summary: "Edit a project; the key is immutable",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ProjectPatch } } } },
  responses: {
    200: projectJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Project, lead, or goal not found"),
  },
});

export function projectRoutes(deps: ProjectRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.projects.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createProjectRoute, async (c) => c.json(await deps.projects.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.projects.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.projects.patch(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
```

In `apps/server/src/app.ts` add the imports
```ts
import { projectRoutes } from "./routes/projects";
import { createProjectService } from "./services/projects";
```
and, after the `goalRoutes` mount:
```ts
  const projects = createProjectService({ db: deps.db, log: deps.log });
  app.route("/", projectRoutes({ projects }));
```

- [x] **Step 6: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 83 tests pass (previous 76 + projects 7); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add project routes with key rules, lead and goal validation"
```

---

### Task 4: Tasks: identifier allocation, list with filters and cursor, create, get, by-identifier, patch, activity, `completed_at`

**Files:**
- Create: `apps/server/src/db/cursor.ts`, `apps/server/src/repos/task-activity.ts`, `apps/server/src/repos/task-relations.ts` (mapper and read only; Task 5 adds writes), `apps/server/src/services/tasks.ts`, `apps/server/src/routes/tasks.ts`
- Modify: `apps/server/src/repos/tasks.ts`, `apps/server/src/app.ts`
- Test: `apps/server/src/routes/tasks.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/tasks.test.ts`**

```ts
import { asc, eq } from "drizzle-orm";
import { taskActivity } from "@hindsight-os/db";
import { createCompany, createGoal, createProject, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string; // task key ACME
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/tasks`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/tasks`, body);
  return { res, body: await res.json() };
}

async function patch(id: string, body: Record<string, unknown>) {
  const res = await ctx.request("PATCH", `${base()}/${id}`, body);
  return { res, body: await res.json() };
}

/** Activity rows for a task, oldest first, as [kind, data] pairs. */
async function activity(taskId: string) {
  const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, taskId)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  return rows.map((row) => [row.kind, row.data]);
}

const identifiers = (body: { items: { identifier: string }[] }) => body.items.map((t) => t.identifier);

describe("POST .../tasks", () => {
  it("allocates ACME-1 from the company counter, applies defaults, records the creator, and writes a created row", async () => {
    const { res, body } = await post({ title: "Write the script" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      projectId: null,
      identifier: "ACME-1",
      title: "Write the script",
      description: "",
      status: "triage",
      priority: 0,
      assignee: null,
      parentTaskId: null,
      goalId: null,
      dueDate: null,
      createdBy: { kind: "user", id: ctx.operator.id },
      completedAt: null,
    });
    expect((await post({ title: "Second" })).body.identifier).toBe("ACME-2");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(3);
    expect(await activity(body.id)).toEqual([["created", { identifier: "ACME-1", status: "triage", priority: 0, assignee: null, projectId: null }]]);
  });

  it("allocates from the project counter, independent of the company counter", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    expect((await post({ title: "a", projectId: ops.id })).body.identifier).toBe("OPS-1");
    expect((await post({ title: "b", projectId: ops.id })).body.identifier).toBe("OPS-2");
    expect((await post({ title: "c" })).body.identifier).toBe("ACME-1");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects/${ops.id}`)).json()).nextTaskNumber).toBe(3);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(2);
  });

  it("allocates unique sequential identifiers under concurrent creates", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    // Warm the connection pool so the writes start together instead of the later ones paying a connect.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", base())));
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => post({ title: `t${i}`, projectId: ops.id })));
    expect(results.map((r) => r.res.status)).toEqual(Array(8).fill(201));
    const numbers = results.map((r) => Number(r.body.identifier.replace("OPS-", ""))).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects/${ops.id}`)).json()).nextTaskNumber).toBe(9);
  });

  it("accepts status, priority, assignee, goal, parent, and due date, and sets completed_at when created done", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1" });
    const parent = await createTask(ctx, companyId, { title: "Parent" });
    const { res, body } = await post({
      title: "Child",
      status: "done",
      priority: 1,
      assignee: { kind: "agent", id: agent.id },
      goalId: goal.id,
      parentTaskId: parent.id,
      dueDate: "2026-11-01",
    });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ status: "done", priority: 1, assignee: { kind: "agent", id: agent.id }, goalId: goal.id, parentTaskId: parent.id, dueDate: "2026-11-01" });
    expect(typeof body.completedAt).toBe("string");
  });

  it("404s for an unknown company, project, goal, parent, or assignee, 400s on bad input, and burns no identifier", async () => {
    expect((await post({ title: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const project = await post({ title: "x", projectId: UNKNOWN_ID });
    expect(project.res.status).toBe(404);
    expect(project.body.error.details.field).toBe("projectId");
    expect((await post({ title: "x", goalId: UNKNOWN_ID })).body.error.details.field).toBe("goalId");
    expect((await post({ title: "x", parentTaskId: UNKNOWN_ID })).body.error.details.field).toBe("parentTaskId");
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const assignee = await post({ title: "x", assignee: { kind: "agent", id: foreign.id } });
    expect(assignee.res.status).toBe(404);
    expect(assignee.body.error.details.field).toBe("assignee");
    const foreignParent = await createTask(ctx, other.id, { title: "Foreign parent" });
    expect((await post({ title: "x", parentTaskId: foreignParent.id })).res.status).toBe(404);
    expect((await post({ title: "", priority: 9 })).res.status).toBe(400);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(1);
  });
});

describe("GET .../tasks/{id} and .../tasks/by-identifier/{identifier}", () => {
  it("returns the detail with parent, children, and relations, by id and by identifier", async () => {
    const parent = await createTask(ctx, companyId, { title: "Parent" });
    const child1 = await createTask(ctx, companyId, { title: "Child 1", parentTaskId: parent.id });
    const child2 = await createTask(ctx, companyId, { title: "Child 2", parentTaskId: parent.id });
    const res = await ctx.request("GET", `${base()}/${parent.id}`);
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail).toMatchObject({ ...parent, parent: null, relations: [] });
    expect(detail.children.map((t: { identifier: string }) => t.identifier)).toEqual([child1.identifier, child2.identifier]);
    const childDetail = await (await ctx.request("GET", `${base()}/by-identifier/${child1.identifier}`)).json();
    expect(childDetail.parent).toEqual({ id: parent.id, identifier: "ACME-1", title: "Parent", status: "triage", priority: 0, assignee: null });
    expect(childDetail.children).toEqual([]);
  });

  it("404s across companies and for unknown ids or identifiers, and 400s on a malformed id", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tasks/${task.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tasks/by-identifier/ACME-1`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/by-identifier/ACME-99`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
  });
});

describe("GET .../tasks", () => {
  it("filters by repeated status, assignee, project, goal, parent, and q", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1" });
    await createTask(ctx, companyId, { title: "Thumbnail", status: "todo", assignee: { kind: "agent", id: agent.id }, projectId: ops.id }); // OPS-1
    const script = await createTask(ctx, companyId, { title: "Script", status: "in_progress", goalId: goal.id, assignee: { kind: "user", id: ctx.operator.id } }); // ACME-1
    await createTask(ctx, companyId, { title: "Review", status: "done", parentTaskId: script.id }); // ACME-2
    const ids = async (qs: string) => identifiers(await (await ctx.request("GET", `${base()}${qs}`)).json());
    expect(await ids("")).toEqual(["ACME-2", "ACME-1", "OPS-1"]);
    expect(await ids("?status=todo&status=in_progress")).toEqual(["ACME-1", "OPS-1"]);
    expect(await ids(`?assignee=agent:${agent.id}`)).toEqual(["OPS-1"]);
    expect(await ids(`?assignee=user:${ctx.operator.id}`)).toEqual(["ACME-1"]);
    expect(await ids(`?projectId=${ops.id}`)).toEqual(["OPS-1"]);
    expect(await ids(`?goalId=${goal.id}`)).toEqual(["ACME-1"]);
    expect(await ids(`?parentTaskId=${script.id}`)).toEqual(["ACME-2"]);
    expect(await ids("?q=scr")).toEqual(["ACME-1"]);
    expect(await ids("?q=acme-")).toEqual(["ACME-2", "ACME-1"]);
    expect(await ids("?q=100%25")).toEqual([]);
    expect((await ctx.request("GET", `${base()}?status=nope`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}?assignee=${agent.id}`)).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/tasks`)).status).toBe(404);
  });

  it("paginates newest first with an opaque cursor and rejects a malformed one", async () => {
    for (let i = 1; i <= 5; i++) await createTask(ctx, companyId, { title: `t${i}` });
    const first = await (await ctx.request("GET", `${base()}?limit=2`)).json();
    expect(identifiers(first)).toEqual(["ACME-5", "ACME-4"]);
    expect(typeof first.nextCursor).toBe("string");
    const second = await (await ctx.request("GET", `${base()}?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json();
    expect(identifiers(second)).toEqual(["ACME-3", "ACME-2"]);
    const third = await (await ctx.request("GET", `${base()}?limit=2&cursor=${encodeURIComponent(second.nextCursor)}`)).json();
    expect(identifiers(third)).toEqual(["ACME-1"]);
    expect(third.nextCursor).toBeNull();
    const bad = await ctx.request("GET", `${base()}?cursor=garbage`);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details.fields[0].path).toBe("cursor");
    expect((await ctx.request("GET", `${base()}?limit=0`)).status).toBe(400);
  });
});

describe("PATCH .../tasks/{id}", () => {
  it("changes status with a status_changed row and sets or clears completed_at", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const done = await patch(task.id, { status: "done" });
    expect(done.res.status).toBe(200);
    expect(done.body.status).toBe("done");
    expect(typeof done.body.completedAt).toBe("string");
    const reopened = await patch(task.id, { status: "in_review" });
    expect(reopened.body.completedAt).toBeNull();
    expect((await patch(task.id, { status: "in_review" })).res.status).toBe(200);
    expect((await activity(task.id)).slice(1)).toEqual([
      ["status_changed", { before: "triage", after: "done" }],
      ["status_changed", { before: "done", after: "in_review" }],
    ]);
  });

  it("records priority and assignee changes and nothing for title, description, due date, or goal", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1" });
    const task = await createTask(ctx, companyId, { title: "t" });
    const { res, body } = await patch(task.id, { title: "T2", description: "d", dueDate: "2026-11-05", goalId: goal.id, priority: 2, assignee: { kind: "agent", id: agent.id } });
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ title: "T2", description: "d", dueDate: "2026-11-05", goalId: goal.id, priority: 2, assignee: { kind: "agent", id: agent.id } });
    const cleared = await patch(task.id, { assignee: null, goalId: null });
    expect(cleared.body).toMatchObject({ assignee: null, goalId: null });
    expect((await activity(task.id)).slice(1)).toEqual([
      ["priority_changed", { before: 0, after: 2 }],
      ["assigned", { before: null, after: { kind: "agent", id: agent.id } }],
      ["assigned", { before: { kind: "agent", id: agent.id }, after: null }],
    ]);
  });

  it("moves a task between projects keeping its identifier and records project_changed", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const vid = await createProject(ctx, companyId, { key: "VID", name: "Videos" });
    const task = await createTask(ctx, companyId, { title: "t", projectId: ops.id });
    expect(task.identifier).toBe("OPS-1");
    const moved = await patch(task.id, { projectId: vid.id });
    expect(moved.body).toMatchObject({ identifier: "OPS-1", projectId: vid.id });
    expect((await createTask(ctx, companyId, { title: "n", projectId: vid.id })).identifier).toBe("VID-1");
    const unprojected = await patch(task.id, { projectId: null });
    expect(unprojected.body).toMatchObject({ identifier: "OPS-1", projectId: null });
    expect((await patch(task.id, { projectId: UNKNOWN_ID })).res.status).toBe(404);
    expect((await activity(task.id)).slice(1)).toEqual([
      ["project_changed", { before: ops.id, after: vid.id }],
      ["project_changed", { before: vid.id, after: null }],
    ]);
  });

  it("re-parents with parent_changed and rejects self, cycles, and a parent from another company", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b", parentTaskId: a.id });
    const c = await createTask(ctx, companyId, { title: "c", parentTaskId: b.id });
    expect((await patch(a.id, { parentTaskId: a.id })).res.status).toBe(409);
    const cycle = await patch(a.id, { parentTaskId: c.id });
    expect(cycle.res.status).toBe(409);
    expect(cycle.body.error.message).toMatch(/ancestor/);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createTask(ctx, other.id, { title: "f" });
    expect((await patch(a.id, { parentTaskId: foreign.id })).res.status).toBe(404);
    const moved = await patch(c.id, { parentTaskId: a.id });
    expect(moved.body.parentTaskId).toBe(a.id);
    expect((await activity(c.id)).slice(1)).toEqual([["parent_changed", { before: b.id, after: a.id }]]);
    const detail = await (await ctx.request("GET", `${base()}/${a.id}`)).json();
    expect(detail.children.map((t: { identifier: string }) => t.identifier)).toEqual([b.identifier, c.identifier]);
  });

  it("rejects an empty patch, the identifier, an unknown task, and a task of another company", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await patch(task.id, {})).res.status).toBe(400);
    expect((await patch(task.id, { identifier: "ACME-9" })).res.status).toBe(400);
    expect((await patch(UNKNOWN_ID, { title: "x" })).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("PATCH", `/api/v1/companies/${other.id}/tasks/${task.id}`, { title: "x" })).status).toBe(404);
  });
});

describe("GET .../goals/{id} with tasks", () => {
  it("groups the goal's tasks by status, linked through goal_id only", async () => {
    const goal = await createGoal(ctx, companyId, { title: "Video 1" });
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations", goalId: goal.id });
    await createTask(ctx, companyId, { title: "Script", goalId: goal.id, status: "todo" });
    await createTask(ctx, companyId, { title: "Edit", goalId: goal.id, status: "todo" });
    await createTask(ctx, companyId, { title: "Publish", goalId: goal.id, status: "done" });
    await createTask(ctx, companyId, { title: "Project only", projectId: ops.id });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${goal.id}`)).json();
    expect(detail.tasks.todo.map((t: { title: string }) => t.title)).toEqual(["Script", "Edit"]);
    expect(detail.tasks.done.map((t: { title: string }) => t.title)).toEqual(["Publish"]);
    expect(detail.tasks.triage).toEqual([]);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/tasks`
Expected: FAIL; every `/tasks` request returns 404 `not_found` (no route), and the goal-detail test fails on an empty `todo` group.

- [x] **Step 3: Create `src/db/cursor.ts`**

```ts
import { Id } from "@hindsight-os/shared";
import { ValidationError } from "../errors";

/**
 * Opaque list cursor: base64url of `{ id }`, the last row of the previous page. Ids are UUID v7,
 * minted in creation order, so `id < cursor` with `ORDER BY id DESC` is an exact keyset.
 * `created_at` is deliberately not part of it: postgres.js Dates drop microseconds, so a
 * timestamp cursor would skip or repeat rows at a page boundary.
 */
export function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ id }), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): string {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (parsed && typeof parsed === "object" && "id" in parsed) {
      const id = Id.safeParse((parsed as { id: unknown }).id);
      if (id.success) return id.data;
    }
  } catch {
    // A cursor that does not decode is a client error, reported below.
  }
  throw new ValidationError("Request validation failed", { fields: [{ path: "cursor", message: "Malformed cursor" }] });
}
```

- [x] **Step 4: Extend `src/repos/tasks.ts`**

Replace the import lines with:
```ts
import { and, asc, desc, eq, ilike, inArray, lt, or, type SQL } from "drizzle-orm";
import { tasks, type Executor } from "@hindsight-os/db";
import type { Actor, ActorKind, Task, TaskStatus, TaskSummary } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
```
and append after `listTasksByGoal`:
```ts
/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface TaskChanges {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: number;
  assigneeKind?: ActorKind | null;
  assigneeId?: string | null;
  projectId?: string | null;
  parentTaskId?: string | null;
  goalId?: string | null;
  dueDate?: string | null;
  completedAt?: Date | null;
}

/** Spec §6 list filters; every member is optional and they combine with AND. */
export interface TaskFilter {
  status?: readonly TaskStatus[];
  assignee?: Actor;
  projectId?: string;
  goalId?: string;
  parentTaskId?: string;
  q?: string;
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findTask(db: Executor, companyId: string, id: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1);
  return row ?? null;
}

export async function findTaskByIdentifier(db: Executor, companyId: string, identifier: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.identifier, identifier))).limit(1);
  return row ?? null;
}

export async function insertTask(db: Executor, row: NewTaskRow): Promise<TaskRow> {
  const [inserted] = await db.insert(tasks).values(row).returning();
  if (!inserted) throw new Error("insert into tasks returned no row");
  return inserted;
}

export async function updateTask(db: Executor, companyId: string, id: string, changes: TaskChanges): Promise<TaskRow | null> {
  const [row] = await db
    .update(tasks)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning();
  return row ?? null;
}

export async function listChildren(db: Executor, companyId: string, parentTaskId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentTaskId))).orderBy(asc(tasks.id));
}

/** Id and parent only, for the cycle check. */
export async function listTaskParents(db: Executor, companyId: string): Promise<{ id: string; parentTaskId: string | null }[]> {
  return db.select({ id: tasks.id, parentTaskId: tasks.parentTaskId }).from(tasks).where(eq(tasks.companyId, companyId));
}

/** Escapes LIKE metacharacters so a search for "50%" matches literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Newest first by id (UUID v7 is time-ordered); `beforeId` is the decoded cursor. Fetches up to
 * `limit` rows; the service asks for one extra to learn whether a next page exists.
 */
export async function listTasks(db: Executor, companyId: string, filter: TaskFilter, limit: number, beforeId?: string): Promise<TaskRow[]> {
  const conditions: SQL[] = [eq(tasks.companyId, companyId)];
  if (filter.status && filter.status.length > 0) conditions.push(inArray(tasks.status, [...filter.status]));
  if (filter.assignee) conditions.push(eq(tasks.assigneeKind, filter.assignee.kind), eq(tasks.assigneeId, filter.assignee.id));
  if (filter.projectId) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.goalId) conditions.push(eq(tasks.goalId, filter.goalId));
  if (filter.parentTaskId) conditions.push(eq(tasks.parentTaskId, filter.parentTaskId));
  if (filter.q) {
    const pattern = likePattern(filter.q);
    const search = or(ilike(tasks.title, pattern), ilike(tasks.identifier, pattern));
    if (search) conditions.push(search);
  }
  if (beforeId) conditions.push(lt(tasks.id, beforeId));
  return db.select().from(tasks).where(and(...conditions)).orderBy(desc(tasks.id)).limit(limit);
}
```

- [x] **Step 5: Create `src/repos/task-activity.ts` and `src/repos/task-relations.ts`**

`apps/server/src/repos/task-activity.ts`:
```ts
import { and, asc, eq } from "drizzle-orm";
import { taskActivity, type Executor } from "@hindsight-os/db";
import type { TaskActivity } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ActivityRow = typeof taskActivity.$inferSelect;
export type NewActivityRow = typeof taskActivity.$inferInsert;

export function toTaskActivity(row: ActivityRow): TaskActivity {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    actor: toActor(row.actorKind, row.actorId),
    kind: row.kind,
    data: row.data,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Append-only (spec §5): there is no update or delete; rows go with their task through the FK cascade. */
export async function insertActivity(db: Executor, row: NewActivityRow): Promise<void> {
  await db.insert(taskActivity).values(row);
}

/** Oldest first; rows written in one transaction share `created_at`, so the time-ordered id breaks the tie. */
export async function listActivityForTask(db: Executor, companyId: string, taskId: string): Promise<ActivityRow[]> {
  return db
    .select()
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId)))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
}
```

`apps/server/src/repos/task-relations.ts`:
```ts
import { and, asc, eq, or } from "drizzle-orm";
import { taskRelations, type Executor } from "@hindsight-os/db";
import type { TaskRelation } from "@hindsight-os/shared";

export type TaskRelationRow = typeof taskRelations.$inferSelect;
export type NewTaskRelationRow = typeof taskRelations.$inferInsert;

export function toTaskRelation(row: TaskRelationRow): TaskRelation {
  return { id: row.id, companyId: row.companyId, taskId: row.taskId, relatedTaskId: row.relatedTaskId, kind: row.kind, createdAt: row.createdAt.toISOString() };
}

/** Every relation the task takes part in, from either end, oldest first. */
export async function listRelationsForTask(db: Executor, companyId: string, taskId: string): Promise<TaskRelationRow[]> {
  return db
    .select()
    .from(taskRelations)
    .where(and(eq(taskRelations.companyId, companyId), or(eq(taskRelations.taskId, taskId), eq(taskRelations.relatedTaskId, taskId))))
    .orderBy(asc(taskRelations.id));
}
```

- [x] **Step 6: Create `src/services/tasks.ts`**

```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, Task, TaskActivityKind, TaskCreate, TaskDetail, TaskList, TaskListQuery, TaskPatch } from "@hindsight-os/shared";
import { actorPair, sameActor, toActor } from "../db/actors";
import { decodeCursor, encodeCursor } from "../db/cursor";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany, setCompanyNextTaskNumber } from "../repos/companies";
import { findProject, lockProject, setProjectNextTaskNumber } from "../repos/projects";
import { insertActivity } from "../repos/task-activity";
import { listRelationsForTask, toTaskRelation } from "../repos/task-relations";
import * as repo from "../repos/tasks";
import { validateActor } from "./actors";
import { requireGoal } from "./goals";
import { wouldCreateCycle } from "./tree";

export interface TaskServiceDeps {
  db: Database;
  log: Logger;
}

interface ActivityEvent {
  kind: TaskActivityKind;
  data: Record<string, unknown>;
}

export function createTaskService(deps: TaskServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function load(executor: Executor, companyId: string, id: string): Promise<repo.TaskRow> {
    const row = await repo.findTask(executor, companyId, id);
    if (!row) throw new NotFoundError("Task not found", { companyId, taskId: id });
    return row;
  }

  /**
   * Spec §5 identifier allocation: `SELECT ... FOR UPDATE` on the project row (or the company row
   * for project-less tasks), read and increment `next_task_number`, inside the caller's insert
   * transaction. Project keys never equal the company task key, so the two sequences cannot collide.
   *
   * Lock order is always company → project → document. Every per-company write takes the company
   * row first, so a create (project row FOR UPDATE, then KEY SHARE on the company row through the
   * task's company_id FK) and a patch (company row FOR UPDATE, then KEY SHARE on the project row
   * through project_id) can never wait on each other in opposite order.
   */
  async function allocateIdentifier(tx: Executor, companyId: string, projectId: string | null): Promise<string> {
    const company = await lockCompany(tx, companyId);
    if (!company) throw new NotFoundError("Company not found", { companyId });
    if (projectId) {
      const project = await lockProject(tx, companyId, projectId);
      if (!project) throw new NotFoundError("Project not found in this company", { field: "projectId", projectId });
      await setProjectNextTaskNumber(tx, project.id, project.nextTaskNumber + 1);
      return `${project.key}-${project.nextTaskNumber}`;
    }
    await setCompanyNextTaskNumber(tx, company.id, company.nextTaskNumber + 1);
    return `${company.taskKey}-${company.nextTaskNumber}`;
  }

  async function requireProject(tx: Executor, companyId: string, projectId: string): Promise<void> {
    if (!(await findProject(tx, companyId, projectId))) throw new NotFoundError("Project not found in this company", { field: "projectId", projectId });
  }

  /** Spec §5: parent and child share a company; a task cannot be its own parent or descendant. Call under the company lock when `taskId` is set. */
  async function validateParent(tx: Executor, companyId: string, taskId: string | null, parentId: string): Promise<void> {
    if (parentId === taskId) throw new ConflictError("A task cannot be its own parent", { field: "parentTaskId" });
    if (!(await repo.findTask(tx, companyId, parentId))) {
      throw new NotFoundError("Parent task not found in this company", { field: "parentTaskId", parentTaskId: parentId });
    }
    if (taskId) {
      const rows = (await repo.listTaskParents(tx, companyId)).map((row) => ({ id: row.id, parentId: row.parentTaskId }));
      if (wouldCreateCycle(taskId, parentId, rows)) {
        throw new ConflictError("This parent would make the task its own ancestor", { field: "parentTaskId", parentTaskId: parentId });
      }
    }
  }

  /** Spec §5: activity rows are written by the task service in the same transaction as the change. */
  function record(tx: Executor, companyId: string, taskId: string, actor: Actor, event: ActivityEvent): Promise<void> {
    return insertActivity(tx, { id: newId(), companyId, taskId, actorKind: actor.kind, actorId: actor.id, kind: event.kind, data: event.data });
  }

  async function detail(companyId: string, row: repo.TaskRow): Promise<TaskDetail> {
    const [parent, children, relations] = await Promise.all([
      row.parentTaskId ? repo.findTask(db, companyId, row.parentTaskId) : Promise.resolve(null),
      repo.listChildren(db, companyId, row.id),
      listRelationsForTask(db, companyId, row.id),
    ]);
    return {
      ...repo.toTask(row),
      parent: parent ? repo.toTaskSummary(parent) : null,
      children: children.map(repo.toTaskSummary),
      relations: relations.map(toTaskRelation),
    };
  }

  return {
    async list(companyId: string, query: TaskListQuery): Promise<TaskList> {
      await requireCompany(companyId);
      const beforeId = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
      const filter: repo.TaskFilter = {};
      if (query.status) filter.status = query.status;
      if (query.assignee) filter.assignee = query.assignee;
      if (query.projectId) filter.projectId = query.projectId;
      if (query.goalId) filter.goalId = query.goalId;
      if (query.parentTaskId) filter.parentTaskId = query.parentTaskId;
      if (query.q) filter.q = query.q;
      // One extra row says whether a next page exists, without a count query.
      const rows = await repo.listTasks(db, companyId, filter, query.limit + 1, beforeId);
      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      return { items: page.map(repo.toTask), nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
    },

    async create(companyId: string, input: TaskCreate, actor: Actor): Promise<Task> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        await validateActor(tx, companyId, input.assignee, "assignee");
        if (input.goalId) await requireGoal(tx, companyId, input.goalId);
        if (input.parentTaskId) await validateParent(tx, companyId, null, input.parentTaskId);
        // Last, so a rejected request never consumes a number.
        const identifier = await allocateIdentifier(tx, companyId, input.projectId);
        const id = newId();
        const assignee = actorPair(input.assignee);
        const inserted = await repo.insertTask(tx, {
          id,
          companyId,
          projectId: input.projectId,
          identifier,
          title: input.title,
          description: input.description,
          status: input.status,
          priority: input.priority,
          assigneeKind: assignee.kind,
          assigneeId: assignee.id,
          parentTaskId: input.parentTaskId,
          goalId: input.goalId,
          dueDate: input.dueDate,
          createdByKind: actor.kind,
          createdById: actor.id,
          completedAt: input.status === "done" ? new Date() : null,
        });
        await record(tx, companyId, id, actor, {
          kind: "created",
          data: { identifier, status: input.status, priority: input.priority, assignee: input.assignee, projectId: input.projectId },
        });
        return inserted;
      });
      log.info("task created", { companyId, taskId: row.id, identifier: row.identifier });
      return repo.toTask(row);
    },

    async get(companyId: string, id: string): Promise<TaskDetail> {
      await requireCompany(companyId);
      return detail(companyId, await load(db, companyId, id));
    },

    async getByIdentifier(companyId: string, identifier: string): Promise<TaskDetail> {
      await requireCompany(companyId);
      const row = await repo.findTaskByIdentifier(db, companyId, identifier);
      if (!row) throw new NotFoundError("Task not found", { companyId, identifier });
      return detail(companyId, row);
    },

    async patch(companyId: string, id: string, patch: TaskPatch, actor: Actor): Promise<Task> {
      const row = await db.transaction(async (tx) => {
        // Re-parenting is serialized per company so two concurrent moves cannot close a cycle; other edits need no lock.
        if (patch.parentTaskId !== undefined && !(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
        const current = await load(tx, companyId, id);
        const changes: repo.TaskChanges = {};
        const events: ActivityEvent[] = [];
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.description !== undefined) changes.description = patch.description;
        if (patch.dueDate !== undefined) changes.dueDate = patch.dueDate;
        if (patch.status !== undefined && patch.status !== current.status) {
          changes.status = patch.status;
          // Spec §5: completed_at is set when the status becomes done and cleared on any other status.
          changes.completedAt = patch.status === "done" ? new Date() : null;
          events.push({ kind: "status_changed", data: { before: current.status, after: patch.status } });
        }
        if (patch.priority !== undefined && patch.priority !== current.priority) {
          changes.priority = patch.priority;
          events.push({ kind: "priority_changed", data: { before: current.priority, after: patch.priority } });
        }
        if (patch.assignee !== undefined) {
          const before = toActor(current.assigneeKind, current.assigneeId);
          if (!sameActor(before, patch.assignee)) {
            await validateActor(tx, companyId, patch.assignee, "assignee");
            const assignee = actorPair(patch.assignee);
            changes.assigneeKind = assignee.kind;
            changes.assigneeId = assignee.id;
            events.push({ kind: "assigned", data: { before, after: patch.assignee } });
          }
        }
        if (patch.projectId !== undefined && patch.projectId !== current.projectId) {
          if (patch.projectId !== null) await requireProject(tx, companyId, patch.projectId);
          changes.projectId = patch.projectId; // the identifier stays with the task (spec §5)
          events.push({ kind: "project_changed", data: { before: current.projectId, after: patch.projectId } });
        }
        if (patch.goalId !== undefined && patch.goalId !== current.goalId) {
          if (patch.goalId !== null) await requireGoal(tx, companyId, patch.goalId);
          changes.goalId = patch.goalId;
        }
        if (patch.parentTaskId !== undefined && patch.parentTaskId !== current.parentTaskId) {
          if (patch.parentTaskId !== null) await validateParent(tx, companyId, id, patch.parentTaskId);
          changes.parentTaskId = patch.parentTaskId;
          events.push({ kind: "parent_changed", data: { before: current.parentTaskId, after: patch.parentTaskId } });
        }
        const updated = await repo.updateTask(tx, companyId, id, changes);
        if (!updated) throw new NotFoundError("Task not found", { companyId, taskId: id });
        for (const event of events) await record(tx, companyId, id, actor, event);
        return updated;
      });
      return repo.toTask(row);
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;
```

- [x] **Step 7: Create `src/routes/tasks.ts` and mount it**

`apps/server/src/routes/tasks.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Task, TaskCreate, TaskDetail, TaskList, TaskListQuery, TaskPatch } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { userActor } from "../services/actors";
import type { TaskService } from "../services/tasks";
import { CompanyIdParam, CompanyScopedIdentifierParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface TaskRouteDeps {
  tasks: TaskService;
  currentUser: CurrentUserResolver;
}

const tags = ["Tasks"];
const taskJson = (description: string) => ({ description, content: { "application/json": { schema: Task } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: TaskDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks",
  tags,
  summary: "List tasks, newest first, with filters and cursor pagination",
  request: { params: CompanyIdParam, query: TaskListQuery },
  responses: {
    200: { description: "Task page", content: { "application/json": { schema: TaskList } } },
    400: errorResponse("Malformed filter or cursor"),
    404: errorResponse("Company not found"),
  },
});

const createTaskRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks",
  tags,
  summary: "Create a task; the identifier is allocated from the project or company counter",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: TaskCreate } } } },
  responses: {
    201: taskJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, project, goal, parent task, or assignee not found"),
  },
});

const byIdentifierRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/by-identifier/{identifier}",
  tags,
  summary: "Resolve a task by identifier such as OPS-12",
  request: { params: CompanyScopedIdentifierParam },
  responses: { 200: detailJson("Task"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Get a task with its relations, parent, and children",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Task"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Edit a task; every change writes activity in the same transaction",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskPatch } } } },
  responses: {
    200: taskJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Task, project, goal, parent task, or assignee not found"),
    409: errorResponse("Self-parent or cycle"),
  },
});

export function taskRoutes(deps: TaskRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.tasks.list(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(createTaskRoute, async (c) => {
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.create(c.req.valid("param").companyId, c.req.valid("json"), actor), 201);
  });
  // Static segment before `{id}`.
  app.openapi(byIdentifierRoute, async (c) => {
    const { companyId, identifier } = c.req.valid("param");
    return c.json(await deps.tasks.getByIdentifier(companyId, identifier), 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.patch(companyId, id, c.req.valid("json"), actor), 200);
  });
  return app;
}
```

In `apps/server/src/app.ts` add the imports
```ts
import { taskRoutes } from "./routes/tasks";
import { createTaskService } from "./services/tasks";
```
and, after the `projectRoutes` mount:
```ts
  const tasks = createTaskService({ db: deps.db, log: deps.log });
  app.route("/", taskRoutes({ tasks, currentUser: deps.currentUser }));
```

- [x] **Step 8: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 98 tests pass (previous 83 + tasks 15); typecheck exits 0; lint exits 0. The concurrency test must pass on every run; if it ever reports a duplicate identifier the lock is missing from the allocation path, not the test.

- [x] **Step 9: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add task routes with locked identifier allocation, filters, cursor pagination, and activity"
```

---

### Task 5: Task relations: normalization, both-sided activity, create and delete

**Files:**
- Modify: `apps/server/src/repos/task-relations.ts`, `apps/server/src/services/tasks.ts`, `apps/server/src/routes/tasks.ts`
- Test: `apps/server/src/routes/task-relations.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/task-relations.test.ts`**

```ts
import { asc, eq } from "drizzle-orm";
import { taskActivity, taskRelations } from "@hindsight-os/db";
import { createCompany, createTask, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function relate(taskId: string, body: Record<string, unknown>) {
  const res = await ctx.request("POST", `${base()}/tasks/${taskId}/relations`, body);
  return { res, body: await res.json() };
}

const detail = async (taskId: string) => (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json();

/** Activity rows after the `created` row, as [kind, data] pairs. */
async function activity(taskId: string) {
  const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, taskId)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  return rows.slice(1).map((row) => [row.kind, row.data]);
}

describe("POST .../tasks/{id}/relations", () => {
  it("stores blocks as given, shows it on both tasks, and writes relation_added on each", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const { res, body: relation } = await relate(a.id, { relatedTaskId: b.id, kind: "blocks" });
    expect(res.status).toBe(201);
    expect(relation).toMatchObject({ companyId, taskId: a.id, relatedTaskId: b.id, kind: "blocks" });
    // The reverse direction is a different relation (b blocks a) and is allowed.
    const reverse = await relate(b.id, { relatedTaskId: a.id, kind: "blocks" });
    expect(reverse.res.status).toBe(201);
    for (const id of [a.id, b.id]) {
      expect((await detail(id)).relations.map((r: { id: string }) => r.id).sort()).toEqual([relation.id, reverse.body.id].sort());
    }
    const data = { relationId: relation.id, kind: "blocks", taskId: a.id, relatedTaskId: b.id };
    const reverseData = { relationId: reverse.body.id, kind: "blocks", taskId: b.id, relatedTaskId: a.id };
    expect(await activity(a.id)).toEqual([["relation_added", data], ["relation_added", reverseData]]);
    expect(await activity(b.id)).toEqual([["relation_added", data], ["relation_added", reverseData]]);
  });

  it("normalizes relates_to and duplicates so the lower id comes first and rejects the pair again from either side", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const [lo, hi] = [a.id, b.id].sort() as [string, string];
    const { res, body } = await relate(hi, { relatedTaskId: lo, kind: "relates_to" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ taskId: lo, relatedTaskId: hi, kind: "relates_to" });
    expect((await relate(lo, { relatedTaskId: hi, kind: "relates_to" })).res.status).toBe(409);
    expect((await relate(hi, { relatedTaskId: lo, kind: "relates_to" })).res.status).toBe(409);
    const dup = await relate(hi, { relatedTaskId: lo, kind: "duplicates" });
    expect(dup.res.status).toBe(201);
    expect(dup.body).toMatchObject({ taskId: lo, relatedTaskId: hi, kind: "duplicates" });
    const rows = await ctx.db.select().from(taskRelations);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.taskId < row.relatedTaskId)).toBe(true);
  });

  it("rejects a self-relation or unknown kind with 400 and an unknown or foreign task with 404", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const self = await relate(a.id, { relatedTaskId: a.id, kind: "blocks" });
    expect(self.res.status).toBe(400);
    expect(self.body.error.details.fields[0].path).toBe("relatedTaskId");
    expect((await relate(a.id, { relatedTaskId: UNKNOWN_ID, kind: "parent" })).res.status).toBe(400);
    expect((await relate(UNKNOWN_ID, { relatedTaskId: a.id, kind: "blocks" })).res.status).toBe(404);
    const unknown = await relate(a.id, { relatedTaskId: UNKNOWN_ID, kind: "blocks" });
    expect(unknown.res.status).toBe(404);
    expect(unknown.body.error.details.field).toBe("relatedTaskId");
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createTask(ctx, other.id, { title: "f" });
    expect((await relate(a.id, { relatedTaskId: foreign.id, kind: "relates_to" })).res.status).toBe(404);
    expect(await ctx.db.select().from(taskRelations)).toHaveLength(0);
  });
});

describe("DELETE .../relations/{id}", () => {
  it("removes the relation from both tasks with relation_removed on each, is company-scoped, and 404s afterwards", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const relation = (await relate(a.id, { relatedTaskId: b.id, kind: "blocks" })).body;
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/relations/${relation.id}`)).status).toBe(404);
    const res = await ctx.request("DELETE", `${base()}/relations/${relation.id}`);
    expect(res.status).toBe(204);
    expect((await detail(a.id)).relations).toEqual([]);
    expect((await detail(b.id)).relations).toEqual([]);
    const data = { relationId: relation.id, kind: "blocks", taskId: a.id, relatedTaskId: b.id };
    expect(await activity(b.id)).toEqual([["relation_added", data], ["relation_removed", data]]);
    expect((await ctx.request("DELETE", `${base()}/relations/${relation.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/relations/nope`)).status).toBe(400);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/task-relations`
Expected: FAIL; `POST .../relations` and `DELETE .../relations/{id}` return 404 `not_found` (no route).

- [x] **Step 3: Add the writes to `src/repos/task-relations.ts`**

Append:
```ts
export async function insertRelation(db: Executor, row: NewTaskRelationRow): Promise<TaskRelationRow> {
  const [inserted] = await db.insert(taskRelations).values(row).returning();
  if (!inserted) throw new Error("insert into task_relations returned no row");
  return inserted;
}

/** Returns the removed row so the service can write `relation_removed` on both ends; null when nothing matched. */
export async function deleteRelation(db: Executor, companyId: string, id: string): Promise<TaskRelationRow | null> {
  const [row] = await db
    .delete(taskRelations)
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.id, id)))
    .returning();
  return row ?? null;
}
```

- [x] **Step 4: Add `normalizeRelation`, `addRelation`, and `removeRelation` to `src/services/tasks.ts`**

Change the imports: extend the shared type import to include `TaskRelation`, `TaskRelationCreate`, and `TaskRelationKind`; add `import { isUniqueViolation } from "../db/errors";`; change `import { ConflictError, NotFoundError } from "../errors";` to include `ValidationError`; and replace
```ts
import { listRelationsForTask, toTaskRelation } from "../repos/task-relations";
```
with
```ts
import * as relations from "../repos/task-relations";
```
then in `detail()` use `relations.listRelationsForTask(db, companyId, row.id)` and `relations.map(relations.toTaskRelation)` — rename the destructured local to `relationRows` to avoid shadowing:
```ts
    const [parent, children, relationRows] = await Promise.all([
      row.parentTaskId ? repo.findTask(db, companyId, row.parentTaskId) : Promise.resolve(null),
      repo.listChildren(db, companyId, row.id),
      relations.listRelationsForTask(db, companyId, row.id),
    ]);
    return {
      ...repo.toTask(row),
      parent: parent ? repo.toTaskSummary(parent) : null,
      children: children.map(repo.toTaskSummary),
      relations: relationRows.map(relations.toTaskRelation),
    };
```

Add this pure function above `createTaskService`:
```ts
/** Spec §5: `blocks` is directional; `relates_to` and `duplicates` are symmetric and stored once with task_id < related_task_id. */
export function normalizeRelation(taskId: string, relatedTaskId: string, kind: TaskRelationKind): { taskId: string; relatedTaskId: string } {
  if (kind === "blocks" || taskId < relatedTaskId) return { taskId, relatedTaskId };
  return { taskId: relatedTaskId, relatedTaskId: taskId };
}
```

Add these methods to the returned object, after `patch`:
```ts
    async addRelation(companyId: string, taskId: string, input: TaskRelationCreate, actor: Actor): Promise<TaskRelation> {
      // Malformed regardless of state, so a 400 before any query; the DB check is the backstop.
      if (input.relatedTaskId === taskId) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "relatedTaskId", message: "A task cannot relate to itself" }] });
      }
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        await load(tx, companyId, taskId);
        if (!(await repo.findTask(tx, companyId, input.relatedTaskId))) {
          throw new NotFoundError("Related task not found in this company", { field: "relatedTaskId", relatedTaskId: input.relatedTaskId });
        }
        const ends = normalizeRelation(taskId, input.relatedTaskId, input.kind);
        let inserted: relations.TaskRelationRow;
        try {
          inserted = await relations.insertRelation(tx, { id: newId(), companyId, taskId: ends.taskId, relatedTaskId: ends.relatedTaskId, kind: input.kind });
        } catch (err) {
          if (isUniqueViolation(err)) throw new ConflictError("These tasks are already related this way", { kind: input.kind, relatedTaskId: input.relatedTaskId });
          throw err;
        }
        // Written on both ends so each task's thread is complete without a join.
        const event: ActivityEvent = { kind: "relation_added", data: { relationId: inserted.id, kind: inserted.kind, taskId: inserted.taskId, relatedTaskId: inserted.relatedTaskId } };
        await record(tx, companyId, inserted.taskId, actor, event);
        await record(tx, companyId, inserted.relatedTaskId, actor, event);
        return inserted;
      });
      return relations.toTaskRelation(row);
    },

    async removeRelation(companyId: string, relationId: string, actor: Actor): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        const removed = await relations.deleteRelation(tx, companyId, relationId);
        if (!removed) throw new NotFoundError("Relation not found", { companyId, relationId });
        const event: ActivityEvent = { kind: "relation_removed", data: { relationId: removed.id, kind: removed.kind, taskId: removed.taskId, relatedTaskId: removed.relatedTaskId } };
        await record(tx, companyId, removed.taskId, actor, event);
        await record(tx, companyId, removed.relatedTaskId, actor, event);
      });
    },
```

- [x] **Step 5: Add the two routes to `src/routes/tasks.ts`**

Extend the shared import to include `TaskRelation` and `TaskRelationCreate`, add after `patchRoute`:
```ts
const addRelationRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/relations",
  tags,
  summary: "Relate two tasks; blocks is directional, relates_to and duplicates are stored once",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskRelationCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: TaskRelation } } },
    400: errorResponse("Validation failed or self-relation"),
    404: errorResponse("Task or related task not found"),
    409: errorResponse("Already related this way"),
  },
});

const removeRelationRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/relations/{id}",
  tags,
  summary: "Remove a relation",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});
```
and in `taskRoutes`, before `return app;`:
```ts
  app.openapi(addRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.addRelation(companyId, id, c.req.valid("json"), actor), 201);
  });
  app.openapi(removeRelationRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeRelation(companyId, id, userActor(await deps.currentUser(c)));
    return c.body(null, 204);
  });
```

- [x] **Step 6: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 102 tests pass (previous 98 + relations 4); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add task relations with normalization and both-sided activity"
```

---

### Task 6: Comments and the task thread

**Files:**
- Create: `apps/server/src/repos/task-comments.ts`
- Modify: `apps/server/src/services/tasks.ts`, `apps/server/src/routes/tasks.ts`
- Test: `apps/server/src/routes/task-thread.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/task-thread.test.ts`**

```ts
import { asc, eq } from "drizzle-orm";
import { taskActivity } from "@hindsight-os/db";
import { createCompany, createTask, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function comment(taskId: string, body: Record<string, unknown>) {
  const res = await ctx.request("POST", `${base()}/tasks/${taskId}/comments`, body);
  return { res, body: await res.json() };
}

type Item = { type: "comment"; comment: { body: string } } | { type: "activity"; activity: { kind: string } };
const summarize = (items: Item[]) => items.map((item) => (item.type === "comment" ? ["comment", item.comment.body] : ["activity", item.activity.kind]));

describe("POST .../tasks/{id}/comments", () => {
  it("creates a comment by the current user and writes a commented activity row", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const { res, body } = await comment(task.id, { body: "  Looks good  " });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ companyId, taskId: task.id, author: { kind: "user", id: ctx.operator.id }, body: "Looks good", editedAt: null });
    const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, task.id));
    expect(rows.map((row) => [row.kind, row.data])).toContainEqual(["commented", { commentId: body.id }]);
  });

  it("404s for an unknown task or a task of another company and 400s on a blank body", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await comment(UNKNOWN_ID, { body: "x" })).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/tasks/${task.id}/comments`, { body: "x" })).status).toBe(404);
    expect((await comment(task.id, { body: "   " })).res.status).toBe(400);
    expect((await comment(task.id, {})).res.status).toBe(400);
  });
});

describe("PATCH and DELETE .../comments/{id}", () => {
  it("edits the body and stamps edited_at; rejects a blank body, an author field, and an unknown comment", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const created = (await comment(task.id, { body: "v1" })).body;
    const res = await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "v2" });
    expect(res.status).toBe(200);
    const edited = await res.json();
    expect(edited).toMatchObject({ id: created.id, body: "v2", author: created.author });
    expect(typeof edited.editedAt).toBe("string");
    expect(new Date(edited.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: " " })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "x", author: null })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/comments/${UNKNOWN_ID}`, { body: "x" })).status).toBe(404);
  });

  it("deletes the comment, keeps the commented activity row, and 404s afterwards and across companies", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const created = (await comment(task.id, { body: "bye" })).body;
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/comments/${created.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/comments/${created.id}`)).status).toBe(204);
    expect((await ctx.request("DELETE", `${base()}/comments/${created.id}`)).status).toBe(404);
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "x" })).status).toBe(404);
    const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, task.id)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    expect(rows.map((row) => row.kind)).toEqual(["created", "commented"]);
  });
});

describe("GET .../tasks/{id}/thread", () => {
  it("merges comments and activity ascending and suppresses commented rows", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "todo" });
    const first = (await comment(task.id, { body: "Looks good" })).body;
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { priority: 1 });
    await comment(task.id, { body: "Ship it" });
    const res = await ctx.request("GET", `${base()}/tasks/${task.id}/thread`);
    expect(res.status).toBe(200);
    const thread = await res.json();
    expect(summarize(thread.items)).toEqual([
      ["activity", "created"],
      ["activity", "status_changed"],
      ["comment", "Looks good"],
      ["activity", "priority_changed"],
      ["comment", "Ship it"],
    ]);
    expect(thread.items[2].comment).toEqual(first);
    expect(thread.items[1].activity).toMatchObject({ taskId: task.id, actor: { kind: "user", id: ctx.operator.id }, data: { before: "triage", after: "todo" } });
    expect((await ctx.request("GET", `${base()}/tasks/${UNKNOWN_ID}/thread`)).status).toBe(404);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/task-thread`
Expected: FAIL; the comment and thread routes return 404 `not_found` (no route).

- [x] **Step 3: Create `src/repos/task-comments.ts`**

```ts
import { and, asc, eq } from "drizzle-orm";
import { taskComments, type Executor } from "@hindsight-os/db";
import type { TaskComment } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type CommentRow = typeof taskComments.$inferSelect;
export type NewCommentRow = typeof taskComments.$inferInsert;

export function toTaskComment(row: CommentRow): TaskComment {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    author: toActor(row.authorKind, row.authorId),
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    editedAt: row.editedAt ? row.editedAt.toISOString() : null,
  };
}

export async function listCommentsForTask(db: Executor, companyId: string, taskId: string): Promise<CommentRow[]> {
  return db
    .select()
    .from(taskComments)
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId)))
    .orderBy(asc(taskComments.createdAt), asc(taskComments.id));
}

export async function insertComment(db: Executor, row: NewCommentRow): Promise<CommentRow> {
  const [inserted] = await db.insert(taskComments).values(row).returning();
  if (!inserted) throw new Error("insert into task_comments returned no row");
  return inserted;
}

/** An edit stamps `edited_at` (spec §5) as well as `updated_at`. */
export async function updateCommentBody(db: Executor, companyId: string, id: string, body: string): Promise<CommentRow | null> {
  const now = new Date();
  const [row] = await db
    .update(taskComments)
    .set({ body, editedAt: now, updatedAt: now })
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteComment(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(taskComments)
    .where(and(eq(taskComments.companyId, companyId), eq(taskComments.id, id)))
    .returning({ id: taskComments.id });
  return rows.length > 0;
}
```

- [x] **Step 4: Add `mergeThread`, `addComment`, `editComment`, `removeComment`, and `thread` to `src/services/tasks.ts`**

Extend the shared type import with `TaskComment`, `TaskCommentCreate`, `TaskCommentPatch`, `TaskThread`, and `ThreadItem`; replace
```ts
import { insertActivity } from "../repos/task-activity";
```
with
```ts
import { insertActivity, listActivityForTask, toTaskActivity, type ActivityRow } from "../repos/task-activity";
import * as comments from "../repos/task-comments";
```

Add this pure function above `createTaskService`:
```ts
/**
 * Spec §5 thread view: comments and activity merged by time, ascending; `commented` rows are
 * suppressed because the comment itself is rendered. Rows from one transaction share a timestamp,
 * so the time-ordered id breaks ties.
 */
export function mergeThread(commentRows: readonly comments.CommentRow[], activityRows: readonly ActivityRow[]): ThreadItem[] {
  const keyed: { at: number; id: string; item: ThreadItem }[] = [
    ...commentRows.map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "comment" as const, comment: comments.toTaskComment(row) } })),
    ...activityRows
      .filter((row) => row.kind !== "commented")
      .map((row) => ({ at: row.createdAt.getTime(), id: row.id, item: { type: "activity" as const, activity: toTaskActivity(row) } })),
  ];
  keyed.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return keyed.map((entry) => entry.item);
}
```

Add these methods to the returned object, after `removeRelation`:
```ts
    async addComment(companyId: string, taskId: string, input: TaskCommentCreate, actor: Actor): Promise<TaskComment> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        await load(tx, companyId, taskId);
        const inserted = await comments.insertComment(tx, { id: newId(), companyId, taskId, authorKind: actor.kind, authorId: actor.id, body: input.body });
        // Spec §5: `commented` rows exist so the overview feed can show comments without a second query.
        await record(tx, companyId, taskId, actor, { kind: "commented", data: { commentId: inserted.id } });
        return inserted;
      });
      return comments.toTaskComment(row);
    },

    async editComment(companyId: string, commentId: string, input: TaskCommentPatch): Promise<TaskComment> {
      await requireCompany(companyId);
      const row = await comments.updateCommentBody(db, companyId, commentId, input.body);
      if (!row) throw new NotFoundError("Comment not found", { companyId, commentId });
      return comments.toTaskComment(row);
    },

    /** The comment goes; its `commented` activity row stays (append-only, spec §5). */
    async removeComment(companyId: string, commentId: string): Promise<void> {
      await requireCompany(companyId);
      if (!(await comments.deleteComment(db, companyId, commentId))) throw new NotFoundError("Comment not found", { companyId, commentId });
    },

    async thread(companyId: string, taskId: string): Promise<TaskThread> {
      await requireCompany(companyId);
      await load(db, companyId, taskId);
      const [commentRows, activityRows] = await Promise.all([comments.listCommentsForTask(db, companyId, taskId), listActivityForTask(db, companyId, taskId)]);
      return { items: mergeThread(commentRows, activityRows) };
    },
```

- [x] **Step 5: Add the four routes to `src/routes/tasks.ts`**

Extend the shared import with `TaskComment`, `TaskCommentCreate`, `TaskCommentPatch`, and `TaskThread`; add after `removeRelationRoute`:
```ts
const threadRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/thread",
  tags,
  summary: "Comments and activity merged by time, ascending",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Thread", content: { "application/json": { schema: TaskThread } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Not found"),
  },
});

const addCommentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/comments",
  tags,
  summary: "Comment on a task as the current user",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskCommentCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: TaskComment } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Task not found"),
  },
});

const editCommentRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/comments/{id}",
  tags,
  summary: "Edit a comment's body; stamps edited_at",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TaskCommentPatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: TaskComment } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
  },
});

const removeCommentRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/comments/{id}",
  tags,
  summary: "Delete a comment; its activity row stays",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});
```
and in `taskRoutes`, before `return app;`:
```ts
  app.openapi(threadRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.thread(companyId, id), 200);
  });
  app.openapi(addCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.tasks.addComment(companyId, id, c.req.valid("json"), actor), 201);
  });
  app.openapi(editCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.tasks.editComment(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(removeCommentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.removeComment(companyId, id);
    return c.body(null, 204);
  });
```

- [x] **Step 6: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 107 tests pass (previous 102 + thread 5); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add task comments and the merged thread view"
```

---

### Task 7: Documents and revisions

**Files:**
- Create: `apps/server/src/repos/documents.ts`, `apps/server/src/repos/hindsight-links.ts`, `apps/server/src/services/documents.ts`, `apps/server/src/routes/documents.ts`
- Modify: `apps/server/src/app.ts`
- Test: `apps/server/src/routes/documents.test.ts`

- [x] **Step 1: Write the failing test `apps/server/src/routes/documents.test.ts`**

```ts
import { eq } from "drizzle-orm";
import { documentRevisions, documents } from "@hindsight-os/db";
import { createCompany, createGoal, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let task: { id: string };
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  task = await createTask(ctx, companyId, { title: "Script task" });
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/documents`;

async function post(body: Record<string, unknown>) {
  const res = await ctx.request("POST", base(), body);
  return { res, body: await res.json() };
}

const forTask = (extra: Record<string, unknown> = {}) => ({ ownerKind: "task", ownerId: task.id, title: "Script", body: "# v1", ...extra });

describe("POST .../documents", () => {
  it("creates the document and revision 1 in one step, points current at it, and records the current user as author", async () => {
    const { res, body } = await post(forTask({ summary: "first draft" }));
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ companyId, ownerKind: "task", ownerId: task.id, key: "script", title: "Script", format: "markdown" });
    expect(body.currentRevisionId).toBe(body.currentRevision.id);
    expect(body.currentRevision).toMatchObject({
      companyId,
      documentId: body.id,
      revisionNumber: 1,
      body: "# v1",
      author: { kind: "user", id: ctx.operator.id },
      summary: "first draft",
    });
  });

  it("accepts company, agent, and goal owners and 404s for an owner outside the company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const goal = await createGoal(ctx, companyId, { title: "Video 1" });
    expect((await post({ ownerKind: "company", ownerId: companyId, title: "Direction" })).res.status).toBe(201);
    expect((await post({ ownerKind: "agent", ownerId: agent.id, title: "Charter notes" })).res.status).toBe(201);
    expect((await post({ ownerKind: "goal", ownerId: goal.id, title: "Brief" })).res.status).toBe(201);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const wrongCompany = await post({ ownerKind: "company", ownerId: other.id, title: "x" });
    expect(wrongCompany.res.status).toBe(404);
    expect(wrongCompany.body.error.details).toMatchObject({ field: "ownerId", ownerKind: "company" });
    const foreignTask = await createTask(ctx, other.id, { title: "f" });
    expect((await post({ ownerKind: "task", ownerId: foreignTask.id, title: "x" })).res.status).toBe(404);
    expect((await post({ ownerKind: "agent", ownerId: UNKNOWN_ID, title: "x" })).res.status).toBe(404);
  });

  it("rejects a duplicate key per owner with 409, allows it for another owner, and 400s on a bad or underivable key or owner kind", async () => {
    await post(forTask());
    const dupe = await post(forTask());
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("key");
    expect((await post(forTask({ title: "Other", key: "script" }))).res.status).toBe(409);
    expect((await post({ ownerKind: "company", ownerId: companyId, title: "Script" })).res.status).toBe(201);
    expect((await post(forTask({ key: "Bad Key" }))).res.status).toBe(400);
    const noKey = await post(forTask({ title: "!!!" }));
    expect(noKey.res.status).toBe(400);
    expect(noKey.body.error.details.fields[0].path).toBe("key");
    expect((await post({ ownerKind: "project", ownerId: task.id, title: "x" })).res.status).toBe(400);
  });
});

describe("GET .../documents", () => {
  it("lists an owner's documents by title, requires the owner query, and 404s for an owner outside the company", async () => {
    await post(forTask({ title: "Zeta" }));
    await post(forTask({ title: "Alpha" }));
    await post({ ownerKind: "company", ownerId: companyId, title: "Direction" });
    const res = await ctx.request("GET", `${base()}?ownerKind=task&ownerId=${task.id}`);
    expect(res.status).toBe(200);
    expect((await res.json()).items.map((d: { title: string }) => d.title)).toEqual(["Alpha", "Zeta"]);
    expect((await (await ctx.request("GET", `${base()}?ownerKind=company&ownerId=${companyId}`)).json()).items).toHaveLength(1);
    expect((await ctx.request("GET", base())).status).toBe(400);
    expect((await ctx.request("GET", `${base()}?ownerKind=task&ownerId=${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/documents?ownerKind=task&ownerId=${task.id}`)).status).toBe(404);
  });
});

describe("GET .../documents/{id}", () => {
  it("returns the current body and its author, scoped to the company", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("GET", `${base()}/${created.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(created);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/documents/${created.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
  });
});

describe("PUT .../documents/{id}", () => {
  it("writes a new numbered revision with author and summary and moves the current pointer", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2", summary: "tightened" });
    expect(res.status).toBe(200);
    const revised = await res.json();
    expect(revised.currentRevision).toMatchObject({ revisionNumber: 2, body: "# v2", summary: "tightened", author: { kind: "user", id: ctx.operator.id } });
    expect(revised.currentRevisionId).toBe(revised.currentRevision.id);
    expect(revised.currentRevisionId).not.toBe(created.currentRevisionId);
    const third = await (await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v3" })).json();
    expect(third.currentRevision).toMatchObject({ revisionNumber: 3, summary: null });
    expect((await ctx.request("PUT", `${base()}/${created.id}`, {})).status).toBe(400);
    expect((await ctx.request("PUT", `${base()}/${UNKNOWN_ID}`, { body: "x" })).status).toBe(404);
  });

  it("numbers revisions without gaps or duplicates under concurrent writes and leaves current at the latest", async () => {
    const created = (await post(forTask())).body;
    // Warm the connection pool so the writes start together.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", `${base()}/${created.id}`)));
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => ctx.request("PUT", `${base()}/${created.id}`, { body: `v${i + 2}` })));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    const rows = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, created.id));
    expect(rows.map((r) => r.revisionNumber).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const detail = await (await ctx.request("GET", `${base()}/${created.id}`)).json();
    expect(detail.currentRevision.revisionNumber).toBe(7);
  });
});

describe("GET .../documents/{id}/revisions and .../revisions/{n}", () => {
  it("lists revisions newest first without bodies and returns one by number", async () => {
    const created = (await post(forTask())).body;
    await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2", summary: "second" });
    const list = await (await ctx.request("GET", `${base()}/${created.id}/revisions`)).json();
    expect(list.items.map((r: { revisionNumber: number; summary: string | null }) => [r.revisionNumber, r.summary])).toEqual([[2, "second"], [1, null]]);
    expect(list.items[0]).not.toHaveProperty("body");
    expect(list.items[0].author).toEqual({ kind: "user", id: ctx.operator.id });
    const one = await ctx.request("GET", `${base()}/${created.id}/revisions/1`);
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ documentId: created.id, revisionNumber: 1, body: "# v1" });
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions/9`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions/0`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/revisions`)).status).toBe(404);
  });
});

describe("PATCH and DELETE .../documents/{id}", () => {
  it("renames without a revision, rejects anything but the title, and deletes the document with its revisions", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("PATCH", `${base()}/${created.id}`, { title: "Final script" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ key: "script", title: "Final script", currentRevisionId: created.currentRevisionId });
    expect((await ctx.request("PATCH", `${base()}/${created.id}`, { body: "x" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${created.id}`, { title: "" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { title: "x" })).status).toBe(404);
    expect(await ctx.db.select().from(documentRevisions)).toHaveLength(1);
    expect((await ctx.request("DELETE", `${base()}/${created.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/${created.id}`)).status).toBe(404);
    expect(await ctx.db.select().from(documents)).toHaveLength(0);
    expect(await ctx.db.select().from(documentRevisions)).toHaveLength(0);
    expect((await ctx.request("DELETE", `${base()}/${created.id}`)).status).toBe(404);
  });
});
```

- [x] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @hindsight-os/server test src/routes/documents`
Expected: FAIL; every `/documents` request returns 404 `not_found` (no route).

- [x] **Step 3: Create `src/repos/documents.ts` and `src/repos/hindsight-links.ts`**

`apps/server/src/repos/documents.ts`:
```ts
import { and, asc, desc, eq, max } from "drizzle-orm";
import { documentRevisions, documents, type Executor } from "@hindsight-os/db";
import type { Document, DocumentOwnerKind, DocumentRevision, DocumentRevisionSummary } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type DocumentRow = typeof documents.$inferSelect;
export type NewDocumentRow = typeof documents.$inferInsert;
export type RevisionRow = typeof documentRevisions.$inferSelect;
export type NewRevisionRow = typeof documentRevisions.$inferInsert;

export function toDocument(row: DocumentRow): Document {
  return {
    id: row.id,
    companyId: row.companyId,
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
    key: row.key,
    title: row.title,
    format: row.format,
    currentRevisionId: row.currentRevisionId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toRevision(row: RevisionRow): DocumentRevision {
  return {
    id: row.id,
    companyId: row.companyId,
    documentId: row.documentId,
    revisionNumber: row.revisionNumber,
    body: row.body,
    author: toActor(row.authorKind, row.authorId),
    summary: row.summary,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toRevisionSummary(row: RevisionRow): DocumentRevisionSummary {
  return {
    id: row.id,
    documentId: row.documentId,
    revisionNumber: row.revisionNumber,
    author: toActor(row.authorKind, row.authorId),
    summary: row.summary,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listDocumentsByOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<DocumentRow[]> {
  return db
    .select()
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId)))
    .orderBy(asc(documents.title), asc(documents.key));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findDocument(db: Executor, companyId: string, id: string): Promise<DocumentRow | null> {
  const [row] = await db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.id, id))).limit(1);
  return row ?? null;
}

/** `SELECT ... FOR UPDATE` on the document row: revision numbers are allocated under it (spec §5). */
export async function lockDocument(tx: Executor, companyId: string, id: string): Promise<DocumentRow | null> {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .for("update");
  return row ?? null;
}

export async function insertDocument(db: Executor, row: NewDocumentRow): Promise<DocumentRow> {
  const [inserted] = await db.insert(documents).values(row).returning();
  if (!inserted) throw new Error("insert into documents returned no row");
  return inserted;
}

/** Moves the current pointer; called in the same transaction as the revision insert (spec §5). */
export async function setCurrentRevision(tx: Executor, id: string, revisionId: string): Promise<DocumentRow | null> {
  const [row] = await tx.update(documents).set({ currentRevisionId: revisionId, updatedAt: new Date() }).where(eq(documents.id, id)).returning();
  return row ?? null;
}

export async function updateDocumentTitle(db: Executor, companyId: string, id: string, title: string): Promise<DocumentRow | null> {
  const [row] = await db
    .update(documents)
    .set({ title, updatedAt: new Date() })
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .returning();
  return row ?? null;
}

/** Revisions go with the document through the FK cascade. */
export async function deleteDocument(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .returning({ id: documents.id });
  return rows.length > 0;
}

/** Removes every document an entity owns (used when the owner is deleted); returns the removed ids so links can be cleaned. */
export async function deleteDocumentsByOwner(tx: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<string[]> {
  const rows = await tx
    .delete(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId)))
    .returning({ id: documents.id });
  return rows.map((row) => row.id);
}

export async function insertRevision(db: Executor, row: NewRevisionRow): Promise<RevisionRow> {
  const [inserted] = await db.insert(documentRevisions).values(row).returning();
  if (!inserted) throw new Error("insert into document_revisions returned no row");
  return inserted;
}

export async function findRevisionById(db: Executor, companyId: string, id: string): Promise<RevisionRow | null> {
  const [row] = await db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findRevisionByNumber(db: Executor, companyId: string, documentId: string, revisionNumber: number): Promise<RevisionRow | null> {
  const [row] = await db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, documentId), eq(documentRevisions.revisionNumber, revisionNumber)))
    .limit(1);
  return row ?? null;
}

export async function listRevisions(db: Executor, companyId: string, documentId: string): Promise<RevisionRow[]> {
  return db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, documentId)))
    .orderBy(desc(documentRevisions.revisionNumber));
}

/** Call under `lockDocument`; 0 for a document with no revisions yet. */
export async function maxRevisionNumber(tx: Executor, documentId: string): Promise<number> {
  const [row] = await tx.select({ n: max(documentRevisions.revisionNumber) }).from(documentRevisions).where(eq(documentRevisions.documentId, documentId));
  return row?.n ?? 0;
}
```

`apps/server/src/repos/hindsight-links.ts`:
```ts
import { and, eq, inArray } from "drizzle-orm";
import { hindsightLinks, type Executor } from "@hindsight-os/db";

export type HindsightEntityKind = (typeof hindsightLinks.$inferSelect)["entityKind"];

/**
 * Spec §5: links have no foreign key to their entity, so deletes clean them up explicitly.
 * Empty in the foundation; this is the seam sub-project B writes into.
 */
export async function deleteLinks(tx: Executor, companyId: string, entityKind: HindsightEntityKind, entityIds: readonly string[]): Promise<void> {
  if (entityIds.length === 0) return;
  await tx
    .delete(hindsightLinks)
    .where(and(eq(hindsightLinks.companyId, companyId), eq(hindsightLinks.entityKind, entityKind), inArray(hindsightLinks.entityId, [...entityIds])));
}
```

- [x] **Step 4: Create `src/services/documents.ts`**

```ts
import { newId, type Database, type Executor } from "@hindsight-os/db";
import {
  Slug,
  slugify,
  type Actor,
  type Document,
  type DocumentCreate,
  type DocumentDetail,
  type DocumentOwnerKind,
  type DocumentPatch,
  type DocumentRevise,
  type DocumentRevision,
  type DocumentRevisionList,
} from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/documents";
import { findGoal } from "../repos/goals";
import { deleteLinks } from "../repos/hindsight-links";
import { findTask } from "../repos/tasks";

export interface DocumentServiceDeps {
  db: Database;
  log: Logger;
}

async function ownerExists(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<boolean> {
  switch (ownerKind) {
    case "company":
      return ownerId === companyId;
    case "agent":
      return (await findAgent(db, companyId, ownerId)) !== null;
    case "goal":
      return (await findGoal(db, companyId, ownerId)) !== null;
    case "task":
      return (await findTask(db, companyId, ownerId)) !== null;
    default: {
      const unreachable: never = ownerKind;
      throw new Error(`Unknown document owner kind ${String(unreachable)}`);
    }
  }
}

/** Spec §5: documents have no foreign key to their owner, so the owner is resolved here and must belong to the company. */
export async function validateOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<void> {
  if (!(await ownerExists(db, companyId, ownerKind, ownerId))) {
    throw new NotFoundError("Document owner not found in this company", { field: "ownerId", ownerKind, ownerId });
  }
}

export function createDocumentService(deps: DocumentServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  async function load(executor: Executor, companyId: string, id: string): Promise<repo.DocumentRow> {
    const row = await repo.findDocument(executor, companyId, id);
    if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
    return row;
  }

  async function detail(executor: Executor, doc: repo.DocumentRow): Promise<DocumentDetail> {
    // The pointer is set in the same transaction as revision 1, so a null here is a broken invariant (500), not a client error.
    if (!doc.currentRevisionId) throw new Error(`document ${doc.id} has no current revision`);
    const revision = await repo.findRevisionById(executor, doc.companyId, doc.currentRevisionId);
    if (!revision) throw new Error(`document ${doc.id} points at a missing revision`);
    return { ...repo.toDocument(doc), currentRevision: repo.toRevision(revision) };
  }

  const keyTaken = (key: string) => new ConflictError(`Document key "${key}" is already used by this owner`, { field: "key" });

  return {
    async list(companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<Document[]> {
      await requireCompany(companyId);
      await validateOwner(db, companyId, ownerKind, ownerId);
      return (await repo.listDocumentsByOwner(db, companyId, ownerKind, ownerId)).map(repo.toDocument);
    },

    /** Spec §5: the document, revision 1, and the current pointer in one transaction. */
    async create(companyId: string, input: DocumentCreate, actor: Actor): Promise<DocumentDetail> {
      await requireCompany(companyId);
      const key = input.key ?? slugify(input.title);
      if (!Slug.safeParse(key).success) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "key", message: "Provide a key; one could not be derived from the title" }] });
      }
      const row = await db.transaction(async (tx) => {
        await validateOwner(tx, companyId, input.ownerKind, input.ownerId);
        const id = newId();
        try {
          await repo.insertDocument(tx, { id, companyId, ownerKind: input.ownerKind, ownerId: input.ownerId, key, title: input.title });
        } catch (err) {
          if (isUniqueViolation(err)) throw keyTaken(key);
          throw err;
        }
        const revision = await repo.insertRevision(tx, {
          id: newId(),
          companyId,
          documentId: id,
          revisionNumber: 1,
          body: input.body,
          authorKind: actor.kind,
          authorId: actor.id,
          summary: input.summary ?? null,
        });
        const current = await repo.setCurrentRevision(tx, id, revision.id);
        if (!current) throw new Error("document vanished inside its own transaction");
        return current;
      });
      log.info("document created", { companyId, documentId: row.id, ownerKind: row.ownerKind, ownerId: row.ownerId, key });
      return detail(db, row);
    },

    async get(companyId: string, id: string): Promise<DocumentDetail> {
      await requireCompany(companyId);
      return detail(db, await load(db, companyId, id));
    },

    /** `PUT`: a new revision numbered under `FOR UPDATE` on the document row; nothing is edited in place (spec §5). */
    async revise(companyId: string, id: string, input: DocumentRevise, actor: Actor): Promise<DocumentDetail> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const doc = await repo.lockDocument(tx, companyId, id);
        if (!doc) throw new NotFoundError("Document not found", { companyId, documentId: id });
        const revisionNumber = (await repo.maxRevisionNumber(tx, doc.id)) + 1;
        const revision = await repo.insertRevision(tx, {
          id: newId(),
          companyId,
          documentId: doc.id,
          revisionNumber,
          body: input.body,
          authorKind: actor.kind,
          authorId: actor.id,
          summary: input.summary ?? null,
        });
        const current = await repo.setCurrentRevision(tx, doc.id, revision.id);
        if (!current) throw new Error("document vanished under its own lock");
        return current;
      });
      return detail(db, row);
    },

    /** `PATCH`: title only, no revision (spec §5). */
    async patch(companyId: string, id: string, patch: DocumentPatch): Promise<Document> {
      await requireCompany(companyId);
      const row = await repo.updateDocumentTitle(db, companyId, id, patch.title);
      if (!row) throw new NotFoundError("Document not found", { companyId, documentId: id });
      return repo.toDocument(row);
    },

    async revisions(companyId: string, id: string): Promise<DocumentRevisionList> {
      await requireCompany(companyId);
      await load(db, companyId, id);
      return { items: (await repo.listRevisions(db, companyId, id)).map(repo.toRevisionSummary) };
    },

    async revision(companyId: string, id: string, revisionNumber: number): Promise<DocumentRevision> {
      await requireCompany(companyId);
      await load(db, companyId, id);
      const row = await repo.findRevisionByNumber(db, companyId, id, revisionNumber);
      if (!row) throw new NotFoundError("Revision not found", { companyId, documentId: id, revisionNumber });
      return repo.toRevision(row);
    },

    async remove(companyId: string, id: string): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        await deleteLinks(tx, companyId, "document", [id]);
        if (!(await repo.deleteDocument(tx, companyId, id))) throw new NotFoundError("Document not found", { companyId, documentId: id });
      });
      log.info("document deleted", { companyId, documentId: id });
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
```

- [x] **Step 5: Create `src/routes/documents.ts` and mount it**

`apps/server/src/routes/documents.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  Document,
  DocumentCreate,
  DocumentDetail,
  DocumentList,
  DocumentOwnerQuery,
  DocumentPatch,
  DocumentRevise,
  DocumentRevision,
  DocumentRevisionList,
} from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { userActor } from "../services/actors";
import type { DocumentService } from "../services/documents";
import { CompanyIdParam, CompanyScopedIdParam, RevisionParam } from "./params";
import { errorResponse } from "./responses";

export interface DocumentRouteDeps {
  documents: DocumentService;
  currentUser: CurrentUserResolver;
}

const tags = ["Documents"];
const documentJson = (description: string) => ({ description, content: { "application/json": { schema: Document } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: DocumentDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents",
  tags,
  summary: "List an owner's documents (company, agent, goal, or task)",
  request: { params: CompanyIdParam, query: DocumentOwnerQuery },
  responses: {
    200: { description: "Document list", content: { "application/json": { schema: DocumentList } } },
    400: errorResponse("Missing or malformed owner"),
    404: errorResponse("Company or owner not found"),
  },
});

const createDocumentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/documents",
  tags,
  summary: "Create a document with revision 1, authored by the current user",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: DocumentCreate } } } },
  responses: {
    201: detailJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or owner not found"),
    409: errorResponse("Key already used by this owner"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Get a document with its current body and author",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Document"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const reviseRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Write a new revision (body plus optional summary)",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentRevise } } } },
  responses: { 200: detailJson("Revised"), 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Rename a document; creates no revision",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentPatch } } } },
  responses: { 200: documentJson("Renamed"), 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const revisionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}/revisions",
  tags,
  summary: "Revision history, newest first, with authors",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Revisions", content: { "application/json": { schema: DocumentRevisionList } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Not found"),
  },
});

const revisionRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/documents/{id}/revisions/{n}",
  tags,
  summary: "One revision in full",
  request: { params: RevisionParam },
  responses: {
    200: { description: "Revision", content: { "application/json": { schema: DocumentRevision } } },
    400: errorResponse("Malformed id or number"),
    404: errorResponse("Not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/documents/{id}",
  tags,
  summary: "Delete a document and its revisions",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

export function documentRoutes(deps: DocumentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { ownerKind, ownerId } = c.req.valid("query");
    return c.json({ items: await deps.documents.list(c.req.valid("param").companyId, ownerKind, ownerId) }, 200);
  });
  app.openapi(createDocumentRoute, async (c) => {
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.documents.create(c.req.valid("param").companyId, c.req.valid("json"), actor), 201);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.get(companyId, id), 200);
  });
  app.openapi(reviseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = userActor(await deps.currentUser(c));
    return c.json(await deps.documents.revise(companyId, id, c.req.valid("json"), actor), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(revisionsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.documents.revisions(companyId, id), 200);
  });
  app.openapi(revisionRoute, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json(await deps.documents.revision(companyId, id, n), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.documents.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
```

In `apps/server/src/app.ts` add the imports
```ts
import { documentRoutes } from "./routes/documents";
import { createDocumentService } from "./services/documents";
```
and, after the `taskRoutes` mount:
```ts
  const documents = createDocumentService({ db: deps.db, log: deps.log });
  app.route("/", documentRoutes({ documents, currentUser: deps.currentUser }));
```

- [x] **Step 6: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 116 tests pass (previous 107 + documents 9); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add documents with authored revisions numbered under a row lock"
```

---

### Task 8: Inbox and overview

**Files:**
- Create: `apps/server/src/services/inbox.ts`, `apps/server/src/services/overview.ts`, `apps/server/src/routes/inbox.ts`, `apps/server/src/routes/overview.ts`
- Modify: `apps/server/src/repos/tasks.ts`, `apps/server/src/repos/agents.ts`, `apps/server/src/repos/task-activity.ts`, `apps/server/src/app.ts`
- Test: `apps/server/src/routes/inbox.test.ts`, `apps/server/src/routes/overview.test.ts`

- [x] **Step 1: Write the failing tests**

`apps/server/src/routes/inbox.test.ts`:
```ts
import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const inbox = async () => (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
const me = () => ({ kind: "user", id: ctx.operator.id });

describe("GET .../inbox", () => {
  it("lists open tasks assigned to the current user as assigned_to_you, excluding done, cancelled, and other assignees", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me(), status: "todo" });
    await createTask(ctx, companyId, { title: "Done", assignee: me(), status: "done" });
    await createTask(ctx, companyId, { title: "Cancelled", assignee: me(), status: "cancelled" });
    await createTask(ctx, companyId, { title: "Agent's", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    await createTask(ctx, companyId, { title: "Nobody's", status: "triage" });
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((i: { task: { title: string }; reason: string }) => [i.task.title, i.reason])).toEqual([["Mine", "assigned_to_you"]]);
    expect(body.items[0].task).toEqual(mine);
  });

  it("includes every in_review task regardless of assignee as awaiting_review, which wins when both reasons apply", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "Agent review", assignee: { kind: "agent", id: agent.id }, status: "in_review" });
    await createTask(ctx, companyId, { title: "Unassigned review", status: "in_review" });
    await createTask(ctx, companyId, { title: "Mine review", assignee: me(), status: "in_review" });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string }; reason: string }) => [i.task.title, i.reason])).toEqual([
      ["Mine review", "awaiting_review"],
      ["Unassigned review", "awaiting_review"],
      ["Agent review", "awaiting_review"],
    ]);
  });

  it("orders review first, then by priority with none last, then newest, and 404s for an unknown company", async () => {
    await createTask(ctx, companyId, { title: "Low", assignee: me(), priority: 4 });
    await createTask(ctx, companyId, { title: "None", assignee: me(), priority: 0 });
    await createTask(ctx, companyId, { title: "Urgent", assignee: me(), priority: 1 });
    await createTask(ctx, companyId, { title: "Review", status: "in_review", priority: 4 });
    await createTask(ctx, companyId, { title: "Newest", assignee: me(), priority: 1 });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string } }) => i.task.title)).toEqual(["Review", "Newest", "Urgent", "Low", "None"]);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/inbox`)).status).toBe(404);
  });
});
```

`apps/server/src/routes/overview.test.ts`:
```ts
import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const overview = async () => (await ctx.request("GET", `${base()}/overview`)).json();

describe("GET .../overview", () => {
  it("counts agents and tasks by status with a zero for every status and takes awaitingYou from the inbox", async () => {
    await hireAgent(ctx, companyId, { name: "Active", title: "T" });
    await hireAgent(ctx, companyId, { name: "Draft", title: "T", status: "draft" });
    const gone = await hireAgent(ctx, companyId, { name: "Gone", title: "T" });
    await ctx.request("POST", `${base()}/agents/${gone.id}/retire`);
    await createTask(ctx, companyId, { title: "a", status: "todo" });
    await createTask(ctx, companyId, { title: "b", status: "todo" });
    await createTask(ctx, companyId, { title: "c", status: "in_review" });
    await createTask(ctx, companyId, { title: "d", status: "done", assignee: { kind: "user", id: ctx.operator.id } });
    const res = await ctx.request("GET", `${base()}/overview`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.agentsByStatus).toEqual({ draft: 1, active: 1, paused: 0, retired: 1 });
    expect(body.tasksByStatus).toEqual({ triage: 0, backlog: 0, todo: 2, in_progress: 0, in_review: 1, done: 1, cancelled: 0 });
    expect(body.awaitingYou).toBe(1);
  });

  it("returns the 20 most recent activity rows newest first with the task summary, comments included", async () => {
    const task = await createTask(ctx, companyId, { title: "Script" });
    for (let i = 0; i < 21; i++) await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { priority: (i % 2) + 1 });
    const comment = await (await ctx.request("POST", `${base()}/tasks/${task.id}/comments`, { body: "hi" })).json();
    const body = await overview();
    expect(body.recentActivity).toHaveLength(20);
    expect(body.recentActivity[0].activity).toMatchObject({ kind: "commented", data: { commentId: comment.id }, actor: { kind: "user", id: ctx.operator.id } });
    expect(body.recentActivity[0].task).toEqual({ id: task.id, identifier: task.identifier, title: "Script", status: "triage", priority: 1, assignee: null });
    expect(body.recentActivity.every((item: { activity: { taskId: string } }) => item.activity.taskId === task.id)).toBe(true);
    expect(body.recentActivity.some((item: { activity: { kind: string } }) => item.activity.kind === "created")).toBe(false);
  });

  it("is all zeros for a fresh company and 404 for an unknown one", async () => {
    expect(await overview()).toEqual({
      agentsByStatus: { draft: 0, active: 0, paused: 0, retired: 0 },
      tasksByStatus: { triage: 0, backlog: 0, todo: 0, in_progress: 0, in_review: 0, done: 0, cancelled: 0 },
      awaitingYou: 0,
      recentActivity: [],
    });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/overview`)).status).toBe(404);
  });
});
```

- [x] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/server test src/routes/inbox src/routes/overview`
Expected: FAIL; `/inbox` and `/overview` return 404 `not_found` (no route).

- [x] **Step 3: Add the queries to the repositories**

Append to `apps/server/src/repos/tasks.ts` (add `count` and `notInArray` to the `drizzle-orm` import):
```ts
/** Spec §6 inbox: open tasks assigned to the user, plus every in_review task; newest first, the service orders by reason and priority. */
export async function listInboxTasks(db: Executor, companyId: string, userId: string): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        or(
          and(eq(tasks.assigneeKind, "user"), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])),
          eq(tasks.status, "in_review"),
        ),
      ),
    )
    .orderBy(desc(tasks.id));
}

export async function countTasksByStatus(db: Executor, companyId: string): Promise<{ status: TaskStatus; n: number }[]> {
  return db.select({ status: tasks.status, n: count() }).from(tasks).where(eq(tasks.companyId, companyId)).groupBy(tasks.status);
}
```

Append to `apps/server/src/repos/agents.ts` (add `count` to the `drizzle-orm` import):
```ts
export async function countAgentsByStatus(db: Executor, companyId: string): Promise<{ status: AgentStatus; n: number }[]> {
  return db.select({ status: agents.status, n: count() }).from(agents).where(eq(agents.companyId, companyId)).groupBy(agents.status);
}
```

Append to `apps/server/src/repos/task-activity.ts` (change the imports to `import { and, asc, desc, eq } from "drizzle-orm";`, `import { taskActivity, tasks, type Executor } from "@hindsight-os/db";`, and add `import type { TaskRow } from "./tasks";`):
```ts
/** Newest first with the task each row belongs to (spec §6 overview). */
export async function listRecentActivity(db: Executor, companyId: string, limit: number): Promise<{ activity: ActivityRow; task: TaskRow }[]> {
  return db
    .select({ activity: taskActivity, task: tasks })
    .from(taskActivity)
    .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
    .where(eq(taskActivity.companyId, companyId))
    .orderBy(desc(taskActivity.createdAt), desc(taskActivity.id))
    .limit(limit);
}
```

- [x] **Step 4: Create `src/services/inbox.ts` and `src/services/overview.ts`**

`apps/server/src/services/inbox.ts`:
```ts
import type { Database } from "@hindsight-os/db";
import type { Inbox, InboxItem, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { listInboxTasks, toTask } from "../repos/tasks";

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
  return {
    /** Spec §6: tasks assigned to the user that are not done or cancelled, plus in_review tasks regardless of assignee, each with a reason. */
    async list(companyId: string, user: User): Promise<Inbox> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const rows = await listInboxTasks(db, companyId, user.id);
      const items: InboxItem[] = rows.map((row) => ({ task: toTask(row), reason: row.status === "in_review" ? "awaiting_review" : "assigned_to_you" }));
      items.sort(compareInboxItems);
      return { items };
    },
  };
}

export type InboxService = ReturnType<typeof createInboxService>;
```

`apps/server/src/services/overview.ts`:
```ts
import type { Database } from "@hindsight-os/db";
import { AgentStatus, OVERVIEW_ACTIVITY_LIMIT, TaskStatus, type Overview, type User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { countAgentsByStatus } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { listRecentActivity, toTaskActivity } from "../repos/task-activity";
import { countTasksByStatus, toTaskSummary } from "../repos/tasks";
import type { InboxService } from "./inbox";

export interface OverviewServiceDeps {
  db: Database;
  inbox: InboxService;
}

/** Every key present with a zero, so the stat tiles never read undefined. */
export function countsByKey<K extends string>(keys: readonly K[], rows: readonly { key: K; n: number }[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = 0;
  for (const row of rows) out[row.key] = row.n;
  return out;
}

export function createOverviewService(deps: OverviewServiceDeps) {
  const { db, inbox } = deps;
  return {
    /** Spec §6: counts (agents by status, tasks by status, awaiting-you) and the 20 most recent activity rows. */
    async get(companyId: string, user: User): Promise<Overview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
      const [agentRows, taskRows, inboxResult, recent] = await Promise.all([
        countAgentsByStatus(db, companyId),
        countTasksByStatus(db, companyId),
        inbox.list(companyId, user),
        listRecentActivity(db, companyId, OVERVIEW_ACTIVITY_LIMIT),
      ]);
      return {
        agentsByStatus: countsByKey(AgentStatus.options, agentRows.map((row) => ({ key: row.status, n: row.n }))),
        tasksByStatus: countsByKey(TaskStatus.options, taskRows.map((row) => ({ key: row.status, n: row.n }))),
        awaitingYou: inboxResult.items.length,
        recentActivity: recent.map((row) => ({ activity: toTaskActivity(row.activity), task: toTaskSummary(row.task) })),
      };
    },
  };
}

export type OverviewService = ReturnType<typeof createOverviewService>;
```

- [x] **Step 5: Create `src/routes/inbox.ts` and `src/routes/overview.ts`, mount them**

`apps/server/src/routes/inbox.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Inbox } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { InboxService } from "../services/inbox";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface InboxRouteDeps {
  inbox: InboxService;
  currentUser: CurrentUserResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/inbox",
  tags: ["Inbox"],
  summary: "Work that needs the current user: assigned open tasks and every task in review, each with a reason",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Inbox", content: { "application/json": { schema: Inbox } } },
    404: errorResponse("Company not found"),
  },
});

export function inboxRoutes(deps: InboxRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.inbox.list(c.req.valid("param").companyId, await deps.currentUser(c)), 200));
  return app;
}
```

`apps/server/src/routes/overview.ts`:
```ts
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Overview } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { OverviewService } from "../services/overview";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface OverviewRouteDeps {
  overview: OverviewService;
  currentUser: CurrentUserResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/overview",
  tags: ["Overview"],
  summary: "Counts by status, the inbox size, and the 20 most recent activity rows",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Overview", content: { "application/json": { schema: Overview } } },
    404: errorResponse("Company not found"),
  },
});

export function overviewRoutes(deps: OverviewRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.overview.get(c.req.valid("param").companyId, await deps.currentUser(c)), 200));
  return app;
}
```

In `apps/server/src/app.ts` add the imports
```ts
import { inboxRoutes } from "./routes/inbox";
import { overviewRoutes } from "./routes/overview";
import { createInboxService } from "./services/inbox";
import { createOverviewService } from "./services/overview";
```
and, after the `documentRoutes` mount:
```ts
  const inbox = createInboxService({ db: deps.db });
  app.route("/", inboxRoutes({ inbox, currentUser: deps.currentUser }));
  const overview = createOverviewService({ db: deps.db, inbox });
  app.route("/", overviewRoutes({ overview, currentUser: deps.currentUser }));
```

- [x] **Step 6: Run tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 122 tests pass (previous 116 + inbox 3 + overview 3); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): add inbox with reasons and the overview counts and activity feed"
```

---

### Task 9: Task delete cascade, complete OpenAPI check, full gate, and boot flow

**Files:**
- Modify: `apps/server/src/repos/tasks.ts`, `apps/server/src/services/tasks.ts`, `apps/server/src/routes/tasks.ts`
- Test: `apps/server/src/routes/task-delete.test.ts`, `apps/server/src/routes/openapi.test.ts`
- Modify at the end: `docs/superpowers/plans/2026-10-18-foundation-phase-3-work-model.md` (status line only, when the branch is merged)

- [x] **Step 1: Write the failing tests**

`apps/server/src/routes/task-delete.test.ts`:
```ts
import { asc, eq } from "drizzle-orm";
import { documentRevisions, documents, hindsightLinks, newId, taskActivity, taskComments, taskRelations } from "@hindsight-os/db";
import { createCompany, createTask, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function link(entityKind: "task" | "comment" | "document", entityId: string) {
  await ctx.db.insert(hindsightLinks).values({ id: newId(), companyId, entityKind, entityId, bankId: "hos-acme", hindsightKind: "document", hindsightId: `hs-${entityId}` });
}

describe("DELETE .../tasks/{id}", () => {
  it("cascades comments, activity, relations, documents with revisions, and links in one step; children keep their rows with no parent", async () => {
    const doomed = await createTask(ctx, companyId, { title: "Doomed" });
    const child = await createTask(ctx, companyId, { title: "Child", parentTaskId: doomed.id });
    const survivor = await createTask(ctx, companyId, { title: "Survivor" });
    const doomedComment = await (await ctx.request("POST", `${base()}/tasks/${doomed.id}/comments`, { body: "bye" })).json();
    const survivorComment = await (await ctx.request("POST", `${base()}/tasks/${survivor.id}/comments`, { body: "hi" })).json();
    const relation = await (await ctx.request("POST", `${base()}/tasks/${doomed.id}/relations`, { relatedTaskId: survivor.id, kind: "blocks" })).json();
    const doomedDoc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: doomed.id, title: "Script", body: "v1" })).json();
    await ctx.request("PUT", `${base()}/documents/${doomedDoc.id}`, { body: "v2" });
    const survivorDoc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: survivor.id, title: "Notes" })).json();
    await link("task", doomed.id);
    await link("comment", doomedComment.id);
    await link("document", doomedDoc.id);
    await link("task", survivor.id);

    const res = await ctx.request("DELETE", `${base()}/tasks/${doomed.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `${base()}/tasks/${doomed.id}`)).status).toBe(404);
    expect((await (await ctx.request("GET", `${base()}/tasks/${child.id}`)).json()).parentTaskId).toBeNull();

    expect((await ctx.db.select().from(taskComments)).map((row) => row.id)).toEqual([survivorComment.id]);
    expect(await ctx.db.select().from(taskRelations)).toHaveLength(0);
    expect((await ctx.db.select().from(documents)).map((row) => row.id)).toEqual([survivorDoc.id]);
    expect((await ctx.db.select().from(documentRevisions)).map((row) => row.documentId)).toEqual([survivorDoc.id]);
    expect((await ctx.db.select().from(hindsightLinks)).map((row) => row.entityId)).toEqual([survivor.id]);
    expect(await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, doomed.id))).toHaveLength(0);
    // The surviving end of the relation learns about the removal in its own thread.
    const survivorActivity = await ctx.db
      .select()
      .from(taskActivity)
      .where(eq(taskActivity.taskId, survivor.id))
      .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    expect(survivorActivity.map((row) => row.kind)).toEqual(["created", "commented", "relation_added", "relation_removed"]);
    expect(survivorActivity[3]?.data).toEqual({ relationId: relation.id, kind: "blocks", taskId: doomed.id, relatedTaskId: survivor.id });
  });

  it("404s for an unknown task or a task of another company and 400s on a malformed id", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await ctx.request("DELETE", `${base()}/tasks/${UNKNOWN_ID}`)).status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/tasks/${task.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/tasks/nope`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}/tasks/${task.id}`)).status).toBe(200);
  });

  it("never reuses a deleted identifier", async () => {
    const first = await createTask(ctx, companyId, { title: "first" });
    expect(first.identifier).toBe("ACME-1");
    expect((await ctx.request("DELETE", `${base()}/tasks/${first.id}`)).status).toBe(204);
    expect((await createTask(ctx, companyId, { title: "second" })).identifier).toBe("ACME-2");
  });
});
```

`apps/server/src/routes/openapi.test.ts`:
```ts
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

describe("OpenAPI document", () => {
  it("lists every foundation route and names every phase 3 response schema as a component", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/v1/companies",
      "/api/v1/companies/by-slug/{slug}",
      "/api/v1/companies/{companyId}/agents",
      "/api/v1/companies/{companyId}/agents/{id}",
      "/api/v1/companies/{companyId}/agents/{id}/memory",
      "/api/v1/companies/{companyId}/agents/{id}/retire",
      "/api/v1/companies/{companyId}/comments/{id}",
      "/api/v1/companies/{companyId}/documents",
      "/api/v1/companies/{companyId}/documents/{id}",
      "/api/v1/companies/{companyId}/documents/{id}/revisions",
      "/api/v1/companies/{companyId}/documents/{id}/revisions/{n}",
      "/api/v1/companies/{companyId}/goals",
      "/api/v1/companies/{companyId}/goals/by-slug/{slug}",
      "/api/v1/companies/{companyId}/goals/tree",
      "/api/v1/companies/{companyId}/goals/{id}",
      "/api/v1/companies/{companyId}/inbox",
      "/api/v1/companies/{companyId}/memory",
      "/api/v1/companies/{companyId}/org-chart",
      "/api/v1/companies/{companyId}/overview",
      "/api/v1/companies/{companyId}/projects",
      "/api/v1/companies/{companyId}/projects/{id}",
      "/api/v1/companies/{companyId}/relations/{id}",
      "/api/v1/companies/{companyId}/tasks",
      "/api/v1/companies/{companyId}/tasks/by-identifier/{identifier}",
      "/api/v1/companies/{companyId}/tasks/{id}",
      "/api/v1/companies/{companyId}/tasks/{id}/comments",
      "/api/v1/companies/{companyId}/tasks/{id}/relations",
      "/api/v1/companies/{companyId}/tasks/{id}/thread",
      "/api/v1/companies/{id}",
      "/api/v1/health",
      "/api/v1/me",
    ]);
    const components = [
      "Actor",
      "Goal",
      "GoalDetail",
      "GoalList",
      "GoalTree",
      "GoalTreeNode",
      "TasksByStatus",
      "Project",
      "ProjectList",
      "Task",
      "TaskSummary",
      "TaskDetail",
      "TaskList",
      "TaskRelation",
      "TaskComment",
      "TaskActivity",
      "ThreadItem",
      "TaskThread",
      "Document",
      "DocumentDetail",
      "DocumentRevision",
      "DocumentRevisionSummary",
      "DocumentList",
      "DocumentRevisionList",
      "Inbox",
      "InboxItem",
      "Overview",
      "ActivityFeedItem",
    ];
    for (const name of components) expect(doc.components.schemas[name], name).toBeDefined();
    expect(doc.components.schemas.GoalTreeNode.properties.children.items).toEqual({ $ref: "#/components/schemas/GoalTreeNode" });
    expect(doc.components.schemas.ThreadItem.oneOf).toHaveLength(2);
    const status = doc.paths["/api/v1/companies/{companyId}/tasks"].get.parameters.find((p: { name: string }) => p.name === "status");
    expect(status.schema).toMatchObject({ type: "array", items: { type: "string" } });
    expect(doc.paths["/api/v1/companies/{companyId}/tasks/{id}"].delete.responses["204"]).toBeDefined();
    expect(doc.paths["/api/v1/companies/{companyId}/documents/{id}"].put.responses["200"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/DocumentDetail",
    });
  });
});
```

- [x] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @hindsight-os/server test src/routes/task-delete src/routes/openapi`
Expected: FAIL; `DELETE .../tasks/{id}` returns 404 `not_found` and the path list lacks `/api/v1/companies/{companyId}/tasks/{id}` `delete`.

- [x] **Step 3: Add `deleteTask` to `src/repos/tasks.ts`**

Append:
```ts
/** Comments, activity, and relations cascade; children keep their rows with `parent_task_id` set to null (FK rules). */
export async function deleteTask(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}
```

- [x] **Step 4: Add `remove` to `src/services/tasks.ts`**

Add the imports:
```ts
import { deleteDocumentsByOwner } from "../repos/documents";
import { deleteLinks } from "../repos/hindsight-links";
```
Add this method to the returned object, after `thread`:
```ts
    /**
     * Spec §5: no soft delete. Comments, activity, and relations go through the FK cascade; children
     * keep their rows with parent_task_id set to null; documents have no FK to their owner and links
     * none to their entity, so both are deleted here, all in one transaction. The surviving end of
     * every relation gets a relation_removed row so its thread stays coherent. Counters only move
     * forward, so a deleted identifier is never reused.
     */
    async remove(companyId: string, id: string, actor: Actor): Promise<void> {
      await requireCompany(companyId);
      await db.transaction(async (tx) => {
        await load(tx, companyId, id);
        for (const relation of await relations.listRelationsForTask(tx, companyId, id)) {
          const survivor = relation.taskId === id ? relation.relatedTaskId : relation.taskId;
          await record(tx, companyId, survivor, actor, {
            kind: "relation_removed",
            data: { relationId: relation.id, kind: relation.kind, taskId: relation.taskId, relatedTaskId: relation.relatedTaskId },
          });
        }
        const commentIds = (await comments.listCommentsForTask(tx, companyId, id)).map((row) => row.id);
        const documentIds = await deleteDocumentsByOwner(tx, companyId, "task", id);
        await deleteLinks(tx, companyId, "task", [id]);
        await deleteLinks(tx, companyId, "comment", commentIds);
        await deleteLinks(tx, companyId, "document", documentIds);
        if (!(await repo.deleteTask(tx, companyId, id))) throw new NotFoundError("Task not found", { companyId, taskId: id });
      });
      log.info("task deleted", { companyId, taskId: id });
    },
```

- [x] **Step 5: Add the route to `src/routes/tasks.ts`**

Add after `patchRoute`:
```ts
const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tasks/{id}",
  tags,
  summary: "Delete a task and everything attached to it",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});
```
and in `taskRoutes`, after the `patchRoute` handler:
```ts
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.tasks.remove(companyId, id, userActor(await deps.currentUser(c)));
    return c.body(null, 204);
  });
```

- [x] **Step 6: Run the server tests, typecheck, lint**

Run: `pnpm --filter @hindsight-os/server test && pnpm --filter @hindsight-os/server typecheck && pnpm lint`
Expected: 126 tests pass across 20 files (previous 122 + delete 3 + openapi 1); typecheck exits 0; lint exits 0.

- [x] **Step 7: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): delete tasks with a full cascade and assert the complete OpenAPI surface"
```

- [x] **Step 8: Run the whole gate**

Run: `pnpm db:up && pnpm check`
Expected: every step exits 0. Test totals: shared 52, db 9, hindsight-client 12, server 126, ui 16, web 1, scripts 6; `token lint: ok (apps/web/src, packages/ui/src)`; the web build succeeds. No migration was generated in this phase, so `git status` shows no change under `packages/db/migrations`.

- [x] **Step 9: Exercise the API end to end against the development database**

Run:
```bash
pnpm db:migrate >/dev/null
HOS_DATABASE_URL=postgresql://hos:hos@localhost:5440/hindsight_os pnpm --filter @hindsight-os/server start &
SERVER_PID=$!
sleep 3
J='content-type: application/json'
API=localhost:4800/api/v1
CID=$(curl -s -X POST $API/companies -H "$J" -d '{"name":"Acme Video","slug":"acme-video"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
W=$(curl -s -X POST $API/companies/$CID/agents -H "$J" -d '{"name":"Writer","title":"Writer"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
G=$(curl -s -X POST $API/companies/$CID/goals -H "$J" -d '{"title":"Launch Video 1"}' | python3 -c 'import json,sys; g=json.load(sys.stdin); print(g["id"]); print(g["slug"], file=sys.stderr)')
P=$(curl -s -X POST $API/companies/$CID/projects -H "$J" -d "{\"key\":\"VID\",\"name\":\"Videos\",\"goalId\":\"$G\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
T=$(curl -s -X POST $API/companies/$CID/tasks -H "$J" -d "{\"title\":\"Write the script\",\"projectId\":\"$P\",\"goalId\":\"$G\",\"assignee\":{\"kind\":\"agent\",\"id\":\"$W\"}}")
echo "$T" | python3 -c 'import json,sys; t=json.load(sys.stdin); print(t["identifier"], t["status"], t["assignee"]["kind"])'
TID=$(echo "$T" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl -s -o /dev/null -w "%{http_code}\n" -X PATCH $API/companies/$CID/tasks/$TID -H "$J" -d '{"status":"in_review"}'
curl -s -o /dev/null -w "%{http_code}\n" -X POST $API/companies/$CID/tasks/$TID/comments -H "$J" -d '{"body":"Draft is up"}'
D=$(curl -s -X POST $API/companies/$CID/documents -H "$J" -d "{\"ownerKind\":\"task\",\"ownerId\":\"$TID\",\"title\":\"Script\",\"body\":\"# v1\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
curl -s -X PUT $API/companies/$CID/documents/$D -H "$J" -d '{"body":"# v2","summary":"tightened"}' | python3 -c 'import json,sys; d=json.load(sys.stdin); print("revision", d["currentRevision"]["revisionNumber"], d["currentRevision"]["author"]["kind"])'
curl -s $API/companies/$CID/tasks/$TID/thread | python3 -c 'import json,sys; print([i["type"] if i["type"]=="comment" else i["activity"]["kind"] for i in json.load(sys.stdin)["items"]])'
curl -s $API/companies/$CID/inbox | python3 -c 'import json,sys; print([(i["task"]["identifier"], i["reason"]) for i in json.load(sys.stdin)["items"]])'
curl -s $API/companies/$CID/overview | python3 -c 'import json,sys; o=json.load(sys.stdin); print(o["tasksByStatus"]["in_review"], o["awaitingYou"], len(o["recentActivity"]))'
curl -s $API/companies/$CID/goals/by-slug/launch-video-1 | python3 -c 'import json,sys; g=json.load(sys.stdin); print([t["identifier"] for t in g["tasks"]["in_review"]])'
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE "$API/companies/$CID?deleteBank=true"
kill $SERVER_PID; sleep 1; lsof -t -iTCP:4800 -sTCP:LISTEN >/dev/null && echo "4800 still in use" || echo "4800 free"
```
Only the server started above is signalled (`SERVER_PID`); never `pkill` by script name, since a `pnpm dev` session may be running its own server. The `lsof` line is a check, not a kill: if it reports `4800 still in use`, the port was already taken before this step (the start above would then have failed to bind) or the child outlived the signal; inspect with `lsof -nP -iTCP:4800 -sTCP:LISTEN` before touching anything.

Expected, in order: `launch-video-1` (on stderr, from the goal create); `VID-1 triage agent`; `200`; `201`; `revision 2 user`; `['created', 'status_changed', 'comment']`; `[('VID-1', 'awaiting_review')]`; `1 1 3` (one task in review, one inbox item, three activity rows: created, status_changed, commented); `['VID-1']`; `204`; `4800 free`.

- [x] **Step 10: Confirm CI needs no change**

`.github/workflows/ci.yml` already runs `pnpm test` against the `pgvector/pgvector:pg16` service with `HOS_DATABASE_URL` set; this phase adds no migration, no dependency, and no environment variable. Do not edit the workflow.

- [x] **Step 11: Open the pull request**

```bash
git log --oneline e6b8bd3..HEAD
```
Expected: nine `feat` commits from Tasks 1–9 in order. Open the PR from `foundation-phase-3` to `main` with a body that lists the task commits; after it merges, change this plan's **Status** line to "Implemented on branch `foundation-phase-3`; merged to main." in a `docs:` commit, as the phase 2 plan did.

---

## Done when

- `pnpm check` is green locally and in CI with the totals above; no file under `packages/db/migrations` changed.
- Every route in spec §6 for goals, documents, projects, tasks, inbox, and overview answers as described, every error path uses the single error shape, and `/openapi.json` lists all 31 paths and names every phase 3 response schema as a component (`openapi.test.ts`).
- Task identifiers come from `next_task_number` under `FOR UPDATE` on the project row (or the company row), eight concurrent creates produce `KEY-1` … `KEY-8` with no gaps, a failed create burns no number, and moving a task between projects keeps its identifier.
- Parent cycles on goals and tasks are 409s; relations are normalized (`blocks` directional, `relates_to` and `duplicates` stored once with `task_id < related_task_id`) with a 400 for self-relations and a 409 for duplicates; every status, priority, assignee, project, parent, relation, and comment change writes an activity row in the same transaction; `completed_at` is set on `done` and cleared otherwise; the thread merges comments and activity ascending and hides `commented` rows.
- Documents are created with revision 1 and the current pointer in one transaction, `PUT` numbers revisions under `FOR UPDATE` on the document row (six concurrent writes give 2 … 7, current at 7), `PATCH` changes the title only, revision history records the author, owners are validated in the service, and deleting a task or document removes its revisions and `hindsight_links` rows.
- The inbox lists the current user's open tasks and every `in_review` task with a reason, and the overview reports counts with every status key present plus the 20 most recent activity rows with their task.
- Actors on goals, projects, tasks, comments, and revisions are validated through one helper; the agent service is unchanged except for calling the repository's `lockCompany`.

## Next plan

Phase 4: the web shell (slim header, collapsible sidebar, context pane, light and dark theme), the create-company flow, and the agents and org chart pages, built on `packages/ui` and typed from the `packages/shared` schemas this phase completed. Phase 5 adds the tasks, projects, goals, documents panel, inbox, overview, and settings pages over these routes. Phase 6 replaces `createFakeHindsight()` with the client over the sibling checkout, adds live bank stats, and runs the Playwright flow (create company → hire agents → create project and task → comment → thread → documents with two revisions).
