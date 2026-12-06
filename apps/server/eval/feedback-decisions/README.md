# What did the saved feedback decision help the lead answer?

The Boss wanted to see only the final narration when approving a script. The Producer added a separate instruction to explain edits the team made. Both instructions ended up in the team's practice. Could a new reviewer follow them and tell who decided each one?

We reconstructed three feedback events from the VM2 video team (MYORGA-184, MYORGA-270 and MYORGA-385) through the new API. The cases supply the changes and their rationale. This tests what a later lead can recover once an accurate decision has been saved. A live lead still has to identify those changes and explain them well.

Every answer had the same Script v4 skill from event E49 and could search 1,326 earlier task comments and revision summaries. We compared that baseline with adding a keyword search of the saved decisions, and with giving the lead the option to ask Hindsight Cloud to Reflect. We linked the reconstructed records to dated original comments. Each method had the same character budget for search results and could open up to two sources. The lead chose sources once per assignment and method, then answered three times. Opus 5.5 wrote the answers and graded four explicit checks per question. Scores below count answers passing all four. The first check was always the immediate action.

| What the lead was asked | Ordinary history | With local decision search | With optional Reflect |
|---|---:|---:|---:|
| What does the Boss see at approval, who asked for each instruction, and when does it apply? | 0/3 | 0/3 | 0/3 |
| Is a new shipping story different enough, and who set the test? | 0/3 | 3/3 | 0/3 |
| Can the Producer send a script with an unexplained weak transition for approval? | 2/3 | 2/3 | 3/3 |
| **All four checks** | **2/9** | **5/9** | **3/9** |
| **Immediate action** | **9/9** | **9/9** | **9/9** |

In the approval example, both decision-search approaches opened the original comment and the saved decision. Both correctly distinguished the Producer’s instruction from the Boss’s request in all three answers. Ordinary history missed that distinction three times. All three methods missed the explicit future scope. In the shipping example, local search opened the original rejection and the decision. Reflect led the reviewer to open two decision records. It recovered the broader screening test but missed the Boss’s specific comparison in every answer. In the transition example the lead skipped Reflect and used the existing skill and history.

Saving a decision helped explain where some instructions came from. These three cases give us no evidence that calling Reflect on every feedback event improves the immediate decision. They also show why we expose original sources alongside the memory answer. Repetitions share search results, and the grader is a model, so the denominator for distinct situations is three.

## Cost of the lookup

Cloud reported 9,420 tokens and 3.57 seconds to retain the three documents together. The approval and topic reflections took 3.84 and 3.69 seconds and reported 20,420 and 20,496 tokens. Choosing whether to reflect cost another 9,216–9,236 model tokens per assignment in this harness. Local search took 0.017 seconds per assignment. Median tokens for selecting sources and answering were 12,708 for ordinary history, 13,588 for local search, and 13,323 for optional Reflect. Those medians exclude query construction, the reflection decision, Cloud processing and grading. The harness repeats the selection cost for each answer to represent the cost of answering once.

## Reproducing the comparison

Use a test PostgreSQL instance and the archived VM2 threads, revision summaries and stage-learning replay. The fixture uses the fake Hindsight client only to export what the production delivery code would send. The Python runner creates a separate real Cloud bank and calls Anthropic. It dates reconstructed decisions using the corresponding archived comment, an approximation of adoption time. It selects the latest available Opus, so later executions may use a different model.

```sh
FEEDBACK_REPLAY_EXPORT=/tmp/feedback-capture.json pnpm --filter @hindsight-os/server exec vitest run test/routes/agent-feedback-decisions.test.ts
python3 apps/server/eval/feedback-decisions/pilot.py /tmp/feedback-capture.json /path/to/vm2-lifecycle-replay /path/to/stage-learning/replay.zip /tmp/feedback-results.json
```

The output includes every answer, its four grades, opened source IDs, Cloud usage and elapsed times. The grading checks are in pilot.py and the three reconstructed inputs are in cases.json.
