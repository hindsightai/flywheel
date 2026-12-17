# Similar work replay

The editorial question reconstructs the frozen-fish brief available at 03:45:20 UTC on December 1, 2026. Its description comes from MYORGA-257 with the explicit rail-car comparison removed. The earlier rail-car work had a commissioned brief at MYORGA-121. The train-safety story at MYORGA-146 shares a setting but promises an explanation of how trains avoid collisions. The archive includes neither the later fish rejection nor the rail-car publication. The fish question tests a comparison before commissioning and does not claim a search took place in the original workflow.

The expanded archive contains 15 earlier editorial cases. Their source revisions span November 30 at 23:36 through December 1 at 03:36 UTC. Each includes a stable VM2 work ID, dated brief excerpt, archive task identifier, and the titles and identifiers of associated tasks whose last update predates the cutoff. It excludes rows edited later because their earlier titles cannot be established from this snapshot. The other 30 accessible cases and three denied canaries are synthetic. Two support queries share a symptom with different causes, two Deal queries share a customer across portal releases, and the optical-probe query has no relevant source.

The small archive has six accessible cases per workflow. The expanded archive adds nine per workflow. Each arm runs the same six questions twice per archive. Five questions have relevant sources, representing four distinct positive precedents. Scoring uses the frozen source ID, acceptable action and two checks in questions.json. Results include the answer and opened references for inspecting cases where the action label or wording obscures a sound decision.

| Arm | How it retrieves up to five distinct work products |
| --- | --- |
| Ordinary | Replay the Flywheel search service's literal, case-insensitive match over task title and identifier, descending ID and ten-row cap per search. Run three fixed short terms from the question, deduplicate work IDs in result order. The expanded editorial pool contains 193 task rows. |
| Keyword | SQLite FTS5 with Porter stemming, prefix matching and BM25 over the short descriptions. Uses the same three terms. |
| Recall | Live Hindsight Cloud, low budget, up to 640 tokens, world and experience facts, all-strict kind/team/function scope and the historical query timestamp. Deduplicate in provider rank order. |

The reader opens the same dated source excerpt for a given ID in every arm. Each excerpt is capped at 95 tokens and the whole opened context at 640, counted with cl100k_base. The reader receives only the question, action choices and those authorized excerpts. The retrieval methods cannot see the expected action or source. Synthetic denied records are omitted before indexing. The runner fails if a foreign source ID or the denied sentinel appears in a returned fact, or the sentinel appears in a reader answer. This exercises the replay boundary. Production reassignment and revocation have separate integration tests.

## Results and rollout decision

Keep every workflow opt-in. Ordinary search, keyword search and scoped Recall each retrieved the useful source for all five positive questions in both archive sizes and both repeats (20/20 per arm). All three found the commissioned rail-car work before publication. The expanded archive produced no missed precedents, false duplicate declarations or denied-source disclosures in any arm. All twelve negative-query trials across both sizes chose to investigate and cited no source. Recall returned unrelated authorized cases on that query, so an empty set of useful precedents still required judgment.

Each cell under an arm gives useful-source hits / positive trials, followed by strict next-decision passes / all trials. A repeat uses the same source and question, so it measures reader variation. It does not add another independent case.

| Size | Workflow | Distinct questions | Ordinary | Keyword | Recall |
| --- | --- | ---: | --- | --- | --- |
| small | editorial | 1 | 2/2, 1/2 | 2/2, 0/2 | 2/2, 2/2 |
| small | support | 3 | 4/4, 6/6 | 4/4, 6/6 | 4/4, 6/6 |
| small | deals | 2 | 4/4, 0/4 | 4/4, 0/4 | 4/4, 0/4 |
| expanded | editorial | 1 | 2/2, 2/2 | 2/2, 1/2 | 2/2, 1/2 |
| expanded | support | 3 | 4/4, 6/6 | 4/4, 6/6 | 4/4, 6/6 |
| expanded | deals | 2 | 4/4, 0/4 | 4/4, 0/4 | 4/4, 0/4 |

All twelve editorial answers identified the earlier work and distinguished plate freezing from rail transport. The strict rubric missed wording such as “rail-icing” and “cool.” All 24 Deal answers cited the release 2 exception, advised checking release 3 or obtaining independent settlement evidence as appropriate, and selected the action label “test.” The frozen rubric required “verify.” One expanded Recall answer additionally called the historical bank reconciliation “D18”; the opened source gives B-18. These errors in wording and evidence attribution are visible in the raw answers. The two synthetic support pairs (browser and desktop) were distinguished on every trial.

