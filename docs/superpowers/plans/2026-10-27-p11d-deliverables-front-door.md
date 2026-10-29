# P11d, deliverables at the front: implementation plan

> **Superseded. Do not take work from this file.**
>
> It belongs to the roadmap that ran to 27 October 2026. The Boss replaced that roadmap on
> 29 October 2026. The live one is `2026-10-28-p12-program.md`, phases P0 to P6.
>
> The phase numbers here collide with the live ones and mean something else. This file is a record
> of why some code is the way it is. It is not a statement of what to build.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The thing the company hands over leads the sidebar and leads every project page.

**Architecture:** The deliverable already exists twice in the model. `project.deliverable` is the promise, a sentence
of up to 600 characters. `project.deliverableArtifactId` is the thing, a foreign key into `artifacts`. Both are on the
`Project` wire type today and both are writable through `ProjectPatch`. No page puts them together. So this plan adds
no column, no migration, and no field to any existing shared type. Its only `packages/shared` change is one new
`ApiErrorCode` member in Task 8. It moves one nav entry, changes five strings a person reads, and builds one card on
the project page that shows the promise, the state and the thing, and lets the Boss edit the first and attach the
third. The server already serves one artifact at
`GET /api/v1/companies/{companyId}/artifacts/{id}`. That handler is widened to carry the document preview the gallery
already carries.

The front door then needs somebody to put the thing there. Nothing can today: `AgentProjectCreate` has no
`deliverableArtifactId`, and `/api/v1/agents/me/projects` has only a POST, so no agent route patches a project at
all. Tasks 8 to 10 close that. One new route, `POST /api/v1/agents/me/projects/{id}/deliverable`, lets the agent that
leads a project attach one artifact of its own company. One new tool, `attach_deliverable`, is how a model reaches
it. One sentence in the run prompt and one row in the Chief's charter are what make it get called. Without those the
route exists and nobody ever asks for it.

**The rename is interface-only.** Code, API, database columns, route segments, test ids and message *keys* keep the
word `artifact`. Only the words a person reads become "Deliverable". The table below is the whole of it.

**Tech Stack:** TypeScript 5.9 strict with `exactOptionalPropertyTypes`, Zod 4, Drizzle + postgres.js (schema
`hindsight_os`), Vitest (server and packages), Jest (web), next-intl.

**Design spec:** `docs/superpowers/specs/2026-10-27-shapes-plans-deliverables-design.md` (decision D4).

**House style:** `docs/superpowers/plans/2026-10-27-p11a-what-the-boss-pays.md`, which is implemented and merged.

---

## Before you start

- Dev ports: web **3200**, API **4800**, DB **5440** (`postgresql://hos:hos@localhost:5440/hindsight_os`). Never use
  3100, and never ports 5432 to 5436.
- Never run `pnpm db:reset`. Never kill a process you did not start.
- This plan touches `apps/server/src` in Tasks 3, 8 and 10, and `packages/agent-mcp` in Task 9. `apps/server` runs
  under `tsx watch --include 'src/**/*.md'`, so each of those edits restarts the dev server and orphans any live
  agent run. The charter in Task 10 is a `.md` file inside that watch, so it restarts the server too. Before each of
  those four tasks, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Record the number. **Do not wait for `0`. It never comes.** A measured attempt waited 25 minutes and the count
  rose from 2 to 3: this instance starts a run about every five minutes and a run lasts 3 to 20 minutes. Instead:
  write every source file your task needs in one pass, so the watcher restarts once rather than once per file.
  The runtime recovers what it orphans. `apps/server/src/index.ts:87` and `apps/server/src/runtime/recovery.ts:14`
  reconcile orphaned runs at boot and retry each once, and a measured restart produced three `orphaned` failures
  and three replacement runs within thirty seconds. Report the count you saw before and after.
- Web tests are Jest: `cd apps/web && npx jest <path>`. Server tests are Vitest: `cd apps/server && npx vitest run <path> --maxWorkers=2`.
- **Read the counts, never the exit code alone.** Both runners can report success for a path that matched no file. Every
  verification step below names the suite count and the test count you must see. If you see fewer suites than the step
  names, the path is wrong and nothing ran.
- **Seven files are also edited by P11e, so this plan never names a fixed test count for them.** The coordinator's
  rule, 2026-10-27: for a file both plans touch, record the count you observe **before** your change, then assert it
  grows by exactly N. Whichever plan lands second would be wrong about a fixed number. The shared files are
  `apps/web/src/components/projects/project-page.tsx` and its test, `apps/web/src/messages/en.json` under
  `projects.page`, `apps/web/src/test/fixtures.ts`, `apps/server/src/onboarding/assets/chief-charter.md`,
  `apps/server/src/routes/agent-projects.ts` and its test, `apps/server/src/services/projects.ts`, and
  `packages/agent-mcp/src/catalog.ts` and its test. File and suite counts are still fixed, because neither plan adds
  or removes a test file. For every other file this plan names a number, because only this plan edits it.
- **Never run the whole `apps/server` suite.** It sets `fileParallelism: false` and holds database integration tests, so
  it takes over ten minutes. Run only the one file each task names.
- Run the token check after any change under `apps/web/src`:
  ```bash
  node scripts/check-design-tokens.mjs
  ```
  It must print `token lint: ok (apps/web/src, packages/ui/src)`. It bans raw hex, `font-bold`, Tailwind palette
  colour names (`bg-blue-500`, `border-gray-200`), emoji, `rounded-[16px]`, and `bg-primary-gradient` outside four
  listed files. Read `scripts/check-design-tokens.mjs` before you write a class name.
- `git add` specific paths, never `-A`. Commit as Chris Latimer:
  ```bash
  git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F <file>
  ```
  Never add a `Co-Authored-By` trailer, and never name an AI model in a commit message.
- Writing style for every string, comment, test name and commit message: Simplified Technical English at about 80% of
  ASD-STE100. Sentences under twenty words. Active voice. Present tense. No em dashes. No metaphor. No aphorism. No
  "X, not Y".
- Every string a person reads lives in `apps/web/src/messages/en.json` and reaches the page through next-intl. Never
  inline user-facing copy in a component. `en.json` is the only catalogue in the repository.

## Nine things that will catch you out

**A missing message key fails the test that asked for it.** `apps/web/jest.setup.ts` collects every key a render
asked for that `en.json` does not hold, and an `afterEach` fails the test with the list. So a typo in a key is caught
by the test you already wrote, and you never need a separate check that the copy exists.

**The nav order is pinned by two assertions, and one of them states the opposite of D4.**
`apps/web/src/components/audit/audit-hub.test.tsx:32` asserts the whole `NAV_ITEMS` id list. `apps/web/src/components/shell/sidebar.test.tsx:46`
asserts `work[0]` is `goals`, inside a test named "puts Objectives first in the work group", under a comment citing
P10c R34. D4 reverses that decision. Task 1 rewrites the test name, the comment and the assertion, and rewrites the
matching comment in `nav-items.ts`. Do not leave a comment in the tree that claims objectives lead the work.

**A Zod field declared with `.default()` becomes required in the inferred output type.** That is why every
`RunUsage` literal in the repository names `cacheWriteTokens`. If a later task ever needs a new optional field on a
shared type, declare it `.nullable().optional()`. A `.default()` breaks every existing object literal of that type.
This plan adds no shared field, so you should not need this. If you find yourself adding one, stop and read this
paragraph again.

**Adding a field to a shared API type breaks typed fixtures and whole-object assertions in both apps.**
`apps/web/src/test/fixtures.ts` and `apps/server/src/test/fixtures.ts` annotate their builders with the shared types,
and several tests use `toEqual` on a whole object. The way to find every one of them is:
```bash
npx tsc -p apps/server/tsconfig.json --noEmit
cd apps/web && npx tsc --noEmit
```
Run both after any change to `packages/shared`. Grep does not find them all.

**`exactOptionalPropertyTypes` is on.** `foo?: string` does not accept `undefined` as a value. Spread a conditional
object instead, as `apps/web/src/lib/api/projects.ts:11` already does with `...(signal ? { signal } : {})`.

**An artifact fetched one at a time had no preview until Task 3.** `artifacts.get` selects no document body, so
`preview` comes back null for a document. The gallery joins `documents` and `document_revisions` and takes the first
600 characters. Task 3 makes `get` do the same. Without it the deliverable card shows a title and nothing else, which
is the fault the gallery already fixed once.

**Three exhaustive lists pin the server and the catalog, and Tasks 8 and 9 change two of them.**
`apps/server/src/routes/openapi.test.ts:12` asserts the whole sorted `doc.paths` list, so the new route must be added
there. `openapi.test.ts:511-1159` asserts the whole sorted component-schema list, so the new request body must be
declared **locally in the route file with no `.meta({ id })`**, exactly as `HandOverBody` is in `agent-me.ts`. A
schema with a `.meta` id becomes a component and fails that assertion. `packages/agent-mcp/src/catalog.test.ts:6`
asserts the whole tool-name list, and line 52 asserts `api_request` stays last, so the new tool goes before it in
both the catalog and that list.

**The agent surface needs no edit, and that is the point of its shape.** `AGENT_ALLOWLIST` holds
`ALL /api/v1/agents/me/*`, and `isAgentAllowed` matches a prefix entry against any longer path. So
`POST /api/v1/agents/me/projects/{id}/deliverable` is on the agent surface the moment the route exists. Do not add a
line to the allowlist. The consequence is that the guard checks nothing about this route, so the ownership rule has
to be in the service. Task 8 puts it there.

**`assertInsideBoundary` is not an ownership check.** `apps/server/src/services/trust.ts:104` returns early when the
agent has no boundary, and most agents have none. It answers whether the project is on the list the operator allows
this agent. That is a different question from whether the agent owns the project. Use both checks.

## What becomes "Deliverable" and what stays "artifact"

| Interface, and it changes | Code and API, and it stays |
| --- | --- |
| `nav.artifacts` value: the sidebar label, the palette entry, the link `title` | the message **key** `nav.artifacts` |
| `artifacts.title` value: the page heading and the browser tab title | the message **key** `artifacts.title` |
| `artifacts.search` value: the toolbar search `aria-label` | the route segment `/c/[slug]/artifacts` |
| `artifacts.count` value: the stack card's count line | `NavId` member `"artifacts"` |
| `companies.flag.enableBoardChat` value: the instance settings switch | `data-testid` values `artifact-stack`, `artifact-stack-card`, `artifact-preview` |
| the position of the `artifacts` entry in `NAV_ITEMS` | file and directory names, `components/artifacts/`, `lib/api/artifacts.ts` |
| | `queryKeys.artifacts`, `queryKeys.artifactsRoot` |
| | every schema in `packages/shared/src/api/artifacts.ts` |
| | the `artifacts` table and the `deliverable_artifact_id` column |
| | the OpenAPI tag `Artifacts` and every route path |
| | code comments, which describe the record |

