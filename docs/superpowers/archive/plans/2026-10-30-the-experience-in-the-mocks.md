# The experience in the mocks: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Hotsauce deliver the experience drawn in `docs/superpowers/specs/mocks/` and beat Paperclip on the four things it leads on: the person's words reach the team, the team's words reach the person, nothing blocks the team, and the person can watch the work and the products.

**Architecture:** Hotsauce already holds the machinery Paperclip's experience runs on: SSE run streams, `LiveRunBlock`, `task_interactions` with `hos_ask_user_questions`, task comments that wake the agent, `RunningSignal`, a stage pipeline per function. None of it is on the screens a person uses. This plan wires it onto the work item, the queue, the team dashboard, the board and the function page, as the mocks draw them. It adds two things the machinery lacks: a document that carries the person's answers into every run of the function, and a queue that carries the team's questions back out.

**Tech Stack:** Hono + Drizzle + Postgres (`apps/server`), Zod 4 contracts (`packages/shared`), Next.js App Router + next-intl + TanStack Query + Tailwind (`apps/web`), Vitest (server, shared), Jest (web). TypeScript strict with `exactOptionalPropertyTypes`.

---

## Read before any task

- `docs/superpowers/specs/2026-10-30-paperclip-vs-hotsauce-one-job.md`: the walk this plan acts on. Defects D1 to D15.
- `docs/superpowers/specs/mocks/day-zero.html`: setup. Screens `#team`, `#queue`, `#ask`, `#asked`, `#connect`, `#board`.
- `docs/superpowers/specs/mocks/steady-state.html`: running. Screens `#team`, `#review`, `#gov`, `#bf`, `#bfli`, `#bfdr`, `#board`, `#deliv`, `#agents`, `#agent`. This file is byte-identical to the artifact the Boss walked through on 2026-10-29.
- `docs/superpowers/specs/mocks/catalog.html`: the catalog. Screens `#c1`, `#d1`, `#s1`, `#r1`.
- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md`: the rules. Section 6 must hold.
- `CLAUDE.md`: the writing rules apply to every string in `en.json` and every commit message.

## Rules for every task

- **Typecheck with `pnpm typecheck` and read the exit code.** `pnpm -s typecheck` prints nothing on failure. Never pipe it into `head`.
- **Run only the suites you touched.** Server: `cd apps/server && pnpm vitest run <file>`. Web: `cd apps/web && pnpm jest <path>`. Shared: `cd packages/shared && pnpm vitest run <path>`. Never run two server shards at once; they share one Postgres.
- **Every string a person reads lives in `apps/web/src/messages/en.json`.** No literal copy in a component.
- **One word for one thing.** The organization is an *organization*. A work item is a *work item*. The team's rows are *agents*. `pnpm lint:words` (Task 1.1) fails the build on `company` in `en.json` and on the banned words.
- **Commits:** `git add` named paths, never `-A`. Never add a `Co-Authored-By` trailer of any kind. The message is one line in the repo's voice: `feat: the answer reaches the team`.
- **Before marking a task done:** run the test you wrote, run `pnpm typecheck` (exit 0), run `pnpm lint:tokens`, and say in the commit what you did not do.
- Do not use the words objective, key result, assumption, org proposal, workstream or Chief of Staff.

## File map

New files:

| File | Responsibility |
| --- | --- |
| `scripts/check-words.mjs`, `scripts/check-words.test.mjs` | Fail on `company` and the banned words in `en.json` |
| `apps/server/src/repos/function-of-task.ts` | Which function a task works for, through its routine or its work item |
| `packages/shared/src/api/waiting.ts` (extend) | `WaitingQuestion`: a question or a stall an agent holds for the person |
| `apps/web/src/components/teams/waiting-question-card.tsx` | The card for one agent question in the queue and on the dashboard |
| `apps/web/src/components/work/agent-on-it.tsx` | The live run, the thread and the composer of a work item's task |
| `apps/web/src/components/teams/setup-progress.tsx` | "2 of 8 settled" and the four counts, from `day-zero.html#team` |
| `apps/web/src/components/teams/why-nothing-runs.tsx` | The banner that names why the team is idle |
| `apps/web/src/components/teams/board-lanes.ts` | Pure: cases into stage columns or setup lanes, with the task's agent and state |
| `apps/web/src/components/catalog/search.ts` | Pure: a search that finds `competitor` from `competitive` |
| `apps/web/src/components/business-functions/publish-slots.tsx` | Today's slots and what filled each one |

Modified files, by part: listed on each task.

---

# Part 0: The docs, archived (done 2026-10-30)

Done in the session that wrote this plan, so an engineer opens one live plan and three live specs:

- `docs/superpowers/archive/plans/` holds the 36 superseded plans. `docs/superpowers/archive/specs/` holds the 12 superseded specs and `research/`.
- Live: this file, `specs/2026-10-28-the-ux-we-are-building.md`, `specs/2026-10-28-the-solution-catalog.md`, `specs/2026-10-30-paperclip-vs-hotsauce-one-job.md`, `specs/mocks/`.
- `docs/superpowers/README.md` says so. `CLAUDE.md` "Read this first" points at these and nothing else.

---

# Part 1: One word for one thing

The switcher says COMPANIES, the rail says ORGANIZATION, the dialog says New company. 116 strings in `en.json` say company. A lint makes the word unable to come back.

### Task 1.1: The words lint

**Files:**
- Create: `scripts/check-words.mjs`
- Create: `scripts/check-words.test.mjs`
- Modify: `package.json` (scripts `lint:words`, and `check`)

- [x] **Step 1: Write the failing test**

```js
// scripts/check-words.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { findBannedWords } from "./check-words.mjs";

test("flags company in a string a person reads", () => {
  const hits = findBannedWords({ shell: { createCompany: "Create company" } });
  assert.deepEqual(hits, [{ path: "shell.createCompany", word: "company", text: "Create company" }]);
});

test("ignores a placeholder, which is a variable name and not a word", () => {
  assert.deepEqual(findBannedWords({ nav: { back: "Back to {company}" } }), []);
});

test("flags the words the product is removing", () => {
  const hits = findBannedWords({ a: { b: "Your Chief of Staff runs on it", c: "An objective", d: "A workstream" } });
  assert.deepEqual(hits.map((h) => h.word), ["Chief of Staff", "objective", "workstream"]);
});

test("is case-insensitive and matches whole words only", () => {
  assert.equal(findBannedWords({ a: "Companies" }).length, 1);
  assert.equal(findBannedWords({ a: "accompany" }).length, 0);
});
```

- [x] **Step 2: Run it to see it fail**

Run: `node --test scripts/check-words.test.mjs`
Expected: FAIL, `Cannot find module './check-words.mjs'`

- [x] **Step 3: Write the lint**

```js
#!/usr/bin/env node
// One word for one thing. The organization is an organization, in every string a person reads.
// Also the words the product removed: nothing new may bring them back.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const BANNED = [
  { word: "company", re: /\b(compan(?:y|ies))\b/gi },
  { word: "Chief of Staff", re: /\bchief of staff\b/gi },
  { word: "objective", re: /\bobjectives?\b/gi },
  { word: "key result", re: /\bkey results?\b/gi },
  { word: "workstream", re: /\bworkstreams?\b/gi },
  { word: "org proposal", re: /\borg proposals?\b/gi },
];

/** Placeholders are variable names: `{company}` is not a word anybody reads. */
const withoutPlaceholders = (text) => text.replace(/\{[^}]*\}/g, "");

export function findBannedWords(messages, path = "") {
  const hits = [];
  for (const [key, value] of Object.entries(messages)) {
    const here = path ? `${path}.${key}` : key;
    if (typeof value === "string") {
      const text = withoutPlaceholders(value);
      for (const { word, re } of BANNED) {
        re.lastIndex = 0;
        if (re.test(text)) hits.push({ path: here, word, text: value });
      }
    } else if (value && typeof value === "object") {
      hits.push(...findBannedWords(value, here));
    }
  }
  return hits;
}

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const file = "apps/web/src/messages/en.json";
  const hits = findBannedWords(JSON.parse(readFileSync(file, "utf8")));
  if (hits.length === 0) {
    console.log(`words lint: ok (${file})`);
    process.exit(0);
  }
  for (const h of hits) console.error(`${file} ${h.path} [${h.word}] ${JSON.stringify(h.text)}`);
  console.error(`\nwords lint: ${hits.length} string(s). One word for one thing: organization, work item, agent. See CLAUDE.md.`);
  process.exit(1);
}
```

- [x] **Step 4: Run the test**

Run: `node --test scripts/check-words.test.mjs`
Expected: 4 passing.

- [x] **Step 5: Wire the script**

In `package.json`, add `"lint:words": "node scripts/check-words.mjs"` and change `check` to `pnpm typecheck && pnpm lint && pnpm lint:tokens && pnpm lint:words && pnpm test && pnpm test:scripts && pnpm build`.

Run: `pnpm lint:words`
Expected: exit 1 with about 97 lines (87 of them `company`). That is Task 1.2's work list.

- [x] **Step 6: Commit**

```bash
git add scripts/check-words.mjs scripts/check-words.test.mjs package.json
git commit -m "chore: a lint that keeps one word for one thing"
```

### Task 1.2: Every string says organization

**Files:**
- Modify: `apps/web/src/messages/en.json`
- Modify: every test that asserts one of the old strings (the jest run names them)

- [x] **Step 1: Make the replacements**

Run `pnpm lint:words` and work the list. The rule for each string:

| Old | New |
| --- | --- |
| `company` | `organization` |
| `Company` | `Organization` |
| `companies` | `organizations` |
| `Companies` | `Organizations` |
| `{company}` placeholder | unchanged |
| `{companyKey}` placeholder | unchanged |

The named strings, exactly:

```json
"shell": {
  "noCompany": "No organization yet",
  "chooseCompany": "Choose an organization",
  "switchCompany": "Switch organization",
  "companies": "Organizations",
  "createCompany": "Create an organization",
  "invitePeople": "Invite people to {company}"
},
"nav": { "companySection": "Organization", "settingsGroups": { "company": "Organization" }, "backToCompany": "Back to {company}" },
"company": { "notFound": "Organization not found", "notFoundHint": "This organization may have been deleted.", "create": "Create an organization" },
"companies": {
  "notCreated": "The organization was not created because the memory service is unreachable.",
  "create": {
    "nameTaken": "An organization with this name already exists. Choose a different name.",
    "heading": "New organization",
    "description": "A name. The address is made from it, and you can change the name later in Settings.",
    "slugHint": "Lowercase letters, digits and single hyphens. It is in every address for this organization.",
    "submit": "Create the organization"
  }
}
```

Delete these keys. They belong to the removed wizard and name the Chief of Staff: `onboarding.title`, `onboarding.steps`, `onboarding.stepOf`, `onboarding.organization`, `onboarding.connect.heading`, `onboarding.connect.hint`, `onboarding.review`, `onboarding.back`, `onboarding.backHome`. Before deleting each one, run `grep -rn "onboarding\.<key>\|\"<key>\"" apps/web/src --include=*.tsx` and keep any key a component still reads. `onboarding.connect.detecting`, `status.*`, `checkAgain`, `signIn*`, `apiKey*`, `noHarness`, `orTerminal`, `useApiKey`, `install`, `probeTimeoutNext` are read by `apps/web/src/components/harness/` and `catalog/runs-on.tsx`; keep them.

- [x] **Step 2: Run the lint**

Run: `pnpm lint:words`
Expected: `words lint: ok`.

- [x] **Step 3: Run the web suite and fix the strings the tests assert**

Run: `cd apps/web && pnpm jest`
Expected: failures only in tests that assert an old string (`create-company-dialog.test.tsx`, `sidebar-company.test.tsx`, `shell/sidebar.test.tsx`, `company-context.test.tsx` and any other the run names). Change each expected string to the new one. Rerun until green.

- [x] **Step 4: Typecheck and commit**

Run: `pnpm typecheck; echo EXIT=$?`
Expected: `EXIT=0`.

```bash
git add apps/web/src/messages/en.json apps/web/src/components
git commit -m "fix(web): the organization is an organization on every screen"
```

Not done here, on purpose: the API paths `/companies/{companyId}`, the `useCompany` hook, the `companies` table and the `/c/` URL segment. Nobody reads those. Renaming them is churn with no screen behind it.

---

# Part 2: The person's answer reaches the team (D1, D2)

A person answers "Who do we compete with" and the Watcher blocks asking who the competitors are. The answer sits in `cases.resolution`. The prompt builder (`apps/server/src/runtime/executor.ts:267`) loads documents owned by the task only. The function's documents, owned by its pipeline, never reach a run.

The fix is one document per function, `answers`, that every answer is appended to, plus a prompt that carries the function's documents into every run that works for it.

### Task 2.1: A `do` answer is the person's words

**Files:**
- Modify: `apps/server/src/services/pipelines.ts:144-146`
- Test: `apps/server/src/routes/case-answer.test.ts`

- [x] **Step 1: Write the failing test**

Add to `describe("answering a work item")`:

