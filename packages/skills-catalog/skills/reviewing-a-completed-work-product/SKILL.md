---
name: reviewing-a-completed-work-product
description: "Open this when you lead a function and receive a lookback task for a delivered, closed or stopped work product."
version: 8
tags: [doctrine, review]
requires: [changing-how-the-team-works]
---

# Reviewing a completed work product

Review the whole product once. Start with its terminal event and the evidence in your brief.
For a concrete defect in an internal text result, reopen its producing task with the correction and evidence. The producer can revise the same result by ID. Keep the original requirements. Do not open a second assignment for the same fix. Check the current revision before reopening and never act on an obsolete finding.
Call `read_lookback_source` with a source reference from the brief. Read each request thread through its last attempt. Compare the original wording and outcomes in order. For an instruction change, open the saved skill revision and read its files.
Read the original tasks, the feedback through its resolution, and each replaced or withdrawn request.
Check the saved revisions and the owner of any open follow-up. Trace the handoff where work had to be repeated.
For an inline document review, open the original and reviewer revisions and read the passage threads. Compare the agent's follow-up with the reviewer's version, including copyedits. Attribute each edit to its author and distinguish the agent's response from the reviewer's acceptance. Keep a one-off correction specific to this work. A standing preference goes through the team's rule proposal and approval process.
Attribute each decision to the boss or agent who made it. Separate their words from conclusions someone else drew.
Compare what the boss wanted with what happened. Investigate significant failures, repeated handoffs and successes that took an expensive workaround. Find the first event that changed the outcome. Follow what the agents did afterward. Open the task assignment and the recorded tool outcomes when a call failed. Check where later assignments copied the workaround. Inspect the relevant stage overview and skill. If the evidence cannot establish the cause, say which source is missing.
Use measured costs when available. Record uncertainty in the review task.

## Describe the finished work

Open the work-product source for the latest account revision, readings, and shareableSources. Use only these sources for the account. Write a short status report that someone outside the team can understand. Explain why the team undertook the work, what changed its approach, what it produced, and which result the evidence establishes. Distinguish handoff, external confirmation, and later measurements. Include dates when they matter. Omit unsupported claims and private details. Cite the specific evidence for each passage.

Give the passages, their sourceRefs and the current expectedRevision in the account argument of complete_lookback. Keep an adequate account as it is. A no_finding review can still supply a useful account. Keep lessons separate from the account. When the type restricts sharing, omit the account.

## Ask about earlier cases when they could change your decision

Use `reflect_on_lookbacks` to ask what the team tried, why, and what later evidence shows about its effect.
Use the installed stage IDs from the brief. Choose the narrowest search that answers the question.

- If two approved versions caused repeated work downstream, search with both the approval and production stage IDs. To find reports from either stage independently, make one call per stage.
- If two runs overwrote a reviewed output, select the stage that produced it. Add the discovery stage only if the question concerns both stages.
- To find prior attempts to reduce duplicate requests across the function, pass an empty stage list.

If the search finds nothing useful, remove a stage filter to widen it within the function.
An empty result means the search found no precedent in that scope. Open the cited original before changing an instruction.
Follow the report link, or read its local document with `get_document`. If neither is available, locate the original review task.
If memory is unavailable, finish from the local evidence.

If the work was stopped or delivered before the team recorded its outcome, check `get_work_memory_context` for this work product. When capture is enabled and you have shareable evidence, follow `memory-protocol` to record the disposition and its source. A resolved case can help a future investigation even when the process ran smoothly. Finish the lookback if the bank or evidence is unavailable.

## Decide what to keep

If the process caught the issue as intended, finish with `complete_lookback` and disposition `no_finding`.
Use the same disposition when the evidence supports no concrete improvement or change worth explaining.

For an existing change, link the saved revision and explain the reasoning behind it. Leave the edit in place.
For a pending change, link the follow-up and name its owner.
For a new change within your authority, follow `changing-how-the-team-works`. Verify the saved wording at its point of use.
If the fix needs software support, link or raise one engineering follow-up with the failure and its owner.
Describe what remains open. A proposal, an edit and evidence that the edit helped are different facts.

Call `complete_lookback` with disposition `finding` and all findings together. For each finding:

- Give the source references from the brief that support the attribution, the cost and the decision.
- Name the role, the instruction before and after the change, who decided, and why.
- Explain why the change should improve the outcome and which useful behavior it preserves. Name a later observation that would show whether it worked.
- Give the IDs of the stages whose work or instructions the finding explains. Leave the list empty for a function-wide finding and explain its scope. Leave uncertain stage links unassigned.

The completion saves the review. Use the ordinary inbox path only for an actual decision or permission the boss needs to give.

If a finding concerns an earlier change from the boss, ask `reflect_on_feedback_decisions` with the relevant stage IDs. Open its cited decision with `read_feedback_decision`. Refer to the decision when explaining what happened after the change.