The precedent is in the tree. `nav-items.ts` keeps the segment `goals` and labels it "Objectives", and says why:
renaming a route the Boss has bookmarked buys nothing. Follow that.

## File structure

**Web, the navigation.**
- Modify `apps/web/src/components/nav-items.ts:95-110`: the `artifacts` entry moves to the head of the work group.
- Modify `apps/web/src/components/shell/sidebar.test.tsx:28-49,62-76`: the two order assertions.
- Modify `apps/web/src/components/audit/audit-hub.test.tsx:32`: the whole-list assertion.

**Web, the copy.**
- Modify `apps/web/src/messages/en.json:46,2655,2756,2766,2772`: five values, no keys.

**Server, one artifact carries its preview.**
- Modify `apps/server/src/services/artifacts.ts:160-173`: the `get` query.
- Test `apps/server/src/routes/artifacts.test.ts`.

**Web, the deliverable on the project page.**
- Modify `apps/web/src/lib/api/keys.ts:128-129`: a key for one artifact.
- Modify `apps/web/src/lib/api/artifacts.ts`: `useArtifact`.
- Create `apps/web/src/components/projects/deliverable-card.tsx`.
- Modify `apps/web/src/components/projects/project-page.tsx:86-108`: the card leads the main column.
- Modify `apps/web/src/messages/en.json`: a `projects.page.deliverable` block.
- Modify `apps/web/src/test/fixtures.ts:84-161,315-337`: `ids.artifact` and an `artifact()` builder.
- Modify `apps/web/src/components/artifacts/artifacts-page.test.tsx:1-40`: use the shared builder.
- Test `apps/web/src/components/projects/project-page.test.tsx`.

**Server, the agent door that attaches the thing.**
- Modify `apps/server/src/services/sentences.ts:8-32`: one 403 sentence.
- Modify `apps/server/src/services/projects.ts:135-145,285-325`: `attachDeliverable`, beside the checks it reuses.
- Modify `apps/server/src/routes/agent-projects.ts`: the route and its local body schema.
- `apps/server/src/app.ts:768` stays as it is: it already hands the route the whole `projects` service.
- Modify `apps/server/src/routes/openapi.test.ts:12`: the new path, in sort order.
- Test `apps/server/src/routes/agent-projects.test.ts`.

**The tool a model can see.**
- Modify `packages/agent-mcp/src/catalog.ts:185-186`: `attach_deliverable`, before `api_request`.
- Modify `packages/agent-mcp/src/catalog.test.ts:6`: the tool-name list.

**The instruction that makes it get called.**
- Modify `apps/server/src/runtime/prompt.ts:254`: one sentence after the `hand_over` line.
- Modify `apps/server/src/onboarding/assets/chief-charter.md:68-76`: one row in the desk table.
- Test `apps/server/src/runtime/prompt.test.ts`, `apps/server/src/onboarding/assets.test.ts`.

---

## Task 1: Deliverables is the first entry in WORK

D4 puts the gallery at the top of the work group. It sits fifth of five today, behind Objectives, Tasks, Projects and
Routines. The sidebar renders `NAV_ITEMS.filter((item) => item.group === name)` in array order, so the array is the
order. One entry moves and nothing else changes.

This reverses P10c R34, which put objectives first. Say so in the tree.

**Files:**
- Modify: `apps/web/src/components/nav-items.ts:95-110`
- Modify: `apps/web/src/components/shell/sidebar.test.tsx:28-49,62-76`
- Modify: `apps/web/src/components/audit/audit-hub.test.tsx:32`

- [ ] **Step 1: Write the failing tests**

In `apps/web/src/components/audit/audit-hub.test.tsx`, replace the list at line 32:

```ts
    expect(NAV_ITEMS.map((item) => item.id)).toEqual(["chief", "overview", "inbox", "artifacts", "goals", "tasks", "projects", "routines", "agents", "skills", "connectors", "browser", "audit"]);
```

In `apps/web/src/components/shell/sidebar.test.tsx`, replace the comment, the name and the body of the test at
lines 28 to 49:

```ts
  /**
   * P11d D4. The gallery sat fifth of five in the work group and was called Artifacts, and the word "deliverable"
   * reached one sub-row in the whole web app. The thing the company hands over is what the Boss came to see, so it
   * goes first. This reverses P10c R34, which gave the place to Objectives; they keep the second place and the label
   * the Boss uses.
   */
  it("puts the deliverables first in the work group, with the objectives next, at the routes they already had", async () => {
    mockFetch(routes());
    renderWithProviders(
      <ShellProvider>
        <Sidebar slug="acme" />
      </ShellProvider>,
      { company: company() },
    );
    const nav = screen.getByRole("navigation", { name: "Navigation" });
    expect(within(nav).getByRole("link", { name: "Objectives" })).toHaveAttribute("href", "/c/acme/goals");
    // The label is the Boss's word, so "Goals" must be gone from the rail entirely, not merely moved.
    expect(within(nav).queryByRole("link", { name: "Goals" })).toBeNull();
    const work = NAV_ITEMS.filter((item) => item.group === "work").map((item) => item.id);
    expect(work.slice(0, 2)).toEqual(["artifacts", "goals"]);
    expect(FOLDED_ITEMS.map((item) => item.id)).not.toContain("goals");
  });
```

In the same file, reorder the href list in the twelve-entries test (lines 62 to 76) so `/c/acme/artifacts` comes
before `/c/acme/goals`:

```ts
    expect(links).toEqual([
      "/c/acme",
      "/c/acme/overview",
      "/c/acme/inbox",
      "/c/acme/artifacts",
      "/c/acme/goals",
      "/c/acme/tasks",
      "/c/acme/projects",
      "/c/acme/routines",
      "/c/acme/agents",
      "/c/acme/skills",
      "/c/acme/connectors",
      "/c/acme/browser",
      "/c/acme/audit",
    ]);
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/shell/sidebar.test.tsx src/components/audit/audit-hub.test.tsx
```
Expected: `Test Suites: 2 failed, 2 total`. Three tests fail: the two you edited in `sidebar.test.tsx` and the list in
`audit-hub.test.tsx`. If you see fewer than 2 suites, the paths are wrong.

- [ ] **Step 3: Move the entry**

In `apps/web/src/components/nav-items.ts`, replace the `goals` entry and its comment with the five entries below.
They are the whole work group, in order: `artifacts`, `goals`, `tasks`, `projects`, `routines`. The `tasks`,
`projects` and `routines` lines are unchanged and are shown so you can see the order. Delete the old `artifacts`
line further down the list.

```ts
  /**
   * P11d D4: the deliverables lead the work, because the thing the company hands over is what the Boss came to see.
   * The gallery sat fifth of five and the word "deliverable" reached one sub-row in the whole web app. This reverses
   * P10c R34, which gave the first place to the objectives.
   *
   * The segment stays `artifacts`. The record is an artifact in the data, in the API and in this file's `NavId`;
   * only the label is the Boss's word. The same rule already holds for `goals`.
   */
  { id: "artifacts", icon: Images, group: "work", segment: "artifacts" },
  /**
   * P10c R35: the objectives come second, and the work below them is for them. The segment stays `goals` for the
   * reason above: the record is a goal everywhere in the data and in the API, and renaming a route the Boss has
   * already bookmarked buys nothing.
   */
  { id: "goals", icon: Target, group: "work", segment: "goals" },
  { id: "tasks", icon: ListChecks, group: "work", segment: "tasks" },
  { id: "projects", icon: FolderKanban, group: "work", segment: "projects" },
  { id: "routines", icon: Repeat, group: "work", segment: "routines" },
```

Leave the `NavId` union, the icon, the segment and `FOLDED_ITEMS` alone.

- [ ] **Step 4: Run them and watch them pass**

```bash
cd apps/web && npx jest src/components/shell/sidebar.test.tsx src/components/audit/audit-hub.test.tsx
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
```
Expected: `Test Suites: 2 passed, 2 total`, and `token lint: ok`.

- [ ] **Step 5: Commit**

`/tmp/p11d-t1.txt`:
```
feat(nav): the deliverables lead the work group

The gallery sat fifth of five in the work group. It sat behind Objectives,
Tasks, Projects and Routines. The word "deliverable" reached one sub-row in
the whole web app.

What the company hands over is what the Boss opens the product to see. So it
goes first. The objectives keep the second place.

This reverses P10c R34. The route segment is unchanged.
```
```bash
git add apps/web/src/components/nav-items.ts apps/web/src/components/shell/sidebar.test.tsx apps/web/src/components/audit/audit-hub.test.tsx
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t1.txt
```

---

## Task 2: the word artifact leaves the interface

Five values in `en.json`. No key changes. Read the table above before you start, and change nothing it does not list.

**Files:**
- Modify: `apps/web/src/messages/en.json:46,2655,2756,2766,2772`
- Modify: `apps/web/src/components/shell/sidebar.test.tsx`

- [ ] **Step 1: Write the failing test**

In `apps/web/src/components/shell/sidebar.test.tsx`, add to the test you renamed in Task 1, after the Objectives
assertions:

```ts
    /*
     * The label is the only half that changes. The record stays an artifact in the data and in the API, and the
     * route stays /artifacts, so a link the Boss saved still opens.
     */
    expect(within(nav).getByRole("link", { name: "Deliverables" })).toHaveAttribute("href", "/c/acme/artifacts");
    expect(within(nav).queryByRole("link", { name: "Artifacts" })).toBeNull();
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/shell/sidebar.test.tsx
```
Expected: `Test Suites: 1 failed, 1 total`, and one test failing on "Deliverables".

- [ ] **Step 3: Change the five values**

`apps/web/src/messages/en.json:46`, inside `nav`:
```json
    "artifacts": "Deliverables",
```

