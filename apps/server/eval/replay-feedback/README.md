# The replay eval

This eval replays streams of feedback through the learning loop on a real Hindsight. It measures how well a
person's notes become rules. It is Task K2 of `docs/superpowers/plans/2026-11-21-memory-that-learns.md`.

## When to run it

Run it before every change to:
- `apps/server/src/services/distill.ts`;
- `apps/server/src/services/rule-sweep.ts`;
- the bank template (`apps/server/src/services/bank-template.ts`).

CI does not run it, because it needs an LLM.

## What it does

A fixture is an ordered stream of events for one function. An event is one of these:
- a note of the person: `comment`, `verdict` or `answer`;
- a `review` by an agent;
- a `reading` of a result.

Each note has an expected outcome: `new`, `none`, or `repeat of <n>`. `<n>` is the number of the earlier note that
gave the rule. `repeat of 3 or 7` accepts a repeat of either rule.

For each fixture, the runner does these steps:
1. It makes an organization, one agent for each role, a team, a function and its stages. The team gets a new bank.
2. It installs the skills of the fixture for the agent of each skill's role.
3. For each note, it writes the note as a comment of the person on the task of the event. Then it calls
   `personRules.fromNote`, which runs `distill` and `personRules.apply`. A new rule runs the sweep against the skills.
4. It skips each review and each reading. The server sends no event to Hindsight, so they change no result.
5. It deletes the bank. `--keep-banks` keeps it.

The runner prints one line for each note and for each contradicted skill line. Then it prints 4 numbers for each
fixture:
- **Repeats matched**: the share of expected repeats where the distiller counted a repeat of the right rule.
- **New made a rule**: the share of `new` notes that made a rule.
- **None made no rule**: the share of `none` notes that made no rule. A false repeat counts as no rule here.
- **Sweep found**: the share of contradicted skill lines that the sweep amended. An amendment counts when its quote
  and the line hold one another, after white space is made one space.

It exits 1 when a number is under 0.8. It exits 2 when it cannot run.

The repeat rate on the team page (Task K1) uses the distiller's own judgment of a repeat. Read it next to the
"Repeats matched" number below.

## How to run it

The runner needs:
- the Postgres of the server tests (`FLYWHEEL_DATABASE_URL`, default `postgresql://flywheel:flywheel@localhost:5440/flywheel`).
  It uses its own database, `flywheel_test_replay_eval`, and drops it at each start.
- a Hindsight with an LLM at `FLYWHEEL_HINDSIGHT_URL`. Never point it at the production Hindsight.

One way to run Hindsight on this machine:

```sh
uv venv --python 3.12 /tmp/hs-venv
VIRTUAL_ENV=/tmp/hs-venv uv pip install hindsight-api-slim==1.2.1
PGPASSWORD=flywheel psql -h 127.0.0.1 -p 5440 -U flywheel -d postgres -c "create database hindsight_replay"
PGPASSWORD=flywheel psql -h 127.0.0.1 -p 5440 -U flywheel -d hindsight_replay -c "create extension if not exists vector"
HINDSIGHT_API_DATABASE_URL=postgresql://flywheel:flywheel@127.0.0.1:5440/hindsight_replay \
HINDSIGHT_API_LLM_PROVIDER=gemini HINDSIGHT_API_LLM_MODEL=gemini-3.5-flash-lite HINDSIGHT_API_LLM_API_KEY="$GEMINI_API_KEY" \
HINDSIGHT_API_EMBEDDINGS_PROVIDER=google HINDSIGHT_API_EMBEDDINGS_GEMINI_API_KEY="$GEMINI_API_KEY" \
HINDSIGHT_API_RERANKER_PROVIDER=rrf HINDSIGHT_API_PORT=8890 HINDSIGHT_API_HOST=127.0.0.1 \
/tmp/hs-venv/bin/hindsight-api
```

Use `gemini-3.5-flash-lite`. Two other models failed on 2026-11-22:
- `gemini-3.5-flash`, the default, spends the 1,024-token output cap of each reflect tool call on thinking. About half
  of the distill reflects then fail. The Gemini provider of Hindsight ignores `HINDSIGHT_API_LLM_REASONING_EFFORT`.
- `gemini-2.5-flash-lite` gets HTTP 400 on every call from the API version that the provider uses.

Then:

```sh
FLYWHEEL_HINDSIGHT_URL=http://127.0.0.1:8890 pnpm --filter @hindsightai/server eval:replay
FLYWHEEL_HINDSIGHT_URL=http://127.0.0.1:8890 pnpm --filter @hindsightai/server eval:replay --only support-desk
```

The runner reads the LLM calls from the `/metrics` page of Hindsight and prints them for each fixture. Flywheel
calls no LLM itself. The distill and the sweep are reflects on Hindsight.

## The fixtures

