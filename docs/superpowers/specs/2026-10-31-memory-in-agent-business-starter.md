# Memory in agent-business-starter, and what Hotsauce should take from it

Date: 2026-10-31. The question: the repository we built before Hotsauce used Hindsight for agent memory. Does its
approach beat an AGENTS.md file, and should Hotsauce adopt any of its techniques?

Source: `/Users/christopher/repos/agent-business-starter`, one commit dated 2026-10-15. It runs four businesses on an
unmodified Paperclip, including the Media Network. I read the code and the bank files. I did not run it. The
repository holds no record of why it stopped, so this note does not say why.

## 1. It did not choose memory over AGENTS.md. It used both, for two different things

Every agent had an AGENTS.md, and Hindsight sat beside it.

| | AGENTS.md | Hindsight |
| --- | --- | --- |
| Holds | What the agent must do: the job, the steps, the rules, the review hold. | What the team learned: review fixes, what worked, platform rules, tooling errors and their fixes. |
| Written by | A build step, from a typed role model (`companies/build_templates.py`, `companies/template_model.py`). | Nobody by hand. Runs, review verdicts and notes go in. Hindsight builds the pages. |
| Changes when | A person changes the model and rebuilds. | Every day, on a schedule, from the facts. |
| Joined by | Each AGENTS.md has a "Memory" section. It names the knowledge pages the agent reads before it starts, and the notes it saves. | |

Example, from `companies/media-network/agents/example-explainers-editor-1/AGENTS.md:207`: "Before you start, read
the knowledge pages `What works for our audience`, `Production lessons`, `Review playbook`."

So the old repository answers the AGENTS.md question the same way the gap analysis does. Rules go in the
instruction file. Lessons go in memory.

## 2. The techniques it used

### 2.1 Knowledge pages: a readable summary that rebuilds itself

A bank file declares pages, for example "Review playbook" in `memory/banks/biz-media-network.json`. Each page has:

- a question (`source_query`): "Write the checklist makers and reviewers apply before they submit or approve work…";
- the tags of the facts it reads (`kind:review-verdict`), matched strictly;
- a size limit (`max_tokens: 2000`);
- a rebuild schedule (`refresh_cron: "40 10 * * *"`), in full each time.

A full rebuild drops a fact that a later `Correction:` note replaced. A person can read the page. It gives evidence
counts and issue ids, and it says when evidence is weak.

### 2.2 Facts captured by code

The `hindsight-capture` plugin saves every review verdict, and no agent has to call `retain`
(`plugins/hindsight-capture/README.md`):

- One document per decision, with a stable id `review:<issue>:r<round>`. A retry replaces it and never duplicates it.
- The tag `kind:review-verdict`, which routes the fact to the Review playbook page.
- `observation_scopes`, so lessons combine across all designs.
- A table that stores the verdict before it is sent, with retries and a status page. It captured 184 of 184
  decisions from 2026-10-11 to 2026-10-13.

### 2.3 A bank set up for the work

Each bank file sets:

- a retain mission: what to keep (decisions with who and why, results with numbers and periods), what to skip
  (status, greetings, restated instructions), and what never to keep (emails, card digits, passwords);
- an observations mission: one lesson per recurring review reason, with the evidence count, and "status is not a
  lesson";
- a reflect mission and six directives, for example "evidence-standard" and "status-is-dated";
- entity labels (channel, format, topic, platform) and a `kind:` label that routes each fact to its page;
- `memory_defense`, which redacts sensitive data before it is stored.

### 2.4 Rules for writing memory

- A `memory-protocol` skill gave titles for notes (`Lesson: …`, `Tooling: …`, `Platform rule: …`) and the rule for
  corrections. Hindsight never forgets, so a wrong fact needs a `Correction:` note.
- The build failed when an agent's AGENTS.md named a page that no bank defined.

### 2.5 What changed along the way

- It retired five mental models and kept their subjects as knowledge pages (`retire.mental_models`).
- It split the Media Network into one bank per channel, because the reading tools took no tag filter. A shared
  bank let one channel's lessons reach another channel.
- It archived eight network-wide pages after their facts moved to the channel banks.

## 3. How Hotsauce uses Hindsight today

`apps/server/src/services/memory.ts`:

- It saves what a person says on an agent's task, all as `kind:feedback` with no document id: a comment, a verdict on a task in review, and a reaction (`services/tasks.ts:643`, `:709`, `:766`). It also saves the supervisor's findings.
- Before each run it recalls about 1,500 tokens, with the task's title and the first 500 characters of its
  description as the query. The result goes into the prompt.
- It sets a reflect mission and a disposition on the bank (`services/companies.ts:88`). It sets no retain mission,
  no directives, no entity labels and no knowledge pages.
- Nothing saves a stop's approval decisions, the person's notes when they send a card back, or an Analyst's verdict
  as a fact of its own kind.

`docs/memory-model.md` already names the weakness: what comes back is "a bullet nobody wrote and nobody can see".

## 4. Does this beat AGENTS.md?

For lessons, yes. For rules, no.

Knowledge pages beat a hand-kept file for lessons:

- They update from evidence, and nobody has to edit them.
- They give counts and ids, so a reader can check them.
- They drop what a correction replaced.

Knowledge pages must not hold a person's rule, such as "hold every video for my review":

- A model writes the page, and it can summarize the rule away.
- The page rebuilds once a day, so a new rule can arrive a day late.
- The person cannot see a revision of the rule, or restore it.

A rule belongs in an instruction file with revisions, as in the gap analysis.

## 5. What to adopt, in order of value

1. **Split the two, as the old repository did.** A versioned instruction file holds what each agent must do. Memory
   holds what the team learned. The instruction file names the pages the agent reads.
2. **Knowledge pages for each function, declared by its catalog entry.** For the battlecards function, examples are
   "What a seller may say", built from the person's answers and the cards sent back, and "Review fixes", built
   from Analyst verdicts and the notes on cards sent back. A person can read each page on the function's screen.
3. **Put the pages into the prompt by code.** The old repository asked each agent to read its pages, so a model could
   skip them. Hotsauce builds the prompt on the server, so it can add the page text on every run.
4. **Capture decisions by code, with stable document ids.** Capture each stop decision, each sent-back note and each
   Analyst verdict once, with ids like `stop:<work item>:r<round>`, a `kind:` tag, a stored queue and retries.
   Today Hotsauce saves comments with no document id.
5. **Missions and directives in the catalog entry.** A retain mission (what to keep and skip, never secrets), an
   observations mission, directives such as "status is dated", and `memory_defense` redaction.
6. **A correction rule.** A `Correction:` note, and pages that rebuild in full so they drop the replaced fact.
7. **A build check.** No role may name a page that its function does not define.

Keep the per-run recall for the history of the task in hand. Isolation by tags is enough in Hotsauce, because its
recall filters by tag. The old repository split banks only because its tools could not filter.

## 6. What this note did not do

- I did not run the old repository or read its pages as they were built.
- I did not find why it stopped. The README names `research/notes/hindsight-design.md`, which is not in the
  repository.
- I did not check whether the Hindsight version Hotsauce uses supports knowledge pages through its client.
- I decided nothing. Section 5 is a recommendation.