```ts
/** The resolution is what the person said. The button label is not part of the answer. */
it("keeps the person's words as the answer to a do, and the label only when they said nothing", async () => {
  const said = await doItem();
  const answered = await json<Case>("POST", `/cases/${said.id}/answer`, { confirmed: true, note: "Track Hindsight, Mem0, Zep and Letta." });
  expect(answered.resolution).toBe("Track Hindsight, Mem0, Zep and Letta.");

  const silent = await doItem("Verify the phone");
  const confirmed = await json<Case>("POST", `/cases/${silent.id}/answer`, { confirmed: true });
  expect(confirmed.resolution).toBe("I verified it");
});
```

- [x] **Step 2: Run it**

Run: `cd apps/server && pnpm vitest run src/routes/case-answer.test.ts`
Expected: FAIL, resolution reads `I verified it. Track Hindsight...`

- [x] **Step 3: Change `answerOf`**

Replace line 145 of `apps/server/src/services/pipelines.ts`:

```ts
  if (input.confirmed !== true) throw new ValidationError("Confirm that it is done", { field: "confirmed" });
  // The person's words are the answer. The button label stands in only when they said nothing.
  return { answer: { verb: "do", confirmed: true, note }, resolution: note || ask.confirmLabel };
```

- [x] **Step 4: Run it**

Run: `cd apps/server && pnpm vitest run src/routes/case-answer.test.ts`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add apps/server/src/services/pipelines.ts apps/server/src/routes/case-answer.test.ts
git commit -m "fix: the answer to a do is what the person said"
```

### Task 2.2: Append to a document on a transaction

**Files:**
- Modify: `apps/server/src/services/documents.ts` (add `appendWithin`)
- Test: `apps/server/src/services/documents.test.ts` (create if absent; the harness is `createTestContext` from `../test/harness`)

- [x] **Step 1: Write the failing test**

```ts
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => { await ctx.reset(); companyId = (await createCompany(ctx)).id; });
afterAll(() => ctx.close());

describe("appending to a document", () => {
  it("writes one revision with the text under the old body, and the summary names it", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "answers", title: "Answers", body: "# Answers" }, actor);
    await ctx.db.transaction((tx) => ctx.services.documents.appendWithin(tx, companyId, doc.id, "## Who we compete with\nHindsight.", "Answered: Who we compete with", actor));
    const after = await ctx.services.documents.get(companyId, doc.id);
    expect(after.currentRevision.revisionNumber).toBe(2);
    expect(after.currentRevision.body).toBe("# Answers\n\n## Who we compete with\nHindsight.");
    expect(after.currentRevision.summary).toBe("Answered: Who we compete with");
  });
});
```

- [x] **Step 2: Run it**

Run: `cd apps/server && pnpm vitest run src/services/documents.test.ts`
Expected: FAIL, `appendWithin is not a function`.

- [x] **Step 3: Implement**

In `apps/server/src/services/documents.ts`, beside `revise` (line 174), add a method on the returned service. Read `revise` first and reuse its revision write: `maxRevisionNumber(tx, id)`, `insertRevision(tx, {...})`, `setCurrentRevision(tx, id, revisionId)` from `../repos/documents`.

```ts
    /**
     * Add text under the current body, as one revision, on the caller's transaction.
     *
     * The person's answer to a work item lands here, in the same transaction that closes the work item, so a
     * closed work item whose answer never reached the team cannot exist.
     */
    async appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> {
      const row = await lockDocument(tx, companyId, id);
      if (!row) throw new NotFoundError("Document not found", { id });
      const current = row.currentRevisionId ? await findRevisionById(tx, companyId, row.currentRevisionId) : null;
      const body = current && current.body.trim() ? `${current.body.replace(/\s+$/, "")}\n\n${text}` : text;
      const revisionNumber = (await maxRevisionNumber(tx, id)) + 1;
      const revision = await insertRevision(tx, { id: newId(), companyId, documentId: id, revisionNumber, body, summary, createdByKind: actor.kind, createdById: actor.id });
      await setCurrentRevision(tx, id, revision.id);
    },
```

Match the `insertRevision` row shape to `NewRevisionRow` in `repos/documents.ts` (open it; the column names there win over the ones written here). The service imports the repo as `import * as repo`, so the calls are `repo.lockDocument`, `repo.findRevisionById`, `repo.maxRevisionNumber`, `repo.insertRevision` and `repo.setCurrentRevision`.

- [x] **Step 4: Run it, typecheck, commit**

Run: `cd apps/server && pnpm vitest run src/services/documents.test.ts` then `pnpm typecheck; echo EXIT=$?`
Expected: pass, `EXIT=0`.

```bash
git add apps/server/src/services/documents.ts apps/server/src/services/documents.test.ts
git commit -m "feat: append to a document on the caller's transaction"
```

### Task 2.3: Every function has an `answers` document, and every answer lands in it

**Files:**
- Modify: `apps/server/src/services/solutions.ts` (the documents loop, ~line 600)
- Modify: `apps/server/src/services/pipelines.ts` (`PipelineServiceDeps`, `answer`, `resolveCaseWithin`)
- Modify: `apps/server/src/app.ts:521` (pass `documents` to the pipeline service; `documents` is built before line 521: confirm by reading app.ts, and move `createPipelineService` below it if not)
- Test: `apps/server/src/services/solutions.test.ts`

- [x] **Step 1: Write the failing tests**

In `describe("the team starts working")`:

```ts
it("gives the function an answers document, with nothing in it yet", async () => {
  const docs = await ctx.services.documents.list(companyId, "pipeline", made.pipelineId);
  const answers = docs.find((doc) => doc.key === "answers");
  expect(answers).toBeDefined();
  expect(answers?.title).toBe("What the person told the team");
});

it("writes each answer into the answers document, under the question it answers", async () => {
  const open = await ctx.db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.status, "open")));
  const question = open.find((row) => row.asks !== null && (row.asks as { verb: string }).verb === "decide")!;
  await ctx.services.pipelines.answer(companyId, question.id, { note: "Business history, one minute each.", optionKey: undefined, confirmed: undefined }, { kind: "user", id: operatorId });
  const docs = await ctx.services.documents.list(companyId, "pipeline", made.pipelineId);
  const detail = await ctx.services.documents.get(companyId, docs.find((doc) => doc.key === "answers")!.id);
  expect(detail.currentRevision.body).toContain("## What should this channel be about?");
  expect(detail.currentRevision.body).toContain("Business history, one minute each.");
});
```

If `CaseAnswer` parsing refuses `undefined` keys, pass `{ note: "..." }` and type it through `CaseAnswer.parse`.

- [x] **Step 2: Run them**

Run: `cd apps/server && pnpm vitest run src/services/solutions.test.ts -t "answers document"`
Expected: FAIL on both.

- [x] **Step 3: Create the document at the pick**

In `solutions.ts`, after the `for (const document of solution.documents)` loop, add:

```ts
    /*
     * The one document every function has whatever its solution declares.
     *
     * Every answer the person gives lands here, and every run of the function reads it. Before this the answer
     * sat on the closed work item, and the Watcher asked for the competitors the person had already named.
     */
    const answers = await deps.documents.createWithin(
      tx,
      companyId,
      { ownerKind: "pipeline", ownerId: pipeline.id, key: "answers", title: "What the person told the team", body: "# What the person told the team\n\nEach answer the person gave, under the question that asked for it. Newest last.", summary: `Started by ${solution.identity.name}` },
      actor,
    );
    documentIds.push(answers.id);
```

Update the counts the tests assert (`documentIds` is now 5 for YouTube; search the test file for `toHaveLength(4)` on documents and change it).

- [x] **Step 4: Append on every answer**

In `pipelines.ts`:

Add to `PipelineServiceDeps`:
```ts
  /** The function's answers document, written in the same transaction as the close. */
  documents: { appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> };
```

Add a helper beside `startFunctionIfNothingOwed`:
```ts
  /**
   * The answer, into the function's answers document.
   *
   * A work item under no function, or a function whose pipeline has no such document (made before this),
   * writes nothing. Nothing here may stop the close.
   */
  async function recordAnswerWithin(tx: Executor, companyId: string, row: CaseRow, resolution: string, actor: RequestActor | null): Promise<void> {
    // Only a work item that asked the person something has an answer. An agent's own close, or an approval
    // of a deliverable, writes nothing here: the document is what the person told the team.
    if (!row.businessFunctionId || !actor || row.asks === null) return;
    const fn = await findFunction(tx, companyId, row.businessFunctionId);
    if (!fn?.pipelineId) return;
    const [doc] = await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, "answers"))).limit(1);
    if (!doc) return;
    const stamp = now().toISOString().slice(0, 16).replace("T", " ");
    await deps.documents.appendWithin(tx, companyId, doc.id, `## ${row.title}\n${resolution}\n\n_Answered ${stamp} UTC_`, `Answered: ${row.title}`, actor);
  }
```

Call it in `answer` BEFORE the `tx.update(cases)` (line 1082): `await recordAnswerWithin(tx, companyId, row, resolution, actor);` and in `resolveCaseWithin` before its update (line 422) with the same arguments. Before, because `appendWithin` takes the company row lock and the documents service's rule is company row first, then any per-company row; an update of the case row before it would hold a row lock while waiting for the company. `documents` is already imported from `@hindsight-os/db` at the top of the file.

In `app.ts:521`: `createPipelineService({ db: deps.db, log: deps.log, tasks, documents })`. If `documents` is declared after line 521, move the `const documents = createDocumentService(...)` line above it; nothing it depends on is built later (check its deps list).

- [x] **Step 5: Run, typecheck, commit**

Run: `cd apps/server && pnpm vitest run src/services/solutions.test.ts src/routes/case-answer.test.ts` then `pnpm typecheck; echo EXIT=$?`
Expected: pass, `EXIT=0`.

```bash
git add apps/server/src/services/solutions.ts apps/server/src/services/pipelines.ts apps/server/src/app.ts apps/server/src/services/solutions.test.ts
git commit -m "feat: every answer lands in the function's answers document"
```

### Task 2.4: Which function a task works for

**Files:**
- Create: `apps/server/src/repos/function-of-task.ts`
- Test: `apps/server/src/repos/function-of-task.test.ts`

- [x] **Step 1: Write the failing test**

```ts
import { eq } from "drizzle-orm";
import { tasks } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { functionOfTask } from "./function-of-task";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "function-of-task" }); }, 120_000);
beforeEach(async () => { await ctx.reset(); companyId = (await createCompany(ctx)).id; });
afterAll(() => ctx.close());

const pick = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "GG", variables: {} }, { kind: "user", id: ctx.operator.id });

describe("the function a task works for", () => {
  it("finds it through the work item a BEGINS task is linked to", async () => {
    const made = await pick();
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    const found = await functionOfTask(ctx.db, companyId, task!.id);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
    expect(found?.caseIdentifier).toMatch(/^CASE-\d+$/);
  });

  it("finds it through the routine a routine task came from", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running" }).where(eq(businessFunctions.id, made.businessFunctionId));
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    const found = await functionOfTask(ctx.db, companyId, run.taskId!);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, caseId: null });
  });

  it("answers null for a task under no function", async () => {
    const task = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
    expect(await functionOfTask(ctx.db, companyId, task.id)).toBeNull();
  });
});
```

Import `businessFunctions` from `@hindsight-os/db`. `runNow(companyId, routineId, actor)` is the public method (`services/routines.ts:537`); `fire` is internal.

- [x] **Step 2: Run it**

Expected: FAIL, module not found.

- [x] **Step 3: Implement**

```ts
import { and, eq } from "drizzle-orm";
import { businessFunctions, caseTaskLinks, cases, routineRuns, routines, tasks, type Executor } from "@hindsight-os/db";

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The work item this task does. Null for a routine's task. */
  caseId: string | null;
  caseIdentifier: string | null;
}

/**
 * Which business function a task works for.
 *
 * Two paths, and a task has at most one. A routine's task carries `routine_run_id`, and the routine names its
 * function. A work item's task is linked through `case_task_links`, and the work item names its function.
 */
