# Build your own against Paperclip's lead: who designs the team from a brief

Date: written 2026-11-01 (local). The run happened on 2026-11-02 from 00:39 to 00:56 UTC. I walked the screens in one
browser tab as the person. I read the database and the server code only to measure. Paperclip's side comes from
`2026-11-01-who-designs-the-team-paperclip-vs-catalog.md` (company HIN) and the run-five cards
(`scratchpad/cards/paperclip5/BATA-2.r3.md`).

## 1. The answer

No. "Build your own" did not design a team. Its lead wrote no plan, asked the person to accept nothing, hired nobody,
wrote no charter and wrote no research task. It did all the work alone in one run of 3 min 16 s. It filed three card
tasks that already held the finished cards, marked them done, and the server sent them out. The person was never
asked to approve a card.

The lead followed its charter. The charter says "Hire only for work that repeats. Do a single piece of work
yourself." Three cards are a single piece of work, so it hired nobody. The lead said so on BUILTF-3 at 00:40:51: "I
will do this bounded work myself. No recurring role or schedule is needed."

The research method was good. The lead read documentation pages on its own, as Paperclip's agent did. It kept Mem0
Platform apart from Mem0 OSS and Zep apart from Graphiti. The first cards still had no win on any card. After one
send-back per card, the three final cards are about as good as Paperclip's run-five cards. Hotsauce is better on
Letta. Mem0 and Zep are even.

| Competitor | Hotsauce first pass (went out without asking) | Hotsauce final (after one send-back) | Paperclip run five | Better |
| --- | --- | --- | --- | --- |
| Mem0 | No win section. Loss: vector store choice. 369 words. | Win: temporal retrieval against current Mem0 OSS, edition-qualified, sourced on both sides. Loss: vector store choice, buyer named. 462 words, 5 unique links. | Win: graph traversal and temporal search against Mem0 OSS v3, edition-qualified, sourced on both sides. Loss: vector DB choice. 431 words. | Even |
| Zep | No win section. Loss: graph modeling. 413 words. | Win: Hindsight Reflect takes a JSON `response_schema`. Zep's query API and Graphiti's search document no answer-schema option. Sourced on both sides. Omits that Zep's query endpoint is experimental and closed-release. 655 words, 33 links to 8 pages. | Win: soft, "a clear evaluation candidate" for self-operation. Loss: Zep's four-timestamp fact contract. Names the closed-release status of `graph.query`. 415 words. | Even |
| Letta | No win section. Loss: Git-based memory editing. 391 words. | Win: semantic recall of facts from conversations, self-hosted, against Letta's local backend, whose conversation search is full-text only. Deployment-qualified, sourced on both sides. One loss. 545 words. | No win: "a mechanism-fit argument, not proof". Two losses. 593 words. | Hotsauce |

The cards are as good as Paperclip's because the model read the right pages. The team design is far behind. Paperclip's
lead wrote a plan, the person accepted it, and the lead hired two agents with a reason each. Each hire got a charter
written for the job, and each research task was written for its subject. Hotsauce's lead did none of that. Its charter
told it not to hire for one job, and its tools cannot write a hire's charter (section 9, M2 and M3).

## 2. What ran

| | Hotsauce, this run | Paperclip HIN (team design) | Paperclip run five (cards) |
| --- | --- | --- | --- |
| Where | `localhost:3200`, branch `team-runs-on-day-one` at b3808084 | `localhost:3100` | `localhost:3100` |
| Organization | "Built From A Brief", slug `built-from-a-brief`, new | HIN, "Hindsight Competitive Intel" | BATA |
| Entry | "Build your own" (`start-from-nothing`), 1 Team lead that may hire | 1 "Competitive Analyst" lead | 1 agent |
| Harness | Codex 0.166.0, `gpt-6-astra` | Codex | Codex, subscription |
| The job | The brief below, typed as the answer to the one setup question | Five battlecards against five alternatives | The same three-card job |

The catalog page showed "1 agent on Codex" and `gpt-6-astra` marked Default. I kept it. All 4 runs have `runs.model` and
`runs.usage.model` equal to `gpt-6-astra`. I touched no other organization.

