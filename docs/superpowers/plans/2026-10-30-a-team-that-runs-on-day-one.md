# A team that runs on day one: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person builds a team from the catalog on any harness, answers the questions, and sees cards in front of them the same hour, with every stall named on the screen they are looking at.

**Architecture:** Seven parts. Parts 1 to 4 fix the plumbing the 2026-10-30 battlecards run found: the pick keeps a model the harness cannot run, a wake from the agent page carries no task, a hand-filed task carries no team documents, and an answered setup wakes nobody. Part 5 puts handed-over work where the person looks. Part 6 is copy. Part 7 repeats the run.

**Tech Stack:** TypeScript, Hono + Drizzle on the server (`apps/server`), Next.js + next-intl + TanStack Query on the web (`apps/web`), Zod schemas in `packages/shared`, Vitest on the server, Jest + Testing Library on the web.

---

## Read before any task

- `docs/superpowers/specs/2026-10-30-battlecards-hotsauce-vs-paperclip.md`: the run this plan acts on. Section 3 names the four stops. Section 8 lists the recommendations by number; each task below names the one it does.
- `docs/superpowers/archive/plans/2026-10-30-the-experience-in-the-mocks.md`: the plan that landed before this one. Its "Rules for every task" hold here too.
- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md` section 6.

## Rules for every task

- Write the failing test first. Run it. Watch it fail. Then write the code.
- `pnpm typecheck` prints nothing on failure. Read the exit code. Never pipe it into `head`.
- One commit per task unless the task says otherwise. No `Co-Authored-By` trailer.
- Every string a person reads lives in `apps/web/src/messages/en.json`. Run `pnpm lint:words` before every commit.
- Do not use the words company, objective, key result, assumption, workstream, Chief of Staff in new text. The organization is an organization.
- Sentences under twenty words. No em dashes.

## File map

| File | Responsibility |
| --- | --- |
| `apps/server/src/services/harness-model.ts` (new) | One pure rule: which model a hire gets under a harness. |
| `apps/server/src/services/solutions.ts` | The pick. Uses the rule above. |
| `apps/server/src/app.ts` | Wires the harness model lookup into the solution service. |
| `apps/server/src/services/agents.ts` | `wakeup` picks the agent's open task when none is named. |
| `apps/server/src/repos/function-of-task.ts` | Falls back to the assignee's team's function. |
| `apps/server/src/services/pipelines.ts` | An answered setup wakes the agents on the function's open tasks. |
| `apps/server/src/services/artifacts.ts`, `apps/server/src/routes/artifacts.ts` | The gallery filters by task and by agent. |
| `packages/shared/src/solutions/watch-competitors.ts` | A second BEGINS line: the first card per competitor. `firstOutputWithin`. |
| `apps/web/src/components/catalog/solution-detail.tsx` | Says what each role runs under the chosen harness. Shows when the first output arrives. |
| `apps/web/src/components/agents/harness-form.tsx` | Saving the form on a stopped agent clears the stop. |
| `apps/web/src/components/teams/why-nothing-runs.tsx` | A stopped agent is the first reason nothing runs. |
| `apps/web/src/components/teams/team-dashboard.tsx` | The stopped count on the tile. A "Handed over" section. |
| `apps/web/src/components/teams/published-work-page.tsx` | The empty state counts what is handed over and not published. |
| `apps/web/src/components/tasks/task-conversation.tsx`, `apps/web/src/components/tasks/artifact-entry.tsx` (new) | A handed-over document is a card in the thread. |
| `apps/web/src/lib/api/artifacts.ts` | `useArtifacts` takes `taskId` and `agentId`. |
| `apps/server/src/adapters/codex-local/index.ts` | The three model descriptions. |
| `apps/web/src/messages/en.json` | Every new sentence. |

---

# Part 1: Build a team that can run (recommendations 4, 5, 6)

### Task 1.1: The pick keeps a role's model only when the harness has it

The pick copies the role's model name into the harness config whatever the harness is (`apps/server/src/services/solutions.ts:476`). `watch-competitors` names `opus` and `sonnet`. Under Codex the run fails at setup. The rule: the person's pick wins; else the role's model when the harness lists it; else nothing, so the CLI's default applies. A harness that lists no models (fake, process, http) keeps the role's name, because there is nothing to check it against.

**Files:**
- Create: `apps/server/src/services/harness-model.ts`
- Test: `apps/server/src/services/harness-model.test.ts`
- Modify: `apps/server/src/services/solutions.ts:53-74` (deps) and `:469-477` (`harnessFor`)
- Modify: `apps/server/src/app.ts:582-597`

- [ ] **Step 1: Write the failing test**

```ts
import { modelForHire } from "./harness-model";

describe("the model a hire runs under a harness", () => {
  it("takes the person's pick over everything", () => {
    expect(modelForHire({ picked: "gpt-5.6-luna", role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-luna"] })).toBe("gpt-5.6-luna");
  });
  it("keeps the role's model when the harness lists it", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["fable", "opus", "sonnet", "haiku"] })).toBe("sonnet");
  });
  it("drops the role's model when the harness lists models and this is not one of them", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-terra"] })).toBeNull();
  });
  /** fake, process and http list nothing. There is nothing to check the role's name against, so it stays. */
  it("keeps the role's model when the harness lists no models", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: [] })).toBe("sonnet");
  });
  it("answers null when the role names no model and nobody picked one", () => {
    expect(modelForHire({ picked: null, role: "", known: ["gpt-5.6-sol"] })).toBeNull();
  });
});
```

- [ ] **Step 2: Run it**

Run: `cd apps/server && npx vitest run src/services/harness-model.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Write the rule**

`apps/server/src/services/harness-model.ts`:

```ts
/**
 * The model a hire runs.
 *
 * The person's pick wins. Else the role's model, when the harness lists it. Else nothing, and the CLI's own
 * default applies. A harness that lists no models keeps the role's name: there is nothing to check it against.
 *
 * This exists because a pick under Codex kept the role's `sonnet` and every run failed at setup, and no screen
 * a person uses said so.
 */
export function modelForHire(input: { picked: string | null | undefined; role: string; known: readonly string[] }): string | null {
  if (input.picked) return input.picked;
  if (!input.role) return null;
  if (input.known.length === 0) return input.role;
  return input.known.includes(input.role) ? input.role : null;
}
```

- [ ] **Step 4: Run it**

Expected: 5 passed.

- [ ] **Step 5: Thread it through the pick**

In `apps/server/src/services/solutions.ts`, add to `SolutionServiceDeps` after `defaultHarness`:

```ts
  /** The model ids a harness lists, or [] when it lists none. The pick drops a role's model the harness cannot run. */
  harnessModels: (kind: string) => Promise<readonly string[]>;
```

Replace `harnessFor` (lines 474 to 477) with:

```ts
    const known = await deps.harnessModels(harness.kind);
    const harnessFor = (hire: Hire) => {
      const model = modelForHire({ picked: input.harness?.model, role: hire.model, known });
      return { kind: harness.kind, config: { ...harness.config, ...(model ? { model } : {}), effort: hire.role.effort } };
    };
```

Import `modelForHire` from `./harness-model`. `known` is read once per pick, before the hire loop, so a slow adapter is asked once.

In `apps/server/src/app.ts` after the `defaultHarness` line:

```ts
    harnessModels: async (kind) => {
      const adapter = registry.get(kind);
      if (!adapter?.listModels) return [];
      const models = await adapter.listModels({}).catch(() => []);
      return models.map((m) => m.id);
    },
```

Check the test harness in `apps/server/src/test/harness.ts` builds the solution service through `createApp` and so gets this dep. If it builds the service itself, give it `harnessModels: async () => []`.

- [ ] **Step 6: Typecheck and run the pick tests**

Run: `pnpm typecheck; echo EXIT=$?` then `cd apps/server && npx vitest run src/services/solutions.test.ts`
Expected: EXIT=0. The existing "hires each instance on the model and the effort the solution declares" test still passes, because the test registry's harness lists no models.

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/services/harness-model.ts apps/server/src/services/harness-model.test.ts apps/server/src/services/solutions.ts apps/server/src/app.ts
git commit -m "fix(server): the pick keeps a role's model only when the harness has it"
```

### Task 1.2: The harness section says what each role runs under the chosen harness

`catalog.runsOn.perRoleDefault` reads "Each role runs the model its job asks for. Pick one for the whole team." Under Codex that was false: none of the entry's role models exist there. The line renders in `runs-on.tsx:114`. `RunsOn` does not know the solution, so it takes the role models as a prop.

**Files:**
- Modify: `apps/web/src/components/catalog/runs-on.tsx:42` (props) and `:114` (the line)
- Modify: `apps/web/src/components/catalog/solution-detail.tsx:179` (the one `<RunsOn ... />`)
- Modify: `apps/web/src/messages/en.json:3660` (`catalog.runsOn`)
- Test: `apps/web/src/components/catalog/solution-detail.test.tsx`

Note: `catalog.runsOn.harnessDefault` already exists and reads "Default" (`en.json:3661`, used at `runs-on.tsx:137` as the label of the empty model option). Do not reuse that key. The new key is `runsOn.harnessRunsForAll`.

- [ ] **Step 1: Write the failing test**

Read how the file's existing harness tests choose a harness first (`grep -n "claude_local\|radio" apps/web/src/components/catalog/solution-detail.test.tsx | head`). `detectedHarness` comes from `@/components/catalog/test-fixtures:135`. Then add:

```tsx
/** Under a harness that lists other models, the roles' Claude names are not sent. The line says so before the click. */
it("says every role runs the harness default when the harness has none of the roles' models", async () => {
  const codex = detectedHarness({ kind: "codex_local", label: "Codex", status: "ready", models: [{ id: "gpt-5.6-sol", detail: "" }, { id: "gpt-5.6-terra", detail: "" }], defaultModel: "gpt-5.6-terra" });
  render("publish-a-daily-video", { harnesses: [detectedHarness(), codex] });
  await userEvent.click(await screen.findByRole("radio", { name: /Codex/ }));
  expect(await screen.findByText("Under Codex every role runs gpt-5.6-terra. Pick a model to change that for the whole team.")).toBeInTheDocument();
});
```

Check the harness cards' role with `read_page`-style inspection of the component, or by reading `runs-on.tsx` around line 80. If they are buttons rather than radios, click by name.

- [ ] **Step 2: Run it**

Run: `cd apps/web && npx jest src/components/catalog/solution-detail.test.tsx -t "harness default"`
Expected: FAIL, the text is not found.

- [ ] **Step 3: Implement**

`runs-on.tsx:42`, add one prop:

```tsx
export function RunsOn({ companyId, value, onChange, className, roleModels = [] }: { companyId: string; value: RunsOnChoice | null; onChange: (next: RunsOnChoice) => void; className?: string; roleModels?: readonly string[] }) {
```

At line 114, replace the `perRoleDefault` branch:

```tsx
const known = current.models.map((model) => model.id);
// The roles name models this harness does not have, so every one of them falls to the harness default. Saying it
// here is the difference between a team that runs and a team whose every run fails at setup.
const noneKnown = roleModels.length > 0 && !roleModels.some((model) => known.includes(model));
const line = value?.model ? t("appliesToEveryone") : noneKnown ? t("harnessRunsForAll", { harness: current.label, model: current.defaultModel ?? known[0] ?? "" }) : t("perRoleDefault");
```

Render `{line}` in the span.

`solution-detail.tsx:179`: `<RunsOn companyId={organization?.id ?? ""} value={runsOn} onChange={setRunsOn} roleModels={entry.roles.flatMap((role) => role.models ?? [])} />`. Check the field name on `SolutionRole` first: `grep -n "models" packages/shared/src/api/solutions.ts`.

`en.json`, inside `catalog.runsOn`, beside `perRoleDefault`:

```json
"harnessRunsForAll": "Under {harness} every role runs {model}. Pick a model to change that for the whole team."
```

- [ ] **Step 4: Run the catalog tests, typecheck, lint words, commit**

```bash
cd apps/web && npx jest src/components/catalog && cd ../.. && pnpm typecheck; echo EXIT=$?; pnpm lint:words
git add apps/web/src/components/catalog/runs-on.tsx apps/web/src/components/catalog/solution-detail.tsx apps/web/src/components/catalog/solution-detail.test.tsx apps/web/src/messages/en.json
git commit -m "fix(web): the harness section says what each role runs under the chosen harness"
```

### Task 1.3: Saving the harness on a stopped agent starts it again

After the person fixed the model, they also had to find Wake. `POST /agents/{id}/clear-error` already clears the blocker and wakes the agent for its open tasks (`apps/server/src/services/agents.ts:512`). The save calls it when the agent is stopped by its setup.

The save lives in `harness-section.tsx:68`, not in `harness-form.tsx`: the form is 45 lines of fields and knows no agent. Two codes mean "the coding tool refused this setup": `setup_invalid` and `setup_invalid_default` (`packages/shared/src/api/blockers.ts:76-79`). The field is `code` (`blockers.ts:134`).

**Files:**
- Modify: `apps/web/src/components/agents/harness-section.tsx:68`
- Test: `apps/web/src/components/agents/agent-page.test.tsx` (beside "renders the harness's fields from the registry's schema and saves them", line 145)

- [ ] **Step 1: Write the failing test**

Copy the shape of the test at line 145. The agent needs a harness, because `writer()` has none, and a blocked reason:

```tsx
/** The person changed the setup the run refused. Saving is the fix, so the save also clears the stop and starts the agent. */
it("clears a setup stop and starts the agent when the harness is saved", async () => {
  const user = userEvent.setup();
  let current = writer({ harness: { kind: "process", config: {} }, runtime: { ...writer().runtime, blockedReason: blocked("setup_invalid", { agent: "Wren Ito", detail: "The 'sonnet' model is not supported" }) } });
  const calls = mockFetch([
    ...routes(current).filter((r) => r.path !== agentPath),
    { path: agentPath, body: () => current },
    { method: "PATCH", path: agentPath, body: (body: unknown) => (current = writer({ ...current, ...(body as Partial<ReturnType<typeof writer>>) })) },
    { method: "POST", path: `${agentPath}/clear-error`, body: () => (current = writer({ ...current, runtime: { ...current.runtime, blockedReason: null } })) },
  ]);
  renderWithProviders(<AgentPage agentId={ids.writer} section="harness" />, { company: company() });
  await user.type(await screen.findByLabelText("Command"), "/usr/local/bin/my-agent");
  await user.click(screen.getByRole("button", { name: "Save harness" }));
  await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/clear-error"))).toBe(true));
});
```

`blocked` is exported from `@/test/fixtures:464`. Add it to this file's imports. Use the `process` harness, whose Command field is a text input: the Claude harness's Model field is a Select (`fixtures.ts:570`), so `userEvent.clear` would not work on it.

- [ ] **Step 2: Run it**

Run: `cd apps/web && npx jest src/components/agents/agent-page.test.tsx -t "clears a setup stop"`
Expected: FAIL, no POST to clear-error.

- [ ] **Step 3: Implement**

In `harness-section.tsx`, import `useClearAgentError` from `@/lib/api/agents` beside the existing `usePatchAgent`, and add `const clearError = useClearAgentError(agent.companyId, agent.id);`. Then at line 68:

```tsx
onClick={() =>
  patch.mutate(
    { harness: { kind, config } },
    {
      onSuccess: () => {
        toast.success(t("saved"));
        // The setup the run refused is the setup they just changed. Clearing the stop also wakes the agent
        // for its open tasks, so nobody has to find the Wake button after a fix.
        const code = agent.runtime.blockedReason?.code;
        if (code === "setup_invalid" || code === "setup_invalid_default") clearError.mutate();
      },
    },
  )
}
```

Check `useClearAgentError`'s argument order in `apps/web/src/lib/api/agents.ts`.

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd apps/web && npx jest src/components/agents && cd ../.. && pnpm typecheck; echo EXIT=$?
git add apps/web/src/components/agents/harness-section.tsx apps/web/src/components/agents/agent-page.test.tsx
git commit -m "fix(web): saving the harness on a stopped agent starts it again"
```

### Task 1.4: A wake from the agent page carries the agent's open task

The Wake button posts `{}` (`apps/web/src/lib/api/agents.ts:31`). The run gets no task, so the prompt gets no function and no documents, and the Watcher asked for names it had. When no task is named, the server wakes the newest open task the agent holds.

The statuses match `clearError` (`agents.ts:518`): `todo` and `in_progress`. A blocked task is left alone, because the blocker is the thing to clear and `clear-error` is the path that clears it.

**Files:**
- Modify: `apps/server/src/services/agents.ts:537-554` (`wakeup`)
- Test: `apps/server/src/routes/agent-controls.test.ts` (the wakeup tests are at lines 16 and 25)

- [ ] **Step 1: Write the failing test**

The file's fixtures are `hireAgent(ctx, companyId, body)` and `createTask(ctx, companyId, { title, assignee, status })` from `../test/fixtures`.

```ts
/** A wake with no task from the agent page carries the agent's own open task, so the run gets the task's documents. */
it("wakes the agent on its newest open task when the body names none", async () => {
  const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
  await createTask(ctx, companyId, { title: "Older", assignee: { kind: "agent", id: agent.id }, status: "todo" });
  const newer = await createTask(ctx, companyId, { title: "Newer", assignee: { kind: "agent", id: agent.id }, status: "todo" });
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, {});
  expect(res.status).toBe(202);
  expect(((await res.json()) as { wake: { taskId: string | null } | null }).wake?.taskId).toBe(newer.id);
});
```

- [ ] **Step 2: Run it**

Run: `cd apps/server && npx vitest run src/routes/agent-controls.test.ts -t "newest open task"`
Expected: FAIL, `taskId` is null.

- [ ] **Step 3: Implement**

In `wakeup`, after the `load` line and the `findTask` check:

```ts
      let taskId = input.taskId;
      if (!taskId && input.reason === "manual") {
        // The agent page's Wake names no task. A run with no task gets no function and no documents, which is how
        // a Watcher came to ask for a competitor list that was already written down. The newest open task the
        // agent holds is what a person pressing Wake means. The statuses match `clearError`.
        // `listOpenTasksForAgent` orders by id, and an id is a uuid v7, so the last one is the newest. Two tasks
        // made in the same millisecond still order, which a `createdAt` sort would not.
        const open = (await listOpenTasksForAgent(db, companyId, id)).filter((task) => task.status === "todo" || task.status === "in_progress");
        taskId = open.at(-1)?.id ?? null;
      }
```

Pass `taskId` instead of `input.taskId` to `deps.wakes.enqueue`. `listOpenTasksForAgent` is already imported in this file (`agents.ts:44`) and lives at `repos/tasks.ts:205`.

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd apps/server && npx vitest run src/routes/agent-controls.test.ts && cd ../.. && pnpm typecheck; echo EXIT=$?
git add apps/server/src/services/agents.ts apps/server/src/routes/agent-controls.test.ts
git commit -m "fix(server): a wake with no task carries the agent's newest open task"
```

---

# Part 2: The team's screens tell the truth (recommendations 1, 2)

### Task 2.1: A stopped agent is the first reason nothing runs

The team dashboard said "Nothing waits on you" and "1 of 1 running" through two setup failures. The agent list already carries `runtime.blockedReason` for every agent. A blocked agent on the team becomes the first reason in `whyNothingRuns`, named, with its own sentence and a link to its page. The Functions running tile's sub-line counts stopped agents.

**Files:**
- Modify: `apps/web/src/components/teams/why-nothing-runs.tsx`
- Modify: `apps/web/src/components/teams/team-dashboard.tsx:114`
- Modify: `apps/web/src/messages/en.json:3334-3335` and `:3364-3375`
- Test: `apps/web/src/components/teams/team-dashboard.test.tsx` (the "why nothing is running" block at line 196)

- [ ] **Step 1: Write the failing tests**

```tsx
/** The run failed at setup. Nothing on the team's screens said so. The agent is the first reason, by name. */
it("says an agent on the team is stopped, with its sentence, before any other reason", async () => {
  const stopped = agent({ name: "Wren Ito", runtime: { ...agent().runtime, blockedReason: blocked("setup_invalid", { agent: "Wren Ito", detail: "The 'sonnet' model is not supported" }) } });
  render({ functions: [businessFunction({ status: "setting_up" })], groups: [waitingGroup()], agents: [stopped] });
  const why = await screen.findByTestId("why-nothing-runs");
  expect(why).toHaveTextContent("Wren Ito is stopped. Wren Ito's coding tool refused its setup: The 'sonnet' model is not supported. Change its setup on the agent page, then start it again.");
  expect(within(why).getByRole("link", { name: "Open the agent" })).toHaveAttribute("href", `/c/acme/agents/${stopped.id}`);
  expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 agent stopped");
});
```

`blocked` is exported from `@/test/fixtures:464`. Check `agent().runtime` is spreadable in this file's imports.

The tile assertion works because `StatTile` puts the label, the value and the sub-line under one parent (`packages/ui/src/components/stat-tile.tsx:31-45`), which is how the existing "1 of 1" assertion reads.

- [ ] **Step 2: Run it**

Run: `cd apps/web && npx jest src/components/teams/team-dashboard.test.tsx -t "stopped"`
Expected: FAIL, the bar says the function is setting up.

- [ ] **Step 3: Implement**

`why-nothing-runs.tsx`: add to the union `| { key: "stopped"; agent: string; sentence: string; href: string }`. In `whyNothingRuns`, before the `settingUp` check:

```ts
  const mine = agents.filter((agent) => work.team.agentIds.includes(agent.id));
  // A run that failed at setup, or an agent with an error, stops before anything else can be the reason.
  const stopped = mine.find((agent) => agent.runtime.blockedReason !== null && agent.status !== "paused");
  if (stopped) return { key: "stopped", agent: stopped.name, sentence: renderBlockedSentence(stopped.runtime.blockedReason!), href: companyHref(slug, `agents/${stopped.id}`) };
```

Move the existing `mine` line up so it is declared once. Import `renderBlockedSentence` from `@/lib/blocked-reason`. In `WhyNothingRunsBar`, add the branch `why.key === "stopped" ? t("whyNothingRuns.stopped", { agent: why.agent, sentence: why.sentence })`.

Export a helper for the tile:

```ts
/** The agents on this team that a blocker stops. The tile's sub-line counts them. */
export function stoppedAgents(work: TeamWork, agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => work.team.agentIds.includes(agent.id) && agent.runtime.blockedReason !== null && agent.status !== "paused");
}
```

`team-dashboard.tsx:114`: `sub={stopped.length > 0 ? t("functionsStopped", { count: stopped.length }) : t("functionsSub", { paused: team.pausedFunctions.length })}` with `const stopped = stoppedAgents(team, agents.data ?? []);` above the return.

`en.json`, in `teams`:

```json
"functionsStopped": "{count, plural, one {1 agent stopped} other {# agents stopped}}",
```

In `teams.whyNothingRuns`: `"stopped": "{agent} is stopped. {sentence}"`. In `teams.whyNothingRunsAction`: `"stopped": "Open the agent"`.

- [ ] **Step 4: Run, typecheck, lint words, commit**

```bash
cd apps/web && npx jest src/components/teams && cd ../.. && pnpm typecheck; echo EXIT=$?; pnpm lint:words
git add apps/web/src/components/teams/why-nothing-runs.tsx apps/web/src/components/teams/team-dashboard.tsx apps/web/src/components/teams/team-dashboard.test.tsx apps/web/src/messages/en.json
git commit -m "fix(web): a stopped agent is the first reason the team dashboard gives"
```

---

# Part 3: The answers reach every run (recommendations 7 and the wake after setup)

### Task 3.1: A task on a team agent finds the team's function

A task filed by hand for the Writer had no work item and no routine, so `functionOfTask` returned null and the prompt carried no documents. The Writer wrote stale prices the Analyst had already corrected. Third path: the task's assignee agent has a `teamId`, and that team owns one function.

**Files:**
- Modify: `apps/server/src/repos/function-of-task.ts:18-36`
- Test: `apps/server/src/repos/function-of-task.test.ts`

- [ ] **Step 1: Write the failing test**

The create call takes a fully parsed `TaskCreate`; copy every field from the "answers null" test at line 39.

```ts
/** A task filed by hand for a team agent carries the team's documents, because the agent's team owns one function. */
it("finds it through the assignee's team when the task has no work item and no routine", async () => {
  const made = await pick();
  const [writer] = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId)).limit(1);
  const task = await ctx.services.tasks.create(
    companyId,
    { title: "Write the first cards", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer!.id }, parentTaskId: null, projectId: null, dueDate: null },
    { kind: "user", id: ctx.operator.id },
  );
  expect(await functionOfTask(ctx.db, companyId, task.id)).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId, caseId: null });
});
```

Add `agents` to the `@hindsight-os/db` import at line 2.

- [ ] **Step 2: Run it**

Run: `cd apps/server && npx vitest run src/repos/function-of-task.test.ts`
Expected: FAIL, the result is null.

- [ ] **Step 3: Implement**

In `function-of-task.ts`, add `agents` to the `@hindsight-os/db` import and `and` to the `drizzle-orm` import if either is missing. After the `viaRoutine` select:

```ts
  // Third path: a task filed by hand for a team agent. The agent sits on a team, and a team owns its functions.
  // Two functions on one team is a choice this cannot make, so it answers null and the prompt says nothing.
  const viaTeamRows =
    viaCase || viaRoutine
      ? []
      : await db
          .select({ functionId: businessFunctions.id })
          .from(tasks)
          .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(tasks.assigneeKind, "agent")))
          .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
          .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
          .limit(2);
  const viaTeam = viaTeamRows.length === 1 ? viaTeamRows[0] : null;
