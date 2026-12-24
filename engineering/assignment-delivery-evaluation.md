# Assignment delivery evaluation

Frozen before implementation on 9e4604eba. Inputs are private, with SHA-256 over the unmodified UTF-8 text.

| Control | Hash | Results | Production runs | Reported cost | Elapsed |
|---|---|---:|---:|---:|---:|
| Original COM-2 answer replayed on fresh-exact | 619443cb6323f1e4d46fa62a7e8bfe74cb74c73c00d6c8b7af74bbeff79dd6b1 | 6 | 3 | $3.92 | 527s |
| BATTLA-1 reliability case | e22891f85488bb8950480aec956c57f5a13e59475996893d135c8d0eecd24ffc | 1 | 3 | $3.93 | 612s |

Compare the initial five COM-2 documents from 77d51 before the Mem0 rewrite in a52b7. Track duplicate onboarding work separately. Do not pool different inputs. Exclude retrospective costs from production and report them separately. Keep source snapshots, model and permission manifests, prompts, receipts and timing private. No test answers in the team context.

Use [the frozen rubric and acceptance criteria](assignment-delivery-plan.md#8-run-the-comparison-and-decide-whether-to-expand). Score retrieval, usefulness, depth, evidence, economy and maintenance 0–2 each. Require 10/12, no zero, full retrieval and usefulness, no unsupported consequential claim, stronger overall than the initial Paperclip set and at least equal evidence. Two independent fresh teams per scenario. Historical comparisons cannot control all model and source differences. Only actual blinded review counts.

Run deterministic fixtures first. Start with one live isolated assignment only after safety checks. Stop launching trials if the first fails or exceeds the matched cost or duration. No automatic retries on paid harnesses. A missing independent evaluation or incomplete trial keeps the mode experimental.

## Experimental branch results, December 24

**Initial decision before the live trial. Keep enrollment off by default.** The service and UI paths work in the tested fixtures. The live comparison remains open. No paid run was started for this implementation.

| Check | Observed result |
|---|---|
| Baseline | A legacy task can finish with one revision even when the request asks for more. |
| Immediate visibility | A marked task starts with zero products. Home and Work in Progress show the task and then distinguish planned from open drafts. |
| Identity and retries | Concurrent retries returned the same revision. A conflicting replay, stale base, undeclared key, individual stage move and incomplete handoff were rejected. |
| Review | With a fake adapter on the real wake queue, a correction produced owner, reviewer, owner and reviewer sessions on the same production task. No fifth run launched after the second rejection. |
| Atomic release | A changed request invalidated acceptance. A broken final stage on the second result left zero library entries and zero lookback receipts. Restoring it and retrying produced two entries and two receipts. |
| Source and file checks | The product linked to its task and source document. A saved HTML download reopened byte-for-byte after the author changed the workspace copy. HTML was not executed. |
| Learning | Each case included the originating task, actual reviewed count, revision and assessment. A seeded contradictory finding was returned in scope and excluded after opt-out. This does not demonstrate that a model acts on it. |
| Other teams | Scripted fixtures covered four separate references, an article, SEO priorities, two financial outputs and two simulated incidents with mitigation, failed probes and recovery. The fixtures supplied the result boundaries. |
| UI | Chrome at 390 and 1280 pixels exercised keyboard navigation from Home and Work in Progress using an intercepted lifecycle response and an existing local result. The service tests used real isolated PostgreSQL data. |

On the branch, 939 tests passed across 34 server suites, 182 across seven MCP suites, 273 across six web suites, and two Chrome checks passed. The lookback opt-out change was followed by a focused rerun of 16 server tests. Server, web and MCP typechecks were run separately.

## What remains unverified

- No blind quality scores, elapsed times, live costs or comparisons to Paperclip are available for the candidate. A reviewer can still accept a poorly chosen specification. Only a live recipient test can establish whether the owner discovers the correct boundaries and the reviewer meaningfully challenges them.
- No live provider crash, real browser login, incident-system integration, external publication, playable video review, or end-to-end recurring assignment was exercised. Historical results were not changed. The file check used a download. Long media can extend transaction time during integrity checks.
- No new measurement was inferred from completion. Existing per-product lookbacks can cost extra runs. Measure them separately from production and compare to the matched control before considering rollout.
- Run the exact-input pair first under an approved cost limit. Preserve the original request and access. Do not give the owner the evaluation fixtures or scoring criteria. Follow the release gates in the linked plan.

## Live follow-up and default decision

On December 24, the exact 662-byte control request produced four separately accessible cards. Production took 426 seconds and two sessions on one task, with $3.25 of estimated subscription usage. The four lookbacks took the total to $5.32. All returned no finding. The reviewer corrected factual claims but accepted a single-competitor framing and omitted the cross-competitor reference. This trial did not pass the complete quality benchmark.

The product owner accepted these limitations and chose reviewed delivery as the default for eligible new briefs. See [eligibility and rollback](assignment-delivery-design.md#eligibility-and-release-decision). No existing work is converted. Drain marked assignments before reverting binaries.
