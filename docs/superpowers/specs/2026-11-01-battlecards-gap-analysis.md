# Battlecards: why Paperclip wrote better cards, and what Hotsauce lacks

**Superseded on 2026-11-01** by `2026-11-01-tasks-orchestration-and-visibility.md`. This document put the model
first. The person rejected that. The deeper look found that Hotsauce skips stage owners and hides the work.

Date: 2026-11-01. Source: battlecards run five (`2026-11-01-battlecards-run-five.md`) and two read-only
investigations of the prompts, run logs and session files of both products. SEEN means read in a file or log.
INFERRED means a conclusion from what was read. Working copies are in the session scratchpad (`prompts/`,
`research6/`).

## 1. The answer in one table

| Cause | Paperclip | Hotsauce | Weight |
| --- | --- | --- | --- |
| Model | `gpt-6-astra`, effort medium (SEEN, ACP session files) | `gpt-5.6-terra` (SEEN, Codex session files). The picker calls 6 the frontier model. | Strong, INFERRED. Paperclip's prompt carries almost no guidance, so the model wrote the quality. |
| Agent definition | AGENTS.md is 177 bytes, a generic "chief of staff" template. Nothing about research or cards. (SEEN) | Three charters, 5,652 characters each with boilerplate. (SEEN) | Not a cause of Paperclip's quality. |
| Skills | Six installed. The card run read only the API skill and its document reference. Neither says anything about cards. (SEEN) | Four to nine skills, injected in full: 11,084 characters for the Writer, 21,800 for the Analyst. `battlecard-craft` teaches labels the Writer then ignored. (SEEN) | Not a cause of Paperclip's quality. In Hotsauce, the bulk is noise. |
| The task text | The onboarding agent copied the person's paragraph and added "Distinguish documented facts from comparative judgments." No skill asked for that sentence. (SEEN) | The entry wrote the task: "Say who they are, where they are strong and where we win … their pricing posture." The person's limits reached the Writer only as memory bullets. (SEEN) | Medium. One sentence in Paperclip produced the labels on every card. |
| Research and writing | One agent, one context: 6 searches, Hindsight docs first, and it checked the "platform vs OSS" boundary before writing. 156 s. (SEEN) | Split over three agents. The Writer drafted before the Watcher's baseline existed, from 3 calls: 8 searches and 6 pages, 2 of them Hindsight pages. All three cards in one 50-second step. (SEEN) | Strong. |
| Prompt size | 6,114 characters. (SEEN) | 20,650 for the Writer, about 46,500 for the Analyst review. About half is skills. (SEEN) | Plausible, INFERRED. Not tested. |
| Review | None. The card counts as done with no reviewer. (SEEN) | The Analyst checked that each claim had a citation, and moved Zep to Published. It searched for no missing evidence. (SEEN) | Hotsauce's review exists but tests the wrong thing. |
| Memory of a send-back | None. Sessions are per task, AGENTS.md never changes, the memory skill never starts. The next card repeated the fault. (SEEN) | Verdicts, a look-back, a charter change and a "What works" line reached the next prompt. But it saved the note's way out as the method. (SEEN) | Hotsauce's lead, with a flaw. |

**So:** Paperclip did not win on agent definitions or skills. It won on a stronger model, one sentence in the task,
and one agent that researched both sides and wrote in one context. Its product design cut the person's actions.
Hotsauce has the memory loop Paperclip lacks, but that loop learned the wrong lesson in this run.

## 2. The gaps in Hotsauce, by size

### G1. The team ran the older model

- Hotsauce installed every agent on `gpt-5.6-terra`. Paperclip used `gpt-6-astra`.
- No comparison so far has held the model the same. Run five cannot separate the model from everything else.
- **Fix:** default new teams to the frontier model of the chosen harness. Record the model in every run spec.
- **Test:** run Hotsauce's battlecards again on `gpt-6-astra`. Change nothing else.

### G2. Research and writing are split, and out of order

- At 18:56:04 the mission, the Watcher's baseline and the Writer's task started in the same second.
  `apps/server/src/services/solutions.ts:674` holds each begin only until setup ends. `SolutionBegin` has no order.
- The Writer saw "The Watcher baseline is not ready" and wrote anyway.
- The Watcher reads only home, pricing and customer pages, as its charter says. It reads no docs.
- Each card then hops Watched → Drafted → Review → Published across three agents. BATTLE-15 hopped four times.
- **Fix:** the agent that writes a card researches it, both sides, in the same run. The watcher reports changes to
  a card that exists. It does not build the first baseline the card waits on. Begins get an order where one needs
  another's output.