The brief, word for word: "Write three battlecards for Hindsight, the open-source agent memory product by Vectorize,
against Mem0, Zep and Letta. A seller reads them during a call. Public sources only. No connectors. Every claim carries
its URL and the date it was read. No claims about customers or roadmap. Say plainly where Hindsight loses."

## 3. Timeline (UTC)

| Time | What happened |
| --- | --- |
| 00:39:32 | Me: the switcher, "Create an organization", "Built From A Brief". The catalog opens. |
| 00:40:01 | Me: search "Build your own", open it, pick Codex, keep `gpt-6-astra`, "Build this team". BUILTF-2 asks "What do you want this team to do first?". |
| 00:40:22 | Me: type the brief, "Give the team this task". The lead's run starts on BUILTF-3 "Write the mission and propose rules". |
| 00:40:51 | The lead writes the mission and proposes 5 rules, one per limit, each with the person's words as the reason. |
| 00:41:12 | The lead declares the deliverable type "Sales battlecard" (fields `competitor`, `source-read-date`, `audience`). One refusal first: a field name with spaces. |
| 00:41:24 | Lead comment: "Current documentation distinguishes Mem0 Platform from OSS and Zep from Graphiti. Letta documentation now describes MemFS." |
| 00:42:33 | The lead files BUILTF-4 Mem0, BUILTF-5 Zep, BUILTF-6 Letta under BUILTF-3. Each description is the finished card. No assignee. |
| 00:43:21 | The lead marks all three done. Each `status_changed` row carries `sentOut: true`. No request reaches me. |
| 00:43:38 | The run ends. 3 min 16 s. Published work shows 3. |
| 00:45:55 to 00:46:22 | Me: accept the 5 rules on the team's rules page. |
| 00:46:54 | Me: send back the Mem0 card with a comment. Nothing wakes. |
| 00:47:46 | Me: assign BUILTF-4 to the Team lead. Nothing wakes. |
| 00:48:04 | Me: a second comment on BUILTF-4. The card reopens and the lead wakes. |
| 00:48:37 | Me: assign BUILTF-5, then send the Zep note. The card reopens. The wake waits for the lead's one slot. |
| 00:48:58 | Me: assign BUILTF-6, then send the Letta note. Same. |
| 00:49:22 | The reworked Mem0 card goes out. 1 min 18 s of work. |
| 00:52:01 | The reworked Zep card goes out. |
| 00:53:48 | The reworked Letta card goes out. |
| 00:55:32 | Nothing waits on the person. 0 pending requests, 0 runs queued or running. Timer wakes at 00:50:11 and 00:55:11 were refused with `nothing_actionable`. |

## 4. Item 1: the plan

**Paperclip.** The lead wrote document `plan` on HIN-1, 5,013 characters. Sections: Goal; Scope; Battlecard format, for
a seller "mid-call"; Sources and method ("Docs and code outrank the homepage"); Steps, each with an owner; Proposed team
with a reason per agent; Known gaps; Definition of done. It said "Nothing is hired until you accept this plan." The
person accepted it before any hire.

**Hotsauce.** No plan. No document was written except the mission, three cards and three validation notes. Nothing asked
the person to accept anything before the work. The nearest thing is the mission, 832 characters:

> "The team lead prepares this bounded set directly. First, compare the same capabilities in each product's public
> documentation. Then write concise positioning, discovery questions, objections, and evidence for each battlecard.
> State plainly where Hindsight loses. Distinguish documented capabilities from comparative judgments."

Section by section against Paperclip's plan:

| Plan section | Paperclip HIN | Hotsauce mission |
| --- | --- | --- |
| Goal | yes | yes, "What we are trying to achieve" |
| Scope | yes | the three competitors only |
| Format | chosen for the seller mid-call | one line: "positioning, discovery questions, objections, and evidence" |
| Method | "Docs and code outrank the homepage" | "compare the same capabilities in each product's public documentation" |
| Steps with owners | yes | no |
| Team with reasons | yes, one sentence each | "The team lead prepares this bounded set directly" |
| Known gaps | yes, before work | in each card's validation note after the work: "I did not run a product benchmark" |
| Definition of done | yes | no |
| Asks the person to accept | yes | no |