export async function functionOfTask(db: Executor, companyId: string, taskId: string): Promise<FunctionOfTask | null> {
  const [viaCase] = await db
    .select({ functionId: cases.businessFunctionId, caseId: cases.id, caseIdentifier: cases.identifier })
    .from(caseTaskLinks)
    .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
    .where(and(eq(caseTaskLinks.taskId, taskId), eq(cases.companyId, companyId)))
    .limit(1);
  const [viaRoutine] = viaCase
    ? []
    : await db
        .select({ functionId: routines.businessFunctionId })
        .from(tasks)
        .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
        .innerJoin(routines, eq(routines.id, routineRuns.routineId))
        .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
        .limit(1);
  const functionId = viaCase?.functionId ?? viaRoutine?.functionId ?? null;
  if (!functionId) return null;
  const [fn] = await db.select({ name: businessFunctions.name, pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, functionId)).limit(1);
  if (!fn) return null;
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, caseId: viaCase?.caseId ?? null, caseIdentifier: viaCase?.caseIdentifier ?? null };
}
```

- [x] **Step 4: Run, typecheck, commit**

```bash
git add apps/server/src/repos/function-of-task.ts apps/server/src/repos/function-of-task.test.ts
git commit -m "feat: which function a task works for"
```

### Task 2.5: The run reads the function's documents, and knows its work item

**Files:**
- Modify: `apps/server/src/runtime/prompt.ts` (`PromptInput`, `buildRunPrompt`)
- Modify: `apps/server/src/runtime/executor.ts:267-273`
- Modify: `packages/agent-mcp/src/catalog.ts:63` (`list_documents` ownerKind)
- Test: `apps/server/src/runtime/prompt.test.ts` (exists; add a case)

- [x] **Step 1: Write the failing test**

Find the existing minimal `PromptInput` fixture in `prompt.test.ts` and add:

```ts
it("names the business function, its work item, and where its documents are", () => {
  const built = buildRunPrompt({ ...base, businessFunction: { name: "Watch competitors", pipelineId: "01a1-pipe", caseIdentifier: "CASE-5", caseId: "01a1-case" } });
  expect(built.prompt).toContain("## Your business function");
  expect(built.prompt).toContain("Watch competitors");
  expect(built.prompt).toContain("CASE-5");
  expect(built.prompt).toContain('list_documents with ownerKind "pipeline" and ownerId 01a1-pipe');
});
```

- [x] **Step 2: Run it**

Run: `cd apps/server && pnpm vitest run src/runtime/prompt.test.ts`
Expected: FAIL, type error on `businessFunction`.

- [x] **Step 3: Implement**

`prompt.ts`, in `PromptInput`:
```ts
  /**
   * The function this run works for, when it works for one.
   *
   * The documents the person and the team wrote for the function ride in `documents`. This names the function,
   * the work item the task does, and where to read more, so the agent never has to guess a UUID.
   */
  businessFunction?: { name: string; pipelineId: string | null; caseId: string | null; caseIdentifier: string | null } | null | undefined;
```

In `buildRunPrompt`, after the `## Task` block and before `## Parent`:
```ts
  const fn = input.businessFunction;
  if (fn) {
    lines.push("", "## Your business function", `- Name: ${JSON.stringify(fn.name)}`);
    if (fn.caseIdentifier && fn.caseId) lines.push(`- This task does work item ${fn.caseIdentifier}. Read it with read_case_context, caseId ${fn.caseId}.`);
    lines.push("- What the person told the team, and the team's own documents, are under Documents below. Read \"What the person told the team\" before you ask the person anything.");
    if (fn.pipelineId) lines.push(`- More documents: list_documents with ownerKind "pipeline" and ownerId ${fn.pipelineId}.`);
  }
```

`executor.ts:267`, replace the documents loop:
```ts
    const documents = [];
    const fn = task ? await functionOfTask(db, run.companyId, task.id) : null;
    if (task) {
      // The task's own documents, then the function's. The function's answers document is the one that
      // carries what the person said, and it was never read before this.
      const owners: Array<["task" | "pipeline", string]> = [["task", task.id]];
      if (fn?.pipelineId) owners.push(["pipeline", fn.pipelineId]);
      for (const [kind, id] of owners) {
        for (const d of await listDocumentsByOwner(db, run.companyId, kind, id)) {
          const rev = d.currentRevisionId ? await findRevisionById(db, run.companyId, d.currentRevisionId) : null;
          if (rev) documents.push({ key: d.key, title: d.title, body: deps.trust.bodyForAgent(rev.body, d.sourceTrust ?? null, run.agentId) });
        }
      }
    }
```
and pass `businessFunction: fn ? { name: fn.functionName, pipelineId: fn.pipelineId, caseId: fn.caseId, caseIdentifier: fn.caseIdentifier } : null` into `buildRunPrompt`. Import `functionOfTask` from `../repos/function-of-task`.

`catalog.ts:63`: change the enum to `z.enum(["task", "agent", "company", "pipeline"])` and the description to `"Documents on a task, agent, the company, or a business function's pipeline."`. The `ownerId` branch already passes `a.ownerId` through for any other kind.

- [x] **Step 4: Run, typecheck, commit**

Run: `cd apps/server && pnpm vitest run src/runtime/prompt.test.ts src/runtime/executor.test.ts` then `pnpm typecheck; echo EXIT=$?`

```bash
git add apps/server/src/runtime/prompt.ts apps/server/src/runtime/executor.ts packages/agent-mcp/src/catalog.ts apps/server/src/runtime/prompt.test.ts
git commit -m "feat: a run reads what the person told its function"
```

### Task 2.6: Prove it end to end, on the live server

Not a code task. On the dev server (`pnpm dev`), build a team from `watch-competitors` in a throwaway organization, answer "Who do we compete with" with four names, wake the Watcher with a comment, and read its runs. The prompt text is not stored, so the proof is the run summaries. Then delete the throwaway organization.

- [x] **Done 2026-10-30, organization `proof-two`, task `PROOFT-1`.** Run `…5aa71c52`, started 04:56:51Z before the answers: "The competitor list has no names in it, so I cannot read any competitor's pages yet. I asked the Boss to name the competitors." Blocked, one pending question. Run `…4dc8cd35`, started 04:57:29Z after the two answers and a comment: "I read the public pages of all four named competitors (Mem0, Zep, Letta, Hindsight) on 2026-10-30 and wrote a sourced first card for each." Completed. The answers document held both answers under their questions, and CASE-1's resolution was the person's words with no button label. The organization was deleted after.

---

# Part 3: The team's question reaches the person (D4)

The Producer raised a `questions` interaction. The Watcher wrote an `agent_blocked` blocker. Both sit in tables the queue never reads. The queue, the rail count and the dashboard read `cases` with an ask and nothing else.

### Task 3.1: The queue carries the team's questions

**Files:**
- Modify: `packages/shared/src/api/waiting.ts`
- Modify: `apps/server/src/services/waiting.ts`
- Test: `apps/server/src/routes/waiting.test.ts`

- [x] **Step 1: Write the failing test**

In `waiting.test.ts`, find how it builds a function and a task (it uses `createBusinessFunction` from `../test/fixtures`). Add:

```ts
/** A question an agent asks on its task is owed by the person as much as a work item with an ask. */
it("lists a pending question an agent asked, under the function its task works for", async () => {
  const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
  const task = await ctx.services.tasks.create(companyId, { title: "Daily start", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
  const item = await ctx.services.pipelines.create(companyId, { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: functionId, deliverableTypeId: null, asks: null }, { kind: "user", id: ctx.operator.id });
  await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", null);
  await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "questions", title: "The registry is empty. 5 answers start the pipeline.", payload: { questions: [{ id: "subject", prompt: "What is this channel about?", options: [], allowOther: true }] } });

  const queue = await ctx.services.waiting.list(companyId);
  const group = queue.groups.find((g) => g.businessFunctionId === functionId)!;
  expect(group.questions).toHaveLength(1);
  expect(group.questions[0]).toMatchObject({ kind: "questions", title: "The registry is empty. 5 answers start the pipeline.", taskIdentifier: task.identifier, agentId: agent.id, agentName: agent.name });
});

it("lists a task an agent stopped on, with the sentence it wrote", async () => {
  const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
  const task = await ctx.services.tasks.create(companyId, { title: "Read the pages", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
  const item = await ctx.services.pipelines.create(companyId, { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: functionId, deliverableTypeId: null, asks: null }, { kind: "user", id: ctx.operator.id });
  await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", null);
  await ctx.db.transaction((tx) => ctx.services.blockers.block(tx, { companyId, taskId: task.id, cause: "agent_blocked", params: { agent: agent.name, detail: "The task names no competitors." } }));

  const queue = await ctx.services.waiting.list(companyId);
  const group = queue.groups.find((g) => g.businessFunctionId === functionId)!;
  expect(group.questions[0]).toMatchObject({ kind: "blocked", title: "The task names no competitors.", taskIdentifier: task.identifier });
});
```

`hireAgent` is in `../test/fixtures` (line 19). It posts to `/agents` and the body above is the one `activity.test.ts` uses.

- [x] **Step 2: Run it**

Expected: FAIL, `questions` undefined.

- [x] **Step 3: The contract**

`packages/shared/src/api/waiting.ts`, before `WaitingGroup`:

```ts
/**
 * A question the team holds for the person, on a task.
 *
 * Two sources, one row. An interaction an agent raised with `ask_user_questions`, or a task an agent stopped
 * on with a sentence. Both are owed by the person, and both were invisible to the queue before this.
 */
export const WaitingQuestion = z
  .object({
    /** The interaction id, or the task id for a stopped task. */
    id: Id,
    /** The interaction's kind, or `blocked` for a task the agent stopped on. Built from `InteractionKind` so a new kind cannot drift. */
    kind: z.enum([...InteractionKind.options, "blocked"]),
    title: z.string(),
    taskId: Id,
    taskIdentifier: z.string(),
    taskTitle: z.string(),
    agentId: Id.nullable(),
    agentName: z.string().nullable(),
    /** The work item the task does, when it does one. */
    caseId: Id.nullable(),
    since: z.iso.datetime(),
  })
  .meta({ id: "WaitingQuestion" });
export type WaitingQuestion = z.infer<typeof WaitingQuestion>;
```

Add to `WaitingGroup`: `questions: z.array(WaitingQuestion),` after `items`.

- [x] **Step 4: The service**

In `waiting.ts`, add a function `questions(companyId): Promise<Map<string | null, WaitingQuestion[]>>` keyed by function id:

```ts
  /**
   * What the team asks the person, by function.
   *
   * Pending interactions, then tasks stopped by their agent. A task reaches its function through
   * `functionOfTask`; one under no function lands in the null group with the loose work items.
   */
  async function questions(companyId: string): Promise<Map<string | null, WaitingQuestion[]>> {
    const byFunction = new Map<string | null, WaitingQuestion[]>();
    const agentName = new Map((await listAgents(db, companyId)).map((a) => [a.id, a.name]));
    const push = async (q: Omit<WaitingQuestion, "caseId">) => {
      const fn = await functionOfTask(db, companyId, q.taskId);
      const list = byFunction.get(fn?.functionId ?? null) ?? [];
      list.push({ ...q, caseId: fn?.caseId ?? null });
      byFunction.set(fn?.functionId ?? null, list);
    };
    for (const row of await listPendingInteractions(db, companyId)) {
      const [task] = await db.select({ identifier: tasks.identifier, title: tasks.title }).from(tasks).where(eq(tasks.id, row.taskId)).limit(1);
      if (!task) continue;
      await push({ id: row.id, kind: row.kind, title: row.title, taskId: row.taskId, taskIdentifier: task.identifier, taskTitle: task.title, agentId: row.requestedByAgentId, agentName: row.requestedByAgentId ? (agentName.get(row.requestedByAgentId) ?? null) : null, since: row.createdAt.toISOString() });
    }
    const stopped = await db
      .select({ task: tasks, blocker: taskBlockers })
      .from(taskBlockers)
      .innerJoin(tasks, eq(tasks.id, taskBlockers.taskId))
      .where(and(eq(taskBlockers.companyId, companyId), eq(taskBlockers.cause, "agent_blocked"), isNull(taskBlockers.resolvedAt)));
    for (const { task, blocker } of stopped) {
      const params = blocker.params as { detail?: string };
      await push({ id: task.id, kind: "blocked", title: params.detail ?? task.title, taskId: task.id, taskIdentifier: task.identifier, taskTitle: task.title, agentId: task.assigneeKind === "agent" ? task.assigneeId : null, agentName: task.assigneeKind === "agent" && task.assigneeId ? (agentName.get(task.assigneeId) ?? null) : null, since: blocker.since.toISOString() });
    }
    return byFunction;
  }
```

In `list`, call `const asked = await questions(companyId);` and set `questions: asked.get(row.id) ?? []` on each group. A function with no owed work items but with questions must still get a group: change the `if (mine.length === 0) continue;` to `if (mine.length === 0 && (asked.get(row.id) ?? []).length === 0) continue;`. The null group gets `asked.get(null) ?? []`, and is pushed when either list is non-empty.

Imports: `listPendingInteractions` from `../repos/interactions`, `listAgents` from `../repos/agents`, `functionOfTask` from `../repos/function-of-task`, `taskBlockers, tasks` from `@hindsight-os/db`, `isNull` from `drizzle-orm`.

- [x] **Step 5: Run, typecheck, commit**

Run: `cd apps/server && pnpm vitest run src/routes/waiting.test.ts` then `pnpm typecheck; echo EXIT=$?`. The web fixtures in `apps/web/src/components/teams/test-fixtures.ts` (`waitingGroup`) need `questions: []` now; add it.

```bash
git add packages/shared/src/api/waiting.ts apps/server/src/services/waiting.ts apps/server/src/routes/waiting.test.ts apps/web/src/components/teams/test-fixtures.ts
git commit -m "feat: the queue carries the questions the team asks"
```

### Task 3.2: The question card, the queue and the dashboard