`apps/web/src/messages/en.json:2756,2766,2772`, inside `artifacts`:
```json
    "title": "Deliverables",
```
```json
    "search": "Search deliverables",
```
```json
    "count": "{count, plural, one {# deliverable} other {# deliverables}}",
```

`apps/web/src/messages/en.json:2655`, inside `companies.flag`:
```json
      "enableBoardChat": "Board-room chat and deliverables",
```

`count` becomes a plural form because the old value printed "1 artifacts" on a stack of one. The ICU plural mock in
`apps/web/jest.setup.ts` already handles the `one` and `other` arms.

Leave `artifacts.subtitle` as it is. `PageHeader` dropped its `description` prop in P9, and `artifacts-page.tsx`
never passed one, so that string reaches nobody.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/web && npx jest src/components/shell/sidebar.test.tsx src/components/artifacts src/components/instance
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
```
Expected: `Test Suites: 3 passed, 3 total` and `token lint: ok`. The gallery suite holds 10 tests and all 10 must
pass. None of them asserts the page title, the search label or the count, which is why no test there changes.

Then check nothing else in the catalogue still says it:
```bash
grep -rn -i "artifact" apps/web/src/messages/en.json
```
Expected: **exactly two lines**, and both are keys:
```
46:    "artifacts": "Deliverables",
2755:  "artifacts": {
```
Three of the five values you changed stop matching at all, because "Deliverables", "Search deliverables" and the
plural count hold no such substring. So two lines is the pass. A third line means a value still holds the word.

- [ ] **Step 5: Commit**

`/tmp/p11d-t2.txt`:
```
feat(web): the gallery is called Deliverables

"Artifact" is the record's name in the data, in the API and in the code. The
Boss calls the thing his company made a deliverable. That is the word the
interface uses.

Five values change: the sidebar label, the page title, the search label, the
stack count and one instance setting. Every key, route, test id and schema
keeps the word it had.

The count becomes a plural form, because the old value printed "1 artifacts".
```
```bash
git add apps/web/src/messages/en.json apps/web/src/components/shell/sidebar.test.tsx
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t2.txt
```

---

## Task 3: one deliverable carries its opening lines

`artifacts.gallery` joins `documents` and `document_revisions` and selects `left(body, 600)` as `documentBody`, which
`toArtifact` puts on `preview`. `artifacts.get` does neither, so a document fetched by id comes back with
`preview: null`. The deliverable card in Task 5 reads one artifact by id, so without this it shows a title and a kind
and nothing a person can recognise. The gallery already learned this: the Boss said "I have no idea what I'm looking
at" when every card drew the same grey mark.

`sql`, `documents` and `documentRevisions` are already imported in this file.

**Files:**
- Modify: `apps/server/src/services/artifacts.ts:160-173`
- Test: `apps/server/src/routes/artifacts.test.ts`

- [ ] **Step 1: Check no run is live, then write the failing test**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
```
Record the number and go on. Do not wait for `0`: this instance never reaches it. Write every source file this task needs in one pass, so the watcher restarts once. The runtime retries what it orphans.

Append to the `describe("the artifact gallery", ...)` block in `apps/server/src/routes/artifacts.test.ts`:

```ts
  /**
   * The gallery card shows a document's opening lines, because a title and a grey mark look the same on every card.
   * One deliverable fetched by id must say the same thing, because the project page shows exactly one.
   */
  it("gives one deliverable the same opening lines the gallery gives it", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" });
    const task = await createTask(ctx, companyId, { title: "Find out what is true" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const written = await ctx.request(
      "POST",
      `/api/v1/agents/me/documents`,
      { ownerKind: "task", ownerId: task.id, key: "what-i-found", title: "What I found", body: "Two facts and a guess." },
      boundAgent(agent.apiKey.token, run.id),
    );
    const handed = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "What I found", documentId: (await written.json()).id }, boundAgent(agent.apiKey.token, run.id));
    const { id } = await handed.json();

    const one = await (await ctx.request("GET", `${base()}/artifacts/${id}`)).json();
    expect(one).toMatchObject({ kind: "document", title: "What I found", preview: "Two facts and a guess." });
    // The gallery and the single read answer the same question, so they must answer it the same way.
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.items[0].preview).toBe(one.preview);
  });
```

`hireAgent`, `createTask`, `startRun`, `boundAgent` and `base()` are all already in this file. Read its first 35
lines and match them.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/server && npx vitest run src/routes/artifacts.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`, with the new test reporting `preview: null`. If the report says no test file was
found, the path is wrong and nothing ran.

- [ ] **Step 3: Carry the preview**

`apps/server/src/services/artifacts.ts`, in `get`:

```ts
    async get(companyId: string, artifactId: string): Promise<Artifact> {
      const [row] = await db
        .select({
          artifact: artifacts,
          asset: assets,
          taskIdentifier: tasks.identifier,
          taskTitle: tasks.title,
          agentName: agents.name,
          // The same 600 characters the gallery takes. One read of one deliverable must say what the card says.
          documentBody: sql<string | null>`left(${documentRevisions.body}, 600)`,
        })
        .from(artifacts)
        .leftJoin(assets, eq(assets.id, artifacts.assetId))
        .leftJoin(tasks, eq(tasks.id, artifacts.taskId))
        .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
        .leftJoin(documents, eq(documents.id, artifacts.documentId))
        .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
        .where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, artifactId)))
        .limit(1);
      if (!row) throw new NotFoundError("Artifact not found", { artifactId });
      return toArtifact(row);
    },
```

`create` ends with `this.get(...)`, so the POST response now carries the preview too. That is right and no test
asserts a whole artifact object, so nothing else moves.

- [ ] **Step 4: Run it and watch it pass**

```bash
cd apps/server && npx vitest run src/routes/artifacts.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: `Test Files 1 passed (1)` with 15 tests passing, and no output from `tsc`. That file holds 14 tests today
and this task adds one. Only this plan edits it, so the number is fixed.

- [ ] **Step 5: Commit**

`/tmp/p11d-t3.txt`:
```
fix(artifacts): one deliverable read by id carries its opening lines

The gallery joins the document and takes its first 600 characters. So a card
says what it holds. Reading one artifact by id did neither. It answered with a
title and a null preview.

The project page shows exactly one deliverable. A title alone is the fault the
gallery already fixed once.
```
```bash
git add apps/server/src/services/artifacts.ts apps/server/src/routes/artifacts.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t3.txt
```

---

## Task 4: the web can fetch one deliverable

`useArtifacts` fetches the whole gallery. Nothing fetches one. The project page knows an id and needs the artifact
behind it, so the hook takes a nullable id and asks only when there is one.

The new query key sits under `queryKeys.artifactsRoot`, so `useRemoveArtifact` already invalidates it.

**This task has no failing test of its own, and that is deliberate.** Everywhere else in this plan a test comes
first. A data hook with no caller has nothing to assert that is not a test of react-query, and Task 5 exercises it
through the page with three real assertions. So this task is a refactor and a hook, checked by `tsc` and by the
gallery suite staying green. Task 5 is where the red test for it lives. Fold the two into one if you prefer, but do
not write a mock-only test here to satisfy the pattern.

**Files:**
- Modify: `apps/web/src/lib/api/keys.ts:128-129`
- Modify: `apps/web/src/lib/api/artifacts.ts`
- Modify: `apps/web/src/test/fixtures.ts:84-161,315-337`
- Modify: `apps/web/src/components/artifacts/artifacts-page.test.tsx:1-40`

- [ ] **Step 1: Add the shared fixture**

The gallery suite builds its own `artifact()` inline. Task 5 needs the same builder, so move it to the shared
fixtures and let both use it.

In `apps/web/src/test/fixtures.ts`, add to the end of `ids`, after `temp`:

```ts
  /** P11d: the thing a project hands over, and the document behind it. */
  artifact: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f40",
```

Add `Artifact` to the big type import at the top of the file, in alphabetical place, and add the builder beside
`project()`:

```ts
/**
 * One thing an agent produced. Text by default, because a text artifact is the only kind that carries its own
 * content and needs nothing else mocked.
 */
export function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: ids.artifact,
    kind: "text",
    title: "The summary",
    asset: null,
    documentId: null,
    body: "Revenue was up.",
    preview: null,
    taskId: ids.task1,
    taskIdentifier: "ACME-1",
    taskTitle: "Quarterly report",
    producedByRunId: ids.run1,
    producedByAgentId: ids.writer,
    producedByAgentName: "Wren Ito",
    createdAt: "2026-10-22T00:00:00.000Z",
    ...overrides,
  };
}
```

In `apps/web/src/components/artifacts/artifacts-page.test.tsx`, delete the local builder at lines 11 to 27 and import
the shared one instead:

```ts
import { api, artifact, company, ids } from "@/test/fixtures";
```

Drop the now-unused `import type { Artifact } from "@hindsight-os/shared";` only if nothing else in the file uses it.
The `gallery()` helper still takes `Artifact[]`, so keep the type import.

- [ ] **Step 2: Run the gallery suite and watch it stay green**

```bash
cd apps/web && npx jest src/components/artifacts
```
Expected: `Test Suites: 1 passed, 1 total`, `Tests: 10 passed, 10 total`. Only this plan edits that file, so the
number is fixed.

**Two ids do change, and nothing asserts them.** The local builder used `019a...4f81` for the artifact and
`019a...4f91` for the run; the shared one uses `ids.artifact` and `ids.run1`. No assertion in that suite reads
either value: the tests that need a specific id pass it as an override. So the suite stays green on different ids.
If it does not, read which assertion depends on an id and make that test pass the id it needs.

- [ ] **Step 3: Add the key and the hook**

No test here, for the reason at the head of this task. Step 4 proves it compiles and Task 5 proves it works.

`apps/web/src/lib/api/keys.ts`, beside the two gallery keys:

```ts
  /** One deliverable by id. Under `artifactsRoot`, so removing one already invalidates this. */
  artifact: (companyId: string, artifactId: string) => ["company", companyId, "artifacts", "one", artifactId] as const,
```

`apps/web/src/lib/api/artifacts.ts`, with `Artifact` added to the `@hindsight-os/shared` import:

```ts
/**
 * One deliverable, by id.
 *
 * The id is nullable because the caller is a project page and a project may have attached nothing. The query is
 * disabled in that case, so the page asks for the thing without first knowing there is one.
 */
export function useArtifact(companyId: string, artifactId: string | null) {
  return useQuery({
    queryKey: queryKeys.artifact(companyId, artifactId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/artifacts/${artifactId}`, { schema: Artifact, signal }),
    enabled: artifactId !== null,
  });
}
```

- [ ] **Step 4: Typecheck both apps**

```bash
cd apps/web && npx tsc --noEmit
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: no output from either. `apps/server` is checked because `apps/web/src/test/fixtures.ts` now names one more
shared type, and a type that does not resolve here would mean the export is missing.

- [ ] **Step 5: Commit**

`/tmp/p11d-t4.txt`:
```
feat(web): read one deliverable by id

The gallery hook fetches everything. A project page knows one id and needs
the artifact behind it. So `useArtifact` takes a nullable id and asks only
when there is one. Its key sits under the gallery root, so removing a
deliverable already invalidates it.

The gallery suite's local artifact builder moves to the shared fixtures,
because the project page needs the same one.
```
```bash
git add apps/web/src/lib/api/keys.ts apps/web/src/lib/api/artifacts.ts apps/web/src/test/fixtures.ts apps/web/src/components/artifacts/artifacts-page.test.tsx
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t4.txt
```

---

## Task 5: the project page leads with the promise, the state and the thing

`apps/web/src/components/projects/project-page.tsx` is 183 lines and names neither half of the deliverable. The main
column opens with the summary. The card goes above it.

The state is the project's status. That is the only state a project carries today: `pauseReason` exists on the wire
type and has no copy anywhere in the web app, and the schedule kind of D5 does not exist yet. See "What to revisit"
below.

