# Assignment delivery evaluation

Frozen before implementation on 9e4604eba. Inputs are private, with SHA-256 over the unmodified UTF-8 text.

| Control | Hash | Results | Production runs | Reported cost | Elapsed |
|---|---|---:|---:|---:|---:|
| Original COM-2 answer replayed on fresh-exact | 619443cb6323f1e4d46fa62a7e8bfe74cb74c73c00d6c8b7af74bbeff79dd6b1 | 6 | 3 | $3.92 | 527s |
| BATTLA-1 reliability case | e22891f85488bb8950480aec956c57f5a13e59475996893d135c8d0eecd24ffc | 1 | 3 | $3.93 | 612s |

Compare the initial five COM-2 documents from 77d51 before the Mem0 rewrite in a52b7. Track duplicate onboarding work separately. Do not pool different inputs. Exclude retrospective costs from production and report them separately. Keep source snapshots, model and permission manifests, prompts, receipts and timing private. No test answers in the team context.

Use [the frozen rubric and acceptance criteria](assignment-delivery-plan.md#8-run-the-comparison-and-decide-whether-to-expand). Score retrieval, usefulness, depth, evidence, economy and maintenance 0–2 each. Require 10/12, no zero, full retrieval and usefulness, no unsupported consequential claim, stronger overall than the initial Paperclip set and at least equal evidence. Two independent fresh teams per scenario. Historical comparisons cannot control all model and source differences. Only actual blinded review counts.

Run deterministic fixtures first. Start with one live isolated assignment only after safety checks. Stop launching trials if the first fails or exceeds the matched cost or duration. No automatic retries on paid harnesses. A missing independent evaluation or incomplete trial keeps the mode experimental.