| # | File | In git | Notes | Contradicted lines |
| --- | --- | --- | --- | --- |
| 1 | `fixtures/private/video-2026-11-19.json` | No | 30: 7 new, 7 repeats, 16 none | 1 |
| 2 | `fixtures/private/search-content-2026-11-12.json` | No | 28: 8 new, 9 repeats, 11 none | 3 |
| 3 | `fixtures/support-desk.json` | Yes | 17: 5 new, 5 repeats, 7 none | 4 |
| 4 | `fixtures/finance-approvals.json` | Yes | 17: 4 new, 6 repeats, 7 none | 3 |

Fixtures 3 and 4 are synthetic. They also hold reviews and readings, which the runner skips.

Fixtures 1 and 2 hold the person's real words, so git ignores `fixtures/private/`. To make them again:
1. List the documents of the team's bank: `GET /v1/default/banks/<bank>/documents`, then
   `GET /v1/default/banks/<bank>/documents/<id>` for the original text of each one.
2. Keep the documents whose id starts with `comment:`, `verdict:` or `answer:`. Sort them by `created_at`.
   Keep the window: 2026-11-19 to 11-21 for the video team, 2026-11-12 to 11-20 for the search content team.
3. Leave out an approval with no words. Leave out a document that holds server text, such as "They created".
4. For a verdict, the note is the text after the first line. The first line names the card, which is `on`. For an
   answer, the note is the question and the answer, as the server sends them.
5. Mark the expected outcome of each note by hand, from sections 3 and 5 of
   `docs/superpowers/specs/2026-11-21-what-the-teams-learned.md`.
6. The skills are the catalog skills from before commit `3e7e80cd`, which changed the contradicted lines: `script-craft`
   for the video team, and `competitor-pages`, `page-checks` and `writing-a-page` for the search content team.

The labels of fixtures 1 and 2 are judgment calls. A note with several points, such as a plan send-back, gets one
label: the point that the analysis counts.

## Results

Run on 2026-11-22, on Hindsight `hindsight-api-slim` 1.2.1 with `gemini-3.5-flash-lite`, at commit `567f6546` plus
the `generalWords` change below.

| # | Fixture | Repeats matched | New made a rule | None made no rule | Sweep found | LLM calls |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | video-2026-11-19 | 0/7 = 0.00 | 5/7 = 0.71 | 15/16 = 0.94 | 0/1 = 0.00 | 664 |
| 2 | search-content-2026-11-12 | 1/9 = 0.11 | 6/8 = 0.75 | 9/11 = 0.82 | 2/3 = 0.67 | 785 |
| 3 | support-desk | 5/5 = 1.00 | 5/5 = 1.00 | 6/7 = 0.86 | 4/4 = 1.00 | 445 |
| 4 | finance-approvals | 6/6 = 1.00 | 4/4 = 1.00 | 7/7 = 1.00 | 3/3 = 1.00 | 412 |

Fixtures 3 and 4 pass. Fixtures 1 and 2 fail, and they had no earlier run to compare with:
- Most missed repeats got a new rule or a repeat of the wrong rule. The distiller wrote the rule again in other
  words and did not match it to the earlier rule. That is 5 of 8 missed repeats of fixture 2, and 6 of 7 of fixture 1.
  The `generalWords` change does not touch this part of the answer.
- 7 notes that the fixtures label `new` or `repeat` got no rule. Each note names one item, such as "Frame this X as
  Y" or a fact about one score. The `generalWords` change can cause this, because the distiller found no words that
  apply beyond the item. The labels of these notes are judgment calls.
- On fixture 1, note 13 got no rule. So its 3 repeats had no rule to repeat.

The one miss of fixture 3 is note 17: "Put the steps in this reply in a numbered list. It is easier to follow." The
distiller read the reason as general.

### The `generalWords` change

The first run of fixtures 3 and 4, at `d6a990c9`, gave 2/7 = 0.29 and 3/7 = 0.43 for "None made no rule", with 517
and 499 LLM calls. The distiller made a rule from a note that approves the work, answers a question about one item, or
asks for one fix to one item, such as "Fix the typo in the second line" or "Looks good. Send it." The query asked it
to state the rule of each note, so it always found one.

Now the query first asks whether the note gives a rule, and says when a note gives none. The schema asks first for
`generalWords`: the words of the note, copied, that apply beyond its one item. `readAnswer` reads an empty
`generalWords` as no rule and no repeat, whatever `isRule` says.

The runner prints the rule that a missed note made, under its line.

### Faults that earlier runs fixed

The first runs found two faults, which `distill.ts` and `rule-sweep.ts` now fix:
- Hindsight answered HTTP 500 to every distill reflect. The schema gave `stage`, `role` and `check` the type
  `["string", "null"]`, and Hindsight accepts one type for each property. Now each is a string, and an empty string
  means null. `src/services/distill.test.ts` checks the types.
- The distill and the sweep sent no `budget` and no `max_tokens`. The plan says `budget: "low"` and 1,200 tokens.
  With no budget, the reflect ran a long tool loop and passed the 30-second limit of the client.