```

Then `const functionId = viaCase?.functionId ?? viaRoutine?.functionId ?? viaTeam?.functionId ?? null;`. `tasks.assigneeKind` and `tasks.assigneeId` are the columns `listOpenTasksForAgent` uses (`apps/server/src/repos/tasks.ts:204`).

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd apps/server && npx vitest run src/repos/function-of-task.test.ts src/runtime && cd ../.. && pnpm typecheck; echo EXIT=$?
git add apps/server/src/repos/function-of-task.ts apps/server/src/repos/function-of-task.test.ts
git commit -m "fix(server): a task on a team agent finds the team's function"
```

### Task 3.2: An answered setup wakes the agents on the function's open tasks

The Watcher blocked before the answers arrived and nothing woke it when they did. A comment on the task wakes the assignee, through `deps.tasks.addComment` (`pipelines.ts:1197` does this for a note). When the last answer starts the function, every open task linked to one of the function's work items gets one comment from the person who answered.

**Files:**
- Modify: `apps/server/src/services/pipelines.ts:1141-1160` (`answer`)
- Modify: `apps/server/src/repos/tasks.ts` (a new `openTasksOfFunction`)
- Test: `apps/server/src/routes/solutions.test.ts`

The test goes in `solutions.test.ts`, not `case-answer.test.ts`: the latter builds a function by hand with no pipeline and no BEGINS task (lines 20 to 31), and this behaviour needs both.

