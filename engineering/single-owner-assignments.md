# One assignment, one owner

The experimental server starts with `FLYWHEEL_SINGLE_OWNER=1`. With the switch off, new teams use the existing install flow. No migration or backfill is needed. Turning it off does not undo an existing assignment, its charter or its permissions.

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
