# From an assignment to a verified result

Technical design and branch review · 22 December 2026

**Scope.** This is a retrospective of `fix/team-welcome-assignment` from local `develop` at `46a9a478f` through `bc6f6a31c`. It describes the implementation at that tip. Sections marked **Open** describe work still needed. The first 11 commits record incremental work. The last 23 were reconstructed by concern from a working tree. Their order is useful for review but cannot establish when each fix was made or tested.

**The central design decision** is to keep a single Inbox for things that need a person's attention and use Home to show what the team is doing and delivering. A task can finish while a decision, an approved document, or an obligation to deliver still matters. Each view must follow the lifetime of the thing the owner cares about.

**The largest unresolved issue** is the interval between plan acceptance and the first input. Home can describe the team and open a conversation. It still cannot reliably say whether an external source is connected, whether the team is waiting on the owner, or whether the owner can walk away. The SRE handoff in section 5 failed that test.

## 1. Review boundaries

| Review area | Change | Why it matters |
|---|---|---|
| Team setup | Preserve the assignment and expose the private welcome during setup | An empty dashboard made new users wonder whether anything had started |
| Goal and plan | Separate the proposal, the conversation and the effect of approval | A summary or obsolete button can authorize the wrong thing |
| Work and review | Bind feedback, approval and delivery to a version | A document can change between opening it and acting |
| Home | Project live assignments, results and deliverables as they become available | A quiet team, a blocked team and an empty data series mean different things |
| Measurement | Repair corrections and comparisons | An accurate report alongside an incorrect dashboard undermines both |
| Catalog | Change reusable instructions and package releases | Existing teams and fresh installs can run different instructions |

The implementation diff contains **498 files, 30,874 additions and 709 deletions**. Of these, 331 files and 26,819 additions are catalog entry snapshots. The remaining 167 files include tests, shared contracts, instructions and application code. There are no database migrations in this range. The separate custom component branch, a new visualization runtime, and a live PagerDuty integration are outside this implementation.

### Ownership of state

The names below refer to the existing PostgreSQL schema in [packages/db/src/schema.ts](../packages/db/src/schema.ts). The application projects these records into several screens.

| Question | Authoritative data | Consequence |
|---|---|---|
| What was assigned? | Setup input, then the quoted setup record in `flywheel.tasks` | A catalog description cannot substitute for the user's instructions |
| Which plan was accepted? | `flywheel.business_functions` acceptance time, revision ID and delivery scopes, plus `documents` and `document_revisions` | A later draft must never be quoted as the accepted version |
| Is a decision still actionable? | `task_interactions` and the active `request_thread_attempts` entry | The conversation can outlive the controls |
| What did the person see? | `request_threads`, `request_thread_messages`, the proposal subject and the reviewed revision | Keep correspondence and earlier decisions readable |
| Who can see the introduction? | `inbox_subjects` and `task_read_states` scoped to the viewer | A shared Home page cannot leak a private welcome link |
| What is being delivered? | `work_products`, stage policy, approved revision, evidence and computed work outcome | An agent finishing a task does not establish publication |
| What happened quantitatively? | `measures` declares meaning. `facts` holds observations and revisions. KPI calculations interpret them | Preserve dates, units, missing values and correction history |

The review uses three levels of assurance. Server transactions enforce invariants. UI projections decide what people see. Agent instructions influence generated behavior but cannot guarantee it. A passing rendering test cannot establish that the agent made the correct decision.

## 2. Assignment, startup and first contact

**Failure.** A team could greet the owner with a generic product label, even when the owner provided detailed instructions. The catalog sometimes submitted an empty `want` and put the assignment in `additionalInstructions`. An agent could also request optional tools while the owner was still deciding what the team should do.

**Implementation.** [solutions.ts](../apps/server/src/services/solutions.ts) builds the immediate welcome from trimmed `want`, then trimmed additional instructions, then a function-name fallback. It collapses whitespace, limits the quote to 240 Unicode code points including the ellipsis, and escapes Markdown punctuation. It never concatenates connection answers. Unnamed custom teams avoid a provisional team name. The greeting explains that no reply is due.

The task API independently exposes optional `fromSolution.brief`. [setupBrief](../apps/server/src/services/triggered-tasks.ts) reads the quoted setup record, looking for the original request before additional instructions. It leaves the full execution text intact. **Risk.** This parser depends on headings in a system-created record. A change to the writer must include a compatibility test for older records.