### G3. Nothing researches our own product

- No role reads Hindsight's docs. The cards cite the FAQ 10 times and GitHub 3 times.
- Paperclip's first search was Hindsight's docs, and it cited 5 Hindsight pages.
- **Fix:** `battlecard-craft` teaches the method: read our side as deeply as theirs, and from the same kind of
  page. A deliverable field for our own sources makes it visible.

### G4. The review tests citations, not usefulness

- `review-protocol` led the Analyst to open the cited pages and confirm them. It never asked whether a seller can
  use the card, or whether a "none found" claim had a search behind it.
- **Fix:** the review checks the card against its purpose. A claim that nothing exists needs the searches that
  failed. A loss needs the buyer it applies to.

### G5. Memory learned the outcome, not the quality

- The person's note offered a way out: "If no public source supports a win, say that in one sentence."
- The Analyst took it twice, with rework runs of 42 s and 21 s and no search.
- The look-back and "What works" saved that way out as the method, and "What Chris Latimer sends back" repeated it.
  BATTLE-15 kept "No public source reviewed establishes a concrete Hindsight advantage" after one page.
- "What works" also holds false lines. It calls the Slack and Notion declines failures, and it claims a "sourced
  advantage" no card contains.
- **Fix:** the strategy that builds "What works" separates "the person accepted" from "the person asked for". A
  send-back reason outweighs the approval that follows it. A line in "What works" must point at a card that shows
  it. Declined connections are not failures.

### G6. Prompts carry too much that does not apply

- The Analyst's review prompt carries `setting-the-mission` (3,200 characters) and `metrics-and-ledger` (3,100).
  Neither applies to a review. Memory facts appear twice.
- Paperclip's prompt is 6,114 characters. Its agent reads a skill file only when it needs it.
- **Fix:** inject the skills the task kind needs, and list the rest by name for the agent to open. Deduplicate
  memory. Measure prompt sections in every run.

### G7. The person's brief does not reach the work

- A setup question cannot take typed text. `ConfirmationForm` in
  `apps/web/src/components/tasks/interaction-card.tsx:252` sends an empty body, and the answer saved as "Save the
  answer".
- The mission named the competitors only at 19:04:16, after the person filed BATTLE-13.
- The Watcher's own "What we may say" allowed customer evidence, against the person's limit.
- Paperclip turned the person's paragraph into the task, word for word.
- **Fix:** a setup question takes free text. The lead writes the first task from the person's words, and keeps them
  whole. A document an agent writes cannot loosen a limit the person gave.

### G8. The product asks the person for work it should not

| Action in run five | Cause | Fix |
| --- | --- | --- |
| 2 declines of Slack and Notion | Optional connections hold the start. | Start without them. Offer them later. |
| 1 approval of the Watcher's baseline | An internal hand-off made an approve row. | Internal work needs no approval. |
| 2 extra send-backs of Letta | The agent called `update_task` and `request_review` at once, and the request locked the card first. | Save the change, then open the request, in one server step. |
| 1 comment on a done task, no wake | A comment on a closed task wakes nobody. | Reopen the task and wake the assignee, as Paperclip does. |
| 1 refresh made a second card | A refresh files a new deliverable. | A refresh writes a new revision of the same card. |
| 2 comments, 1 filed task | Recovery from G7. | Fixed by G7. |

## 3. What Hotsauce keeps

- The person approves every card that goes out. Paperclip marks a card done with no reviewer.
- A second agent caught a wrong price list before the person read the card.
- A send-back changes the next prompt. Paperclip forgets it.
- Published work holds the finished cards in one place.

## 4. What to do, in order

1. G1: rerun Hotsauce on `gpt-6-astra`, with nothing else changed. This separates the model from the rest.
2. G7 and G8: the free-text setup answer, the start without optional connections, the save-then-review step, the
   comment that reopens a task, and the refresh as a revision.
3. G2 and G3: one agent researches and writes a card; begins get an order; the craft skill teaches research on our
   own side.
4. G4 and G5: the review checks purpose; "What works" weighs send-back reasons and points at evidence.
5. G6: smaller prompts. Measure the effect on the next run.

Then run battlecards again, both products on the same model, and compare.

## 5. What this analysis did not check

- The hidden web-search results in both products, and the Codex base system prompt.
- Whether a smaller Hotsauce prompt changes the cards. G6 is untested.
- The Hotsauce cards' feature claims. Only three price claims were checked.
