# P4 — Add the case work type

Three plans. P4.1 gives agents the tools to work a case. P4.2 makes every screen read traits. P4.3
writes a second solution and runs it beside the video one.

Read `docs/superpowers/specs/2026-10-28-what-the-product-stores.md` sections 5 and 6 first.

**This is the phase where the trait model fails, if it fails at all.** Allow for rework.

---

## Why this phase exists

P2 proved one solution end to end. Every screen it needed happened to suit an artifact: a thing is
made, reviewed, and published. A case is different work. One invoice, chased until paid. It waits on
somebody outside the company, there are hundreds of them all alike, and nothing is published.

If the screens branch on the words "artifact" and "case", the model is a type list wearing seven
booleans. The gate below is written to catch that.

| Preset | Yes to |
| --- | --- |
| artifact | `reviewableOutput`, `hasStages`, `owedToAPerson` |
| case | `hasStages`, `waitsOutside`, `owedToAPerson`, `manyInstances` |

The two differ in three traits: `reviewableOutput`, `waitsOutside` and `manyInstances`. Those three
are what P4 has to make screens read.

---

## What the survey found

**`working-a-case` ships and teaches work an agent cannot do.** `the-code-we-have.md` section 5:
"Teaches claim, move, resolve. Every action needs a tool that does not exist." P4.1 writes the tools
or the skill stays a lie.

**`narrowing-the-objective` ships and teaches the model P1 deleted.** Same section, under "What P1
left behind". P4 deletes it, and the name in
`packages/skills-catalog/src/catalog.test.ts:11` with it.

**Six skills the YouTube solution declares do not exist.** `memory-protocol`, `accounts-and-vault`,
`metrics-and-ledger`, `motion-design`, `script-craft` and `visual-review`. P4 writes them. The
catalog ships 12 skills today and every one teaches method, so these are the first that teach a
trade. `CLAUDE.md` forbids naming a domain in a general skill, so the four video ones belong to the
solution, not to the general catalog. Decide where they live and say why.

**`youtube-channel-playbook` does not exist either.** P2.2 renamed the string so the Producer stops
resolving the chat skill. P4 writes the real one.

**`pipeline_transitions.requiresApproval` is still dead.** The program plan lists it here. P5.1 Task
1.4 also claims it. Do it in whichever phase reaches it first and delete the other task.

**`services/pipelines.ts` is over 1000 lines.** Only the transition and automation paths have been
read. Read the rest before changing it.

---

## Decisions this plan makes

**1. No screen reads a preset name.** The business function stores seven booleans. A screen asks a
trait. A grep for the four preset names in `apps/web/src` returns nothing but a label.

**2. A case has no deliverable.** `reviewableOutput` false means no review screen, no gallery, and no
Published work in the rail. The rail hides what the traits say is absent, rather than showing an
empty page.

**3. `waitsOutside` is a first-class state, not a blocker note.** An invoice waiting on a customer is
not blocked by us. The work item shows who it waits on and since when, and the queue sorts by how
long it has waited.

**4. `manyInstances` changes the list, not the item.** Hundreds of alike work items render as a table
with one row each, never as a gallery of cards. One item's own page is the same page either way.

**5. The agent tools are the same five verbs the skill already teaches.** Claim, move, block, resolve,
and read the context pack. The skill was written first. P4 makes it true rather than rewriting it.

---

## Constraints

- Ports: web 3200, API 4800, database 5440.
- Never run two server test shards at once. They share one Postgres.
- `git add` specific paths. Never `-A`.
- Simplified Technical English in every comment, test name, skill and report. Read `CLAUDE.md`.
- A skill teaches a method and never supplies the answer. No example output an agent can copy.

---

## P4.1 — The agent tools for a case

### Task 1.1 — The five tools

- [ ] In `packages/agent-mcp`, add `claim_case`, `move_case`, `block_case`, `resolve_case` and
      `read_case_context`. Match the shape of the tools already there.
- [ ] Every one goes through `services/pipelines.ts`, which already holds claim, transition, block and
      resolve. No new business rule in the MCP layer.
- [ ] `move_case` refuses a move along an edge nobody drew. `pipelines.ts` already refuses it; the
      tool returns the sentence rather than a code.
- [ ] `read_case_context` returns the context pack `CaseContextPack` already defines.
- [ ] Test each tool against a real pipeline, including the refusal.

### Task 1.2 — Make `working-a-case` true

- [ ] Read `packages/skills-catalog/skills/working-a-case/SKILL.md` and check every action it teaches
      against the five tools. Fix whichever is wrong.
- [ ] Say in the report which actions the skill taught that no tool serves, if any remain.

### Task 1.3 — The skills that do not exist