The catalog withholds counts until loading completes, includes displayed measures in search and separates team setup from category filtering. Connection selection preserves a chosen identity and avoids guessing among multiple choices. The board can place unassigned, waiting to-do items in the waiting lane.

[checkOptionalAsk](../apps/server/src/services/north-stars.ts) checks for the same requesting agent's pending initial North Star proposal. It rejects competing optional asks under that condition. [improvements.ts](../apps/server/src/services/improvements.ts) also rejects optional connection suggestions from the unaccepted planning task. Nonblocking questions have explicit checkpoint and replacement exceptions. This is a narrow control over interruptions. It does not globally suspend required work or suppress every question in an organization.

## 3. One decision across multiple runs

### What the owner approves

The old rendering could repeat an agent's explanation, obscure the proposal, and offer several ways to respond. A proposal now has distinct parts.

| Part | Purpose | Example |
|---|---|---|
| Correspondence | Explain why the sender is writing | A short message from the lead |
| Approval subject | Display the exact terms or document | Proposed North Star text or the current plan body |
| Effect | Define the operation the server will perform | Change the goal, accept a plan, authorize manual delivery |
| Attempt | Identify which controls are live in this conversation | A revised plan replaces the previous attempt |
| Receipt | Preserve the outcome after the controls disappear | Plan approved with its revision number |

[Request reconciliation](../apps/server/src/services/reconcile-request-threads.ts) can skip another agent-authored explanation when it has a structured goal, a complete plan notice or a qualifying connection explanation. [planNotice](../apps/server/src/services/request-thread-notices.ts) checks the subject kind, body, function and document against the effect. The system supplies the hiring and delivery terms. Incomplete legacy requests retain a fallback. The mailbox carries optional fields such as `acceptedSubject`, `decisionRecorded` and `originTaskIdentifier` for history and context.

[RequestThread](../apps/web/src/components/inbox/request-thread.tsx) and [RequestSubject](../apps/web/src/components/tasks/request-subject.tsx) render the actual subject. Earlier correspondence remains readable. The current decision, a closed question and a recorded approval have different controls. Agent labels use the assigned name when the generic role would obscure who spoke. A direct message can start with an intended recipient without manufacturing an unsent draft.

### Plan write and approval sequence

The original identity was too closely tied to the task that proposed the plan. A later run could create a second actionable proposal for the same function. The fix uses the company, function and `accept_plan` effect to find the open decision.

1. The lead saves a plan revision. [plans.ts](../apps/server/src/services/plans.ts) returns writing feedback. A routine proposal aims for about 60 words. A draft over 90 words gets compression guidance. This is advice after saving, not a 90-word rejection rule. Material risks and permissions still belong in the decision.
2. Under the open-request and function locks, the service reuses the original task and interaction. An identical pending payload is a no-op. Changed terms update the pending request or reopen a change-requested one. For an existing thread, the old attempt becomes superseded and a new system message and attempt carry the current actions. Lock conflicts are retried on the relevant write paths.
3. On acceptance, [lockOpenPlanRequests](../apps/server/src/repos/interactions.ts) locks matching open approvals in creation-time and ID order. [interactions.ts](../apps/server/src/services/interactions.ts) locks the function and document. It checks that the function is unaccepted, the request is pending, the current document revision matches the effect and any supplied `shownRevision` matches too.
4. A stale or already accepted plan raises `plan_changed`. When the effect completes, legacy sibling requests are withdrawn, their attempts superseded and their task governance recomputed. Reads prefer an accepted plan over a newer withdrawn duplicate.

**Review boundary.** The displayed revision check is conditional on the caller supplying it. Check older clients separately. The locking and sibling retirement described here apply to plan acceptance. Other request kinds have their own rules.

## 4. From a draft to delivery

**Failure.** A research task could look like the finished work. The reader could review a version in one place and see controls for another elsewhere. Approval could also imply external publication even though the owner still needed to deliver the work.

The [work-product read model](../apps/server/src/repos/work-product-reads.ts) prefers the deliverable title where available. Work in preparation keeps the current task visible. The work-product contract carries optional revision status and pending review identifiers. The [document reader](../apps/web/src/components/inbox/document-reader.tsx), [inline review](../apps/web/src/components/review/inline-document-review.tsx) and [work page](../apps/web/src/components/work-products/work-product-page.tsx) share the reviewed document context. Search highlights and inline comments support close reading. The linked version carries the approval action. The Inbox can preview the opening without requiring the owner to approve from a summary.