**Files:**
- Create: `apps/web/src/components/projects/deliverable-card.tsx`
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json` (a `projects.page.deliverable` block)
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Write the failing tests**

In `apps/web/src/components/projects/project-page.test.tsx`, extend the `routes` helper and add three tests:

```ts
const base = api(`/companies/${ids.company}`);
const routes = (overrides: Partial<Project> = {}): MockRoute[] => [
  { path: `${base}/projects/${ids.project}`, body: project(overrides) },
  { path: `${base}/projects`, body: { items: [project(overrides)] } },
  { path: `${base}/tasks?projectId=${ids.project}`, body: { items: [thirdTask()], nextCursor: null } },
  { path: `${base}/goals`, body: { items: [goal()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];
```

Add `import type { Project } from "@hindsight-os/shared";` and `artifact` to the fixtures import. Every existing call
is `routes()`, so the default argument keeps the current tests unchanged.

**This `routes(overrides)` shape is the agreed one, and P11e uses it too.** The coordinator decided this on
2026-10-27. P11e's own plan passes a leading override route instead; a `Partial<Project>` argument covers that case
and every other, so this is the shape both plans write. If P11e lands first and the helper already takes an
argument, leave it alone and skip to the tests.

```ts
/**
 * P11d D4. This page was 183 lines and named neither half of the deliverable. The promise and the thing both
 * existed in the model and no page put them together, so the one moment the company hands something over was the
 * one moment the product did not show.
 */
describe("the deliverable", () => {
  it("leads the page with the promise and the project's state", async () => {
    mockFetch(routes({ deliverable: "A live channel and video one" }));
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(card).toHaveTextContent("A live channel and video one");
    expect(within(card).getByText("Active")).toBeInTheDocument();
    // Above the summary, because the promise is why the project exists and the summary is the detail.
    expect(card.compareDocumentPosition(screen.getByTestId("markdown"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  /** A project that predates P10c hands nothing over, and the card says that rather than drawing an empty box. */
  it("says no deliverable is set, and says nothing is attached", async () => {
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    expect(card).toHaveTextContent("No deliverable set");
    expect(card).toHaveTextContent("Nothing attached yet");
    expect(screen.queryByTestId("project-deliverable-artifact")).toBeNull();
  });

  /** The thing itself, with its opening lines, and the document one click away. */
  it("shows the thing the project handed over and opens it", async () => {
    mockFetch([
      ...routes({ deliverable: "A printable field guide", deliverableArtifactId: ids.artifact }),
      {
        path: `${base}/artifacts/${ids.artifact}`,
        body: artifact({ kind: "document", title: "The field guide", documentId: ids.document, taskIdentifier: "ACME-7", body: null, preview: "Bull kelp is safe to eat raw." }),
      },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const thing = await screen.findByTestId("project-deliverable-artifact");
    expect(within(thing).getByRole("link", { name: "The field guide" })).toHaveAttribute("href", `/c/acme/tasks/ACME-7?tab=documents&document=${ids.document}`);
    expect(thing).toHaveTextContent("Bull kelp is safe to eat raw");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

**P11e edits this file too, so record the count before you change it.** Run this on a clean tree, before Step 1, and
write the total down:

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```

Expected after your three tests are added: the total grows by exactly 3, the 3 new ones fail on the missing test id,
and every test that was passing before still passes. If a previously passing test fails, the `routes` default
argument is wrong.

- [ ] **Step 3: Add the copy**

`apps/web/src/messages/en.json`, inside `projects.page`, after `"backToProjects"`:

```json
      "deliverable": {
        "heading": "Deliverable",
        "promiseEmpty": "No deliverable set",
        "nothingAttached": "Nothing attached yet"
      }
```

`"No deliverable set"` is the exact sentence `goals.objective.noDeliverable` already uses on the objective page. One
sentence for one fact, in both places.

- [ ] **Step 4: Write the card and put it first**

Create `apps/web/src/components/projects/deliverable-card.tsx`:

```tsx
"use client";

import { Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact, Project } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { ProjectStatusBadge } from "@/components/project-status-badge";

/**
 * P11d D4: the project page leads with the promise, the state and the thing.
 *
 * The deliverable already existed twice in the model. `project.deliverable` is the promise, a sentence.
 * `project.deliverableArtifactId` is the thing. No page put them together, and this page was 183 lines and named
 * neither. Where a half is missing the card says it is missing, because an empty box reads as a loading state.
 */
export function DeliverableCard({ project, slug, companyId }: { project: Project; slug: string; companyId: string }) {
  const t = useTranslations("projects.page.deliverable");
  const thing = useArtifact(companyId, project.deliverableArtifactId);

  return (
    <section data-testid="project-deliverable" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <ProjectStatusBadge status={project.status} />
      </div>
      {project.deliverable ? (
        <p className="text-[15px] font-medium leading-[21px] text-foreground">{project.deliverable}</p>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("promiseEmpty")}</p>
      )}
      {project.deliverableArtifactId === null ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("nothingAttached")}</p>
      ) : thing.data ? (
        <Thing artifact={thing.data} slug={slug} />
      ) : null}
    </section>
  );
}

/**
 * The thing that satisfies the promise. A document opens on its task; a file downloads; text and a document both
 * show their opening lines, because a title and a kind look the same on everything a company makes here.
 */
function Thing({ artifact, slug }: { artifact: Artifact; slug: string }) {
  const t = useTranslations("artifacts");
  const text = artifact.kind === "text" ? artifact.body : artifact.preview;
  return (
    <div data-testid="project-deliverable-artifact" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-center gap-2">
        <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {artifact.kind === "document" && artifact.documentId && artifact.taskIdentifier ? (
          <Link
            href={`/c/${slug}/tasks/${artifact.taskIdentifier}?tab=documents&document=${artifact.documentId}`}
            className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"
          >
            {artifact.title}
          </Link>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{artifact.title}</span>
        )}
        <Badge variant="neutral">{t(`kind.${artifact.kind}`)}</Badge>
      </div>
      {text ? <p className="line-clamp-3 whitespace-pre-wrap text-[12px] leading-[17px] text-foreground/80">{text}</p> : null}
      {artifact.asset ? (
        <a href={artifact.asset.url} download className="self-start truncate text-[12px] text-primary underline">
          {artifact.asset.filename ?? t("download")}
        </a>
      ) : null}
    </div>
  );
}
```

The document link, the kind badge, the download line and the preview all copy
`apps/web/src/components/artifacts/artifacts-page.tsx`, so a deliverable looks the same in both places.

In `apps/web/src/components/projects/project-page.tsx`, import the card and make it the first child of the main
column, above the `MarkdownField`:

```tsx
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <DeliverableCard project={project} slug={slug} companyId={companyId} />
          <MarkdownField
```

- [ ] **Step 5: Run it and watch it pass, then commit**

```bash
cd apps/web && npx jest src/components/projects
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
cd apps/web && npx tsc --noEmit
```
Expected: `Test Suites: 2 passed, 2 total` (the project page and the projects list), `token lint: ok`, and no output
from `tsc`.

`/tmp/p11d-t5.txt`:
```
feat(projects): the project page leads with the deliverable

The page was 183 lines and named neither half of the deliverable. The promise
is `project.deliverable`. The thing is `project.deliverableArtifactId`. Both
have been on the wire type since P10c.

A card now carries the promise, the project's state and the thing, above the
summary.

Where a half is missing the card says so. An empty box reads as a page that
has not finished loading.
```
```bash
git add apps/web/src/components/projects/deliverable-card.tsx apps/web/src/components/projects/project-page.tsx apps/web/src/components/projects/project-page.test.tsx apps/web/src/messages/en.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t5.txt
```

---

## Task 6: the Boss writes the promise

`ProjectPatch.deliverable` has been writable since P10c and no page sends it. A project opened by hand has an empty
deliverable, and the card now says so, so give him the way to fill it in.

The edit, the cancel and the save reuse the `task.edit`, `task.cancel`, `task.save` and `task.saving` keys, which
`MarkdownField` already reads. One word for one thing.

**Files:**
- Modify: `apps/web/src/components/projects/deliverable-card.tsx`
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Write the failing test**

```ts
  /** The field has been writable since P10c and no page sent it, so five projects on the walk had an empty promise. */
  it("writes the promise from the card", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(),
      { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ deliverable: "A live channel and video one" }) },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    await user.type(screen.getByRole("textbox", { name: "Deliverable" }), "A live channel and video one");
    await user.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deliverable saved"));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ deliverable: "A live channel and video one" });
  });

  /** Six hundred characters is a deliverable; the shared schema refuses 601, so the control refuses it too. */
  it("stops the promise at the length the API accepts", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    const card = await screen.findByTestId("project-deliverable");
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox", { name: "Deliverable" })).toHaveAttribute("maxLength", "600");
  });
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: the total grows by exactly 2 over what Task 5 left, both new tests fail, and every other test still
passes. P11e edits this file too, so the number is never fixed here.

- [ ] **Step 3: Add the toast copy**

`apps/web/src/messages/en.json`, inside `projects.page.deliverable`:
```json
        "saved": "Deliverable saved",
```

- [ ] **Step 4: Add the edit to the card**

Give `DeliverableCard` two more props and an editing state. The page owns the mutation, as it already does for the
summary, so the card stays free of fetch wiring.

```tsx
import { useState } from "react";
import { Pencil } from "lucide-react";
import { Badge, Button, Label, Textarea } from "@hindsight-os/ui";
```

```tsx
export function DeliverableCard({
  project,
  slug,
  companyId,
  isPending,
  onSave,
}: {
  project: Project;
  slug: string;
  companyId: string;
  isPending: boolean;
  /** Call `done` when the save succeeded, to leave edit mode. */
  onSave: (next: string, done: () => void) => void;
}) {
  const t = useTranslations("projects.page.deliverable");
  const tt = useTranslations("task");
  const thing = useArtifact(companyId, project.deliverableArtifactId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(project.deliverable);
```

The header row gains the Edit button:

```tsx
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <div className="flex items-center gap-2">
          <ProjectStatusBadge status={project.status} />
          {!editing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(project.deliverable);
                setEditing(true);
              }}
            >
              <Pencil />
              {tt("edit")}
            </Button>
          ) : null}
        </div>
      </div>
```

The promise becomes a form while editing. `maxLength` is 600 because `Deliverable` in
`packages/shared/src/api/projects.ts` is `z.string().max(600)`, and a control that accepts what the API refuses
teaches the Boss the wrong limit.

```tsx
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSave(draft.trim(), () => setEditing(false));
          }}
          className="flex flex-col gap-3"
        >
          <Label htmlFor="project-deliverable-field" className="sr-only">
            {t("heading")}
          </Label>
          <Textarea id="project-deliverable-field" aria-label={t("heading")} value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={600} autoFocus />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {tt("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={isPending || draft === project.deliverable}>
              {isPending ? tt("saving") : tt("save")}
            </Button>
          </div>
        </form>
      ) : project.deliverable ? (
```

In `project-page.tsx`:

```tsx
          <DeliverableCard
            project={project}
            slug={slug}
            companyId={companyId}
            isPending={patch.isPending}
            onSave={(next, done) =>
              patch.mutate(
                { deliverable: next },
                {
                  onSuccess: () => {
                    toast.success(t("deliverable.saved"));
                    done();
                  },
                },
              )
            }
          />
```

- [ ] **Step 5: Run it and watch it pass, then commit**

```bash
cd apps/web && npx jest src/components/projects
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
cd apps/web && npx tsc --noEmit
```
Expected: `Test Suites: 2 passed, 2 total`, every test in both suites passing, `token lint: ok`, and no `tsc`
output. The suite count is fixed because neither plan adds a test file. The test total is whatever Step 2 recorded
plus 2.

`/tmp/p11d-t6.txt`:
```
feat(projects): the Boss writes the deliverable on the project page

`ProjectPatch.deliverable` has been writable since P10c and no page sent it.
So the Boss made five projects by hand with an empty promise. The card now
edits it. The control stops at 600 characters, which the shared schema
accepts.
```
```bash
git add apps/web/src/components/projects/deliverable-card.tsx apps/web/src/components/projects/project-page.tsx apps/web/src/components/projects/project-page.test.tsx apps/web/src/messages/en.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t6.txt
```

---

## Task 7: the Boss attaches the thing

`deliverableArtifactId` is writable through `ProjectPatch` and nothing in the product ever sets it. The agent door
cannot set it either, until Task 8. This control is the Boss's half: he attaches, replaces and clears. Task 8 gives
the agent a narrower power, and the two halves are deliberately different. See Task 8 for why.

The server validates the id. `apps/server/src/services/projects.ts:142` throws `Artifact not found in this company`
with `field: "deliverableArtifactId"`, so a stale option returns a 404 and `useErrorToast` shows it.

**Files:**
- Modify: `apps/web/src/components/projects/deliverable-card.tsx`
- Modify: `apps/web/src/components/projects/project-page.tsx`
- Modify: `apps/web/src/messages/en.json`
- Test: `apps/web/src/components/projects/project-page.test.tsx`

- [ ] **Step 1: Write the failing test**

Add `${base}/artifacts` to the `routes` helper, because the picker reads the gallery on every project page:

```ts
  { path: `${base}/artifacts`, body: { items: [artifact()], groups: [], total: 1 } },
```

```ts
  /**
   * The id has been writable since P10c and nothing ever set it. This control is the Boss's: he may attach any
   * deliverable, replace one, and clear it. An agent may only attach, and only once (Task 8).
   */
  it("attaches a deliverable from what the company produced, and clears it again", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(),
      { method: "PATCH", path: `${base}/projects/${ids.project}`, body: project({ deliverableArtifactId: ids.artifact }) },
    ]);
    renderWithProviders(<ProjectPage projectId={ids.project} />, { company: company() });
    await screen.findByTestId("project-deliverable");
    await user.click(screen.getByRole("combobox", { name: "The thing it hands over" }));
    await user.click(await screen.findByRole("option", { name: "The summary" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Project updated"));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ deliverableArtifactId: ids.artifact });
  });
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: the total grows by exactly 1 over what Task 6 left, the new test fails, and every other test still
passes.

- [ ] **Step 3: Add the copy**

`apps/web/src/messages/en.json`, inside `projects.page.deliverable`:
```json
        "attach": "The thing it hands over",
```

- [ ] **Step 4: Add the picker**

The card gains one more prop and one more hook. The `NONE` sentinel copies the pattern the goal Select on the same
page already uses, because an empty string is not a legal `SelectItem` value.

```tsx
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useArtifact, useArtifacts } from "@/lib/api/artifacts";

const NONE = "none";
```

Add `onAttach: (artifactId: string | null) => void` to the props, and:

```tsx
  const gallery = useArtifacts(companyId, { kinds: [], search: "" });
```

Below the `Thing` block and the "nothing attached" line, render the control:

```tsx
      {/*
        The trigger reads blank until the gallery arrives, because the value is an id and the label lives on the
        option. The `Thing` block above already names what is attached, so nothing is hidden while it loads. The
        goal Select on this same page works the same way.
      */}
      <Select value={project.deliverableArtifactId ?? NONE} onValueChange={(value) => onAttach(value === NONE ? null : value)} disabled={isPending}>
        <SelectTrigger aria-label={t("attach")}>
          <SelectValue placeholder={t("nothingAttached")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("nothingAttached")}</SelectItem>
          {(gallery.data?.items ?? []).map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
```

In `project-page.tsx`, pass the handler. `update` and `t("updated")` already exist in that component:

```tsx
            onAttach={(artifactId) => update({ deliverableArtifactId: artifactId })}
```

- [ ] **Step 5: Run it and watch it pass, then commit**

```bash
cd apps/web && npx jest src/components/projects
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
cd apps/web && npx tsc --noEmit
```
Expected: `Test Suites: 2 passed, 2 total`, every test in both suites passing, `token lint: ok`, and no `tsc`
output. Across Tasks 5 to 7 the project page suite gained exactly 6 tests.

`/tmp/p11d-t7.txt`:
```
feat(projects): attach the thing the project hands over

`deliverableArtifactId` has been on the wire type and in the database since
P10c. Nothing ever set it. The agent door creates a project and never patches
one. So only the Boss can connect the promise to the thing.

The card offers what the company produced. It clears the link again too.
```
```bash
git add apps/web/src/components/projects/deliverable-card.tsx apps/web/src/components/projects/project-page.tsx apps/web/src/components/projects/project-page.test.tsx apps/web/src/messages/en.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t7.txt
```

---

## Task 8: an agent attaches the thing it handed over

The front door leads with the thing, and nothing can put the thing there. `AgentProjectCreate` has no
`deliverableArtifactId`, and `/api/v1/agents/me/projects` has only a POST, so no agent route patches a project at
all. One new route closes that.

**Scope: Tasks 8, 9 and 10 go beyond D4, deliberately.** D4 asks for the rename, the move and the card. The
coordinator added these three tasks on 2026-10-27 after the review found the gap. The reason is that the front door
leads with the thing and nothing could put the thing there, so every project would show a promise and an empty space.
A later reader should treat this as a decided addition and not as scope that crept in.

**Why this is safe for an agent when spending is not.** Read `apps/server/src/auth/agent-surface.ts` first. The
surface is a default deny: everything under `/api/v1` that the allowlist does not name is the operator's, and the
allowlist is derived from the MCP catalog. The money routes are absent for one reason, and the catalog shows it.
`raise_agent_budget` is in the catalog and it reaches
`POST /api/v1/agents/me/supervision/agents/{id}/budget`, which moves an allowance **inside a bound the operator
already set**: its own description says the company budget is the bound. The operator's own
`PUT /api/v1/companies/{id}/budgets` sets that bound, and it is off the surface. So the rule the money routes reflect
is this: an agent may act inside a limit the operator set, and it may never move the limit.

Attaching a deliverable moves no limit. It records which of the company's own artifacts satisfies a promise. It
takes nothing, spends nothing, creates nothing, names only ids the company already holds, and the Boss reverses it in
one click on the page Task 7 built. That is why it belongs on the agent surface and a budget bound does not.

**Ownership: two checks, both needed.** The agent must lead the project, and the artifact must be the company's.

- **The lead.** `project.lead` is an `Actor`, and `createDerivingKey` already makes the opening agent the lead unless
  it names another. So "a project it owns" is "a project it leads", and the check reads `row.leadKind === "agent" && row.leadId === by.agentId`.
  A teammate that made the thing reports it to the lead, and the lead attaches it. One rule, and the org already has
  the role it names.
- **The company.** `requireDeliverableArtifact(tx, companyId, artifactId)` at `apps/server/src/services/projects.ts:140`
  already answers this, and `companyId` comes from the agent key and never from the body. Reuse it. Do not write a
  second check.
- **The boundary, as well.** `trust.assertInsideBoundary(p, { projectId })` in the route. An agent under review has a
  boundary, which is the list of projects and tasks the operator allows it. It must not reach a project outside that
  list, even one it leads. This is not a substitute for the lead check: `trust.ts:104` returns early for an agent with
  no boundary, which is most of them.

Also: `repo.findProject` is company-scoped, so another company's project id is simply not found. That is spec section
5 and it needs no new code.

**Replacement: the first attach wins.** A second attach of a *different* artifact is refused with 409. A second
attach of the *same* artifact succeeds and changes nothing. An agent may never detach.

Why each half:

- The project page now leads with the thing. If an agent could swap it on a later run, the Boss would open the page
  and find something else, with nothing to say why. That is the fault D4 exists to remove.
- The refusal names the artifact already attached, so the agent can report the clash on its task instead of guessing.
- Re-attaching the same id must succeed, because a run can retry and a retry must not fail. So the route is
  idempotent on the id and only refuses a change.
- Detaching would empty the front door with no record. The Boss clears it on the page, where he can see what he is
  clearing.

**Claim: none, which matches the precedent.** `hand_over` declares `claims: []`, and so does `report_key_result`,
whose rule is "you may report a key result you own". Claims gate kinds of power: delegating work, spending,
governance, objectives. Naming which thing of your own satisfies your own project's promise is not a new kind of
power, and the ownership rule above is what limits it.

**Files:**
- Modify: `packages/shared/src/api/errors.ts:3`. `ApiErrorCode` gains `not_project_lead`. Read Step 3 first. Without
  the enum value the response body fails its own contract.
- Modify: `apps/server/src/services/sentences.ts`
- Modify: `apps/server/src/services/projects.ts`
- Modify: `apps/server/src/routes/agent-projects.ts`
- Modify: `apps/server/src/routes/openapi.test.ts:12`
- Test: `apps/server/src/routes/agent-projects.test.ts`
- **Not** `apps/server/src/app.ts`. Line 768 already reads `agentProjectRoutes({ principal, trust, projects })` and
  hands over the whole service, so widening the route's `Pick` is the only wiring change.

- [ ] **Step 1: Check no run is live, then write the failing tests**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
```
Record the number and go on. Do not wait for `0`: this instance never reaches it. Write every source file this task needs in one pass, so the watcher restarts once. The runtime retries what it orphans.

Read `apps/server/src/routes/agent-projects.test.ts` first. It has its own idioms and the block below uses them:
`aChiefCompany`, `asAgent`, `opened(token, bounded({...}))`, `hireAgent` and `UNKNOWN_ID` are already imported or
defined there. It has no `companyId` global and no `base()` helper, so nothing below uses either. Add `boundAgent`
and `startRun` to the existing `../test/fixtures` import, because `hand_over` is the one call here that needs a run
binding. Append:

```ts
/**
 * P11d D4: the front door leads with the thing, so somebody has to be able to put the thing there. No agent route
 * patched a project at all, so the only pairing of the promise and the thing was the Boss doing it by hand.
 */
describe("attaching the deliverable", () => {
  /** One artifact of the company, through the operator door, so each test below is about the attach and not the making. */
  const anArtifact = async (companyId: string, title: string): Promise<{ id: string }> =>
    (await (await ctx.request("POST", `/api/v1/companies/${companyId}/artifacts`, { kind: "text", title, assetId: null, documentId: null, body: "It is live.", taskId: null })).json()) as { id: string };

  const attach = (token: string, projectId: string, artifactId: string) =>
    ctx.request("POST", `/api/v1/agents/me/projects/${projectId}/deliverable`, { artifactId }, asAgent(token));

  it("attaches what the agent handed over to the project it leads", async () => {
    const { company, chief, token } = await aChiefCompany(ctx);
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    // The real path: the thing arrives through `hand_over`, which is the one call here that needs a run binding.
    const run = await startRun(ctx, company.id, chief.id, null);
    const handed = (await (await ctx.request("POST", "/api/v1/agents/me/artifacts", { title: "The channel", body: "It is live." }, boundAgent(token, run.id))).json()) as { id: string };

    const out = await attach(token, project.id, handed.id);
    expect(out.status, await out.clone().text()).toBe(200);
    expect(await out.json()).toMatchObject({ id: project.id, deliverableArtifactId: handed.id });
  });

  /** A run can retry, so the same id twice is the same answer twice. */
  it("takes the same artifact twice and changes nothing", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const thing = await anArtifact(company.id, "The channel");
    expect((await attach(token, project.id, thing.id)).status).toBe(200);

    const again = await attach(token, project.id, thing.id);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ deliverableArtifactId: thing.id });
  });

  /**
   * The project page leads with the thing. A swap on a later run would show the Boss something he did not choose,
   * and nothing on the page would say why. So the first attach wins and the refusal names what is already there.
   */
  it("refuses a second, different artifact and names the one already attached", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const first = await anArtifact(company.id, "The channel");
    const second = await anArtifact(company.id, "A draft");
    expect((await attach(token, project.id, first.id)).status).toBe(200);

    const out = await attach(token, project.id, second.id);
    expect(out.status).toBe(409);
    expect(await out.json()).toMatchObject({ error: { details: { deliverableArtifactId: first.id } } });
    // The project still hands over what it handed over.
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/projects/${project.id}`)).json()) as Project;
    expect(after.deliverableArtifactId).toBe(first.id);
  });

  /** Ownership is the lead. A teammate reports the thing to the lead, and the lead attaches it. */
  it("refuses an agent that does not lead the project", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const thing = await anArtifact(company.id, "The channel");
    const other = await hireAgent(ctx, company.id, { role: "engineer", name: "Other" });

    const out = await attach(other.apiKey.token, project.id, thing.id);
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ error: { code: "not_project_lead" } });
  });

  /** Another company's artifact is not an artifact, and a 404 is not a hint that the id exists. */
  it("refuses an artifact that is not this company's", async () => {
    const { token } = await aChiefCompany(ctx);
    const elsewhere = await aChiefCompany(ctx, { name: "Other Co", slug: "other-co" });
    const project = await opened(token, bounded({ name: "Launch the channel" }));
    const theirs = await anArtifact(elsewhere.company.id, "Theirs");
    expect((await attach(token, project.id, theirs.id)).status).toBe(404);
  });

  /** And another company's project is simply not found, which `findProject` already answers (spec section 5). */
  it("refuses a project that is not this company's, and an id that is nobody's", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const elsewhere = await aChiefCompany(ctx, { name: "Other Co", slug: "other-co" });
    const theirProject = await opened(elsewhere.token, bounded({ name: "Their work" }));
    const mine = await anArtifact(company.id, "Mine");
    expect((await attach(token, theirProject.id, mine.id)).status).toBe(404);
    expect((await attach(token, UNKNOWN_ID, mine.id)).status).toBe(404);
  });
});
```

`Project` is already imported as a type at the top of that file. Each `it` makes its own company, which is how the
suite already works: `beforeEach(() => ctx.reset())` clears the database between tests.

Add the new path to the sorted list in `apps/server/src/routes/openapi.test.ts`, after
`"/api/v1/agents/me/projects"`:

```ts
      "/api/v1/agents/me/projects/{id}/deliverable",