Nothing in the entry asks for a plan. The lead's first task (BUILTF-3) says "Write the first version of the document
'Mission'… Then propose a rule with propose_rule for each limit". The charter says "Do the work yourself when you can. Do
not wait for a mission before you start." No lead skill (`operating-principles`, `setting-the-mission`,
`delegation-and-handoffs`, `hiring`, `working-a-deliverable`, `asking-the-operator`) mentions a plan.

## 5. Item 2: the hires and their charters

**Paperclip.** Two hires, after the person accepted the plan. Each charter is under 700 characters and carries the rule
that decides quality.

- Competitive Researcher, 21:06: "product documentation, changelogs, and source code outrank homepage and landing-page
  copy. When something cannot be confirmed on a public source, report it as unverified rather than estimating or
  inferring it."
- Claim Verifier, 21:07: "Your verdict is the deliverable: a claim that fails verification is a finding to report, not a
  problem to fix by finding a better source or softening the wording."
- Reasons in the plan: "Five competitors researched properly in one day is parallel work." "the person who found a claim
  is the worst person to check it."

**Hotsauce.** No hire. One agent from start to end. The lead's charter is 5,342 characters. The first 1,942 are the
entry's text and the role line. The rest is the shared "How you work" and "Reviewing" sections. The deciding line is "Hire only for work
that repeats. Do a single piece of work yourself." The charter has no source ranking and no rule on independent
checking.

The lead checked its own claims. Each card's validation note says "I read the linked public documentation on 2026-11-02
UTC. I checked the card against those pages." Nobody else checked them.

If the lead had hired, the hire's charter could not carry a rule for this job (section 9, M2). `hire_agent` takes a
role, a name and a rationale. The role fills the charter from a fixed table. The researcher charter is 3,708
characters, and its job lines are "Finding out what is true: sources, evidence, and how confident to be" and "Saying
clearly when the evidence is thin". It has no source ranking.

## 6. Item 3: how the work was split

**Paperclip.** A tree. HIN-2 "Deliver: sales battlecards" holds the steps with owners. One research task per competitor,
written for its subject. HIN-4 Mem0: "Cover the hosted platform and the OSS package separately where they differ. Probe
especially: the memory extraction pipeline and what it stores, the published pricing tiers, the graph-memory
offering". HIN-5 Zep: "how it represents facts that change or become invalid over time… source it precisely from the
docs rather than the homepage." Each says "this task is self-contained — do not rely on reading other tasks". HIN-8
"Verify every cited claim" for the Verifier. The lead baselined our own side first into a `positioning` document.

**Hotsauce.** Three tasks, BUILTF-4, 5 and 6, filed at 00:42:33 under BUILTF-3. No assignee. No task for our own side.
No verification task. Each description at filing was the finished card. BUILTF-4 begins:

> "# Hindsight versus Mem0 / ## Say this / 'Hindsight offers memory retrieval and a separate reasoning operation that
> returns memory citations.' [Hindsight Reflect](https://hindsight.vectorize.io/developer/reflect), read 2026-11-02 UTC."