### Authority and task transitions

| State | Behavior | Boundary |
|---|---|---|
| Internal terminal stage | Completing the qualifying owned terminal task can finish work without a next edge | Internal completion alone cannot imply an external send |
| Stage advances to another agent | If the move opens a new agent assignment in a different stage, skip the redundant filer wake | Preserve the normal filer wake when that condition does not hold |
| Manual handoff approved | Record approval for manual delivery and allow the preparatory work to finish | The owner still has to deliver or confirm the result |
| Draft upload or publication | Derive the operation label and destination from the bound scope | A promise in authored prose cannot expand authorization |
| Owner confirmation due | Project a publication row into the owner's Inbox and link to approved work | No second approval thread or agent authorship run |

[delivery-scope.ts](../apps/server/src/services/delivery-scope.ts) matches the accepted plan revision, current policy ID, owner actor and manual handoff operation. The pipeline exposes `ownerHandoffFor`. The executor passes `ownerHandoff` to the [work-product prompt](../apps/server/src/runtime/prompt/work-product.ts). These are contextual hints. Actual delivery resolves the live scope again. [tasks.ts](../apps/server/src/services/tasks.ts) makes the wake decision inside task completion.

[mailbox.ts](../apps/server/src/services/mailbox.ts) combines legacy items, request threads and owner-only publication rows. The publication projection requires an approved revision, no stop reason and an outcome permitting confirmation. Its key uses the work product ID. Reconciliation excludes this synthetic source. The work page supports entering the actual delivery time. Review an unavailable revision, a declined proposal, a superseded attempt and a confirmed publication separately.

## 5. What Home knows at each stage

[function-dashboard.ts](../apps/server/src/services/function-dashboard.ts) assembles a viewer-specific lifecycle response. [TeamDashboard](../apps/web/src/components/teams/team-dashboard.tsx) combines it with active assignments, pipeline data, layout and inventory. [FunctionKickoff](../apps/web/src/components/teams/function-kickoff.tsx) handles the early states. These are projections of several data sources, not a new persisted state machine.

| Owner question | Signal and behavior in this branch | Failure to watch for |
|---|---|---|
| Did the lead receive my request? | Before work, a plan document or a pending decision, return the viewer's own unread `introductionTaskId`. A due lead wake can set `leadQueued` | A queued wake is weaker evidence than a running assignment |
| Do I need to decide anything? | Prioritize the current request and link into Inbox | A decision can arrive while a cached view is still open |
| What happens now that I approved? | In a quiet handoff, show the opening of the accepted plan, an available lead contact, stages, owners and measures | Static configuration cannot prove operational readiness |
| Has anyone picked up my message? | Show active assignments even before the first work product. Filter the accepted planning task using `setupTaskId` | The approval ID disappears earlier than the setup task finishes |
| What has the team produced? | Show active work and completed deliverables, including internal outputs. Keep later versions distinguishable | An internal result may be complete without being published |
| Is the outcome improving? | Show observed measures, reporting dates, units and relevant comparisons | A missing reading is unknown. A single successful exercise cannot establish reliability |

### The SRE handoff that still fails

A person who just approved a plan saw **“When you accept, the team waits for your first simulated PagerDuty event in Inbox.”** The page then offered **Message Team lead**, displayed two stage owners and listed three measures. It did not state clearly that the simulation required manual input. The owner could reasonably wonder whether to wait for monitoring or provide an alert.

The server reads up to 1,500 characters of the current document only if its revision matches the accepted revision. It strips headings and extracts the first paragraph when there is no first execution, current task or pending request and a plan has been accepted. The client clamps the excerpt to four lines. The direct message action also depends on the excerpt being available, an idle team and an available lead. This protects revision integrity but makes operational guidance depend on the wording and availability of an old proposal.

**Open design requirement.** The owner needs the current trigger, who owes the next action and observable evidence of readiness. For this simulation the answer would be “Waiting for your first simulated alert. Send it to the team lead in Inbox.” A scheduled job would need its actual next run. An integration would need a verified connection or observed event before claiming monitoring is active. Absence of open tasks proves none of these.

A future implementation should resolve these facts from the configured intake, actual scheduling or connection state and current requests. When unknown, say what is known and allow contact with the lead. Keep the approved plan as reference. Do not infer a trigger from a team name, a label like “SRE”, or natural-language parsing of a plan. This branch does **not** implement that resolver.

### Refresh and inventory