- [ ] Write `memory-protocol`, `accounts-and-vault` and `metrics-and-ledger` in the general catalog.
      These teach method, so they belong there.
- [ ] Write `youtube-channel-playbook`, `motion-design`, `script-craft` and `visual-review`. These
      teach a trade and name a domain, which `CLAUDE.md` forbids in a general skill. Decide where
      they live, say why, and make `instantiate()` install them from there.
- [ ] Delete `narrowing-the-objective` and its name in `catalog.test.ts:11`.
- [ ] Update the skills table in `2026-10-28-the-solution-catalog.md` section 3 to match what exists.

---

## P4.2 — Screens that read traits

### Task 2.1 — Find every branch

- [ ] Grep `apps/web/src` for the four preset names and for any switch on a work type. List what you
      find in the report before changing anything.
- [ ] Make the business function's seven traits reach the web. Check whether the
      `BusinessFunction` response already carries them; P2.1 wrote the columns.

### Task 2.2 — The three traits that matter

- [ ] `reviewableOutput` false: no review screen, no gallery, no Published work in the rail.
- [ ] `waitsOutside` true: the work item shows who it waits on and since when. The queue sorts by
      waiting time.
- [ ] `manyInstances` true: the function's work renders as a table of rows. False: the gallery.
- [ ] Test each trait's effect with a function that has it and one that does not.

### Task 2.3 — The rail

- [ ] The rail hides a page the traits say is absent rather than linking to an empty one.
- [ ] Test: a function with `reviewableOutput` false has no Published work entry.

---

## P4.3 — A case solution, end to end

### Task 3.0 — Store who the work waits on

P4.2 could not finish decision 3, and said so rather than pretending. Nothing stores the outside
party. The web reads the work item's oldest open blocker for `cause`, `detail` and `since`, and falls
back to `enteredStageAt` and then `updatedAt`. A blocker is our word for something we did; it is not
the same as a customer holding an invoice.

- [ ] `cases.waiting_on` text, nullable, and `cases.waiting_since` timestamptz, nullable. One names
      the party outside the company; the other is when the wait began.
- [ ] Both on the `Case` response, `CaseCreate` and `CasePatch`. A move that starts a wait sets them;
      an answer or a resolution clears them.
- [ ] `GET .../waiting` and the queue sort by `waiting_since`, not by a derived date.
- [ ] Then change `apps/web/src/lib/traits.ts` `waitingOn` and `waitingSince` to read the fields
      rather than the blocker. P4.2 wrote them in one file so this is one edit.
- [ ] Test: a work item waiting on a customer since a date shows that party and that date, with no
      blocker row anywhere.

### Task 3.1 — Write it

- [ ] A second solution in `packages/shared/src/solutions/`, with the `case` preset. Order to cash is
      the spec's worked example and the one the storage spec tested the model against.
- [ ] It declares no deliverable type. It declares stops on sending the invoice, sending any email,
      and writing off a debt, with the starting settings the spec's table gives.
- [ ] If P5 has not landed, the stops are declared and unwritten, the same way P2 left them. Say so.

### Task 3.2 — Run it beside the video one

- [ ] One company, two teams, two functions, two sets of screens, one rail.
- [ ] Test: both functions' work items live in `cases` and neither screen branches on a preset name.

---

## The gate

- [ ] A case function runs beside the video function, in the same rail.
- [ ] The two show different screens, driven by traits.
- [ ] `grep -rn "artifact\|incident\|experiment" apps/web/src` finds no branch on a preset name. A
      label is allowed. A conditional is not.

      **This grep is necessary and not sufficient.** P4.2 ran it before changing anything and found
      no branch on a work type: 78 hits, every one a budget incident, the `Artifact` entity, an
      instance setting, or a fixture field. The screens branched on `deliverableTypes` instead, which
      is why a case fell through them. So the grep passed on a tree where the trait model was not
      honoured.

      What proves it is behaviour. Each of the three traits needs a test with a function that has it
      and one that does not, equal in every other way. P4.2 wrote those with a `withTrait` helper.
      Keep that, and add one for any trait a later phase reads.
- [ ] An agent claims a case, moves it along a drawn edge, is refused an undrawn one, blocks it,
      and resolves it, all through the MCP tools.
- [ ] `working-a-case` teaches nothing an agent cannot do.

---

## Out of scope, and why

- **The incident and experiment presets.** The program plan says two of the four bundles stay unbuilt
  until a solution needs one. The traits exist. The screens do not.
- **The catalog screen.** P6. P4 instantiates its second solution from a constant, the way P2 did.
- **Measuring the case function.** P3 ships the fact store. A case solution's KPIs are counts over our
  own rows, which P3 Task 3.2 provides and nothing in P4 calls.