The tasks carry the deliverable type's fields, for example `{"competitor": "Zep", "audience": "Seller during a call",
"source-read-date": "2026-11-02"}`. They are wrappers that send a card out. They assign no work. The research happened
in one run, before the tasks existed.

## 7. Item 4: what the lead read

The lead's first run made 6 web steps: 1 search with 4 queries, 2 page opens, 2 browses and 1 find-in-page. Its first
search, word for word:

> "site.hindsight.vectorize.io retain recall reflect mental models deployment", "site.docs.mem0.ai open source memory
> graph memory deployment", "site.help.getzep.com graphiti temporal knowledge graph self hosting", "site.docs.letta.com
> memory blocks agents self hosting"

Pages the run opened or browsed: Hindsight `developer/reflect`, `mental-models`, `retain`, `configuration`,
`installation`, `storage`, `retrieval`; Mem0 `open-source/overview`, `platform/features/graph-memory`,
`platform/platform-vs-oss`, `components/vectordbs/overview`; Zep `help.getzep.com`, `facts`,
`customizing-graph-structure`, `querying-a-graph`, Graphiti `overview`; Letta `concepts/memfs`, `self-hosting`,
`configuration/memory`. All are documentation. It opened no home page, no pricing page and no blog. The search results
listed Reddit threads and papers. The lead opened none of them.

The rework runs read more documentation:

| Run | Web steps | Pages |
| --- | --- | --- |
| Mem0, 00:48:04 | 3 opens | `platform-vs-oss`, Hindsight `retrieval` twice |
| Zep, 00:49:26 | 9: 3 searches, 4 opens, 1 browse, 1 find | Hindsight `api/reflect`; Zep `sdk-reference/graph/query`, `customizing-graph-structure`; searches "site:help.getzep.com disposition skepticism literalism empathy", "site:help.getzep.com \"answer\" \"response_schema\"" |
| Letta, 00:52:10 | 4 opens | Letta `self-hosting`, `reference/cli`, the `memfs-search` mod on GitHub; Hindsight `installation`, `api/recall`, `api/retain` |

This matches Paperclip run five, whose agent "searched once for the documentation of all four products, ours first".
It differs from run seven, where the catalog entry sent the Watcher to home, pricing, blog and customer pages.

## 8. Item 5: the cards, card by card

Copies: `scratchpad/byo/BUILTF-{4,5,6}.r1.md` (first pass) and `BUILTF-{4,5,6}.final.md`.

**The first pass had no win.** Each card had "Say this", "Ask first", "Compare during the call", "Where Hindsight loses",
"Handle objections" and "Propose the next step". "Say this" described a Hindsight feature. The Mem0 table said Mem0's
comparison "excludes these features from OSS", but the card never turned that into a reason to buy Hindsight. These
three cards went out to Published work at 00:43:21 without a request to the person.

**My send-back.** One comment per card. The Mem0 note, word for word:

> "Please change this card. It says where Hindsight loses, but it never says where Hindsight wins. "Say this" describes
> a Hindsight feature. It names no gap. Name one capability that Hindsight documents and that the Mem0 edition the buyer
> would deploy does not offer. Cite the Hindsight page and the Mem0 page that show the gap, each with its read date. Say
> which Mem0 edition the win applies to and which buyer it matters to."

The Zep note asked for a capability "that neither Zep nor Graphiti offers on its public pages". The Letta note asked for
one "that Letta does not offer in the deployment the buyer would use". The notes ask for evidence and give no way out.

**Mem0. Even.**

- Win. Hotsauce: "Built-in retrieval that interprets time expressions in a question." "This win applies against current
  Mem0 OSS… It does not apply against Mem0 Platform, which documents temporal reasoning." Paperclip: "Against current
  Mem0 OSS (v3), sell built-in graph traversal and temporal search… This capability-availability win does not apply to
  Mem0 Platform". Both are edition-qualified and sourced on both sides. Paperclip's win covers graph traversal too.
- Loss. Hotsauce: "Prefer Mem0 OSS when retaining a supported vector database is mandatory." Paperclip: "For a
  self-hosting team whose requirement is choosing its own vector database, Mem0 OSS has the better documented fit".
  Same loss, same pages.
- Labels. Hotsauce labels judgments only. Paperclip labels "Documented facts" and "judgment".
- Discovery questions: Hotsauce 4, Paperclip 3. Both ask the edition first.
- Buyer test: both. Hotsauce: "Separate event dates from ingestion dates… Fix the reference date before testing."
  Paperclip: "Pin editions and model configurations before testing."

**Zep. Even.**

- Win. Hotsauce: "Hindsight accepts your JSON Schema and produces structured fields from its synthesized answer."
  "Neither Zep's query API nor Graphiti's search API documents an equivalent answer-schema option." The buyer is "An
  engineering lead building a workflow that consumes recommendations and reasons as typed fields." This is a gap a
  seller can show on two pages. It is narrow. It rests on Zep's `graph/query` endpoint, and that page says the endpoint
  is experimental and in closed release. The card does not say so. Paperclip's win is soft: "Hindsight's installation
  path is a clear evaluation candidate", but its objection answer says `graph.query` is "experimental and
  closed-release".
- Loss. Hotsauce: "Prefer Zep for explicit graph modeling and relationship validity controls." Paperclip: "If explicit
  fact-validity intervals and separate recording timestamps are the acceptance criterion, favor Zep". Paperclip's is
  more exact: it names the four timestamps.
- Density. Hotsauce: 655 words and 33 links to 8 pages. "Read 2026-11-02 UTC" appears 33 times. Paperclip: 415 words.

**Letta. Hotsauce.**

- Win. Hotsauce: "built-in semantic recall of facts from ingested conversations in a self-hosted deployment." "Local
  conversation-history search supports full-text matching only." It limits the win: "Do not use this win against Cloud
  or a custom transcript index." Paperclip has no win: "This is a mechanism-fit argument, not proof of better answers".
- Loss. Hotsauce has one: "Prefer Letta when editable memory files and Git history define the required workflow."
  Paperclip has two: the complete runtime, and memory files with Git diffs. Paperclip's runtime loss is the larger one,
  and Hotsauce does not name it.
- Discovery questions: Hotsauce 5, Paperclip 5.

**Across the cards.**

| | Hotsauce final | Paperclip run five |
| --- | --- | --- |
| Hindsight pages cited | 7: `retrieval`, `installation`, `storage`, `reflect`, `api/reflect`, `api/retain`, `api/recall` | 6: repository, overview, `retrieval`, `observations`, `installation`, `reflect` |
| Prices | none | none |
| Claims about customers or roadmap | none | none |
| Team notes on the card | none | none |
| Repeated disclaimers | "Do not present it as a measured performance result", "This documentation review does not establish a measured winner", "Make no accuracy, latency, or cost promise before this test" | "No accuracy, latency, cost, or security superiority is asserted" once at the top |

**Checked claims.** I checked seven claims against their pages on 2026-11-02. All seven match.

| Claim | Page | Result |
| --- | --- | --- |
| Mem0 supports Qdrant, Pinecone and Milvus. | `docs.mem0.ai/components/vectordbs/overview` | Match. The page lists 22 providers. |
| Zep lets developers define entity types, edge types and attributes. | `help.getzep.com/customizing-graph-structure` | Match. |
| MemFS has no semantic index by default. Semantic and hybrid search need the search mod and QMD. Every memory edit is committed to Git. | `docs.letta.com/concepts/memfs` | Match. |
| Hindsight uses PostgreSQL as its primary backend, Oracle as an enterprise alternative. | `hindsight.vectorize.io/developer/storage` | Match. |
| Mem0 OSS does not support temporal reasoning. `timestamp` and `reference_date` raise an error. | `docs.mem0.ai/platform/platform-vs-oss` | Match. The OSS cell says "Both parameters raise a 'not supported by the OSS Memory SDK' error". |
| Hindsight Reflect takes `response_schema` and returns `structured_output`. Zep's query API has no answer-schema parameter. | `hindsight.vectorize.io/developer/api/reflect`, `help.getzep.com/sdk-reference/graph/query` | Match. The Zep page also says the endpoint is experimental and in closed release. The card omits this. |
| Letta's local backends search conversation transcripts with full-text matching only. | `docs.letta.com/concepts/memfs` | Match. |

## 9. Item 6: where Hotsauce's mechanics got in the way

**M1. A blank team sends a deliverable out with no approval.** Done on a deliverable sends it out unless a rule holds it
(`apps/server/src/services/tasks.ts:1138-1162`). "Build your own" ships no rule that holds a deliverable
(`packages/shared/src/solutions/start-from-nothing.ts`, `rules: []`). The lead's declared type has no stages, so
`assertFinishingStage` passed. Both passes of all three cards went out with no request. The team dashboard still says
"Deliverable: Sales battlecard. Approves: Chris Latimer" (`scratchpad/byo/dashboard-nothing-waits.jpg`). The lead
expected a check: "The next step is the required release check." None came.

**M2. A lead cannot write a hire's charter.** `hire_agent` takes `role`, `name`, `rationale`, `taskId` and
`hiredForProjectId` (`packages/agent-mcp/src/catalog.ts:123`). Its description says "The role fills in the name, title,
and charter". The `hiring` skill says "Do not write a charter in the rationale." An agent that writes another agent's
charter gets "An agent changes only its own charter." (`apps/server/src/routes/agent-me.ts:160`,
`apps/server/src/services/charter.ts:16`). The fixed charters are in `packages/shared/src/domain/roles.ts:154`. So the
step that makes Paperclip's hires good cannot happen in Hotsauce.

**M3. The charter forbids a team for a one-off job.** "Hire only for work that repeats. Do a single piece of work
yourself." (`start-from-nothing.ts`, the "Agents" section). The `hiring` skill says the same: "For a single piece of
work, delegate it to the nearest agent or do it yourself." Three battlecards are one piece of work.

**M4. Nothing asks for a plan.** The first task is "Write the mission and propose rules". No skill or charter line asks the
lead to propose a plan and wait for the person to accept it. Paperclip's lead offers a plan and says "Nothing is hired
until you accept this plan".

**M5. A person's comment on an unassigned card wakes nobody.** The lead filed the cards with no assignee and ran on
BUILTF-3, so `agentToReopenFor` found no agent (`apps/server/src/services/tasks.ts:688-698`). It uses the assignee, or the
creator when a person is assigned, or the last agent that ran on the task. It does not use the creator of an
unassigned task. My first send-back sat unread. Assigning a done task wakes nobody either. Recovery: assign the card,
then comment again.

**M6. A card page offers no "Approve" or "Ask for a change".** The only control on a card that went out is the comment
box. The person has no place to accept a card, so "accepted" is my judgment and no row records it.

**M7. Smaller.** One refused call: `declare_deliverable_type` with a field name that had spaces ("Use lowercase letters,
digits, and single hyphens"). The lead retried at once. The 5 accepted rules show the known fault from run seven: the 5
active rows have `reason` null, and the 5 proposal rows keep status `proposed`.

## 10. Item 7: counts

| | Hotsauce, this run | Paperclip run five | Hotsauce run seven (catalog entry) |
| --- | --- | --- | --- |
| Actions the product asked for | 6: 1 answer, 5 rule proposals | 6 | 14 |
| Card approvals the product asked for | 0 | not recorded here | 4 |
| Recovery actions the product did not ask for | 4: assign BUILTF-4, a second comment on BUILTF-4, assign BUILTF-5, assign BUILTF-6 | 1 | 0 |
| Other actions I chose | 3 send-back comments | 1 send-back, 1 refresh | 1 refresh comment |
| Failed runs | 0 of 4 | 0 of 8 | 0 of 29 |
| Refused tool calls | 1 | not counted | 11 |
| Time from brief to three cards out | 2 min 59 s (00:40:22 to 00:43:21), with no win | 5 min 7 s | 19 s after setup |
| Time from brief to three cards I accept | 13 min 26 s (00:40:22 to 00:53:48) | 7 min 56 s | 15 min 17 s from setup |
| Time lost to M5 | 1 min 10 s on Mem0 (00:46:54 to 00:48:04) | | |
| Agents | 1 | 1 (run five), 3 (HIN) | 3 |

## 11. Proof that nothing waits on the person

At 00:55:32 UTC, from the database:

- `task_interactions` with status `pending`: 0.
- `runs` queued or running: 0. All 4 runs `completed`, all on `gpt-6-astra`.
- Open tasks: 1, BUILTF-1 "Build your own", the standing task in the backlog.
- Rules: 5 active from the person. The 5 proposal rows that keep status `proposed` are the duplicates of M7. The rules
  page shows no proposal to accept.
- Timer wakes at 00:50:11 and 00:55:11 were refused with `nothing_actionable`.

The team dashboard shows "Waiting on you 0" and "Nothing waits on you". Published work shows 3.

## 12. What this run did not do

- I did not run Paperclip. Its columns come from HIN and run five as recorded on 2026-11-01. HIN did a five-card job, so
  the team-design comparison sets a different job against the same three-card brief.
- I sent each card back once. I did not ask for a second loss on Letta or for the closed-release note on Zep.
- I checked seven claims. I did not check every claim.
- I did not test whether a lead given a plan step and a charter tool would build Paperclip's team. The code says it
  cannot write a hire's charter today (M2).
- I did not read the Hindsight bank or "What works" beyond the team page's Letta summary.
- I did not fix any fault.

Artifacts: `scratchpad/byo/` holds the cards, the descriptions, the state scripts and the dashboard screenshot. The
scratchpad is `/private/tmp/claude-501/-Users-christopher-repos-hindsight-os/86f0dfbc-a254-43dc-889e-99f6e6dd7aaf/scratchpad/`.
The organization stays up for review.
