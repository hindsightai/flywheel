# P11d, deliverables at the front: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The thing the company hands over leads the sidebar and leads every project page.

**Architecture:** The deliverable already exists twice in the model. `project.deliverable` is the promise, a sentence
of up to 600 characters. `project.deliverableArtifactId` is the thing, a foreign key into `artifacts`. Both are on the
`Project` wire type today and both are writable through `ProjectPatch`. No page puts them together. So this plan adds
no column, no enum and no field to any shared type. It moves one nav entry, changes five strings a person reads, and
builds one card on the project page that shows the promise, the state and the thing, and lets the Boss edit the first
and attach the third. The server already serves one artifact at `GET /api/v1/companies/{companyId}/artifacts/{id}`.
That handler is widened to carry the document preview the gallery already carries.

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
- This plan touches `apps/server/src` once, in Task 3. `apps/server` runs under `tsx watch`, so that edit restarts the
  dev server and orphans any live agent run. Before Task 3, check:
  ```bash
  psql "postgresql://hos:hos@localhost:5440/hindsight_os" -At -c "select count(*) from hindsight_os.runs where status in ('running','queued');"
  ```
  Wait for `0`.
- Web tests are Jest: `cd apps/web && npx jest <path>`. Server tests are Vitest: `cd apps/server && npx vitest run <path> --maxWorkers=2`.
- **Read the counts, never the exit code alone.** Both runners can report success for a path that matched no file. Every
  verification step below names the suite count and the test count you must see. If you see fewer suites than the step
  names, the path is wrong and nothing ran.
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

## Six things that will catch you out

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
- Modify `apps/web/src/messages/en.json:46,2651,2752,2762,2768`: five values, no keys.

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

In `apps/web/src/components/nav-items.ts`, replace the `goals` entry and its comment with these three entries, so the
work group reads `artifacts`, `goals`, `tasks`, `projects`, `routines`. Delete the old `artifacts` line further down
the list.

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

The gallery sat fifth of five, behind Objectives, Tasks, Projects and
Routines, and the word "deliverable" reached one sub-row in the whole web
app. What the company hands over is what the Boss opens the product to see,
so it goes first. The objectives keep the second place.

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
- Modify: `apps/web/src/messages/en.json:46,2651,2752,2762,2768`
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

`apps/web/src/messages/en.json:2752,2762,2768`, inside `artifacts`:
```json
    "title": "Deliverables",
```
```json
    "search": "Search deliverables",
```
```json
    "count": "{count, plural, one {# deliverable} other {# deliverables}}",
```

`apps/web/src/messages/en.json:2651`, inside `companies.flag`:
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
Expected: `Test Suites: 3 passed, 3 total` and `token lint: ok`. The gallery suite holds 9 tests and all 9 must pass:
none of them asserts the page title, the search label or the count, which is why no test there changes.

Then check nothing else in the catalogue still says it:
```bash
grep -rn -i "artifact" apps/web/src/messages/en.json
```
Expected: exactly five lines, every one a key or a comment-free value with no "artifact" in it:
`"artifacts": "Deliverables"`, `"artifacts": {`, `"title": "Deliverables"`, `"search": "Search deliverables"`,
`"count": "{count, plural, one {# deliverable} other {# deliverables}}"`. If any line holds the word "artifact" to
the right of the colon, you missed one.

- [ ] **Step 5: Commit**

`/tmp/p11d-t2.txt`:
```
feat(web): the gallery is called Deliverables

The word "artifact" is what the record is called in the data, in the API and
in the code. It is not what the Boss calls the thing his company made. Five
values change: the sidebar label, the page title, the search label, the stack
count and one instance setting. Every key, route, test id and schema keeps the
word it had.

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
Wait for `0`.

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
Expected: `Test Files 1 passed (1)` with 10 tests passing, and no output from `tsc`.

- [ ] **Step 5: Commit**

`/tmp/p11d-t3.txt`:
```
fix(artifacts): one deliverable read by id carries its opening lines

The gallery joins the document and takes its first 600 characters, so a card
says what it holds. Reading one artifact by id did neither, so it answered
with a title and a null preview. The project page shows exactly one
deliverable, and a title alone is the fault the gallery already fixed.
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
Expected: `Test Suites: 1 passed, 1 total`, `Tests: 9 passed, 9 total`. The shared builder must match the local one
exactly, so nothing fails here. If something fails, a default value differs and you changed the test's meaning.

- [ ] **Step 3: Write the failing test for the hook**

The hook has no test of its own; Task 5 is where it is exercised through the page. So this step is the key and the
hook only, and Step 4 proves it compiles.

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
the artifact behind it, so `useArtifact` takes a nullable id and asks only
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
is `routes()`, so the default argument keeps all three current tests unchanged.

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

```bash
cd apps/web && npx jest src/components/projects/project-page.test.tsx
```
Expected: `Tests: 3 failed, 2 passed, 5 total`. The three new tests fail on the missing test id. The two existing
tests must still pass; if they fail, the `routes` default argument is wrong.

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
is `project.deliverable` and the thing is `project.deliverableArtifactId`, and
both have been on the wire type since P10c. A card now carries the promise,
the project's state and the thing, above the summary.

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
Expected: `Tests: 2 failed, 5 passed, 7 total`.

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
Expected: `Test Suites: 2 passed, 2 total`, `Tests: 7 passed` in the project page suite, `token lint: ok`, no `tsc`
output.

`/tmp/p11d-t6.txt`:
```
feat(projects): the Boss writes the deliverable on the project page

`ProjectPatch.deliverable` has been writable since P10c and no page sent it,
so the Boss made five projects by hand with an empty promise. The card now
edits it. The control stops at 600 characters, which is what the shared
schema accepts.
```
```bash
git add apps/web/src/components/projects/deliverable-card.tsx apps/web/src/components/projects/project-page.tsx apps/web/src/components/projects/project-page.test.tsx apps/web/src/messages/en.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t6.txt
```