**Files:**
- Create: `apps/web/src/components/teams/waiting-question-card.tsx`
- Modify: `apps/web/src/components/teams/waiting-page.tsx`
- Modify: `apps/web/src/components/teams/team-dashboard.tsx`
- Modify: `apps/web/src/lib/team-work.ts` (`waitingCount` sums questions)
- Modify: `apps/web/src/components/shell/sidebar.tsx:38`
- Modify: `apps/web/src/messages/en.json` (`waiting` namespace)
- Test: `apps/web/src/components/teams/waiting-page.test.tsx`

- [x] **Step 1: Write the failing test**

```ts
it("shows a question an agent asked, with the agent's face, and opens the task that holds it", async () => {
  render({
    groups: [waitingGroup({ items: [], questions: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01", kind: "questions", title: "The channel registry is empty. 5 answers start the pipeline.", taskId: outputTaskId, taskIdentifier: "ACME-12", taskTitle: "Daily start", agentId: ids.cmo, agentName: "Producer", caseId: null, since: "2026-10-30T03:08:00.000Z" }] })],
  });
  const card = await screen.findByTestId("waiting-question");
  expect(within(card).getByRole("link", { name: "The channel registry is empty. 5 answers start the pipeline." })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
  expect(within(card).getByRole("img", { name: "Producer" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
});
```

- [x] **Step 2: Run it**

Run: `cd apps/web && pnpm jest src/components/teams/waiting-page.test.tsx`
Expected: FAIL.

- [x] **Step 3: The card**

```tsx
"use client";

import { useTranslations } from "next-intl";
import type { WaitingQuestion } from "@hindsight-os/shared";
import { Badge, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";

/**
 * One question the team holds for the person.
 *
 * `day-zero.html#queue` draws it beside the work items: the kind, the sentence the agent wrote, who asked,
 * and one way in. The answer is given on the task, where the question card already lives.
 */
export function WaitingQuestionCard({ slug, question, functionName }: { slug: string; question: WaitingQuestion; functionName: string | null }) {
  const t = useTranslations("waiting");
  const href = `/c/${slug}/tasks/${question.taskIdentifier}`;
  return (
    <article data-testid="waiting-question" className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-[13px] font-medium text-foreground">
          <Link href={href} className="after:absolute after:inset-0 hover:underline">{question.title}</Link>
        </h3>
        {/* The queue's own verbs. A question is decided; a stopped task is stopped. */}
        <Badge variant="warning">{question.kind === "blocked" ? t("verbStuck") : t("verbDecide")}</Badge>
      </div>
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {question.agentId && question.agentName ? <Identity id={question.agentId} name={question.agentName} size="xs" /> : null}
        <span className="truncate">{question.agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} · <RelativeTime at={question.since} /></span>
      </p>
      <p className="text-[12px] text-muted-foreground">{t("onTask", { identifier: question.taskIdentifier, title: question.taskTitle })}</p>
    </article>
  );
}
```

The article is `relative` and the title link is stretched over it, so the whole card is one tab stop to one place (D13 fix for this card). No second button: two links to one href doubles the tab count on a queue of ten.

- [x] **Step 4: The queue and the dashboard**

`waiting-page.tsx`: `total` becomes `groups.reduce((n, g) => n + g.items.length + g.questions.length, 0)`. Inside each group's section, before the items grid, render:

```tsx
{group.questions.length > 0 ? (
  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {group.questions.map((question) => <WaitingQuestionCard key={question.id} slug={company.slug} question={question} functionName={group.businessFunctionName} />)}
  </div>
) : null}
```

`team-work.ts`: `waitingCount: groups.reduce((total, group) => total + group.items.length + group.questions.length, 0)`. Do not add a flat `questions` list to `TeamWork`: the dashboard reads `team.waiting` so each card gets its function's name, and a second copy of the rows is dead code.

`team-dashboard.tsx`: in the "Waiting for you" section, render each group's `questions` with `WaitingQuestionCard` first, then the items, and count both against `WAITING_ON_THE_DASHBOARD`. Add a dashboard test: one question and four work items render one `waiting-question` card and three `waiting-card` cards.

`sidebar.tsx:38`: `const needsYou = (queue.data?.groups ?? []).reduce((total, group) => total + group.items.length + group.questions.length, 0);`

`en.json` `waiting`: change `heading` to `"{count, plural, =0 {Nothing waits on you} one {1 thing waits on you} other {# things wait on you}}"` (a question is not a work item, and "thing" is the mocks' word); add `"verbStuck": "Stopped"`, `"anAgent": "An agent"`, `"onTask": "On {identifier}, {title}"`. `verbDecide` already exists.

- [x] **Step 5: Run, typecheck, lint, commit**

Run: `cd apps/web && pnpm jest src/components/teams src/components/shell` then `pnpm typecheck; echo EXIT=$?` then `pnpm lint:tokens`.

```bash
git add apps/web/src/components/teams/waiting-question-card.tsx apps/web/src/components/teams/waiting-page.tsx apps/web/src/components/teams/team-dashboard.tsx apps/web/src/lib/team-work.ts apps/web/src/components/shell/sidebar.tsx apps/web/src/messages/en.json apps/web/src/components/teams/waiting-page.test.tsx
git commit -m "feat(web): the team's questions reach the person"
```

### Task 3.3: An answer on the task is a visible answer

**Files:**
- Modify: `apps/web/src/components/tasks/task-page.tsx`

The task page already renders `InteractionCard` for pending interactions. Confirm by rendering `/c/<slug>/tasks/MYORGA-11` on the dev server. If the pending card is below the fold, move the `TaskDecisions` block (which holds the cards) to the top of the conversation column, above the thread, so the question is the first thing on the page. No new test; the existing `task-page.test.tsx` must still pass.

```bash
git add apps/web/src/components/tasks/task-page.tsx
git commit -m "fix(web): a question the agent asked is the first thing on its task"
```

---

# Part 4: Nothing blocks the team (D3, D5)

A connect work item has one control: sign in. The function stays `setting_up` for ever. `day-zero.html#queue` says: "The Publisher will carry on without it and tell you what it could not do."

### Task 4.1: A `do` can be declined

**Files:**
- Modify: `packages/shared/src/api/cases.ts` (`CaseAnswer`)
- Modify: `apps/server/src/services/pipelines.ts` (`answerOf`)
- Test: `apps/server/src/routes/case-answer.test.ts`

- [x] **Step 1: Write the failing test**

```ts
/** The team carries on without it. The answer says so, and the function starts. */
it("takes a decline on a do, closes the work item as skipped, and starts the function", async () => {
  const item = await doItem("Connect Slack");
  const answered = await json<Case>("POST", `/cases/${item.id}/answer`, { declined: true, note: "We do not use Slack." });
  expect(answered).toMatchObject({ status: "resolved", resolution: "Skipped. We do not use Slack." });
  expect((await theFunction()).status).toBe("running");
  const events = await json<CaseEventList>("GET", `/cases/${item.id}/events`);
  expect(events.items.at(-1)).toMatchObject({ kind: "resolved", data: { answer: { verb: "do", declined: true } } });
});

it("refuses a decline on a decide", async () => {
  const item = await decideItem();
  expect((await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { declined: true })).status).toBe(400);
});
```

- [x] **Step 2: Run it**

Expected: FAIL, 400 on the first.

- [x] **Step 3: Implement**

`cases.ts` `CaseAnswer`: add
```ts
    /** The person will not do it. The team carries on without it. A `do` ask only. */
    declined: z.boolean().optional(),
```

`pipelines.ts` `answerOf`, the `do` branch:
```ts
  if (ask.verb === "do" && input.declined === true) {
    return { answer: { verb: "do", confirmed: false, declined: true, note }, resolution: note ? `Skipped. ${note}` : "Skipped." };
  }
  if (input.confirmed !== true) throw new ValidationError("Confirm that it is done, or decline it", { field: "confirmed" });
```
and at the top of the `decide` branch: `if (input.declined) throw new ValidationError("A question cannot be declined. Answer it, or pick an option", { field: "declined" });`

The `answers` document (Task 2.3) records the skip too, because `recordAnswerWithin` writes whatever the resolution is. That is what tells the team.

- [x] **Step 4: Run, typecheck, commit**

```bash
git add packages/shared/src/api/cases.ts apps/server/src/services/pipelines.ts apps/server/src/routes/case-answer.test.ts
git commit -m "feat: the person can decline a job, and the team carries on"
```

### Task 4.2: "Carry on without it" on the connect screen and the do screen

**Files:**
- Modify: `apps/web/src/components/work/connect-work-item.tsx`
- Modify: `apps/web/src/components/work/work-item.tsx` (`Do`)
- Modify: `apps/web/src/messages/en.json` (`workItem`)
- Test: `apps/web/src/components/work/connect-work-item.test.tsx`

- [x] **Step 1: Write the failing test**

```ts
it("offers to carry on without the account, and sends the decline", async () => {
  const { calls } = render();
  await userEvent.click(await screen.findByRole("button", { name: "Carry on without it" }));
  await userEvent.type(screen.getByLabelText("Why, in one line (optional)"), "We do not use Slack.");
  await userEvent.click(screen.getByRole("button", { name: "Skip it" }));
  await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/answer"))?.body).toEqual({ declined: true, note: "We do not use Slack." }));
});
```

Follow the file's existing `render` helper and mock routes; add a `POST .../cases/<id>/answer` route returning the resolved case.

- [x] **Step 2: Implement**

In `ConnectWorkItem`, under the "Or connect through a provider" section, add a `Decline` block; in `Do`, add the same under the confirm button. One shared component inside `work-item.tsx`:

```tsx
/** The person will not do it. The team carries on and says what it could not do. */
function Decline({ send, pending, t }: { send: Send; pending: boolean; t: T }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  if (!open) return <Button variant="ghost" className="w-fit text-muted-foreground" onClick={() => setOpen(true)}>{t("carryOnWithoutIt")}</Button>;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <p className="text-[13px] text-foreground">{t("carryOnDetail")}</p>
      <label htmlFor="work-item-decline" className="text-[12px] text-muted-foreground">{t("whyOptional")}</label>
      <Textarea id="work-item-decline" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen(false)}>{t("keepIt")}</Button>
        <Button variant="default" disabled={pending} onClick={() => send({ declined: true, ...(why.trim() ? { note: why.trim() } : {}) })}>{t("skipIt")}</Button>
      </div>
    </div>
  );
}
```

Widen `Send` to accept `declined?: boolean`. Export `Decline` and use it in `ConnectWorkItem` with the same `useAnswerCase` call `WorkItem` makes (pass `send` down, or build it from `useAnswerCase` and `useRouter` inside `ConnectWorkItem`).

`en.json` `workItem`: `"carryOnWithoutIt": "Carry on without it"`, `"carryOnDetail": "The team carries on and tells you what it could not do without this."`, `"whyOptional": "Why, in one line (optional)"`, `"keepIt": "Keep it"`, `"skipIt": "Skip it"`.

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/work/connect-work-item.tsx apps/web/src/components/work/work-item.tsx apps/web/src/messages/en.json apps/web/src/components/work/connect-work-item.test.tsx
git commit -m "feat(web): carry on without an account the person will not connect"
```

### Task 4.3: A connection names its product

**Files:**
- Modify: `apps/server/src/services/solutions.ts` (`startingWork`, the connect title and description)
- Modify: 10 solution files under `packages/shared/src/solutions/`
- Test: `apps/server/src/services/solutions.test.ts`, `packages/shared/src/solutions/the-twelve.test.ts`

- [x] **Step 1: Write the failing tests**

Shared, in `the-twelve.test.ts`:
```ts
/** A slot that names one product with a sign-in page names it. "Connect Where sellers read" is not a sentence. */
it("names the product on every slot that has a sign-in page", () => {
  for (const solution of Object.values(SOLUTIONS)) {
    for (const slot of solution.startingWork.connections) {
      const tool = slot.options.length === 1 ? slot.options[0] : null;
      if (tool?.signInUrl) {
        expect(slot.label, `${solution.key}/${slot.key}`).not.toMatch(/^(a|an|the|your|where)\b/i);
        expect(tool.label, `${solution.key}/${slot.key}`).toBe(slot.label);
      }
    }
  }
});
```

Server, in `solutions.test.ts` "owes both work items": add `expect(owed).toContain("Connect Google")` (already true) and in the two-solution describe, for `order-to-cash`, expect a title `Pick your CRM` for the slot with no sign-in page.

- [x] **Step 2: Run them**

Expected: FAIL on `watch-competitors/where-sellers-read` and others.

- [x] **Step 3: Rename the labels**

| File | Slot | Old label | New label (slot and option) |
| --- | --- | --- | --- |
| `watch-competitors.ts` | `where-sellers-read` | Where sellers read | Slack |
| `watch-competitors.ts` | `card-store` | A document store | Notion |
| `look-for-investment-opportunities.ts` | `memo-store` | A document store | Notion |
| `look-for-investment-opportunities.ts` | `email` | Email | Gmail |
| `onboard-new-employees.ts` | `documents` | A document store | Google Drive |
| `onboard-new-employees.ts` | `email` | Email | Gmail |
| `run-social-media.ts` | `file-store` | A file store | Google Drive |
| `process-vendor-invoices.ts` | `accounting` | Your accounting system | Xero |
| `process-vendor-invoices.ts` | `invoice-inbox` | The invoice inbox | Gmail |
| `answer-support-tickets.ts` | `help-desk` | Your help desk | Intercom |
| `answer-support-tickets.ts` | `email` | Email | Gmail |
| `book-qualified-meetings.ts` | `email` | Email | Gmail |
| `screen-and-schedule-job-applicants.ts` | `email` | Email | Gmail |

Slots whose option has no `signInUrl` (`Your CRM`, `Your bank`, `Your site`, `Your sending tool`, `Your hiring system`, `A company data source`, `Your documentation site`, `Your accounts`, `Your accounting system` in order-to-cash, `Email` in order-to-cash) keep their label: they are a choice, not a product.

The test in Step 1 fails today on exactly eight slots: `help-desk`, `documents`, `memo-store`, `accounting` (process-vendor-invoices), `invoice-inbox`, `file-store`, `where-sellers-read`, `card-store`. The `Email` to `Gmail` rows in the table are for one word for one thing, and the test does not need them. Twelve solution files carry a single-option slot with a sign-in page, so the test reads all twelve; `grow-organic-traffic`, `keep-documentation-up-to-date`, `turn-visitors-into-customers` and `run-a-youtube-channel` already pass.

- [x] **Step 4: The title follows the kind of slot**

In `solutions.ts` `startingWork`, the connections loop:
```ts
      const tool = chosenTool(connection, {});
      // One product with a page: "Connect Slack". A choice of tools: "Pick your CRM". Neither reads as nonsense.
      const title = tool?.signInUrl ? `Connect ${tool.label}` : `Pick ${connection.label.replace(/^(A|An|The|Your) /, (m) => m.toLowerCase())}`;
      const where = tool?.signInUrl ? ` Sign in at ${tool.signInUrl}.` : "";
      items.push({ item: { title, description: `${connection.purpose}${where} We never see the password: you sign in yourself, in the browser the product opens.`, ... }, connection, ownerRole: null });