```

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/routes/agent-projects.test.ts src/routes/openapi.test.ts --maxWorkers=2
```
Expected: `Test Files 2 failed (2)`. The six new tests answer 404 because the route does not exist, and the OpenAPI
list is one path short. Two files is the number; fewer means a path is wrong and nothing ran.

- [ ] **Step 3: Add the error code, then the refusal sentence**

**The code comes first, and skipping it is a silent fault.** `ApiErrorCode` at `packages/shared/src/api/errors.ts:3`
is a closed `z.enum`, and its own comment says every code a 403 can carry has to be in it. `ForbiddenError` casts
`details.code as ApiErrorCode` (`apps/server/src/errors.ts:32`), so a throw with an unlisted code compiles, answers
403, and passes a test that reads `error.code`. What breaks is the contract: the documented 403 schema is wrong, and
`ApiError.safeParse` at `apps/web/src/lib/api/client.ts:88` refuses the body, so the web app turns the refusal into
`unexpected_response` and loses the sentence.

`packages/shared/src/api/errors.ts`, beside `outside_boundary`, which is there for the same reason:
```ts
  /** P11d D4: 403 from the agent deliverable door. Only the project's lead attaches; a teammate reports its work. */
  "not_project_lead",
```

Then `apps/server/src/services/sentences.ts`, inside `sentences`:

```ts
  /** The reader is an agent, so the sentence gives it the rule. The lead attaches; a teammate reports. */
  notProjectLead: () => "Only the agent that leads this project can attach its deliverable.",
```

- [ ] **Step 4: Add the service rule**

`apps/server/src/services/projects.ts`. Add `ForbiddenError` to the `../errors` import and `sentences` to the
imports, then add the method beside `patch`:

```ts
    /**
     * P11d D4: the agent that leads a project says which artifact satisfies its promise.
     *
     * The first attach wins. A second attach of the same id answers the same way, because a run can retry and a
     * retry must not fail. A second attach of a different id is refused, and the refusal carries the id already
     * there, so the agent reports the clash on its task. The project page leads with the thing, so a swap on a
     * later run would show the Boss something he did not choose. Only the operator replaces or clears it.
     *
     * Two checks, and both are needed. The lead is who owns the project: `createDerivingKey` makes the opening
     * agent the lead unless it names another. The company scope is `requireDeliverableArtifact`, which already
     * answers a stranger's id with the field name. `findProject` is company-scoped, so another company's project
     * is simply not found.
     */
    async attachDeliverable(companyId: string, id: string, artifactId: string, by: { agentId: string }): Promise<Project> {
      await requireCompany(companyId);
      const row = await db.transaction(async (tx) => {
        const current = await repo.findProject(tx, companyId, id);
        if (!current) throw new NotFoundError("Project not found", { companyId, projectId: id });
        if (current.leadKind !== "agent" || current.leadId !== by.agentId) {
          throw new ForbiddenError(sentences.notProjectLead(), { code: "not_project_lead", projectId: id });
        }
        if (current.deliverableArtifactId === artifactId) return current;
        if (current.deliverableArtifactId !== null) {
          throw new ConflictError("This project already hands over a deliverable. Ask the operator to change it.", {
            field: "artifactId",
            projectId: id,
            deliverableArtifactId: current.deliverableArtifactId,
          });
        }
        await requireDeliverableArtifact(tx, companyId, artifactId);
        const updated = await repo.updateProject(tx, companyId, id, { deliverableArtifactId: artifactId });
        if (!updated) throw new NotFoundError("Project not found", { companyId, projectId: id });
        return updated;
      });
      return repo.toProject(row);
    },
```