The server emits organization notifications for committed hires and document revisions. The [event-to-query mapping](../apps/web/src/lib/live/event-keys.ts) invalidates relevant roster, work and lifecycle queries. This covers changes without a stage transition. While a team works, a default trend can also refetch every ten seconds. This is targeted polling, not a guarantee of immediate consistency for every screen.

[Dashboard inventory](../apps/web/src/components/teams/dashboard-inventory.tsx) and [deliverable cards](../apps/web/src/components/teams/deliverable-card.tsx) distinguish repeated records, surface terminal work and choose previews from authored text. An explicit summary can take precedence over provenance. A short status can beat a long bullet list. Adjacent findings after a table can be grouped without crossing into the next section. The default inventory filter now includes all work. The board omits filters that cannot narrow results.

**Tradeoff.** These preview rules rely on document structure and some English headings. They do not understand whether a particular number or exception is material. The complete document remains authoritative. An omitted balance in the underlying report requires an evidence and review fix, even if the preview looks good.

## 6. Results, corrections and causal claims

### Choosing and presenting a measure

[dashboard-layout.ts](../apps/server/src/services/dashboard-layout.ts) matches the active North Star's measure key before falling back to the earliest measure with a stable ID tie-break. An overview KPI must match the target when one exists. Otherwise the service can use the KPI for the chosen measure. This addresses a goal whose measure was created after the original proposal.

[Metric rendering](../apps/web/src/components/teams/function-dashboard-widgets.tsx) reserves simplified behavior for the default main reading layout, a single series, no displayed goal and no measure target. Preserve an explicit range choice. When there is little history, keep actual supporting readings visible, including observed zeroes. For a line with two to four isolated observations and no metric error, show a comparison table. Supporting measures must share the timezone and have a non-null reading on each displayed date. Include at most three supporting measures. This avoids interpolating missing days or comparing unrelated dates. Edited layouts and goal-bearing charts retain their existing behavior.

### Why Home showed 42 instead of 22

A weekly report originally recorded 20 late deliveries and a 90% on-time rate. The source was corrected to 22 late and 178 of 200 on time. The agent invented a second observation key for 22. Both keys were valid under the old revision check. Summing each key's current value produced 42. The agent stopped before revising the rate, leaving 90% on Home. The report already showed the right numbers.

| Write | Previous behavior | Behavior at the branch tip |
|---|---|---|
| Identical key, revision and values | Reuse the existing row | Still idempotent |
| Same revision with conflicting values | Conflict | Still a conflict |
| New key for a matching unscoped agent total | Independent row, potentially counted twice | Conflict identifies the existing key and next revision |
| Correct key and next revision | Append a revision | Append a revision and preserve history |
| Independent event or separately identified subject | Independent observation | Outside the new whole-period guard |

[recordWithin](../apps/server/src/services/facts.ts) applies the new guard to agent-sourced, function-level `period_total` observations with no source subject and empty dimensions. It takes a transaction-scoped advisory lock for the company and measure before the existing per-key lock. Two writers using different keys therefore cannot both pass the empty check. [currentAgentTotal](../apps/server/src/repos/facts.ts) checks company, measure, source, effective date, currency and unscoped identity. A correlated anti-join excludes superseded revisions even when a later revision moved the reporting date. The conflict gives the agent a correction path. It does not automatically rewrite the original.

**Limits.** A same-date total with a genuinely separate source needs explicit identity. This does not deduplicate historical rows, connector observations, dimensions, event streams or work-product snapshots. Multiple existing bad keys require reconciliation. The lock serializes writes across dates for the same unscoped measure. Check throughput before widening this policy. The key in the error is visible to the authorized writer.

**Replay.** In the isolated Dispatch lab, the extra test row was archived and removed to restore the pre-correction state. The agent received the corrected source figures without either observation key. Both original keys acquired revision 2. The progress API, Home and approved report agreed on 22 and 89%. The prior report remained visible. No production repair or automated cleanup was performed.

### Explaining changes

A search team overstated how many clicks a title change caused. [The private wake prompt](../apps/server/src/runtime/prompt/wake.ts) now asks the agent to distinguish observed movement from attribution immediately and preserve the measurement window. In a later 80-to-110 comparison the response explicitly left attribution unresolved. A short interval did not replace the longer baseline. This is a prompt-level improvement. No causal estimator was added, and the complete 28-day follow-up was not observed.

## 7. Why the catalog diff is so large

Agent behavior comes from shared methods, solution-specific material, tool descriptions, runtime context and the release a team actually installs. Editing one Markdown source cannot establish which instructions reached a running agent.