- [ ] **Step 1: Write the failing test**

Read lines 18 to 21 and 52 to 70 of `apps/server/src/routes/solutions.test.ts` for the helper and what a pick answers. Then:

The file's helper is `instantiate(body, company, key)` at line 18, and it answers `{ res, body }`. Every `watch-competitors` ask is a `do` verb (`watch-competitors.ts:231,238`), so every answer needs `confirmed: true`: `answerOf` throws "Confirm that it is done, or decline it" without it (`pipelines.ts:157`), and `declined: true` is only for the two connect items.

```ts
/** The Watcher blocked on day one asking for names the person then gave. The last answer starts it. */
it("comments on the function's open tasks when the last answer starts the function", async () => {
  const { body: made } = await instantiate({ name: "Battlecards" }, companyId, "watch-competitors");
  const actor = { kind: "user" as const, id: ctx.operator.id };
  const items = await Promise.all((made.caseIds as string[]).map((id) => ctx.services.pipelines.getCase(companyId, id)));
  // Four work items: two questions the person answers, two accounts they skip. The fifth and sixth have no ask.
  for (const item of items.filter((item) => item.asks)) {
    await ctx.services.pipelines.answer(companyId, item.id, item.asks!.instruction.startsWith("Sign in") ? { declined: true, note: "" } : { confirmed: true, note: "Mem0, Zep, Letta" }, actor);
  }
  const begun = items.find((item) => !item.asks)!;
  const taskId = begun.tasks.find((link) => link.role === "work")!.taskId;
  const comments = await listCommentsForTask(ctx.db, companyId, taskId);
  expect(comments.map((comment) => comment.body)).toContain('Setup is done. Every answer is in "What the person told the team".');
});
```