```

- [x] **Step 5: Run, typecheck, commit**

Run: `cd packages/shared && pnpm vitest run src/solutions` and `cd apps/server && pnpm vitest run src/services/solutions.test.ts`.

```bash
git add packages/shared/src/solutions apps/server/src/services/solutions.ts apps/server/src/services/solutions.test.ts
git commit -m "fix: a connection names its product, and a choice says pick"
```

### Task 4.4: A declined connect item closes its access request

Added during execution. The spec reviewer found the gap on 2026-10-30. After Task 4.1 a decline resolves the work item and starts the function, but the access request the item carries stays `pending`. The inbox (`apps/server/src/services/inbox.ts:204-214`) still lists it as owed. `GET /api/v1/agents/me/access-requests` tells the agent the account is still outstanding. `access-requests.ts:155-164` refuses a new ask for the same account with a 409 while one is pending. So the team does not carry on; it believes it is still waiting.

**Files:**
- Modify: `apps/server/src/services/pipelines.ts` (`answer`, the decline path)
- Modify: `apps/server/src/repos/access-requests.ts` (add `findPendingByCase`)
- Test: `apps/server/src/routes/case-answer.test.ts`

- [x] **Step 1: Write the failing test**

Create an access request through the service with `caseId` set to a `do` item (see how `access-requests.test.ts` creates one). Answer the item with `{ declined: true }`. Expect `GET /api/v1/companies/{companyId}/access-requests` to show that request with `status: "declined"`, `decidedByKind: "user"`. A decline on an item with no access request still works.

- [x] **Step 2: Implement**

In `access-requests.ts` repo: `findPendingByCase(db, companyId, caseId)` returns the pending row whose `case_id` is the case, or null. In `pipelines.ts` `answer`, on the decline branch and inside the same transaction, after `resolveCaseWithin`: look the request up, and if found call `updateAccessRequest(tx, row.id, { status: "declined", connectionId: null, decidedByKind, decidedById, decidedAt })`. Use the repo directly from `pipelines.ts`; the access-request service already depends on the pipeline service, so the pipeline service must not depend on it back. The other direction, a decline on the access request itself, closes the work item as "Skipped. {account} is not connected." (ca47041): a work item left open kept the function setting up for ever.

- [x] **Step 3: Run, typecheck, commit**

```bash
git add apps/server/src/services/pipelines.ts apps/server/src/repos/access-requests.ts apps/server/src/routes/case-answer.test.ts
git commit -m "fix: a declined connect item closes its access request"
```

---

# Part 5: Watching the work, and talking to the agent

Paperclip shows "Working for 2 minutes · called 13 tools" on the task and lets the person message the agent there. Hotsauce has `LiveRunBlock`, `useTaskRuns`, `TaskConversation` and `CommentComposer`, all on the task page and nowhere a person using the catalog goes.

### Task 5.1: The work item shows the agent on it

**Files:**
- Create: `apps/web/src/components/work/agent-on-it.tsx`
- Modify: `apps/web/src/components/work/work-item.tsx` (render it under the ask when a work task is linked)
- Modify: `apps/web/src/components/cases/case-page.tsx` (render it in place of the plain task link list)
- Modify: `apps/web/src/messages/en.json` (`workItem`)
- Test: `apps/web/src/components/work/agent-on-it.test.tsx`

- [x] **Step 1: Write the failing test**

```tsx
import { screen } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AgentOnIt } from "./agent-on-it";

const taskId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61";
const base = api(`/companies/${ids.company}`);

