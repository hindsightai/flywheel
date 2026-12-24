# One assignment, one owner

New eligible briefs default to [reviewed assignment delivery](assignment-delivery-design.md#eligibility-and-release-decision). This document describes the earlier single-owner path, available with `FLYWHEEL_ASSIGNMENT_DELIVERY=0`. The master switch is `FLYWHEEL_SINGLE_OWNER`. With the switch off, new teams use the existing install flow. No migration or backfill is needed. Turning it off does not undo an existing assignment, its charter or its permissions.

## What changes at install

A fresh team built from an open brief used to require a plan before the lead could do the work. The planning and task-splitting skills also encouraged separate tasks for each subject and independent checking even when there was no separate decision or owner. In the comparison run, four documents generated 24 production tasks. That handed context between workers and repeated review for editorial revisions.

`services/single-owner.ts` checks the entry's declarations. A user must supply a brief, the entry must ask what to do, and it must have one lead instance, no setup steps, required inputs or connections, and no declared workflow, reporting, outputs, delivery, rule or routine. Names and brief text do not select a mode. An entry with its own process still uses that process. This includes the existing packaged competitive workflow.

`services/solutions.ts` creates the team, function, pipeline shell, lead, organization safeguards and reference material through the existing installation transaction. The direct path then creates one user-originated root task for the lead with the original instructions. There is no plan decision, schedule, stage task, work product or separate welcome task. Approval of a plan is never synthesized. The API returns the task identifier so the browser can open it immediately.

The lead gets the assignment charter and retains built-in and subject skills. Eight planning methods stay installed but are not assigned to this owner. The hire disables Flywheel delegation and denies Claude's Agent tool. The first trial showed why both matter. Five research agents could run under one Flywheel task. Other harnesses may handle delegated work differently.

## Review, revision and recovery

The agent can submit one task document directly. For a collection, the MCP tool accepts ordered document and revision IDs in place of text. It checks company, task, source trust, duplicate entries, current revision, destination and size before writing a normal document. Each selected revision is copied once into a single snapshot. Review pins that snapshot. Updating a working document cannot silently update the reviewed text. After changes, the agent must rebuild and resubmit the snapshot. The server does not infer which documents are relevant.

Task completion is the only decision requested by this path. It does not confer distribution authority. The experiment instructs the agent to keep the work internal. Existing permissions, rules and connector controls still apply. The charter is not a sandbox.

On feedback the owner can answer, reopen work and submit an updated revision in the same conversation. The scheduler checks the persisted return receipt before starting a fallback run. Company, agent, task, interaction, attempt, thread and owner message must match. New replies, merged wakes and work that has not been returned retain their normal scheduling. A crashed run can retry on the same task.

Home shows a person-assigned root task and its documents when there is no setup path, introduction or plan. An open decision links back to Inbox. This is a projection of task state. It is not a new permanent dashboard type.

## How to compare

Use separate organizations with the same brief, model, harness and access. Record elapsed time from assignment to the first visible review, tasks, runs, actual delegated calls, research calls, and whether the reader can use the result without translating the research. Compare the first version before offering feedback. Then change one part and check document revisions and conversation identity. Do not count an interrupted run as a clean timing sample.

This experiment addresses the first internal deliverable. It does not convert recurring operations, authorize publication, or turn task documents into published work. The shared skill edits, snapshot support, dashboard projection and obsolete-wake check are branch-wide. Only the new install path requires the flag.

## Trial observations on 22 December 2026

The first direct lead delivered four cards in 9m44s in a single task. The run log exposed five harness agents, 161 web lookups and five failed tool calls. It was faster than the original Flywheel run, but slower than the 7m16s Paperclip comparison. Count model activity as well as rows in the task board.

After disabling delegation, one lead delivered four cards and a source document in 5m11s. The first run had 30 web lookups, no tool errors and no delegated calls. The original cards were 176 to 196 words each, with an evidence appendix. A sales-call challenge returned the updated Mem0 card and revised source notes in 80 seconds. Both review copies contained the complete selected text, and the other three documents stayed at revision 1. The first draft still led with scores. The agent's task steps and reply showed it had picked the format before studying an example. The next charter moved that decision to the start.

A separate field-operations brief produced two checklists. An owner asked why access codes were mentioned and asked for a change to the outgoing checklist. The lead answered, revised the outgoing copy, retained the incoming document at revision 1 and returned version 2 in the same conversation. The unused fallback wake was recorded as `review_already_returned`. An earlier trial had spent another model run on that wake.

During an intermediate trial the local volume ran out of space. Flywheel retried the interrupted runs after restart. Their duration is excluded. None of these measurements establishes average latency, cost parity or verification of third-party product claims.

The fresh rerun after moving the format check forward reached review in 4m49s. The initial task comment identified the account executive and the call, and the first web search looked for practitioner guidance. The run used 27 web lookups, no delegated agents and no tool errors. The four final cards ranged from 380 to 551 words excluding destination URLs. Each card and the open checks were present in the reviewed revision. The Cognee question now distinguishes a demonstration component from the licensed production offering. The Mem0 opening still combines three arguments. Treat the cards as material for internal review.

## What Paperclip actually did

I traced the local Paperclip checkout at `4415665d67` against COM-1, COM-2, their issue documents and the hosted adapter invocation events. The hosted commit was not independently identified. The instructions and task description below were visible in the live runs.

- `server/src/onboarding-assets/first-task/skills/first-task/SKILL.md` separates a request for a plan from a request for one result. In confirmation mode the analyst proposes one self-assigned child and checks for an existing child before creating it. The onboarding worker can also execute document-only work.
- COM-1 specified the first-task skill and confirmation mode. COM-2 had the same author and assignee. The analyst had turned the initial user request into an explicit deliverable, constraints and definition of done. The four cards and shared cheat sheet were choices in the generated issue, not a battlecard schema supplied by the product.
- `packages/adapter-utils/src/server-utils.ts` assembles the wake and task context and suppresses a repeated issue description. The live COM-2 invocation included the actual task description, a short chief-of-staff role and six discoverable skills. Its reported prompt size was 6,817 characters. `server/src/services/heartbeat.ts` resolves saved sessions by task key. The execution started a fresh session and the revision reused it.
- `server/src/routes/issues.ts` and `server/src/services/documents.ts` support keyed documents on a single issue with revision checks. A new issue is not required to revise a document.
- One production issue did not mean one model run. The parent and child ran concurrently after confirmation and both reported working on the documents. The five documents first appeared within one second of each other on COM-2. A later parent wake reported verifying the saved work. Host usage recorded Claude Opus 5, whereas the local Flywheel adapter recorded Opus 5.5. Neither token accounting nor elapsed time is a controlled model comparison.

### Change made after tracing COM-2

The direct lead now writes a concise, self-contained assignment in the original task comment. It defines use, scope and acceptance before execution. The original request remains intact. A separate approval is unnecessary for internal drafting that the user already requested. No new authority is granted.

The install transaction marks the task's creation event. On that task only, skill resolution compares the installed file digest to the shipped version before varying two defaults. The agent retains the task lifecycle and permission instructions but skips the requirement to publish a procedural checklist. The default house prose rules give way to the audience's writing conventions. Local edits and team overrides win. Other tasks keep normal instructions. The same resolved skill text is used for inline and file-based harnesses.

### First comparison after tracing the source

For the same open request, the lead wrote its own acceptance test and selected four standalone cards, a quick-pick sheet and separate proof notes. The first review arrived after 264 seconds with 27 web calls, no delegated agent or reported tool error. Paperclip's COM-2 was created at 19:48:18 UTC and the last of five documents was saved at 19:54:32 UTC, about 375 seconds later, or 411 seconds after the parent resumed. Earlier measurements using the comment announcing delivery include additional time. For Flywheel the clock runs through the Inbox request, not just document creation.

The first draft's AWS response cited repository stars. An unrelated test with two field handoffs invented local equipment procedures. The assignment charter now asks the owner to try the work from the reader's position, replace unrelated proof with a test and avoid inventing local authority. No buyer, job, subject, format or business function selects this behavior.

On the earlier team I challenged the weak AWS response in the review dialog. The owner checked the partnership, proposed testing deployment on the buyer's own stack, revised the card and references, and answered the question in the original thread. Both reviewed snapshots contain identical text for the three untouched cards. The visible revision advanced from 1 to 3 because the owner made an intermediate save. Flywheel took 167 seconds from feedback to the return message. Paperclip took 134 seconds from a similar critique of technical minutiae to a saved document. The questions and end points differ.

### Repeated context on revision

The resumed Flywheel prompt was 46,071 characters. Documents written by the agent during the first run had never been sent in the initial prompt. Consequently the held-content check sent both the individual texts and the complete assembled review. The prompt renderer now substitutes an ordered list of keys only when a task document is exactly reconstructible from other fresh task documents joined by double newlines. A missing section, different text or an extra note falls back to full text. Document storage, revision IDs and the user's review copy are unchanged. Replaying the seven saved task documents removed 15,639 characters. That measures input reduction only. It does not establish a latency saving.

### Fresh teams with the final renderer

On a new competitive team the lead chose a buyer-cue index and four standalone cards, each including sources and claims to avoid. One run used 44 web calls and no delegates or reported tool failures. The fourth card existed after 295 seconds. With edits and the index, the five documents existed after 382 seconds. The review arrived after 399 seconds. This is 24 seconds behind COM-2 creation to saved documents and 12 seconds ahead of its parent confirmation to saved documents. The previous Flywheel review took 264 seconds. These are not guarantees.

For a rep looking up a buyer cue, the index and explicit warnings are strengths. The cards ask about availability in a self-hosted release, migration from a retired server, charges per message and the license for production use. For checking a fact while reading it, Paperclip's inline references are easier than the links at the bottom of Flywheel's cards. Flywheel still paired AWS adoption with community popularity. No sample can establish the truth of the claims. In particular the agent asked for confirmation of the scope of a compliance claim, and the draft was left unapproved.

A new unrelated field team returned two checklists in 112 seconds. It deferred lockout to the company procedure but still assumed photography was permitted. On feedback it removed photography, private notes and explanatory sections. This is a usable internal drafting path with human review, not proof that an agent can infer an organization's policies. No recurring tracking, publication or external operations were tested.

This team's reply to the same AWS and benchmark objection arrived in 126 seconds. The revised card opens with a spoken response and handles AWS by discussing the Strands integration and deployment options. The three other cards and the index were byte-identical in the two review copies. The reviewer did not approve either. The agent reported skipping a practitioner example on the initial draft. Its trace showed the practitioner lookup on revision.

### Order of decisions

The previous charter asked for the acceptance comment before it suggested checking a professional example. At that point the lead had already committed to a layout. The new sequence checks a supplied example or allowed practitioner reference first, then captures the concrete choice it informed in that same comment. If no example is available the lead should continue from the brief and disclose that. No extra task, approval, tool permission or mandatory network connection is added.

### Trial after moving the example ahead of the brief

A fresh lead consulted Klue and Gong before selecting the format. Its assignment cited the concrete choice to acknowledge the competitor, explain a limitation and pivot to the buyer's decision. All four first-review cards begin with a spoken response, then give questions, likely answers, rebuttals, and cautions. Each includes 7–10 inline source links. The index has a line and question for each competitor and cautions against unconfirmed compliance claims. The full set reached Inbox in 319 seconds from task creation with one run, 32 web lookups and no delegation. Measured without URL destinations, the cards were 436–497 words and the sheet was 361. COM-2's first cards were 565–644 words and the sheet was 694. The comparison favors Flywheel for finding something to say immediately, while COM-2 spends more time explaining the competitor's pitch. The new agent did not address AWS head-on in the first card, so this does not establish reliable objection handling across runs.

The unrelated handoff trial used a published handoff method, but proposed its own safety labels, assumed a jurisdiction and asked for confirmation. It needed a correction to narrow the result to information transfer. The revised checklists use an approved communication channel and no invented status taxonomy. This experiment is unsuitable for unattended procedural authoring. It changes internal drafting and review only.

The first sheet described a plain-text list as links. The actual review dialog had working heading navigation. After a request through that dialog, the lead removed the sentence and duplicate list in the same thread. I compared every table row and all four complete cards against the second review revision and opened version 2 in Chrome. This fixes the sample through feedback, not a platform guarantee of link validity.

## Instruction removal experiment

The original comparison did not isolate agent initiative. Commit 99a86f6e0 introduced “Include something that helps them navigate a collection when that would save them time.” Two earlier trials had no separate sheet. The instruction encouraged one without naming a specific format.

To test the combined effect, I ran two fresh teams on 47f7478f5 and two on d9af65962. Both groups used the same signed-in local default and byte-identical request. The treatment removes that hint, required practitioner research and prescriptive writing advice, and omits the untouched stock prose skill on direct assignments. It retains the user brief, scope comment, internal authorization boundaries, source checking, task ownership, document tools and review. Neither group requires publication of execution steps. The treatment does not isolate any single sentence.

Two fresh Paperclip companies hit a connection gate before execution. For the two live repeats I used separate projects and new task sessions under the existing signed-in Analyst, supplying the same first-task invocation and original user text (only the destination name differs from Flywheel). Both proposed work before acceptance. Their proposal logs showed neither COM-1 nor COM-2, although the organization is shared. After acceptance one run listed prior issue titles including COM-2. The two productive tasks also shared a run queue. Compare proposals separately from final work, without inferring a platform speed effect.

A cross-competitor aid must let the rep choose a question or argument across rivals without reading the individual cards. An embedded table qualifies. An index of titles, company positioning, a usage guide or a source appendix alone does not. No corrective feedback was supplied during these repeats.

| First run pair | Proposal mentioned a comparison | Delivered a comparison | Rivals covered | Words before first comparison table | Elapsed |
| --- | --- | --- | --- | --- | --- |
| Guided Flywheel | Both | Both | 4, 4 | 54, 74 | 4m17s, 4m06s |
| Minimal Flywheel | Neither | Both | 4, 3 | 331, 217 | 5m54s, 5m03s |
| Paperclip | Both | Both | 4, 4 | 49, 36 | 5m49s, 6m31s |

Counts start at the top of the document containing the table, include headings and link labels and exclude URL destinations. Flywheel elapsed time runs from assignment creation to Inbox review. Paperclip runs from confirmation to the last document's creation on COM-5 or COM-6. Parent runs wrote the documents and the queued child runs were cancelled on task closure. All four Flywheel teams used Opus 5.5. Paperclip used Opus 5. These are observations, not causal estimates.

Minimal 1 embedded a four-row competitor map in a positioning card. Minimal 2 mapped questions to competitors in a usage guide but omitted Letta from that table. Both still delivered all four individual cards. All four Flywheel review snapshots contained the exact five document texts. The guided cards were shorter and used inline links, while the minimal cards grouped source URLs at the end. Removing guidance did not improve these first-pass outcomes, but the navigation hint was clearly unnecessary for the capability. The unrelated minimal field handoff reused seven headings across its checklists and assumed permission for screenshots and photos. No drafts were approved for operational use.

The experimental branch retains the minimal variant for inspection. The prior guided version is 47f7478f5. The evidence favors testing the single navigation sentence in isolation before deciding which guidance to ship.

## Optional assignment handoff

For the older local Claude experiment set `FLYWHEEL_ASSIGNMENT_DELIVERY=0`, `FLYWHEEL_SINGLE_OWNER=1` and
`FLYWHEEL_ASSIGNMENT_HANDOFF=1`. New direct assignments with the built-in owner
charter get two sequential runs on the original task. The first Claude invocation
has no tools or connected MCP servers. Its final text becomes the assignment.
A failed or empty draft cannot advance the task.

The first completed run stores `result.assignmentBrief`. Its session remains
auditable on that run and is excluded from task session reuse. The existing
continuation scheduler starts the writer, respecting cancellation, pending
questions, reassignment and existing wakes. The writer receives the brief as
the task description, the user's original request as context, and the normal
delivery tools. Its run records `result.assignmentRunId`. Subsequent writer
turns can resume the writer session. The database task description stays intact.

The writer checks its own saved work against the criteria. There is no independent
editor or extra approval. Work products, revision history, outcome measurements
and lookbacks use their normal paths. The handoff does not add measurement sources.
Existing completed runs without a brief, custom charters and other live adapters
stay on their previous paths. Keep the flag enabled while a trial is in progress.