Import `listCommentsForTask` from `../repos/task-comments` (line 23 of that file). Read `CaseAnswer` first and give every field it requires: `grep -n "export const CaseAnswer" -A10 packages/shared/src/api/cases.ts`. Tell the connect items from the questions by whatever the fixture makes easy; the `instruction` test above is one way, `asks.confirmLabel === "I connected it"` is another.

- [ ] **Step 2: Run it**

Run: `cd apps/server && npx vitest run src/routes/solutions.test.ts -t "starts the function"`
Expected: FAIL, no such comment.

- [ ] **Step 3: Implement**

`started` is declared inside the transaction callback (`pipelines.ts:1156`), so return it:

```ts
      const started = await db.transaction(async (tx) => {
        ...
        const didStart = await startFunctionIfNothingOwed(tx, companyId, row.businessFunctionId);
        await record(tx, companyId, caseId, "resolved", { resolution, answer, ...(didStart ? { startedFunctionId: row.businessFunctionId } : {}) }, actor);
        return didStart;
      });
      if (started && actor) {
        // The agents on this function's first tasks blocked before the answers existed. A comment is what wakes an
        // assignee, so one comment per open task tells them the answers are there and starts them.
        for (const task of await openTasksOfFunction(db, companyId, row.businessFunctionId)) {
          await deps.tasks.addComment(companyId, task.id, { body: SETUP_DONE }, actor);
        }
      }
```

Near the top of the file: `const SETUP_DONE = 'Setup is done. Every answer is in "What the person told the team".';`

In `apps/server/src/repos/tasks.ts`, add `caseTaskLinks` and `cases` to the `@hindsight-os/db` import and write:

```ts
/** The open tasks of every work item this function owns. What a finished setup wakes. */
export async function openTasksOfFunction(db: Executor, companyId: string, businessFunctionId: string | null): Promise<TaskRow[]> {
  if (!businessFunctionId) return [];
  const rows = await db
    .select({ task: tasks })
    .from(caseTaskLinks)
    .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
    .innerJoin(tasks, eq(tasks.id, caseTaskLinks.taskId))
    .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, businessFunctionId), notInArray(tasks.status, ["done", "cancelled"])));
  return rows.map((row) => row.task);
}
```

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd apps/server && npx vitest run src/routes/solutions.test.ts src/routes/case-answer.test.ts && cd ../.. && pnpm typecheck; echo EXIT=$?
git add apps/server/src/services/pipelines.ts apps/server/src/repos/tasks.ts apps/server/src/routes/solutions.test.ts
git commit -m "fix(server): the last setup answer wakes the agents on the function's open tasks"
```

---

# Part 4: Day one has cards (recommendations 9, 10)

### Task 4.1: `watch-competitors` writes the first card for each competitor

The entry watches for changes. On day one there is no earlier snapshot, so the routine files nothing and the person who built a team to get cards gets a baseline. A second BEGINS line for the Writer makes the first cards. It starts at build and Task 3.2 wakes it once the answers land.

Recommendation 9 asks for one work item per competitor. The entry cannot know how many competitors there are: the person names them in an answer, after the build. One task that writes a card per competitor is what the data allows.

**Files:**
- Modify: `packages/shared/src/solutions/watch-competitors.ts:244-252` (`begins`) and the entry's top level (`firstOutputWithin`)
- Modify: `apps/server/src/services/solutions.test.ts:522` (the counts row)
- Test: `packages/shared/src/solutions/the-twelve.test.ts`

- [ ] **Step 1: Write the failing test**

`the-twelve.test.ts` imports `SOLUTIONS` and `findSolution` from `./index` (line 4), not the entry itself. Use `findSolution`:

```ts
it("watch-competitors makes the first card for each competitor on day one", () => {
  const entry = findSolution("watch-competitors")!;
  expect(entry.startingWork.begins.map((begin) => begin.key)).toEqual(["read-the-competitor-pages", "write-the-first-cards"]);
  expect(entry.firstOutputWithin).toBe("the same day");
});
```

- [ ] **Step 2: Run it**

Run: `cd packages/shared && npx vitest run src/solutions/the-twelve.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `watch-competitors.ts`, after the existing begin (line 251):