it("shows the live run of the work item's task, and a box to message the agent", async () => {
  mockFetch([
    { path: `${base}/tasks/${taskId}`, body: taskDetail({ id: taskId, identifier: "ACME-12", assignee: { kind: "agent", id: ids.cmo } }) },
    { path: `${base}/tasks/${taskId}/runs`, body: { items: [run({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91", agentId: ids.cmo, taskId, status: "running" })], nextCursor: null } },
    { path: new RegExp(`/runs/.*/events`), body: { items: [], nextSeq: 0 } },
    { path: `${base}/tasks/${taskId}/thread`, body: { comments: [], activity: [] } },
    { path: `${base}/agents`, body: [agent({ id: ids.cmo, name: "Watcher" })] },
  ]);
  renderWithProviders(<AgentOnIt companyId={ids.company} taskId={taskId} />, { company: company() });
  expect(await screen.findByText(/Watcher is working/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /Message/ })).toBeInTheDocument();
});
```

Use the `taskDetail`, `run` and `agent` fixture builders in `apps/web/src/test/fixtures.ts` (open it for their names; `LiveRunBlock`'s own test shows the shapes it needs).

- [x] **Step 2: Implement**

```tsx
"use client";

import { useTranslations } from "next-intl";
import { SectionLabel } from "@hindsight-os/ui";
import { useTask } from "@/lib/api/tasks";
import { useTaskRuns } from "@/lib/api/runs";
import { isLiveStatus } from "@/lib/run-status";
import { LiveRunBlock } from "@/components/runs/live-run-block";
import { TaskConversation } from "@/components/tasks/task-conversation";
import { CommentComposer } from "@/components/tasks/comment-composer";
import { useActorLabel } from "@/components/actor-chip";

/**
 * The agent on a work item: its live run, what it has said, and a box to answer it.
 *
 * `day-zero.html#queue` draws "An agent is on it", and Paperclip's task page is this. The run block, the thread
 * and the composer already exist on the task page. This is them, on the work item, so a person never has to find
 * the task to see the work or to speak to the agent.
 */
export function AgentOnIt({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("workItem");
  const task = useTask(companyId, taskId);
  const runs = useTaskRuns(companyId, taskId);
  const label = useActorLabel(companyId);
  if (!task.data) return null;
  const newest = runs.data?.items[0] ?? null;
  const live = newest ? isLiveStatus(newest.status) : false;
  const agentName = task.data.assignee ? label(task.data.assignee) : null;
  return (
    <section className="flex flex-col gap-3" data-testid="agent-on-it">
      <SectionLabel>{live ? t("agentIsOnIt", { agent: agentName ?? t("anAgent") }) : t("whatTheAgentDid")}</SectionLabel>
      {newest ? <LiveRunBlock run={newest} task={task.data} companyId={companyId} /> : null}
      <TaskConversation companyId={companyId} task={task.data} />
      <CommentComposer companyId={companyId} taskId={taskId} liveRun={live} assigneeName={agentName} />
    </section>
  );
}
```

Open `task-page.tsx` to see how it composes `TaskConversation`, `LiveRunBlock` and `CommentComposer`, and match their props exactly; the prop lists win over this sketch. `TaskConversation` needs `slug` (`task-conversation.tsx:106`): take it from `useCompany().slug` inside `AgentOnIt`. Import `isLiveStatus` from wherever `live-run-block.tsx` imports it.

In `work-item.tsx`, after the ask block: `{work.tasks.find((link) => link.role === "work") ? <AgentOnIt companyId={organization.id} taskId={work.tasks.find((l) => l.role === "work")!.taskId} /> : null}`. The container width for this screen becomes the two-column width (the one `connect` uses) whenever a task is linked.

In `case-page.tsx`, replace the `Work` list (line ~237) with `AgentOnIt` for the first `work` link, keeping the other links as a list under it.

`en.json` `workItem`: `"agentIsOnIt": "{agent} is on it"`, `"whatTheAgentDid": "What the agent did"`, `"anAgent": "An agent"`.

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/work/agent-on-it.tsx apps/web/src/components/work/agent-on-it.test.tsx apps/web/src/components/work/work-item.tsx apps/web/src/components/cases/case-page.tsx apps/web/src/messages/en.json
git commit -m "feat(web): the work item shows the agent on it, and takes a message to it"
```

### Task 5.2: A note on a work item reaches the agent

**Files:**
- Modify: `apps/server/src/services/pipelines.ts` (`note`, ~line 1106; `PipelineServiceDeps.tasks`)
- Modify: `apps/server/src/app.ts:521`
- Test: `apps/server/src/routes/case-work-items.test.ts` (or `pipelines.test.ts`; whichever already files a case and links a task)

- [x] **Step 1: Write the failing test**

```ts
/** A note on a work item is a comment on its work task, so the agent is woken for it. A timeline row wakes nobody. */
it("posts a note to the work task's thread, and queues a wake for its agent", async () => {
  const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
  const task = await ctx.services.tasks.create(companyId, { title: "Read the pages", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, actor);
  const item = await ctx.services.pipelines.create(companyId, { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: null, deliverableTypeId: null, asks: null }, actor);
  await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", actor);
  await ctx.services.pipelines.note(companyId, item.id, "The competitors are Hindsight, Mem0, Zep and Letta.", actor);
  const thread = await ctx.services.tasks.thread(companyId, task.id);
  expect(thread.comments.map((c) => c.body)).toContain("The competitors are Hindsight, Mem0, Zep and Letta.");
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
  expect(wakes.some((w) => w.reason === "commented")).toBe(true);
});
```

Read `services/tasks.ts:625` for `addComment`'s input shape (`TaskCommentCreate`) and the thread reader's name.

- [x] **Step 2: Implement**

`PipelineServiceDeps.tasks` gains `addComment(companyId, taskId, input: TaskCommentCreate, actor: RequestActor, options?): Promise<TaskComment>`. In `note`: after `record(...)`, find the first `work` link (`caseTaskLinks` where `caseId`, role `work`) and, if present and `actor`, call `deps.tasks.addComment(companyId, link.taskId, { body }, actor)`. The timeline row stays; the comment is what wakes the agent.

- [x] **Step 3: Run, typecheck, commit**

```bash
git add apps/server/src/services/pipelines.ts apps/server/src/app.ts apps/server/src/routes/case-work-items.test.ts
git commit -m "feat: a note on a work item wakes the agent on it"
```

### Task 5.3: "Why nothing is running", on the team dashboard

**Files:**
- Create: `apps/web/src/components/teams/why-nothing-runs.tsx`
- Modify: `apps/web/src/components/teams/team-dashboard.tsx` (replace `CauseBar` with it)
- Modify: `apps/web/src/messages/en.json` (`teams`)
- Test: `apps/web/src/components/teams/team-dashboard.test.tsx`

Paperclip: "All agents in this organization are paused: nothing will run. Resume at least one agent to let assigned tasks start. [Review agents]". The dashboard must say the one true reason, in this order, and offer the one fix:

| Condition | Sentence | Action |
| --- | --- | --- |
| a function is `setting_up` | "{function} is still setting up. {n} things wait on you before it starts." | Open the queue |
| every agent on the team is paused | "Every agent on this team is paused. Nothing runs until one is resumed." | Open the agents |
| no routine is enabled and nothing is open | "No routine is on and nothing is open. The team has nothing to do." | Open the routines |
| a function is `paused` | "{function} is paused." | Open the function |
| something waits on the person (existing `CauseBar`) | unchanged | Open the queue |

- [x] **Step 1: Write the failing test**

```ts
it("says the function is still setting up, and counts what waits on the person", async () => {
  render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()] });
  expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("Generated Genius AI is still setting up. 1 thing waits on you before it starts.");
});

it("says every agent is paused", async () => {
  render({ functions: [businessFunction()], groups: [], agents: [agent({ id: ids.cmo, status: "paused" })] });
  expect(await screen.findByTestId("why-nothing-runs")).toHaveTextContent("Every agent on this team is paused.");
});
```

`teamRoutes` needs an `agents` option (`/companies/:id/agents`), add it in `test-fixtures.ts`.

- [x] **Step 2: Implement**

```tsx
"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { functionHref, teamHref } from "@/components/nav-items";

/** The one reason the team is idle, and the one thing that fixes it. Null when it is working. */
export function whyNothingRuns(work: TeamWork, agents: readonly Agent[]): { key: "settingUp" | "allPaused" | "nothingToDo" | "paused"; fn?: string; count?: number; href: string } | null {
  return null; // replaced below
}
```

Write the pure function first so the sentence is testable without a render:

```ts
export function whyNothingRuns(slug: string, work: TeamWork, agents: readonly Agent[], routines: readonly Routine[] | undefined) {
  const settingUp = work.functions.find((fn) => fn.status === "setting_up");
  if (settingUp) return { key: "settingUp" as const, fn: settingUp.name, count: work.waitingCount, href: teamHref(slug, work.team.slug, "waiting") };
  const mine = agents.filter((agent) => work.team.agentIds.includes(agent.id));
  if (mine.length > 0 && mine.every((agent) => agent.status === "paused")) return { key: "allPaused" as const, href: companyHref(slug, "agents") };
  // Before paused on purpose: a team whose only functions are paused has runningCount 0 and gets the paused sentence.
  const on = routines?.filter((r) => r.enabled && work.functions.some((fn) => fn.id === r.businessFunctionId)).length;
  if (on === 0 && work.boardCount === 0 && work.runningCount > 0) return { key: "nothingToDo" as const, href: companyHref(slug, "routines") };
  const paused = work.pausedFunctions[0];
  if (paused) return { key: "paused" as const, fn: paused.name, href: functionHref(slug, paused.slug) };
  return null;
}
```

The routines come from `useRoutines` on the dashboard, which already calls it. They stay out of `TeamWork` and `useTeamWork`: the rail, the queue, the gallery and the board read `useTeamWork` too and none of them needs routines. While `routines` is undefined the `nothingToDo` case returns null, so the dashboard never says "no routine is on" before the routines arrive. (Changed on 2026-10-30 after the code-quality review of Part 5. The first version put `routinesOn` on `TeamWork` and could flash the sentence.)

The component renders the sentence from `teams.whyNothingRuns.<key>` with `{fn}` and `{count}`, and one `Button asChild` to `href` with label `teams.whyNothingRunsAction.<key>`. `data-testid="why-nothing-runs"`. The dashboard draws `WhyNothingRuns` when it has a reason, else the existing `CauseBar` for the "waits on you" case. One bar, never two.

`en.json` `teams`:
```json
"whyNothingRuns": {
  "settingUp": "{fn} is still setting up. {count, plural, one {1 thing waits} other {# things wait}} on you before it starts.",
  "allPaused": "Every agent on this team is paused. Nothing runs until one is resumed.",
  "paused": "{fn} is paused.",
  "nothingToDo": "No routine is on and nothing is open. The team has nothing to do."
},
"whyNothingRunsAction": { "settingUp": "Open the queue", "allPaused": "Open the agents", "paused": "Open the function", "nothingToDo": "Open the routines" }
```

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/teams/why-nothing-runs.tsx apps/web/src/components/teams/team-dashboard.tsx apps/web/src/lib/team-work.ts apps/web/src/components/teams/test-fixtures.ts apps/web/src/components/teams/team-dashboard.test.tsx apps/web/src/messages/en.json
git commit -m "feat(web): the dashboard says why nothing is running"
```

### Task 5.4: Setup progress, as `day-zero.html#team` draws it

**Files:**
- Create: `apps/web/src/components/teams/setup-progress.tsx`
- Modify: `apps/web/src/components/teams/team-dashboard.tsx`
- Modify: `apps/web/src/messages/en.json` (`teams`)
- Test: `apps/web/src/components/teams/team-dashboard.test.tsx`

The mock: "Setting up the YouTube channel: 2 of 8 settled: 2 settled · 4 wait on you · 1 an agent is doing now · 1 blocked until YouTube is connected. The team starts producing on its own as soon as the content direction and the YouTube connection are settled."

The four states of a setup work item, from the case view (`Case.status`, `Case.asks`, `Case.tasks[].taskStatus`):

| State | Rule |
| --- | --- |
| settled | `status === "resolved"` |
| waits on you | `status === "open" && asks !== null` |
| an agent is on it | `status === "open" && asks === null && tasks.some(t => t.taskStatus === "in_progress" \|\| t.taskStatus === "todo")` |
| blocked | `status === "open" && asks === null && tasks.some(t => t.taskStatus === "blocked")` |

- [x] **Step 1: Write the failing test**

```ts
it("counts the four states of setup while a function is still setting up", async () => {
  render({
    functions: [stagedFunction({ status: "setting_up" })],
    cases: [
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41", asks: { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f42", tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Read", taskStatus: "in_progress", role: "work" }] }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-2", taskTitle: "Read", taskStatus: "blocked", role: "work" }] }),
      workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f44", status: "resolved", resolvedAt: "2026-10-30T02:00:00.000Z" }),
    ],
  });
  const panel = await screen.findByTestId("setup-progress");
  expect(panel).toHaveTextContent("1 of 4 settled");
  expect(panel).toHaveTextContent("1 waits on you");
  expect(panel).toHaveTextContent("1 an agent is doing now");
  expect(panel).toHaveTextContent("1 blocked");
});
```

- [x] **Step 2: Implement**

A pure `setupCounts(items: Case[])` in `setup-progress.tsx` returning `{ settled, waitsOnYou, agentOnIt, blocked, total }`, and the panel: a heading `teams.settingUp` with `{fn}`, a bar `settled/total`, the four counts as a row, and the sentence `teams.startsWhen` ("The team starts producing on its own as soon as everything that waits on you is settled."). Render it on the dashboard above the three counts when any function is `setting_up`, once per such function.

`en.json` `teams`: `"settingUp": "Setting up {fn}"`, `"settledOf": "{settled} of {total} settled"`, `"stateSettled": "{count} settled"`, `"stateWaits": "{count, plural, one {# waits} other {# wait}} on you"`, `"stateAgent": "{count} an agent is doing now"`, `"stateBlocked": "{count} blocked"`, `"startsWhen": "The team starts producing on its own as soon as everything that waits on you is settled."`.

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/teams/setup-progress.tsx apps/web/src/components/teams/team-dashboard.tsx apps/web/src/components/teams/team-dashboard.test.tsx apps/web/src/messages/en.json
git commit -m "feat(web): setup progress on the team dashboard, as the mock draws it"
```

---

# Part 6: The Task Board, as the mocks draw it (D10, D11, D12)

Before 2026-10-29 the board was `/c/<slug>/tasks` in board view: status lanes, drag between lanes, the agent's mark on every card, folded empty lanes. It still exists at that address and still works; `components/tasks/task-board.tsx` is untouched by this part. What broke is the row the rail calls Task Board: it pointed at the case table, then at a board with no agents on it.

The team's board, per `day-zero.html#board` and `steady-state.html#board`:

- While a function is `setting_up`: four lanes, BLOCKED / WAITING ON YOU / AN AGENT IS ON IT / SETTLED.
- While it runs: one column per pipeline stage, and a WAITING ON YOU column first when anything is owed.
- Every card: the title, a tag (the ask's verb, the blocker's cause, the stage age), the agent's face, the age.
- Drag a card to a stage it may move to. Group by agent. Routine work today, with what each run did.

### Task 6.1: The case view carries the task's agent and its stall

**Files:**
- Modify: `packages/shared/src/api/cases.ts` (`CaseTaskLink`)
- Modify: `apps/server/src/services/pipelines.ts:306` (the task-link join)
- Test: `apps/server/src/routes/case-work-items.test.ts`

- [x] **Step 1: Write the failing test**

```ts
it("says who has each linked task, and why it is stopped", async () => {
  const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
  const task = await ctx.services.tasks.create(companyId, { title: "Read", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, actor);
  const item = await ctx.services.pipelines.create(companyId, { title: "Read", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: null, deliverableTypeId: null, asks: null }, actor);
  await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", actor);
  await ctx.db.transaction((tx) => ctx.services.blockers.block(tx, { companyId, taskId: task.id, cause: "agent_blocked", params: { agent: agent.name, detail: "No competitors named." } }));
  const view = await ctx.services.pipelines.get(companyId, item.id);
  expect(view.tasks[0]).toMatchObject({ assignee: { kind: "agent", id: agent.id }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } });
});
```

- [x] **Step 2: Implement**

`CaseTaskLink` gains `assignee: Actor.nullable()` and `blocked: z.object({ code: z.string(), params: z.record(z.string(), z.unknown()) }).nullable()`. The join at `pipelines.ts:306` selects `tasks.assigneeKind, tasks.assigneeId, tasks.blockedReasonCode, tasks.blockedReasonParams` too and maps them. Fix the web fixtures (`caseRow` tasks in `cases/test-fixtures.ts` and `teams/test-fixtures.ts`) with `assignee: null, blocked: null`.

- [x] **Step 3: Run, typecheck, commit**

```bash
git add packages/shared/src/api/cases.ts apps/server/src/services/pipelines.ts apps/server/src/routes/case-work-items.test.ts apps/web/src/components/cases/test-fixtures.ts apps/web/src/components/teams/test-fixtures.ts
git commit -m "feat: a work item's task link says who has it and why it stopped"
```

### Task 6.2: The lanes, as a pure function

**Files:**
- Create: `apps/web/src/components/teams/board-lanes.ts`
- Test: `apps/web/src/components/teams/board-lanes.test.ts`

- [x] **Step 1: Write the failing test**

```ts
import { pipeline, stage, stageIds } from "@/components/cases/test-fixtures";
import { workProduct } from "@/components/teams/test-fixtures";
import { boardLanes, cardOf } from "./board-lanes";

describe("the board's lanes", () => {
  it("is the four setup lanes while the function sets up", () => {
    const lanes = boardLanes({ status: "setting_up", stages: pipeline().stages, items: [workProduct({ asks: { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["blocked", "waiting", "agent", "settled"]);
    expect(lanes[1]!.cards).toHaveLength(1);
  });

  it("is one column per stage while it runs, with waiting first when something is owed", () => {
    const lanes = boardLanes({ status: "running", stages: pipeline().stages, items: [workProduct({ stageId: stageIds.working, stageName: "Working" }), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f45", stageId: null, asks: { verb: "do", instruction: "x", confirmLabel: "y" } })] });
    expect(lanes.map((lane) => lane.key)).toEqual(["waiting", stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes[2]!.cards[0]!.title).toBe("Fact sheet for the Ford video");
  });

  it("puts the task's agent and its stall on the card", () => {
    const card = cardOf(workProduct({ tasks: [{ taskId: "t", taskIdentifier: "A-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: { kind: "agent", id: "agent-1" }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } }] }));
    expect(card).toMatchObject({ agentId: "agent-1", state: "blocked", stall: "No competitors named." });
  });
});
```

- [x] **Step 2: Implement**

```ts
import type { BusinessFunctionStatus, Case, PipelineStage } from "@hindsight-os/shared";

export type CardState = "waiting" | "agent" | "blocked" | "settled" | "idle";

export interface BoardCard {
  id: string;
  title: string;
  state: CardState;
  /** The ask's verb, when the person owes it. */
  verb: "decide" | "do" | null;
  /** The agent on the task, when one has it. */
  agentId: string | null;
  /** The sentence the agent wrote when it stopped. */
  stall: string | null;
  taskIdentifier: string | null;
  stageId: string | null;
  since: string;
  item: Case;
}

export interface BoardLane {
  key: string;
  name: string;
  tone: "waiting" | "agent" | "blocked" | "settled" | "stage" | "terminal";
  cards: BoardCard[];
  /** The stage behind a running lane, for drag targets. Null for a setup lane and for waiting. */
  stageId: string | null;
}

/** One card from one work item. The task's state is the card's state; the ask comes first because it is owed. */
export function cardOf(item: Case): BoardCard {
  const work = item.tasks.find((link) => link.role === "work") ?? item.tasks[0] ?? null;
  const blocked = work?.blocked ?? null;
  const state: CardState = item.status !== "open" ? "settled" : item.asks ? "waiting" : blocked ? "blocked" : work && (work.taskStatus === "in_progress" || work.taskStatus === "todo" || work.taskStatus === "in_review") ? "agent" : "idle";
  return {
    id: item.id,
    title: item.title,
    state,
    verb: item.asks?.verb ?? null,
    agentId: work?.assignee?.kind === "agent" ? work.assignee.id : item.claimedByAgentId,
    stall: blocked ? String((blocked.params as { detail?: string }).detail ?? "") || null : null,
    taskIdentifier: work?.taskIdentifier ?? null,
    stageId: item.stageId,
    since: item.enteredStageAt ?? item.createdAt,
    item,
  };
}

const SETUP_LANES: Array<{ key: CardState; tone: BoardLane["tone"] }> = [
  { key: "blocked", tone: "blocked" },
  { key: "waiting", tone: "waiting" },
  { key: "agent", tone: "agent" },
  { key: "settled", tone: "settled" },
];

/**
 * The columns.
 *
 * Setting up: the four lanes of `day-zero.html#board`, every work item in one of them. Running: a column per
 * stage of `steady-state.html#board`, with what the person owes in a first column so it is never buried in a
 * stage. Names come back as keys; the screen puts the words on them.
 */
export function boardLanes(input: { status: BusinessFunctionStatus; stages: readonly PipelineStage[]; items: readonly Case[] }): BoardLane[] {
  const cards = input.items.map(cardOf);
  if (input.status === "setting_up") {
    return SETUP_LANES.map(({ key, tone }) => ({ key, name: key, tone, stageId: null, cards: cards.filter((card) => (key === "agent" ? card.state === "agent" || card.state === "idle" : card.state === key)) }));
  }
  const open = cards.filter((card) => card.state !== "settled");
  const waiting = open.filter((card) => card.state === "waiting");
  const lanes: BoardLane[] = waiting.length > 0 ? [{ key: "waiting", name: "waiting", tone: "waiting", stageId: null, cards: waiting }] : [];
  for (const stage of [...input.stages].sort((a, b) => a.position - b.position)) {
    const mine = open.filter((card) => card.state !== "waiting" && card.stageId === stage.id);
    // A stage lane is terminal or stage. Neither mock recolours a stage because one card in it is blocked.
    lanes.push({ key: stage.id, name: stage.name, tone: stage.isTerminal ? "terminal" : "stage", stageId: stage.id, cards: mine });
  }
  const unstaged = open.filter((card) => card.state !== "waiting" && card.stageId === null);
  if (unstaged.length > 0) lanes.splice(waiting.length > 0 ? 1 : 0, 0, { key: "no-stage", name: "no-stage", tone: "stage", stageId: null, cards: unstaged });
  return lanes;
}
```

- [x] **Step 3: Run, commit**

```bash
git add apps/web/src/components/teams/board-lanes.ts apps/web/src/components/teams/board-lanes.test.ts
git commit -m "feat(web): the board's lanes, from the function's state"
```

### Task 6.3: The board draws the lanes, the faces, and takes a drag

**Files:**
- Modify: `apps/web/src/components/teams/task-board-page.tsx` (rewrite `Board`, `Column`, `WorkCard`)
- Modify: `apps/web/src/messages/en.json` (`taskBoard`)
- Test: `apps/web/src/components/teams/task-board-page.test.tsx`

- [x] **Step 1: Write the failing tests**

Replace the column tests with:

```ts
it("draws the four setup lanes while the function sets up", async () => {
  render({ functions: [stagedFunction({ status: "setting_up" })], cases: [open({ asks: { verb: "do", instruction: "x", confirmLabel: "y" } })] });
  const columns = await screen.findAllByRole("region");
  expect(columns.map((c) => within(c).getByRole("heading").textContent)).toEqual(["Blocked", "Waiting on you", "An agent is on it", "Settled"]);
});

it("puts the agent's face on a card, and the sentence it stopped on", async () => {
  render({ cases: [open({ stageId: stageIds.working, stageName: "Working", tasks: [{ taskId: outputTaskId, taskIdentifier: "ACME-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: { kind: "agent", id: ids.cmo }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } }] })] });
  const card = await screen.findByTestId("board-card");
  expect(within(card).getByRole("img", { name: "Producer" })).toBeInTheDocument();
  expect(within(card).getByText("No competitors named.")).toBeInTheDocument();
});

it("moves a card to the next stage on drop, through the transition the pipeline allows", async () => {
  const { calls } = render({ cases: [open({ stageId: stageIds.triage, stageName: "Triage", nextStages: [{ stageId: stageIds.working, stageName: "Working" }] })] });
  const card = await screen.findByTestId("board-card");
  const target = screen.getByRole("region", { name: "Working" });
  fireEvent.dragStart(card, { dataTransfer: { setData: () => {}, effectAllowed: "move" } });
  fireEvent.dragOver(target, { dataTransfer: { types: ["application/x-hos-case"], dropEffect: "move" } });
  fireEvent.drop(target, { dataTransfer: { getData: () => workProduct().id } });
  await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith(`/cases/${workProduct().id}/transition`))).toBe(true));
});
```

The transition route path: read `apps/web/src/lib/api/cases.ts` `useTransitionCase` for the exact URL and body, and add a `POST` mock route for it in the test. The `agents` route must return `Producer` for `ids.cmo` (`teamRoutes` option from Task 5.3).

- [x] **Step 2: Implement**

Rewrite `Board` to call `boardLanes({ status: fn.status, stages, items: open })` and render one `Column` per lane, with lane names from `taskBoard.lane.<key>` for the setup keys and `waiting` / `no-stage`, else the stage name. `Column` takes `lane` and `onDrop(cardId, stageId)`; it accepts a drop only when `lane.stageId` is non-null and the dragged card's `item.nextStages` names it. Copy the drag handlers from `components/tasks/task-board.tsx:69-85` with the type `application/x-hos-case`. On drop call `useTransitionCase(company.id).mutate({ caseId, toStageId: stageId })`. The input is `{ caseId, toStageId, note? }` (`apps/web/src/lib/api/cases.ts:168`); `stageId` is refused by typecheck.

`WorkCard` renders, per the mock: the title; a tag row (`verb` → `taskBoard.verb.<verb>`, `stall` → the sentence in `text-danger`, else nothing); a foot with `Identity` for `agentId` (name from `useActorLabel`) and `RelativeTime at={since}`; `data-testid="board-card"`. The card's href stays as it is.

Filters: keep All work / Waiting on you / Deliverables / Work products / Blocked. Add a "Group by agent" toggle that, when on, replaces the lanes with one lane per agent on the team (name from the agents list) plus "Nobody", cards by `agentId`.

Keep the horizontal scroll, and add `scroll-pl-6` plus a right fade so the cut-off column reads as scrollable (D12).

`en.json` `taskBoard`: `"lane": { "blocked": "Blocked", "waiting": "Waiting on you", "agent": "An agent is on it", "settled": "Settled", "no-stage": "Not started" }`, `"groupByAgent": "Group by agent"`, `"nobody": "Nobody"`.

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/teams/task-board-page.tsx apps/web/src/components/teams/task-board-page.test.tsx apps/web/src/messages/en.json
git commit -m "feat(web): the Task Board draws the lanes, the faces and the stalls, and takes a drag"
```

### Task 6.4: Routine work today says what each run did

**Files:**
- Modify: `packages/shared/src/api/routines.ts` (`RoutineRun`: `taskStatus`, `summary`)
- Modify: `apps/server/src/services/routines.ts` (`toRun` and its callers join the task's status and its newest run summary)
- Modify: `apps/web/src/components/teams/task-board-page.tsx` (`RoutineWork` rows)
- Modify: `apps/web/src/components/teams/test-fixtures.ts` (`routineRun` gains `taskStatus: null, summary: null`), `apps/web/src/components/routines/routine-page.test.tsx` and `routines-page.test.tsx` (their `RoutineRun` fixtures gain the two fields)
- Test: `apps/server/src/routes/routines.test.ts`, `apps/web/src/components/teams/task-board-page.test.tsx`

The mock: "Daily shorts start: Producer planned the day and started nothing. The bank is over its cap. 13:17 Done". The sentence is the run's `summary` (`runs.summary`, written by the executor when the agent finishes). The state is the task's status.

- [x] **Step 1: Write the failing test (server)**

In `routines.test.ts`, after a fire that materialises a task: set `runs.summary` on a run for that task (insert one through `ctx.services.runs` or the repo), then `GET .../routine-runs` and expect `items[0]` to match `{ taskStatus: "todo", summary: "<the summary>" }`.

- [x] **Step 2: Implement**

`RoutineRun` gains `taskStatus: TaskStatus.nullable()` and `summary: z.string().nullable()`. In `routines.ts`, every select that feeds `toRun` joins `tasks.status` and a lateral/newest `runs.summary` for `tasks.id` (`select ... from runs where task_id = ? order by created_at desc limit 1`). `toRun` takes them.

Web: the row's detail line is `run.summary ?? run.detail`; the right-hand state is `taskStatus` mapped through `tasks.status.<status>` (exists), else the outcome word.

- [x] **Step 3: Run, typecheck, commit**

```bash
git add packages/shared/src/api/routines.ts apps/server/src/services/routines.ts apps/server/src/routes/routines.test.ts apps/web/src/components/teams/task-board-page.tsx apps/web/src/components/teams/task-board-page.test.tsx apps/web/src/components/teams/test-fixtures.ts apps/web/src/components/routines/routine-page.test.tsx apps/web/src/components/routines/routines-page.test.tsx
git commit -m "feat: a routine run says what the agent did"
```

---

# Part 7: Final products

### Task 7.1: Approve all of yours

**Files:**
- Modify: `apps/web/src/components/teams/waiting-page.tsx`
- Modify: `apps/web/src/messages/en.json` (`waiting`)
- Test: `apps/web/src/components/teams/waiting-page.test.tsx`

`steady-state.html#review`: "Approve all 12 of yours". A deliverable in the queue carries a chain whose last step is a pending approval the person decides (`WaitingItem.chain`, `approvalId`). The button decides every pending one, in order, through `decideApproval` from `@/lib/api/approvals`, with a confirm dialog that names the count.

- [x] **Step 1: Write the failing test**

```ts
it("approves every deliverable that waits on the person, after a confirmation that names the count", async () => {
  const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43";
  const { calls } = render(
    { groups: [waitingGroup({ items: [waitingItem(), waitingItem({ case: deliverable({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", status: "open", resolvedAt: null }), chain: [{ approvalId: second, title: "You approve", status: "pending", decidedBy: null, decidedAt: null, createdAt: "2026-10-28T09:00:00.000Z" }] })] })] },
    [
      { path: new RegExp(`/approvals/(${approvalId}|${second})$`), body: approvalDetail() },
      { method: "POST", path: new RegExp("/approvals/.*/approve"), body: approvalDetail() },
    ],
  );
  await userEvent.click(await screen.findByRole("button", { name: "Approve all 2 of yours" }));
  await userEvent.click(screen.getByRole("button", { name: "Approve 2" }));
  await waitFor(() => expect(calls.filter((c) => c.method === "POST" && /approvals\/.*\/approve$/.test(c.url))).toHaveLength(2));
});
```

The builder is the local `approval()` in `apps/web/src/components/review/review-deliverable-page.test.tsx:12`; it is not exported. Copy its shape into `teams/test-fixtures.ts` as `approvalDetail()` and use it in both tests. The route is `POST /companies/{id}/approvals/{approvalId}/approve` with body `{ decisionNote }` (`apps/web/src/lib/api/approvals.ts:43`).

- [x] **Step 2: Implement**

Count the pending approvals the person holds: `groups.flatMap(g => g.items).flatMap(i => i.chain).filter(s => s.status === "pending")`. Render the button only when the count is above zero. The confirm is the existing `Dialog` from `@hindsight-os/ui`.

`decideApproval(companyId, approval, verb, decisionNote)` takes a `DecidableApproval` (`id`, `kind`, `subject`, `payload`), and a chain step carries only `approvalId`. So for each pending step, in order: `const approval = await fetchApproval(companyId, step.approvalId)` then `await decideApproval(companyId, approval, "approve", "")`. On the first failure stop and toast the error. Invalidate `queryKeys.waiting(companyId)` and the cases prefix after the loop.

`en.json` `waiting`: `"approveAll": "Approve all {count} of yours"`, `"approveAllConfirm": "Approve {count}"`, `"approveAllDetail": "Each one goes out as its agent reviewer signed it off. You can ask for a change on any of them first."`.

- [x] **Step 3: Run, typecheck, lint, commit**

```bash
git add apps/web/src/components/teams/waiting-page.tsx apps/web/src/components/teams/waiting-page.test.tsx apps/web/src/messages/en.json
git commit -m "feat(web): approve all of yours"
```

### Task 7.2: Published work sorts the way the mock does

**Files:**
- Modify: `apps/web/src/components/teams/published-work-page.tsx`
- Modify: `apps/web/src/messages/en.json` (`publishedWork`)
- Test: `apps/web/src/components/teams/published-work-page.test.tsx`

`steady-state.html#deliv`: chips "By views / Newest / By percent watched / Below the bar". Facts per deliverable exist (`facts.case_id`); a reading per work item is not yet on the API. Do the two that need no new data: **Newest** (default, `resolvedAt` desc) and **Oldest**. Leave "By views" and "Below the bar" to the measures work and say so in a code comment with the mock's id.

- [x] **Step 1: Test**: two chips, the order flips.
- [x] **Step 2: Implement**: a `sort` state and two `FilterChip`s.
- [x] **Step 3: Commit**: `feat(web): published work, newest first or oldest first`.

### Task 7.3: Publish slots on the function page

**Files:**
- Create: `apps/web/src/components/business-functions/publish-slots.tsx`
- Modify: `apps/server/src/routes/business-functions.ts` (`GET .../business-functions/{id}/slots?day=`)
- Modify: `packages/shared/src/api/business-functions.ts` (`CommitmentSlot` view)
- Modify: `apps/web/src/components/business-functions/business-function-page.tsx`
- Test: `apps/server/src/routes/business-functions.test.ts`, `apps/web/src/components/business-functions/business-function-page.test.tsx`

`steady-state.html#bf`: "Publish slots: Wednesday 28 October, US Central: 08:00 Skipped Nothing approved · 11:00 Skipped Nothing approved · 14:00 Madam C.J. Walker You approved it · 18:00 Open Ford inspectors, if you approve today. Since 19 October the channel skipped 25 of 37 slots."

`commitment_slots` (`slotAt`, `status`, `caseId`, `reason`) and `listCommitmentSlots` in `repos/business-functions.ts:181` already hold this.

- [x] **Step 1: Contract and route**: `CommitmentSlot = { id, slotAt, status, caseId, caseTitle, reason }`; the route lists the function's slots for a day in the commitment's timezone, and the totals `{ skipped, filled }` since the function started.
- [x] **Step 2: Component**: one strip per slot time: the clock, the state word, the title or the reason. Under it, the sentence `businessFunction.slotsSince` with the two counts. Rendered only when `fn.commitment?.kind === "clock_slot"`.
- [x] **Step 3: Tests, typecheck, commit**: `feat: today's publish slots on the function page`.

---

# Part 8: The catalog says what the team does

### Task 8.1: Every solution says what the team does about each number

**Files:**
- Modify: 14 files under `packages/shared/src/solutions/`
- Test: `packages/shared/src/solutions/the-twelve.test.ts`

- [x] **Step 1: Write the failing test**

```ts
/** A metric name alone tells a person nothing. Every REPORTS line says what the team does about it. */
it("says what the team does about every number it reports", () => {
  for (const solution of Object.values(SOLUTIONS)) {
    for (const report of solution.reports) expect(report.does, `${solution.key}/${report.name}`).toMatch(/^Agents will /);
  }
});
```

- [x] **Step 2: Write the sentences**

One per report, in the voice the Boss set for YouTube ("Agents will build a content strategy to get more views."). Drafts; the Boss reads them before they ship:

| Solution | Report | does |
| --- | --- | --- |
| watch-competitors | Battlecards published | Agents will keep one current card per competitor and publish each change. |
| watch-competitors | Battlecards published with no human touch | Agents will write cards that pass review without a correction. |
| watch-competitors | Days from a change to a published card | Agents will read each competitor daily and publish the change the same day. |
| grow-organic-traffic | Clicks from search | Agents will write the pages people search for and fix the ones that slipped. |
| grow-organic-traffic | Average position | Agents will rewrite the pages that rank on page two until they rank on page one. |
| turn-visitors-into-customers | Visitor to signup rate | Agents will run one test at a time on the page visitors land on and keep what wins. |
| turn-visitors-into-customers | Signups | Agents will raise the rate, and the count follows. |
| book-qualified-meetings | Meetings booked | Agents will find the people worth talking to and write to them until one is booked. |
| book-qualified-meetings | Reply rate | Agents will rewrite the first message until more people answer it. |
| run-social-media | Followers | Agents will post what the account's readers share and read every comment. |
| run-social-media | Engagement rate | Agents will keep the posts that get replies and drop the ones that do not. |
| write-and-send-the-newsletter | Open rate | Agents will write subject lines readers open and test each one. |
| write-and-send-the-newsletter | Subscribers | Agents will keep the list growing faster than it shrinks. |
| answer-support-tickets | First reply time | Agents will answer every ticket within the hour. |
| answer-support-tickets | Tickets closed without a person | Agents will close what they can and hand the rest to you with the answer drafted. |
| keep-documentation-up-to-date | Pages behind the code | Agents will read every merged change and rewrite the page it touched. |
| keep-documentation-up-to-date | Open documentation issues | Agents will answer each one with a fixed page. |
| order-to-cash | Days from close to cash | Agents will send the invoice the day the deal closes and chase it until it is paid. |
| process-vendor-invoices | Days from invoice to payment | Agents will file each invoice the day it arrives and get it approved before it is due. |
| process-vendor-invoices | Invoices paid late | Agents will chase the approval before the due date, not after. |
| onboard-new-employees | Days to first week done | Agents will have the accounts, the meetings and the reading ready before the first day. |
| screen-and-schedule-job-applicants | Days from application to interview | Agents will read each application the day it arrives and book the interview the same week. |
| look-for-investment-opportunities | Memos written | Agents will read the sources weekly and write a memo on each company worth one. |

Where a report name in a file differs from this table, write the sentence for the report that is there; where a solution has a report the table does not name, write one in the same shape. The name of the report must not change.

- [x] **Step 3: Run, commit**

```bash
git add packages/shared/src/solutions packages/shared/src/solutions/the-twelve.test.ts
git commit -m "feat: every solution says what the team does about each number"
```

### Task 8.2: The detail page names the organization and lists what setup needs

**Files:**
- Modify: `apps/web/src/components/catalog/solution-detail.tsx`
- Modify: `apps/web/src/components/catalog/catalog-page.tsx`
- Modify: `apps/web/src/messages/en.json` (`catalog`)
- Test: `apps/web/src/components/catalog/solution-detail.test.tsx`, `catalog-page.test.tsx`

- [x] **Step 1: Tests**

```ts
it("names the organization the team is built into, and the way back to it", async () => {
  render();
  expect(await screen.findByText("Building in Acme")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to Acme" })).toHaveAttribute("href", "/c/acme");
});

it("lists what setup needs from the person, by kind", async () => {
  render();
  expect(await screen.findByText("1 question to answer and 2 accounts to connect.")).toBeInTheDocument();
});
```

(`company()` in `apps/web/src/test/fixtures.ts:145` is named "Acme Video" with slug `acme`, so the texts are "Building in Acme Video" and "Back to Acme Video".)

- [x] **Step 2: Implement**

Both pages: a top bar above the breadcrumb, `text-[12px] text-muted-foreground`: `catalog.buildingIn` ("Building in {name}") and a `Link` to `/c/${slug}` with `catalog.backTo` ("Back to {name}"). The detail page's CTA line replaces `needsYou` with `catalog.setupNeeds`: `"{asks, plural, =0 {} one {1 question to answer} other {# questions to answer}}{both, select, yes { and } other {}}{connections, plural, =0 {} one {1 account to connect} other {# accounts to connect}}."` computed from `entry.startingWork.asks.length` and `tally.connections.length`.

- [x] **Step 3: Run, typecheck, lint, commit**: `feat(web): the catalog names the organization and what setup needs`.

### Task 8.3: Search finds competitor from competitive, and a miss offers a way out

**Files:**
- Create: `apps/web/src/components/catalog/search.ts`
- Modify: `apps/web/src/components/catalog/catalog-page.tsx`
- Modify: `apps/web/src/messages/en.json` (`catalog`)
- Test: `apps/web/src/components/catalog/search.test.ts`, `catalog-page.test.tsx`

- [x] **Step 1: Tests**

```ts
import { matches, stem } from "./search";

it("stems the endings a person types", () => {
  expect(stem("competitive")).toBe("compet");
  expect(stem("competitors")).toBe("compet");
  expect(stem("battlecards")).toBe("battlecard");
});

it("matches on any stemmed word of the name, the one line or the category", () => {
  const item = { name: "Watch competitors and keep battlecards current", oneLine: "Reads what each competitor changed.", category: "sales" as const };
  expect(matches("competitive", item)).toBe(true);
  expect(matches("battlecard", item)).toBe(true);
  expect(matches("sales", item)).toBe(true);
  expect(matches("youtube", item)).toBe(false);
});
```

- [x] **Step 2: Implement**

```ts
import type { SolutionCategory } from "@hindsight-os/shared";

/** The endings a person types that the catalog's words do not carry: competitive, competitors, battlecards. */
const ENDINGS = ["itive", "itors", "itor", "ings", "ing", "ers", "er", "ies", "es", "s", "ed"];

export function stem(word: string): string {
  const w = word.toLowerCase();
  for (const ending of ENDINGS) if (w.length > ending.length + 3 && w.endsWith(ending)) return w.slice(0, -ending.length);
  return w;
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);

/** True when every word the person typed is the start of some word in the entry. */
export function matches(needle: string, item: { name: string; oneLine: string; category: SolutionCategory }): boolean {
  const typed = words(needle);
  if (typed.length === 0) return true;
  const haystack = [...words(item.name), ...words(item.oneLine), stem(item.category)];
  return typed.every((w) => haystack.some((h) => h.startsWith(w)));
}
```

`stem("competitive")`: "competitive".endsWith("itive") → "compet". `stem("competitors")` → "compet". `stem("battlecards")` → "battlecard". Check the test passes before adjusting the list.

`catalog-page.tsx`: replace the `.includes(needle)` filter with `matches(query, item)`. The no-match state becomes a card: `catalog.nothingMatches` plus two buttons, `catalog.clearSearch` (clears the box) and `catalog.seeEvery` (clears both the box and the category).

- [x] **Step 3: Run, typecheck, lint, commit**: `feat(web): the catalog search finds the word a person meant`.

### Task 8.4: Small copy and layout defects (D6, D7, D8, D9, D13, D14, D15)

**Files:** `apps/web/src/components/teams/waiting-card.tsx`, `apps/web/src/components/work/work-item.tsx`, `apps/web/src/components/shell/team-rail.tsx`, `apps/web/src/messages/en.json`, `apps/web/src/app/[locale]/c/[slug]/cases/[id]/page.tsx`

One commit per line. Each gets a test where the file already has a test.

- [x] D6: `WaitingCard` renders `ApprovalChain` only when `item.chain.length > 0`; the "Nobody has sent this for approval" sentence goes.
- [x] D7: `Decide`: the placeholder is `workItem.answerPlaceholder` ("What do you want? One line is enough."); the `Do` note placeholder stays optional. `Decide`'s button is already disabled while empty; `Do`'s confirm stays enabled (a confirmation needs no words).
- [x] D8: after `send` succeeds, `toast.success(t("answered"))` with `"answered": "Answered. The team has it."`, then navigate.
- [x] D9: `WorkItem`'s one-column width becomes `max-w-[960px]`; the `Decide` screen gains the right column from `day-zero.html#ask` ("How this got here": the work item's events, and "What your answer starts": `ask.options`' detail, from `useCaseEvents`).
- [x] D13: `WaitingCard`: the article is `relative`, the title link gets `after:absolute after:inset-0`.
- [x] D14: `team-rail.tsx`: the team row gets `title={work.team.name}`; the function rows drop the team's words when the function name starts with them (`fn.name.startsWith(work.team.name) ? fn.name.slice(work.team.name.length).trim() || fn.name : fn.name`).
- [x] D15: the page title for `cases/[id]` becomes `workItem.title` ("Work item"); the route segment stays.

```bash
git commit -m "fix(web): the small things the walk found"
```

---

# Part 9: Prove it

### Task 9.1: The walk, again

Not a code task. Repeat `docs/superpowers/specs/2026-10-30-paperclip-vs-hotsauce-one-job.md` on the dev server with a throwaway organization and `watch-competitors`:

1. Create the organization. The catalog names it and offers the way back.
2. Search `competitive`. The card is there.
3. Build the team. Four work items wait; two agents are on it within a minute, visible on the queue and the board.
4. Answer the two questions. The toast says so. The `answers` document holds both.
5. Decline Slack and Notion. The function is `running`. The dashboard says nothing waits.
6. The Watcher runs. Its prompt names the function and carries the answers. It does not ask who the competitors are.
7. When an agent asks a question, it is in Needs you within one poll, and the answer is given on the task.
8. The board shows every card with its agent's face.

Write what you saw into a new section at the end of the spec, with the organization's slug and the run ids. Then delete the organization.

---

## What this plan leaves out, on purpose

Tasks 7.2, 7.3 and 5.4 come from the mocks, not from the defect list D1 to D15. They are in because the plan's job is the mocks; drop them first if the Boss wants the defects alone.

- Renaming `/companies/` in the API, the `companies` table, `useCompany` and the `/c/` URL segment. No person reads them.
- "By views" and "Below the bar" on the gallery. They need a reading per deliverable, which the measures work owns.
- "What the team learned" on the function page. There is no learnings row per function yet.
- Named approvers and the People tab of `steady-state.html#gov`. UX spec section 7 puts them out of scope.
- A dedicated screen for an agent's question. The task page already has the card; the queue now reaches it.
- The agent proposing a plan before anything is created, as Paperclip does. The catalog is the plan; the detail page is the approval. Whether that holds is the Boss's call after Part 9.
