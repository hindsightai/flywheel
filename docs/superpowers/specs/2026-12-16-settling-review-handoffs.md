# Let teams finish an inbox review without asking for another approval

**Proposed design · December 16, 2026**

When a person says “I already approved the topic; send me the script,” the team should acknowledge that instruction once. The concept conversation should leave Needs action. The script should keep its own approval. No approval, refusal, or permission to start production can be inferred from the correction.

## Why the workflow broke

On vm2, the owner's reply in the [fish tank concept conversation](https://two.hotsauce.omniproxy.com/c/my-organization/inbox?view=required&team=video-team&item=01a27b38-8096-742d-aaab-7c97abe516e2) closed the current attempt and handed the decision back to the Producer. The database recorded the reply as a question. The Producer answered, but a normal agent message records progress and leaves that handoff outstanding. The run instructions say to return the answer and decision together using the original structured request tool.

The recovery job looks for an outstanding handoff after 15 quiet minutes. Each recovery uses the previous wake ID to generate the next wake key. That prevents two workers from claiming the same step but places no ceiling on the number of steps. The same owner message generated 52 completed runs, including 51 recoveries. Eventually the Producer submitted an explanatory note as a new direction approval. The submission cleared the handoff and created an open attempt. The badge accurately reflected that new attempt. The underlying error was accepting an approval whose only consequence was closing the thread.

The relevant code paths are [owner replies](../../../apps/server/src/services/request-threads.ts), [run instructions](../../../apps/server/src/runtime/prompt/wake.ts), [review recovery](../../../apps/server/src/services/recover-review-handoffs.ts), and [approval handling](../../../apps/server/src/services/interactions.ts). This design extends the [owner decisions design](2026-12-15-owner-decisions-and-inbox-reviews.md).

## Separate who owes an answer from what still needs authorization

Keep the conversation, request attempts, handoff and review obligation as shared records. Give the assigned agent explicit outcomes when it handles an owner reply. The server validates each outcome against the current decision. The owner gets no additional buttons.

| Situation | Agent operation | Result visible to the owner |
|---|---|---|
| The agent is still working | Post progress in the thread | With the team. Progress leaves the assignment open. |
| The question is answered and no decision remains | Send the answer and finish the handoff in one command | One answer. No approval button. |
| The agent's discretionary request was unnecessary or has been superseded | Withdraw that request with an explanation and, if applicable, a link to the decision that replaces it | One explanation in history. Any linked review retains its own state. |
| Work still requires this person's decision | Return the answer and the actual decision in one submission | One actionable request showing what the person is deciding and what their answer authorizes. |

**Decision authority.** An agent may withdraw its discretionary request. A required checkpoint stays in force until its underlying policy or work state permits it to end. For a question about a still-required review, the answer can accompany the returned review. For requested changes, preserve the edits and comments and require the current revision before returning the review. An agent explanation, a feedback acknowledgement and a withdrawn request cannot release a gate, record owner agreement, or start publication.

**Prevent the replacement approval.** On a return, resolve the decision by its existing key, scope and source. For a required gate, validate the active gate and the material or operation it controls. For a discretionary direction decision, bind the return to the actual outstanding choice and affected work. An explanatory attachment may accompany either. It cannot become a new review target merely by being attached. If the underlying decision ended, reject the return and tell the agent how to finish or withdraw. A genuinely new decision gets its own identity and explicit consequence. This rule must work even if the note never uses the words “no approval needed.”

**One durable outcome.** Extend the shared thread command path. Identify the assignment by company, thread, expected attempt and latest owner message. Check the assigned agent and team. In one transaction lock the relevant records, revalidate the gate, append the answer once, record the disposition, settle the assignment and update or create the corresponding attempt. Preserve the original owner message, feedback processing and audit history. Replaying the same command returns its recorded result. A stale run receives the current state and cannot revive an old request after a newer reply, revision, withdrawal or owner decision.

## Recover work without replaying a conversation indefinitely

Track recovery against the assignment above, independently of wake IDs and process restarts. A delivered wake, a completed run, and a posted progress message are all distinct from a recorded outcome. On every recovery check, first read the latest disposition and underlying work. If settled or superseded, end recovery. If a current worker or revision task owns it, let that work finish.

For an unattended assignment, start with the existing 15-minute quiet interval. **Proposed default:** allow two recovery deliveries after the initial delivery. Count unsuccessful completion without a disposition against the same budget. Enqueue and reserve the retry atomically. After exhaustion, record an internal blocked state with thread, owner, last run and reason, visible to the team's supervisor. Resume on a relevant change such as reassignment, a new owner message, or explicit internal retry. A timer tick and another progress message cannot reset the budget. Emit no inbox or Slack request on exhaustion. Track recoveries per assignment, exhausted assignments and rejected stale returns.

## Existing conversations and rollout

1. Deploy disposition support, validation and recovery accounting before switching the agent instructions. Route old tool clients through the same server checks. Backfill retry counts from existing deliveries keyed to the owner message so upgrading cannot give a looping thread a fresh budget.
2. Use one projection for Needs action, the sidebar count and channel alerts. A current open owner decision qualifies. A team assignment or exhausted recovery does not. A new explanatory reply can still be unread.
3. Provide an idempotent repair with a dry run. For the reported case, verify the pending interaction is exactly the Producer's explanation (`01a27ed0-2a35-726c-8217-b1f8ad3a779d`), the separate [script decision](https://two.hotsauce.omniproxy.com/c/my-organization/inbox?view=required&team=video-team&item=01a27bfa-b388-73d4-8f8e-7b55df74e538) still owns the real review, and no later owner decision intervened. Withdraw only the explanatory request through the domain service. Preserve the earlier concept approval, messages and script review. An already-settled record is a no-op.
4. For other historical cases, auto-repair only when structured records prove the decision is obsolete. Send ambiguous cases for internal reconciliation. Message wording alone is insufficient evidence to close an approval.

## Acceptance criteria

- Replay the reported sequence on a catalog team and on a team built from scratch, for example a purchasing team whose owner approved a sourcing direction and still needs to approve the final order. Both retain exactly one meaningful owner decision. Neither authorizes execution from a reply.
- A factual question on a mandatory review gets an answer with the current review. A change request carries owner edits into the next revision. Withdrawing a discretionary request leaves an independent mandatory review intact.
- A worker that repeatedly posts progress and finishes without a disposition exhausts its budget across scheduler restarts. Concurrent ticks enqueue one recovery. A later signal can resume it once. There are no new owner alerts from these retries.
- Race withdrawal, approval and a late worker return. Exactly one current outcome wins. Replaying delivery creates no duplicate message, action, notification or feedback event.
- Verify the historical repair through the inbox and source records. The concept thread leaves Needs action, the script review remains actionable, and repeated recovery scans and a second repair run make no changes.