```ts
      {
        key: "write-the-first-cards",
        title: "Write the first card for each competitor",
        ownerRole: "writer",
        instruction:
          "Read \"What the person told the team\" for the competitors and for what a seller may say. Read the Watcher's baseline when it exists. Write one card per competitor: who they are, where they are strong, where we win, the objections a seller will hear, and their pricing posture. Every claim carries the page and the date you read it. Hand each card over when it is done and ask the Analyst to review it.",
      },
```

Change the Watcher's begin instruction to open with: `Read "What the person told the team" for the competitors. Then read the product, pricing and customer pages of each ...`.

`firstOutputWithin` is a top-level field of `Solution` (`packages/shared/src/api/solutions.ts:476`), defaulting to `""`. The entry declares none, so add `firstOutputWithin: "the same day",` beside `identity` and `tracks` near line 32.

Two tests cap the BEGINS lines at one and must change with this:

- `packages/shared/src/solutions/the-twelve.test.ts:198`: `expect(begins.length, solution.key).toBe(1)` becomes `toBeGreaterThan(0)`. The comment above it ("One piece of work that needs nobody's answer") becomes "Work that needs nobody's answer, so the team has something to do on day one."
- `apps/server/src/services/solutions.test.ts:522`: `cases: 5` becomes `cases: 6`.

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd packages/shared && npx vitest run src/solutions && cd ../../apps/server && npx vitest run src/services/solutions.test.ts && cd ../.. && pnpm typecheck; echo EXIT=$?
git add packages/shared/src/solutions/watch-competitors.ts packages/shared/src/solutions/the-twelve.test.ts apps/server/src/services/solutions.test.ts
git commit -m "feat(shared): watch-competitors writes the first card for each competitor on day one"
```

### Task 4.2: The detail page and the function card say when the first output arrives

`catalog.firstOutput` already exists and reads "The first one lands {when}." (`en.json:3646`). Nothing renders it. Render it.

**Files:**
- Modify: `apps/web/src/components/catalog/solution-detail.tsx` (the CTA block, beside `setupNeeds`)
- Modify: `apps/web/src/components/teams/function-card.tsx` (under the commitment line)
- Modify: `apps/web/src/messages/en.json` (`businessFunction` only; `catalog.firstOutput` exists)
- Tests: `apps/web/src/components/catalog/solution-detail.test.tsx`, `apps/web/src/components/teams/team-dashboard.test.tsx`

- [ ] **Step 1: Write the failing tests**

Detail page: render a solution fixture with `firstOutputWithin: "the same day"` (the fixture at `apps/web/src/components/catalog/test-fixtures.ts:56` sets `""`), and expect `screen.findByText("The first one lands the same day.")`.

Function card: render the dashboard with a solution fixture carrying `firstOutputWithin` (`apps/web/src/components/teams/test-fixtures.ts:320`) and a function with nothing published; expect the card to contain "First output the same day". With one published item, expect it absent.

- [ ] **Step 2: Run both. Expected: FAIL.**

- [ ] **Step 3: Implement**

Detail page, under the `setupNeeds` line: `{entry.firstOutputWithin ? <p className="...">{t("firstOutput", { when: entry.firstOutputWithin })}</p> : null}`.

Function card: it already reads `solution.data` for `platformOf` and takes a `published` count. After the commitment line: `{published === 0 && solution.data?.firstOutputWithin ? <span>{t("firstOutput", { when: solution.data.firstOutputWithin })}</span> : null}` with `businessFunction.firstOutput: "First output {when}"` in `en.json`.

- [ ] **Step 4: Run, typecheck, lint words, commit**

```bash
cd apps/web && npx jest src/components/catalog src/components/teams && cd ../.. && pnpm typecheck; echo EXIT=$?; pnpm lint:words
git add apps/web/src/components/catalog/solution-detail.tsx apps/web/src/components/teams/function-card.tsx apps/web/src/components/catalog/solution-detail.test.tsx apps/web/src/components/teams/team-dashboard.test.tsx apps/web/src/messages/en.json
git commit -m "feat(web): the detail page and the function card say when the first output arrives"
```

---

# Part 5: The output is where the person looks (recommendations 11, 12, 13)

### Task 5.1: The gallery filters by task and by agent

**Files:**
- Modify: `apps/server/src/routes/artifacts.ts:2` (import `Id`) and `:25` (query)
- Modify: `apps/server/src/services/artifacts.ts:75` (`gallery`)
- Modify: `apps/web/src/lib/api/artifacts.ts:14-23`
- Test: `apps/server/src/routes/artifacts.test.ts`

The service method is `gallery(companyId, { kinds, search })`, not `list`.

- [ ] **Step 1: Write the failing test**

Read the file's helpers for making an artifact on a task first (`grep -n "hand\|artifacts\", "POST" apps/server/src/routes/artifacts.test.ts | head`). Then one test that asks for `?taskId=` and one that asks for `?agentId=`, each expecting exactly the one artifact that matches.

- [ ] **Step 2: Run it. Expected: a 400 on the unknown query key, or every artifact.**

- [ ] **Step 3: Implement**

`routes/artifacts.ts:2`: add `Id` to the `@hindsight-os/shared` import. Line 25 query: `z.object({ kind: ..., q: z.string().optional(), taskId: Id.optional(), agentId: Id.optional() })`. Pass both through to `gallery`.

`services/artifacts.ts:75`: the options become `{ kinds?, search?, taskId?, agentId? }` and the conditions gain `eq(artifacts.taskId, options.taskId)` and `eq(artifacts.producedByAgentId, options.agentId)` when each is given.

`apps/web/src/lib/api/artifacts.ts:14`: `useArtifacts(companyId, filters: { kinds?: ArtifactKind[]; search?: string; taskId?: string; agentId?: string })`, appending both to the params and keeping them in the query key. Make `kinds` and `search` optional and default them, so a caller can pass `{ taskId }` alone. Update the existing caller in `deliverable-media.tsx` if its call shape breaks.

- [ ] **Step 4: Run, typecheck, commit**

```bash
cd apps/server && npx vitest run src/routes/artifacts.test.ts && cd ../../apps/web && npx jest src/components/teams && cd ../.. && pnpm typecheck; echo EXIT=$?
git add apps/server/src/routes/artifacts.ts apps/server/src/services/artifacts.ts apps/server/src/routes/artifacts.test.ts apps/web/src/lib/api/artifacts.ts
git commit -m "feat: the gallery filters by task and by agent"
```