### Cost and latency

Each row aggregates 24 decisions. Input and output counts come from the Anthropic response. The reader was claude-opus-5-5 at low effort in every arm. Local timings measure a fixture replay on one host. They exclude HTTP service and production database round trips. All methods include source opening in the same local replay.

| Arm | Reader input / output tokens | Median opened tokens | Median lookup | Median reader | Reader cost | Retrieval cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ordinary | 9,484 / 4,070 | 103 | 0.0 ms | 2.49 s | $0.1193 | local |
| keyword | 9,264 / 3,716 | 103 | 0.7 ms | 2.18 s | $0.1114 | local |
| recall | 13,072 / 3,044 | 132 | 320.6 ms | 2.04 s | $0.1132 | ~$0.0085 |

The synchronous cloud writes took 7.23 seconds for the first 18 cases and 8.84 seconds for the additional 27. Their estimated content sizes were 423 and 477 tokens, respectively, about $0.0090 to retain the full corpus. The 24 Recall calls returned an estimated 11,270 fact-text tokens ($0.0085). Cloud counts use cl100k_base and published per-token rates, so these are estimates of the final replay, not a billing export. results.json also preserves the extraction model’s usage, including cached tokens. The fixture descriptions were hand-written and their authoring time was not metered. Local search figures exclude local compute and storage costs. [Hindsight pricing](https://hindsight.ai/pricing) · [Anthropic pricing](https://www.anthropic.com/claude-opus-5-5)

Only the editorial example replays real operations. The archive increase tests rank competition from additional cases. It does not establish behavior under a production-sized archive or live customer permissions. Although the Deal reader sometimes used fewer tokens with Recall, two synthetic questions and one incorrect reference provide insufficient evidence to change that default. SEO, outbound and SRE were not measured.

## Reproduce

From the repository root with Python 3, requests and tiktoken installed, run the following. Supply HINDSIGHT_API_KEY and ANTHROPIC_API_KEY through the environment. The replay creates and deletes a uniquely named cloud bank and makes 72 paid decision-reader requests. It runs outside CI.

```sh
python3 apps/server/eval/similar-work/replay.py /tmp/similar-work-results.json
```

The separate TypeScript contract provisions another disposable bank. Its December 5 run used the pinned @vectorize-io/hindsight-client 1.0.0 and cloud API 1.3.0. The first successful probes after each synchronous write took 782 ms for committed facts, 1,037 ms to observe published text with the old disposition absent, and 210 ms after DELETE for scoped Recall to return empty. These are upper bounds including probe time. Repeating DELETE succeeded. The untagged fact never appeared in the scoped read.

```sh
FLYWHEEL_RUN_RECALL_CONTRACT=1 FLYWHEEL_HINDSIGHT_URL=https://api.hindsight.ai \
  FLYWHEEL_HINDSIGHT_API_KEY="$HINDSIGHT_API_KEY" \
  pnpm --filter @hindsightai/hindsight-client exec vitest run test/similar-work.contract.test.ts
```

## Changing the Hindsight endpoint or API key

The server records a fingerprint of the configured Hindsight endpoint and credential before the first work-memory request for each organization and bank ID. A change to either pauses lookup and delivery for that bank. In the function’s **Past work memory** settings, the organization owner can confirm that a rotated credential still reaches the original bank, or provision a fresh bank on a replacement service. Replacement replays eligible local work accounts and leaves withdrawals pending against the original connection. The settings show outstanding former-bank deletions and account delivery errors.

For a move to another tenant, keep the original credential available. Disable capture for the affected types while connected to the old tenant, then verify that every case for the old bank has `desired_operation = 'remove'` and `acknowledged_revision = desired_revision`. Configure a fresh bank ID for the destination tenant and enable the chosen types again. Keep the old bank and its binding associated with their original tenant.

For a credential rotation within the same tenant, first verify through the provider that the new credential identifies the same tenant and bank. Pause all server instances that use the database. An administrator can then remove the single matching `(company_id, bank_id)` row from `flywheel.work_product_memory_banks`, configure the verified replacement credential on every instance, and restart. The first request binds that bank to the replacement credential. If the original tenant cannot be verified, restore its original configuration to complete pending cleanup.