---

## Task 7: the Boss attaches the thing

`deliverableArtifactId` is writable through `ProjectPatch` and nothing in the product ever sets it. The agent door
cannot set it either: `AgentProjectCreate` has no such field and `/api/v1/agents/me/projects` has only a POST. So the
Boss attaching it by hand is the only way the two halves ever meet today. See "What to revisit".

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
   * The id has been writable since P10c and nothing ever set it. An agent cannot: the agent door creates a project
   * and never patches one. So this control is the only way the promise and the thing meet.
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
Expected: `Tests: 1 failed, 7 passed, 8 total`.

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
Expected: `Test Suites: 2 passed, 2 total`, `Tests: 8 passed` in the project page suite, `token lint: ok`, no `tsc`
output.

`/tmp/p11d-t7.txt`:
```
feat(projects): attach the thing the project hands over

`deliverableArtifactId` has been on the wire type and in the database since
P10c and nothing ever set it. The agent door creates a project and never
patches one, so the Boss is the only one who can connect the promise to the
thing. The card offers what the company produced, and clears the link again.
```
```bash
git add apps/web/src/components/projects/deliverable-card.tsx apps/web/src/components/projects/project-page.tsx apps/web/src/components/projects/project-page.test.tsx apps/web/src/messages/en.json
git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit -F /tmp/p11d-t7.txt
```

---

## Task 8: check the whole thing, then watch it

The tests prove each piece. This proves the product.

- [ ] **Step 1: Run every suite this plan can affect**

```bash
cd apps/web && npx jest
node "$(git rev-parse --show-toplevel)/scripts/check-design-tokens.mjs"
cd apps/web && npx tsc --noEmit
cd "$(git rev-parse --show-toplevel)" && npx tsc -p apps/server/tsconfig.json --noEmit
cd packages/shared && npx vitest run --maxWorkers=2
cd ../../apps/server && npx vitest run src/routes/artifacts.test.ts src/services/projects.test.ts src/routes/agent-projects.test.ts --maxWorkers=2
```
Read each exit code yourself and read each count. The whole web suite must report 0 failures. The server command must
report `Test Files 3 passed (3)`; three is the number, and fewer means a path matched nothing. Do not run the whole
`apps/server` suite.

- [ ] **Step 2: Check the word is gone from the interface and still there in the code**

```bash
grep -rn -i "artifact" apps/web/src/messages/en.json
grep -rln "artifact" apps/web/src/lib/api apps/web/src/components/artifacts apps/web/src/components/nav-items.ts
```
Expected: five lines from the first command, every one of them a key, and no value holding the word. The second
command must still list the hook, the gallery components and the nav file, which proves the rename did not reach the
code.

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

- [ ] **Step 5: Record what you saw**

Append what you read to `docs/superpowers/specs/2026-10-27-chief-walk-findings.md`. Name the company and the project.
Say what you did not verify.

---

## What to revisit once two shapes and schedule kinds exist

The spec orders P11d after P11b and says it lands well once projects carry schedule kinds. Neither is built. This plan
stands against the code as it is on 2026-10-27, and these four points are the seams.

1. **The state is the status badge, and that is all a project carries today.** D4 asks the page to lead with the
   state. `project.status` is the only state in the web app. `project.pauseReason` is on the wire type, it holds
   `manual`, `budget` or `supervisor`, and the web app has no copy for any of the three. When P11e lands, the state
   line is where the schedule kind belongs: `asap`, `by_date` with the day, or `recurring` with the interval. One
   line, in the card's header row, beside the badge.

2. **A tactical project is where this card matters most.** D1 splits `initiative` from `project`. An initiative is
   measured and OKR-backed, so its page leads with numbers. A tactical project has one deliverable and nothing else,
   so after P11b the card should be the whole top of the page and the summary should move down or into the context
   pane. Decide that with the shape in hand.

3. **An agent cannot attach the thing.** `AgentProjectCreate` has no `deliverableArtifactId`, and
   `/api/v1/agents/me/projects` has only a POST, so there is no agent route that patches a project at all. The agent
   that produces the deliverable therefore cannot point the project at it, and the link only ever exists because the
   Boss made it by hand. That is a gap in the agent API and it needs its own task, with a decision about whether
   handing over an artifact on a project should set the link by itself.

4. **The projects table has no deliverable column.** `projects-table.tsx` shows key, name, status, objective, lead and
   target date. D4 says every project *page* leads with the deliverable and says nothing about the list. Once the two
   shapes exist, the list probably wants the promise in place of the objective for a tactical project. Left alone
   here on purpose.

## What this plan does not do

- **No new column, no migration, no enum.** Both halves of the deliverable already exist in the database and on the
  wire. If you find yourself writing a migration, you have misread the task.
- **No change to any shared schema.** `packages/shared` is untouched, which is why no fixture or whole-object
  assertion in either app moves.
- **No route rename.** `/c/[slug]/artifacts` stays, with the precedent `nav-items.ts` already records for `goals`.
  A link the Boss saved keeps working.
- **No change to the gallery's empty state.** "Nothing produced yet" and its hint hold no "artifact" and already
  say what the page is for. Renaming them would touch a passing test for one word.
- **No new deliverable column in the projects table**, and no deliverable on the objective page. `goals/project-row.tsx`
  already leads each row with the promise, which is the one place the word reached before this plan.
- **No preview for a file deliverable.** An image, a video and a file still show their kind and a download link.
  The server sets `Content-Disposition: attachment` on asset content on purpose, and rendering an upload inline is
  the thing that policy exists to stop.