### Task 5.2: A handed-over document is a card in the task thread

The three cards sat behind an icon nobody sees. Paperclip draws the document card in the thread at the moment it was made. The thread merges comments, activity and runs by time (`mergeRuns`, `task-conversation.tsx:54-60`). Artifacts join the merge.

**Files:**
- Create: `apps/web/src/components/tasks/artifact-entry.tsx`
- Modify: `apps/web/src/components/tasks/task-conversation.tsx:44-60` and `:119-150`
- Modify: `apps/web/src/messages/en.json` (`tasks`)
- Test: `apps/web/src/components/tasks/task-page.test.tsx`

There is no `task-conversation.test.tsx` and nothing imports `mergeRuns` from a test. The thread is covered through the page.

- [ ] **Step 1: Write the failing test**

`task-page.test.tsx` has no `render` helper. It has `shared()` (a route list, line 31) and `open()` (line 40), and the task id is `ids.task1`. `artifact()` (`apps/web/src/test/fixtures.ts:312`) defaults `documentId: null`, so give it one or the link carries no `?document=`.

```tsx
/** The cards an agent hands over sat behind an icon nobody sees. They belong in the thread, where they happened. */
it("draws a handed-over document in the thread", async () => {
  mockFetch([
    ...shared(),
    { path: `${base}/tasks/by-identifier/ACME-1`, body: taskDetail() },
    { path: `${base}/artifacts`, body: { items: [artifact({ title: "Battlecard: Mem0", kind: "document", documentId: ids.document })], groups: [], total: 1 } },
  ]);
  open();
  expect(await screen.findByRole("link", { name: "Battlecard: Mem0" })).toHaveAttribute("href", expect.stringContaining("document="));
});
```

Copy the task route from a passing test in the file; `taskDetail()` stands in for whatever that file calls it. Add an artifacts route to `shared()` returning an empty gallery, so every other test in the file keeps passing with the new fetch in place.

- [ ] **Step 2: Run it. Expected: FAIL.**

- [ ] **Step 3: Implement**

Rename `mergeRuns` to `mergeEntries(items, runs, artifacts)` and keep `export const mergeRuns = (items, runs) => mergeEntries(items, runs, [])` for any other caller. Add `| { at: string; artifact: Artifact }` to `Entry` and push one per artifact at its `createdAt`.

In the component: `const artifacts = useArtifacts(companyId, { taskId: task.id });` and pass `artifacts.data?.items ?? []` into the merge.

`artifact-entry.tsx`:

```tsx
"use client";

import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";

/** One handed-over document, in the thread where it happened. The title is the link; the preview is the first lines. */
export function ArtifactEntry({ artifact, slug }: { artifact: Artifact; slug: string }) {
  const t = useTranslations("tasks");
  return (
    <article className="rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <FileText className="size-3.5" aria-hidden />
        {t("handedOver", { agent: artifact.producedByAgentName ?? "" })}
      </div>
      <Link href={`/c/${slug}/tasks/${artifact.taskIdentifier}?document=${artifact.documentId}`} className="mt-1 block text-[14px] font-medium text-foreground hover:underline">
        {artifact.title}
      </Link>
      {artifact.preview ? <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">{artifact.preview}</p> : null}
    </article>
  );
}
```

The `?document=` parameter is what the task page already reads to open the panel (`task-page.tsx:99`). An artifact whose `documentId` is null (a file hand-over) links to the task without the parameter.

`apps/web/src/components/work/agent-on-it.tsx:33` renders `TaskConversation` too, so it gains this fetch. Add the same empty artifacts route to whatever mocks that component's tests, or they fail on an unmocked call.

Render in the switch at line 131: `"artifact" in entry ? <li key={`artifact-${entry.artifact.id}`}><ArtifactEntry artifact={entry.artifact} slug={slug} /></li> :`.

`en.json`, in `tasks`: `"handedOver": "{agent} handed over"`.

- [ ] **Step 4: Run, typecheck, lint words, commit**

```bash
cd apps/web && npx jest src/components/tasks src/components/work && cd ../.. && pnpm typecheck; echo EXIT=$?; pnpm lint:words
git add apps/web/src/components/tasks apps/web/src/components/work apps/web/src/messages/en.json
git commit -m "feat(web): a handed-over document is a card in the task thread"
```

### Task 5.3: The team dashboard lists what the team handed over, and the published page counts it

There is no gallery page under `/c/[slug]/` and no page calls `useArtifacts` except `deliverable-media.tsx`. So "See all" and "Open them" link to the task that produced each document, not to a gallery. A gallery page is its own piece of work and is in the leaves-out list.

**Files:**
- Modify: `apps/web/src/components/teams/team-dashboard.tsx` (a section after the published one, near line 195)
- Modify: `apps/web/src/components/teams/published-work-page.tsx:106`
- Modify: `apps/web/src/messages/en.json` (`teams`, `publishedWork`)
- Tests: `apps/web/src/components/teams/team-dashboard.test.tsx`, `apps/web/src/components/teams/published-work-page.test.tsx`

- [ ] **Step 1: Write the failing tests**

`teamRoutes` already serves `/artifacts` and takes an `artifacts` option (`apps/web/src/components/teams/test-fixtures.ts:467`). Pass three document artifacts produced by an agent whose id is in the team's `agentIds`. Expect a section labelled "Handed over" with three links to their tasks, newest first. With none, expect no section.

Published page: with nothing published and three such artifacts, expect "3 documents are handed over and not yet published." in the empty state.

- [ ] **Step 2: Run them. Expected: FAIL.**

- [ ] **Step 3: Implement**

Both pages: `const handed = useArtifacts(company.id, {});` then

```ts
// The team's own hand-overs: what its agents made, newest first. The gallery is company-wide and has no page yet.
const teamHanded = (handed.data?.items ?? [])
  .filter((item) => item.producedByAgentId !== null && team.team.agentIds.includes(item.producedByAgentId))
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
```

Dashboard: render `teamHanded.slice(0, 5)` as a section, one row each: the title linking to `/c/${slug}/tasks/${item.taskIdentifier}?document=${item.documentId}`, the agent's name, and the time.

Published page: `description={teamHanded.length > 0 ? t("handedOverNotPublished", { count: teamHanded.length }) : t("nothingPublishedDetail")}`.

`en.json`: `teams.handedOver: "Handed over"` and `publishedWork.handedOverNotPublished: "{count, plural, one {1 document is} other {# documents are}} handed over and not yet published."`.

