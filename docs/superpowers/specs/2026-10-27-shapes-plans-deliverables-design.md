# Shapes, plans and deliverables

Agreed with the Boss on 2026-10-27, after the walk recorded in `2026-10-27-chief-walk-findings.md`.

## The one sentence

Hindsight makes every company an OKR, hides the thing it produces, and measures money the Boss does not spend.
This design gives the product a second shape, puts the deliverable at the front, and makes the budget count
what he is actually charged.

## What is wrong, with the evidence

**Every company must be an OKR.** The orientation's only path to `running` is
`objective → details → research → okr → team_pending → team → running` (`apps/server/src/services/orientation.ts`).
No transition skips `okr`, so a team cannot be hired until key results exist and the Boss has agreed them. The
battlecard company shows the cost: to pass the gate the Chief invented "pages per battlecard, at most 1", which
is a formatting rule wearing a number, and it is the one that later read green at zero with no battlecard made.

**The deliverable is hidden.** `apps/web/src/components/projects/project-page.tsx` is 183 lines and never names
the project's deliverable or its artifact. The word appears in one place in the whole web app: a sub-row inside
the objectives tree (`goals/project-row.tsx`). The gallery is called Artifacts and sits fifth of five in WORK,
behind Objectives, Tasks, Projects and Routines.

The deliverable already exists twice in the model: a **promise** (`project.deliverable`, a sentence) and a
**thing** (`project.deliverableArtifactId`). No page puts them together, which is why the moment is lost.

**There is no operational layer.** Projects are bounded and Routines repeat, so the primitives exist. Nothing
ties a key result to the projects that move it and the routines that keep it moving. Wave 4 made the team
proposal a one-page plan, and that plan answers who, never how.

**The budget measures the wrong money.** Across this instance:

| Harness | Runs | Priced | Cost status |
| --- | --- | --- | --- |
| `claude_local` | 184 | $243.43 | `reported` |
| `codex_local` | 639 | $0.00 | `unpriced` |

Claude reports `total_cost_usd` from the CLI, which on a subscription is an API list price the Boss does not
pay. Codex reports nothing and has no rate card rows, so it prices at zero and can never trip a cap. The two
companies with budget incidents are both 100% `claude_local`; the three that run Codex have none between them.

Both CLIs already say how they are billed. Claude's init record carries `apiKeySource`, and `"none"` means the
user's login paid for it; every run event on this instance says `"none"`. Codex's `codex login status` prints
"Logged in using ChatGPT" or "Logged in using an API key", and `codexLoginStatus` already parses it.

**Raising one cap does not lift the others.** `reconsider()` is only ever called with the policy just upserted
(`apps/server/src/services/budgets.ts:258,266`). The new company carries a $25 company cap and two $8 agent
caps. Raise the company cap and the agents over their own cap stay paused. That is the "hit or miss" resume.

## The decisions

**D1. Two shapes, chosen by the Chief.** `initiative` is ongoing, measured and OKR-backed. `project` is
tactical, bounded and has one deliverable. The Chief picks from what the Boss said, names her choice in one
sentence and says why. The Boss overrules her in conversation. He is never asked to classify his own request
before the product has done anything for him.

**D2. A tactical project still has a plan, and the Boss still approves it.** It is shorter: the deliverable,
how she will get there, who does it, what she is not doing. No key results. One approval gate, same object.

**D3. The plan is the thing approved, extended, not a second document.** The `org_proposal` approval subject
already renders as a page (Wave 4). It gains the operational layer. There is one approval moment.

**D4. Deliverables are the front door.** Artifacts is renamed Deliverables and moves to the top of WORK. Every
project page leads with the promise, the state and the thing. The word "artifact" stays in the code and the
API; it leaves the interface.

**D5. Projects carry a schedule kind.** `asap` is the agent default and a stated intent rather than a missing
field. `by_date` is for a day the world fixes. `recurring` is the operational workflow and is where Routines
attach. R15's nullable `targetDate` stays; `asap` is what null now means out loud.

**D6. Billing mode is detected, not declared.** A run records how it was billed from what its own CLI says. A
subscription run is `included`: tokens recorded, cost zero, and zero because it is free rather than because it
is unknown. `unpriced` keeps its meaning of "we could not price this", and the two must not be confused by the
budget or by the spend tile. An operator override exists for the case where detection is wrong.

**D7. Raising any cap reconsiders every policy in the company.**

## Order, and why

1. **P11a, what the Boss pays.** The product stops itself every twenty minutes on money he is not spending.
   Nothing else he sees is trustworthy while that is true, and no walk of the other changes can run to the end.
2. **P11b, two shapes.** The structural change. Everything else reads differently once a company can be a
   project.
3. **P11c, the operational plan.** Needs P11b, because what the plan contains depends on which shape it is for.
4. **P11d, deliverables at the front.** Mostly surfacing. Lands well once projects carry schedule kinds, so it
   can say when the next one is due.
5. **P11e, schedule kinds.** Small, and P11d wants it. Could swap with P11d if the gallery work runs long.

Each is its own plan and each leaves the product working.

## What this does not change

- The Chief of Staff stays. Starting with a manager who proposes a team is the better answer; it is the
  approval of that team that keeps needing work.
- Objectives and key results stay exactly as they are for an initiative. The complaint is that they are
  compulsory, not that they are wrong.
- Routines stay the repeating primitive. P11c connects them to a plan rather than replacing them.