The same-id check runs before the conflict check, so an idempotent retry never reads as a clash. The artifact check
runs after both, so a refused call never tells a caller whether a stranger's id exists.

- [ ] **Step 5: Add the route**

`apps/server/src/routes/agent-projects.ts`. The body is declared **locally with no `.meta({ id })`**, as
`HandOverBody` is in `agent-me.ts`, so it does not become an OpenAPI component.

Line 1 of that file imports only `createRoute` and `OpenAPIHono`, so widen it:
```ts
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
```
`z` comes from `@hono/zod-openapi` and not from `zod`, because `agent-me.ts` takes it from there and a second Zod
instance in one route file is the kind of thing that compiles and then fails at runtime.

```ts
/** Local and unnamed on purpose: a schema with a `.meta` id becomes a component, and `openapi.test.ts` pins that list. */
const AttachDeliverableBody = z.object({ artifactId: Id });

/**
 * P11d D4: the agent that leads a project names the artifact that satisfies its promise.
 *
 * No claim, which matches `hand_over` and `report_key_result`: claims gate kinds of power, and saying which of your
 * own company's things finishes your own project is not one. The lead rule in the service is the limit. The
 * boundary is asked as well, so an agent under review cannot reach a project the operator did not list for it.
 */
const attachDeliverableRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/projects/{id}/deliverable",
  tags,
  summary: "attach_deliverable: name the artifact that satisfies this project's deliverable",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: AttachDeliverableBody } } } },
  responses: {
    200: { description: "The project, with the deliverable attached", content: { "application/json": { schema: Project } } },
    401: errorResponse("No agent key"),
    403: errorResponse("The agent does not lead this project, or the project is outside its boundary"),
    404: errorResponse("The project or the artifact is not this company's"),
    409: errorResponse("The project already hands over a different deliverable"),
  },
});
```

Widen the deps and register the handler:

```ts
  projects: Pick<ProjectService, "createDerivingKey" | "attachDeliverable">;
```

```ts
  app.openapi(attachDeliverableRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { id } = c.req.valid("param");
    // The boundary as well as the lead. `assertInsideBoundary` returns early for an agent with no boundary, so it
    // answers whether the operator listed this project. The service answers whether the agent owns it.
    await deps.trust.assertInsideBoundary(p, { projectId: id });
    return c.json(await deps.projects.attachDeliverable(p.companyId, id, c.req.valid("json").artifactId, { agentId: p.agentId }), 200);
  });
```

`Id` comes from `@hindsight-os/shared` and `IdParam` from `./params`; add both imports. `requireRun` is not used,
because attaching needs no run: an agent may attach on a later run than the one that made the thing.

`apps/server/src/app.ts` needs no edit. Line 768 is
`app.route("/", agentProjectRoutes({ principal, trust, projects }))`, which hands over the whole service already.
Widening the `Pick` in the deps interface is the whole of the wiring.

- [ ] **Step 6: Run them and watch them pass**

```bash
cd apps/server && npx vitest run src/routes/agent-projects.test.ts src/routes/openapi.test.ts src/services/projects.test.ts --maxWorkers=2
cd packages/shared && npx vitest run --maxWorkers=2
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
cd apps/web && npx tsc --noEmit
```
Expected: `Test Files 3 passed (3)` from the server command, every `packages/shared` test passing, and no output from
either `tsc`. Three files is the number. `apps/web` is typechecked because this task widened a shared enum, and a web
file that switches on `ApiErrorCode` would have to handle the new member.

- [ ] **Step 7: Commit**

`/tmp/p11d-t8.txt`:
```
feat(projects): an agent attaches the deliverable of a project it leads

The front door leads with the thing. Nothing could put the thing there: no
agent route patched a project at all. So the promise and the artifact met
only when the Boss paired them by hand.

The lead attaches. A teammate reports its work to the lead. The artifact has
to be the company's own, which the existing check already answers.

The first attach wins. The same id again answers the same way, because a run
can retry. A different id is refused. The refusal carries the id already
attached, so the agent reports the clash on its task.

The project page leads with the thing. A swap on a later run would show the
Boss something he did not choose. So only the operator replaces or clears
it.
```
```bash
git add packages/shared/src/api/errors.ts apps/server/src/services/sentences.ts apps/server/src/services/projects.ts apps/server/src/routes/agent-projects.ts apps/server/src/routes/agent-projects.test.ts apps/server/src/routes/openapi.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t8.txt
```

---

## Task 9: the tool a model can see

**Beyond D4, with Tasks 8 and 10. See the scope note at the head of Task 8.**

The route is on the agent surface, and a model reaches a route only through the catalog. `packages/agent-mcp/src/catalog.ts`
is the whole of what an agent can ask for.

`hand_over` already exists with the title "Hand over a deliverable". The new tool is separate and does not extend it.
If `hand_over` attached as well, a refused attach would leave the artifact created and the call half done, and the
model would have no way to tell which half failed.

**Files:**
- Modify: `packages/agent-mcp/src/catalog.ts`
- Modify: `packages/agent-mcp/src/catalog.test.ts`

- [ ] **Step 1: Write the failing test**

In `packages/agent-mcp/src/catalog.test.ts`, add `"attach_deliverable"` to the name list at line 6, immediately
before `"api_request"`, and add:

```ts
  /**
   * The route exists and a model reaches a route only through this catalog. The description carries the two rules a
   * model cannot infer: the lead attaches, and the first attach wins.
   */
  it("attach_deliverable needs no claim, writes, and says the lead attaches once", async () => {
    const tool = CATALOG.find((t) => t.name === "attach_deliverable");
    expect(tool?.claims).toEqual([]);
    expect(tool?.sideEffect).toBe("write");
    expect(Object.keys(tool!.input).sort()).toEqual(["artifactId", "projectId"]);
    expect(tool?.description).toContain("you lead");
    const calls: unknown[] = [];
    await tool!.call({ projectId: "p1", artifactId: "a1" }, (method, path, body) => {
      calls.push({ method, path, body });
      return Promise.resolve({});
    }, { taskId: null } as never);
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/agents/me/projects/p1/deliverable", body: { artifactId: "a1" } }]);
  });
```

Read the existing `create_project` test at lines 82 to 114 and match how it calls a tool and captures the request.
The `api` and `env` arguments it passes are the shape to copy.

- [ ] **Step 2: Run it and watch it fail**

```bash
cd packages/agent-mcp && npx vitest run src/catalog.test.ts --maxWorkers=2
```
Expected: `Test Files 1 failed (1)`, with the name-list assertion and the new test both failing.

- [ ] **Step 3: Add the tool, before `api_request`**

`packages/agent-mcp/src/catalog.ts`, between `create_project` and `api_request`:

```ts
  // P11d D4: the gallery is the Boss's front door and the project page leads with the thing. Both read one field,
  // `deliverableArtifactId`, and nothing could ever set it: no agent route patched a project at all.
  define({ name: "attach_deliverable", title: "Attach the deliverable", description: "Say which thing the company made satisfies a project's deliverable. Hand the thing over first with `hand_over`, then give that artifact's id here with the project's id. You may do this for a project you lead; a teammate reports its work to the lead and the lead attaches it. A project is finished when its deliverable exists, so do this as you finish, not later. The first attach wins: if the project already hands over something else, this is refused and says what is there, and you say so on your task instead of swapping it. Only the operator changes a deliverable that is already attached.", input: { projectId: Id, artifactId: Id }, claims: [], sideEffect: "write", call: (a, api) => api("POST", `/api/v1/agents/me/projects/${a.projectId}/deliverable`, { artifactId: a.artifactId }) }),
```

- [ ] **Step 4: Run it and watch it pass**

```bash
cd packages/agent-mcp && npx vitest run --maxWorkers=2
cd "$(git rev-parse --show-toplevel)" && npx tsc -p packages/agent-mcp/tsconfig.json --noEmit
```
Expected: all tests pass, and no output from `tsc`. If `packages/agent-mcp` has no `tsconfig.json`, run
`pnpm --filter @hindsight-os/agent-mcp typecheck` instead and read its output.

- [ ] **Step 5: Commit**

`/tmp/p11d-t9.txt`:
```
feat(agent-mcp): attach_deliverable

A model reaches a route only through this catalog. So the route from the last
commit was unreachable.

The tool stays separate from `hand_over` on purpose. One call that created and
then attached could leave the artifact made and the attach refused. Nothing
would say which half failed.

The description carries two rules a model cannot read off the schema. The lead
attaches. The first attach wins.
```
```bash
git add packages/agent-mcp/src/catalog.ts packages/agent-mcp/src/catalog.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t9.txt
```

---

## Task 10: the instruction that makes it get called

**Beyond D4, with Tasks 8 and 9. See the scope note at the head of Task 8.**

**This task is why the feature works end to end, and the answer to the question is no.** Nothing today tells any
agent that attaching is part of finishing a project. I read both instruction assets and the run prompt:

- `apps/server/src/runtime/prompt.ts:254` is the one place `hand_over` is taught, to every agent on every run. It
  says to hand over the guide, the report, the video, the deck, and that working notes are not that. It stops there.
- `apps/server/src/onboarding/assets/chief-charter.md:75` lists `create_project` as "Work that moves one number. Give
  a deliverable and a start date." The project section at lines 115 to 121 covers dates only.
- `create_project`'s own tool description already says "A project is finished when its deliverable exists". So half
  the idea is in the product and the other half has no words anywhere.

Without this task the route and the tool both exist and no agent ever asks for either. The gallery already proved
this once: it filled itself from every document until handing over had to be taught, and
`prompt.test.ts:120-128` records that.

**Files:**
- Modify: `apps/server/src/runtime/prompt.ts`
- Modify: `apps/server/src/onboarding/assets/chief-charter.md`
- Test: `apps/server/src/runtime/prompt.test.ts`, `apps/server/src/onboarding/assets.test.ts`

- [ ] **Step 1: Check no run is live, then write the failing tests**

```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
```
Record the number and go on. Do not wait for `0`: this instance never reaches it. Write every source file this task needs in one pass, so the watcher restarts once. The runtime retries what it orphans. Both files are inside the server's watch, so both restart it.

In `apps/server/src/runtime/prompt.test.ts`, beside the `hand_over` test:

```ts
  /**
   * The route and the tool are useless while no instruction names them. The gallery proved this once: it filled
   * itself from every document until handing over had to be taught, which is the test above.
   */
  it("tells an agent to attach what it handed over to the project it leads", () => {
    const { prompt } = buildRunPrompt(base);
    expect(prompt).toContain("`attach_deliverable`");
    expect(prompt).toContain("a project you lead");
  });
```

In `apps/server/src/onboarding/assets.test.ts`, add `"attach_deliverable"` to the tool list in the charter test.

- [ ] **Step 2: Run them and watch them fail**

```bash
cd apps/server && npx vitest run src/runtime/prompt.test.ts src/onboarding/assets.test.ts --maxWorkers=2
```
Expected: `Test Files 2 failed (2)`.

- [ ] **Step 3: Teach it in the run prompt**

`apps/server/src/runtime/prompt.ts`, immediately after the `hand_over` line at 254:

```ts
      // A deliverable the Boss can read is two things: the sentence the project promised and the thing that
      // satisfies it. Handing over put the thing in the gallery and left the project pointing at nothing, so the
      // page that leads with the deliverable led with half of it.
      "- `attach_deliverable` right after `hand_over`, for a project you lead: it points the project at the thing you just handed over, and the Boss reads the two together. Attach once. If the project already hands over something else, say so on your task; the operator changes it.",
```

- [ ] **Step 4: Teach it in the Chief's charter**

`apps/server/src/onboarding/assets/chief-charter.md`, a row in the desk table after `create_project`:

```markdown
| `attach_deliverable` | The project's deliverable exists. Point the project at it, once. |
```

And one rule in the list under that table, beside the project rules:

```markdown
- A project is finished when its deliverable exists. Hand the thing over, then attach it to the project. The Boss
  reads the promise and the thing on one page, so a project that promises something and points at nothing reads as
  unfinished work.
```

No em dash, and the charter test already asserts there is none in the file.

- [ ] **Step 5: Run them and watch them pass**

```bash
cd apps/server && npx vitest run src/runtime/prompt.test.ts src/onboarding/assets.test.ts --maxWorkers=2
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
```
Expected: `Test Files 2 passed (2)`, and no `tsc` output.

- [ ] **Step 6: Commit**

`/tmp/p11d-t10.txt`:
```
feat(prompt): teach an agent to attach what it hands over

No instruction named the route or the tool, so neither was reachable in
practice. Nothing told any agent that attaching finishes a project.
`create_project` already says a project is finished when its deliverable
exists.

The run prompt teaches it to every agent. It goes after the line that teaches
handing over. The Chief's charter carries it as a desk row and one rule. The
gallery needed the same teaching once, and that test is beside this one.
```
```bash
git add apps/server/src/runtime/prompt.ts apps/server/src/runtime/prompt.test.ts apps/server/src/onboarding/assets/chief-charter.md apps/server/src/onboarding/assets.test.ts
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t10.txt
```

---

## Task 11: check the whole thing, then watch it

The tests prove each piece. This proves the product.

- [ ] **Step 1: Run every suite this plan can affect**

```bash
cd apps/web && npx jest
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
cd apps/web && npx tsc --noEmit
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
cd packages/shared && npx vitest run --maxWorkers=2
cd ../agent-mcp && npx vitest run --maxWorkers=2
cd ../../apps/server && npx vitest run src/routes/artifacts.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts src/routes/openapi.test.ts src/runtime/prompt.test.ts src/onboarding/assets.test.ts --maxWorkers=2
```
Read each exit code yourself and read each count. The whole web suite must report 0 failures. The server command must
report `Test Files 6 passed (6)`; six is the number, and fewer means a path matched nothing. Do not run the whole
`apps/server` suite.

- [ ] **Step 2: Check the word is gone from the interface and still there in the code**

```bash
grep -rn -i "artifact" apps/web/src/messages/en.json
grep -rln "artifact" apps/web/src/lib/api apps/web/src/components/artifacts apps/web/src/components/nav-items.ts
```
Expected: **two lines** from the first command, both of them keys (`nav.artifacts` and the `artifacts` block). The
second command must still list the hook, the gallery components and the nav file, which proves the rename did not
reach the code.

- [ ] **Step 3: Read the sidebar and the gallery in the browser**

At `http://localhost:3200`, open a company.

Expected: WORK reads Deliverables, Objectives, Tasks, Projects, Routines, in that order. The first entry opens
`/c/<slug>/artifacts`. The page heading reads Deliverables and the browser tab says Deliverables. The search box
announces "Search deliverables". Group by task, and a stack of one says "1 deliverable".

- [ ] **Step 4: Read a real project page**

Open a project that has an empty deliverable.

Expected: the card leads the page. It says "No deliverable set" and "Nothing attached yet". Write a promise, save it,
and read the toast. Attach something the company produced and read its opening lines on the card. Follow the link and
land on the document. Clear the link and watch the card say "Nothing attached yet" again.

- [ ] **Step 5: Watch an agent attach one**

This is the step that proves Tasks 8 to 10 together. Give a company work that ends in one thing: a short guide, a
report, a list. Let the Chief open a project for it and let the team finish it.

```bash
C=$(psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select id from hindsight_os.companies order by created_at desc limit 1")
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "
select p.key, p.name, left(p.deliverable, 60) as promise, a.title as thing
from hindsight_os.projects p
left join hindsight_os.artifacts a on a.id = p.deliverable_artifact_id
where p.company_id = '$C';"
```
Expected: at least one project with a promise and a thing, both set by agents and neither by you. A project with a
promise and a null thing means the instruction in Task 10 is not reaching the model, so read the run prompt of a real
run before you change anything else.

Then read what the agents were refused. `agent_action_audit` is the table the audit hub reads
(`apps/server/src/services/audit.ts:44`), and a refusal is any `result` other than `allowed`:
```bash
psql "postgresql://hos:hos@localhost:5440/hindsight_os" -c "
select action, status, result, count(*)
from hindsight_os.agent_action_audit
where company_id = '$C' and result <> 'allowed'
group by 1,2,3 order by 4 desc;"
```
Name any refusal on this route and say which rule refused it: the lead, the company, or the conflict. A conflict here
is the honest answer and not a fault. The Audit page shows the same rows if you would rather read them there.

- [ ] **Step 6: Record what you saw**

Append what you read to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Name the company and the project.
Say what you did not verify.

---

## What to revisit once two shapes and schedule kinds exist

The spec orders P11d after P11b and says it lands well once projects carry schedule kinds. Neither is built. This plan
stands against the code as it is on 2026-10-27, and these four points are the seams. Nothing here blocks the plan.

1. **The state is the status badge, and that is all a project carries today.** D4 asks the page to lead with the
   state. `project.status` is the only state in the web app. `project.pauseReason` is on the wire type, it holds
   `manual`, `budget` or `supervisor`, and the web app has no copy for any of the three.

   **The schedule kind goes on this card, beside the status.** The coordinator decided this on 2026-10-27 and it
   binds both plans. When a project is due is part of its state, and D4 says the card leads with the state. So the
   card's header row carries the schedule beside the status badge: `asap` as the stated intent, `by_date` with the
   day, `recurring` with the interval. P11e's own plan puts that row in the context pane, and that placement is
   superseded. Whichever plan lands second moves it to the card.

2. **A tactical project is where this card matters most.** D1 splits `initiative` from `project`. An initiative is
   measured and OKR-backed, so its page leads with numbers. A tactical project has one deliverable and nothing else,
   so after P11b the card should be the whole top of the page and the summary should move down or into the context
   pane. Decide that with the shape in hand.

3. **A teammate that makes the thing still cannot attach it.** Tasks 8 to 10 give the power to the lead, which is
   the narrowest rule the code already supports, because `createDerivingKey` makes the opening agent the lead. A
   writer that produced the guide reports it and the lead attaches it. Once D1's two shapes exist, a tactical project
   may be led by whoever does the work and the rule may simply fit. If it does not, the next shape to consider is
   "the lead, or the agent that produced the artifact", which `artifacts.producedByAgentId` already records. Do not
   widen it without a case from a real company.

   The other half of the rule is the operator's, and it stays his: replacing and clearing a deliverable happens only
   on the project page. An agent that needs a different thing attached says so on its task.

4. **The projects table has no deliverable column.** `projects-table.tsx` shows key, name, status, objective, lead and
   target date. D4 says every project *page* leads with the deliverable and says nothing about the list. Once the two
   shapes exist, the list probably wants the promise in place of the objective for a tactical project. Left alone
   here on purpose.

## What this plan does not do

- **No new column, no migration, no enum.** Both halves of the deliverable already exist in the database and on the
  wire. If you find yourself writing a migration, you have misread the task.
- **One change to `packages/shared`, and it is one enum member.** Task 8 adds `not_project_lead` to `ApiErrorCode`
  in `packages/shared/src/api/errors.ts`. Nothing else in `packages/shared` moves. No existing object type gains a
  field, which is why no typed fixture and no whole-object assertion in either app changes. The agent door's new
  request body is declared locally in the route file, so it is not an OpenAPI component either.
- **No agent detach, and no agent replace.** The first attach wins and only the operator changes it. The reason is
  in Task 8: the project page leads with the thing, so a thing that changes under the Boss with nothing to say why is
  the fault D4 exists to remove.
- **No claim of its own for attaching.** `claims: []`, as `hand_over` and `report_key_result` already declare. A new
  claim would have to be added to a preset and to `CLAIM_VERBS`, and it would gate nothing the lead rule does not
  already gate.
- **No allowlist entry.** `ALL /api/v1/agents/me/*` already covers the new route. Adding a line would suggest the
  guard is what limits it, and the guard checks nothing here.
- **No attach from inside `hand_over`.** One call that created the artifact and then failed to attach it would leave
  half the work done and nothing to say which half. The two tools stay separate.
- **No route rename.** `/c/[slug]/artifacts` stays, with the precedent `nav-items.ts` already records for `goals`.
  A link the Boss saved keeps working.
- **No change to the gallery's empty state.** "Nothing produced yet" and its hint hold no "artifact" and already
  say what the page is for. Renaming them would touch a passing test for one word.
- **No new deliverable column in the projects table**, and no deliverable on the objective page. `goals/project-row.tsx`
  already leads each row with the promise, which is the one place the word reached before this plan.
- **No preview for a file deliverable.** An image, a video and a file still show their kind and a download link.
  The server sets `Content-Disposition: attachment` on asset content on purpose, and rendering an upload inline is
  the thing that policy exists to stop.