- [ ] **Step 4: Run, typecheck, lint words, commit**

```bash
cd apps/web && npx jest src/components/teams && cd ../.. && pnpm typecheck; echo EXIT=$?; pnpm lint:words
git add apps/web/src/components/teams apps/web/src/messages/en.json
git commit -m "feat(web): the team dashboard lists what the team handed over"
```

---

# Part 6: Copy (recommendations 14, 16)

### Task 6.1: One word for stopped work

`waiting.verbStuck` reads "Stopped" and renders on the question card (`waiting-question-card.tsx:26`). The board's lane and `teams.stateBlocked` say "Blocked" for the same blocker. The mocks say Blocked. No test asserts "Stopped" today, so Step 1 writes one.

**Files:**
- Modify: `apps/web/src/messages/en.json:3474` (`waiting.verbStuck`)
- Test: `apps/web/src/components/teams/waiting-page.test.tsx`

- [ ] **Step 1: Write the failing test**

`waiting-page.test.tsx` uses `mockFetch(routes({ ... }))` then `renderWithProviders(<WaitingPage ... />, { company: company() })`; copy a passing test's call. There is no question builder in the fixtures, so write the question inline. Its shape is `WaitingQuestion` (`packages/shared/src/api/waiting.ts:48`); read it and give every field.

```tsx
/** One word for stopped work. The board and the queue said different ones for the same blocker. */
it("calls a blocked question Blocked, the word the board uses", async () => {
  mockFetch(routes({ groups: [waitingGroup({ questions: [{ id: ids.task1, kind: "blocked", title: "I cannot read the pages without the list", taskId: ids.task1, taskIdentifier: "ACME-1", taskTitle: "Read the pages", agentId: ids.writer /* plus every other field the schema requires */ }] })] }));
  renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
  expect(await screen.findByText("Blocked")).toBeInTheDocument();
});
```

Match `WaitingPage`'s real props from a passing test in the file.

- [ ] **Step 2: Run it. Expected: FAIL, the badge says Stopped.**

- [ ] **Step 3: Change `"verbStuck": "Stopped"` to `"verbStuck": "Blocked"`. Run it. Expected: PASS.**

- [ ] **Step 4: Run the web suite, lint words, commit**

```bash
cd apps/web && npx jest src/components/teams && cd ../.. && pnpm lint:words
git add apps/web/src/messages/en.json apps/web/src/components/teams/waiting-page.test.tsx
git commit -m "fix(web): one word for stopped work, and it is Blocked"
```

### Task 6.2: The Codex model descriptions

All three Codex models are described as "Older" (`apps/server/src/adapters/codex-local/index.ts:13-15`), which tells a person nothing about which to pick. No test asserts the text.

**Files:**
- Modify: `apps/server/src/adapters/codex-local/index.ts:12-16`

- [ ] **Step 1: Replace the three details**

```ts
export const CODEX_MODELS = [
  { id: "gpt-5.6-sol", detail: "The largest. Slowest and most thorough." },
  { id: "gpt-5.6-terra", detail: "Balanced. What most work runs on." },
  { id: "gpt-5.6-luna", detail: "The fastest. For short, plain work." },
];
```

- [ ] **Step 2: Check nothing asserts the old text**

Run: `grep -rn "Older generation\|Older balanced\|Older fast" apps/server/src packages`
Expected: no hits outside the file you changed.

- [ ] **Step 3: Typecheck and commit**

```bash
pnpm typecheck; echo EXIT=$?
git add apps/server/src/adapters/codex-local/index.ts
git commit -m "fix(server): the Codex model descriptions say which to pick"
```

---

# Part 7: Prove it

### Task 7.1: The run, again

Not a code task. Repeat section 1 of `docs/superpowers/specs/2026-10-30-battlecards-hotsauce-vs-paperclip.md` on the dev server with a new organization and Codex chosen on the detail page:

1. The detail page says "Under Codex every role runs gpt-5.6-terra" before the click.
2. Build. Four work items, no failed run, no orange line on any agent page.
3. Answer the two questions. The Watcher and the Writer start within a minute of the second answer, without a comment from you.
4. Skip Slack and Notion.
5. Within fifteen minutes: three cards exist, the team dashboard's "Handed over" lists them, the task thread shows each card where it was handed over, and the Analyst has reviewed them.
6. Press Wake on the Watcher's page while it has an open task. The run's prompt-built event counts the documents.
7. Pause the Writer and press Wake. The team dashboard names the Writer as the reason, with its sentence and a link.

Write what you saw into a new section 11 of the comparison report, with the organization's slug and the run ids. Delete the organization.

---

## Where this plan differs from the recommendation it does

Four tasks do less, or something else, than the report's section 8 asks. Each one is a choice, and here is the reason.

- **Recommendation 2** asks "Functions running" to count only functions whose agents can run. Task 2.1 keeps the figure and adds "1 agent stopped" under it, because a function with a stopped agent is still running: its routines fire and its other agents work. The stopped agent is the fact, and the sub-line is where a count's caveat belongs.
- **Recommendation 6** asks the Wake button to name the task it will wake. Task 1.4 makes the server pick the task and does not change the button. The button has no task list to name one from without a second query. Name it in the toast after the wake instead, when somebody wants it.
- **Recommendation 9** asks for one work item per competitor on day one. Task 4.1 files one task that writes a card per competitor. The entry cannot know how many competitors there are: the person names them in an answer, after the build.
- **Recommendation 11** asks for the gallery's type filters on the team dashboard. Task 5.3 lists the five newest hand-overs with no filter. Five rows need no filter, and the filters belong to the gallery page that does not exist yet.

## What this plan leaves out, on purpose

- A gallery page under `/c/[slug]/artifacts`. Task 5.3 needs one for its "See all", and links to each task instead. The page is its own work: a route, a grid, the kind filters, and the grouping the service already returns.
- Recommendation 3, "in review by the Analyst" on the Home overview. The overview's counts come from one server query that does not know the reviewer.
- Recommendation 8, naming the answers document in the toast. The toast landed this week; one more change to it waits for the walk in Task 7.1.
- Recommendation 15, one Live dot everywhere. `RunningSignal` exists on the rail; the team row and the agent card need a per-team running count the API does not give yet.
- Recommendation 17, the Slack chip after Slack was skipped. The chip reads the solution's connector slots (`team-work.ts:159`). Reading the declined access requests instead is a server shape change.
- Recommendation 18, four agent cards for three agents. The strip is the latest runs by design; a timer run with no task is a run. Whether it belongs on the strip is the Boss's call.
- Paperclip's parent-task recovery loop. Not our product.