- [First-plan guidance](../packages/skills-catalog/skills/writing-the-first-plan/SKILL.md) asks for the first commitment, checks and timing. It discourages invented lead times, repeated discovery notes and unsupported estimates. A routine plan should not turn a recurring observation window into a delay before the first deliverable.
- [North Star guidance](../packages/skills-catalog/skills/writing-the-north-star/SKILL.md) separates the beneficiary, outcome and explicit scope from the research checklist. Review, handoff, connection and writing methods also changed. [Agent tool descriptions](../packages/agent-mcp/src/catalog.ts) explain what the tools accept and what a decision permits.
- [The custom-team template](../packages/shared/src/solutions/start-from-nothing.ts) and packaged definitions carry instructions into new teams. Later evidence can warrant a revised deliverable within the agreed scope, preserving the previous approval.
- **Function-specific exception.** Changes under [watch-competitors](../packages/skills-catalog/solutions/watch-competitors) address cadence and how to handle a competitor advantage. This is domain-specific method content. Review separately whether these changes belong in this branch given the requirement for general behavior. No shared screen should switch on that package ID.

### Package accounting against the branch point

| Added YAML | Count | Purpose |
|---|---:|---|
| `catalog-entry.yaml` | 54 | Package ID, version, definition, local skill paths or pinned library references |
| `definitions/team.yaml` | 54 | Installable team definition, identity, instructions and declared work |
| `catalog-library.yaml` | 16 | Versioned shared planning library manifests |
| Other component files | 3 | Email support, weekly topic review and production tools |
| **Total** | **127** | **70 package directories including non-YAML assets** |

Of the 127, custom team releases account for 40, competitive research for 36, planning libraries for 16 and other solutions for 35. The last 23 commits alone added 125 YAML files. Two were in the earlier commits. This explains the different counts seen during review.

[shippedPackage](../packages/skills-catalog/src/shipped-packages.ts) resolves an explicit version by exact key. Without a version it prefers the canonical publisher, rejects ambiguous aliases and selects the highest matching version using numeric ordering. For example, [start-from-nothing 1.0.20](../packages/skills-catalog/entries/hindsight/start-from-nothing-1.0.20/catalog-entry.yaml) and [watch-competitors 1.0.18](../packages/skills-catalog/entries/hindsight/watch-competitors-1.0.18/catalog-entry.yaml) reference planning skills 1.0.15 and its release digest.

**Open release decision.** The presence of a snapshot in Git does not prove it was installed or must ship. Before pruning, inventory exact package and skill references in installations, upgrade records, manifests, locks and tests. Follow transitive digest references. Compare each candidate to the previous retained version, then exercise both a fresh install and an upgrade from a pinned older package. Do not change bytes under an existing published identity. This document makes no claim that all intermediate packages are necessary.

## 8. Verification record and remaining risk

The local review recorded 22 teams across seven business functions, 513 captures and 44 findings. Some runs stopped at a failure or a specific checkpoint. They are not 22 complete passes. Agents ran locally with simulated external inputs. No real publication, customer contact, funds transfer or incident remediation was established.

| Scenario | What the owner needed | Observed evidence and limit |
|---|---|---|
| Incident response | Know whether a responder is ready and see recovery evidence | PD-704 recorded 49 seconds to acknowledge and 90 seconds to recovery. One verified recovery yielded 100%. The earlier idle handoff remains unclear |
| Editorial | Review the right draft and know who publishes | Compared revised drafts, owner delivery and receipts. No external publication was exercised |
| Search | Judge a proposal against comparable observations | An early causal overclaim prompted a new comparison. The full observation window remains open |
| Receivables | See unpaid balances separately from disputes | A first report lost a 700 balance. A corrected report and fresh ledgers retained outstanding amounts, including 1,100 less 200 yielding 900. Inspect the underlying report as well as its preview |
| Onboarding | See remaining gaps after new evidence | An earlier update required another request. A later team revised three gaps to one without a separate request for a report |
| Competitive research | Read the conclusion, verify claims and retain the approved version | The reader exposed the revised document and receipt. A post-approval measurement could lag |
| Dispatch | Reconcile weekly reports and Home | The first correction failed. The replay verified both revised values and the original report history |

The recorded regression batches included 546 web tests in 29 suites, 410 server tests in six suites and 271 shared tests in two suites. After the correction guard, 48 tests in three targeted server suites passed. Batches can overlap. These were run during implementation, not independently against every reconstructed commit. The visual review sampled six routes at 1440 × 940 and 390 × 844. Palette, typeface and working-indicator advisories remained. Automated visual checks did not catch the failed SRE handoff.

### Where to verify a change

| Invariant | First test to read | Additional check |
|---|---|---|
| A revised plan cannot be accepted through an obsolete request | [Plan service](../apps/server/test/services/plans.test.ts) | Open two clients, revise in one and submit the older decision in the other |
| Approval and feedback refer to the displayed work | [Inbox thread](../apps/web/test/components/inbox/request-thread.test.tsx) | Reopen a historical message and check the receipt and available actions |
| A handoff does not create a second approval | [Delivery journey](../apps/server/test/services/work-product-review-delivery-journey.test.ts) | Compare internal, owner-delivered and externally authorized work |
| Home responds before an artifact exists | [Dashboard service](../apps/server/test/services/function-dashboard.test.ts) and [Home](../apps/web/test/components/teams/team-dashboard.test.tsx) | Test manual input, scheduled work and an unknown connection state. Ask the owner what to do next |
| Evidence remains legible across business functions | [Deliverable cards](../apps/web/test/components/teams/deliverable-card.test.ts) and [progress](../apps/web/test/components/teams/team-progress.test.tsx) | Compare an authored summary, a table, missing data and a measured zero |
| Corrections do not double count | [Facts](../apps/server/test/services/facts.test.ts) | Race two fresh keys. Replay the winner, revise it and record independent events on the same day |
| Package references resolve | [Shipped packages](../packages/skills-catalog/test/shipped-packages.test.ts) | Compare exact-version and unversioned installs in a disposable organization |

### Integration and rollback

At review time, `origin/develop` at `068785a2e` had six commits beyond the common base. Both sides changed [solution installation](../apps/server/src/services/solutions.ts), [its tests](../apps/server/test/services/solutions.test.ts) and the [shared solutions contract](../packages/shared/src/api/solutions.ts). Check selected team naming, custom instructions and installation together during integration. Shared paths indicate review risk, not proof of a textual merge conflict.

The branch has no single rollout switch. Review contracts and consumers together. A code rollback will not unsend messages, reverse approvals, retract reports, unwind externally authorized actions or remove stored readings. Preserve accepted revision references and exact installed releases. Reconcile incorrect data through audited corrections. The isolated fixture reset described in section 6 is not a production remedy.

## 9. Commit guide

These are review groups, not proposed cherry-pick boundaries. Shared API fields, translations and package locks cross commits.

| Concern | Commit IDs in implementation order within each row |
|---|---|
| Welcome, assignment limits and measure selection | `c6079f8c5` · `67b940f3b` · `e4f9c8102` |
| One plan across tasks and early North Star revisions | `7b17e6937` · `f86e871a0` · `52add6c92` · `54a843937` |
| Separate correspondence, remove duplicate detail and keep handoffs current | `f9aff7791` · `0130ef4fb` · `7b9e581f4` · `eb65bdde9` |
| Corrected readings | `4662949cb` |
| Catalog selection, setup and plan terms | `1c8672def` · `ea88d5aaf` · `76569f7b0` |
| Delivery scope, Inbox projections and live updates | `216a21f0c` · `44a906958` · `197754544` |
| Reader, conversation and work detail | `df3864ec6` · `178440f21` · `e8b9ef9a8` |
| Home data, kickoff, trends and previews | `d97df0ce3` · `d48341c98` · `36b00189c` · `894d632d9` |
| Causal wording and shared UI copy | `265958ecb` · `8ec615143` |
| Agent instructions, domain-specific changes and catalog checks | `95ce62949` · `e1d36006f` · `c45f0b2b9` |
| Planning, custom team, competitor and other package snapshots | `c9b1f9c19` · `f830f2ac8` · `529846a17` · `bc6f6a31c` |

To reproduce the comparison from the repository root, use the pinned commits so the document itself stays outside the implementation diff.

```sh
git log --reverse --oneline 46a9a478f..bc6f6a31c
git diff --stat 46a9a478f bc6f6a31c -- . ':(exclude)packages/skills-catalog/entries/**'
git diff --shortstat 46a9a478f bc6f6a31c -- packages/skills-catalog/entries
git diff --name-status 46a9a478f bc6f6a31c -- '*.yaml' '*.yml'
git show d48341c98 -- apps/web/src/components/teams
```
