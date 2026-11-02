# Who designs the team: Paperclip's lead agent against our catalog entry

Date: 2026-11-01. Paperclip's battlecards beat ours in every run, on the same model. This note compares how each
product builds the team. Everything here is SEEN: Paperclip's company "Hindsight Competitive Intel" (HIN), read
through its API and its agent files on the host, and `packages/shared/src/solutions/watch-competitors.ts`.

## 1. The answer

In Paperclip, a lead agent designs the team for the person's goal, after the person states it. In Hotsauce, the
catalog author designed the team in advance, for every customer.

Paperclip's lead read the goal, wrote a plan, proposed two hires with a reason each, wrote each hire's instructions
for this job, and wrote one task per competitor with what to probe. Our entry ships three fixed roles, fixed
charters, fixed stages and one task sentence that is the same for every competitor. That sentence sends the research
to "product, pricing and customer pages".

## 2. How Paperclip built the team (HIN, 2026-10-26)

1. **One agent at the start.** "Competitive Analyst", created 20:57. Its AGENTS.md is 191 bytes: "You are
   Competitive Analyst, chief of staff for Hindsight Competitive Intel. You are the user's main point of contact…".
2. **The person states the goal** on the onboarding task HIN-1.
3. **The lead writes a plan** (document `plan` on HIN-1, 5,013 characters). Its sections: Goal; Scope (five
   alternatives, one analysis document); Battlecard format, chosen for a seller "mid-call"; Sources and method ("Docs
   and code outrank the homepage"); Steps, each with an owner; Proposed team; Known gaps it will not guess; Definition
   of done. The governing line: "a battlecard that is wrong in a call is worse than no battlecard."
4. **The plan proposes the team, with a reason for each agent:**
   - Competitive Researcher: "Five competitors researched properly in one day is parallel work."
   - Claim Verifier: "Separating research from verification matters — the person who found a claim is the worst
     person to check it."
   - Itself: "Our side of the comparison, the writing, the analysis document, and final consistency."
   - "Nothing is hired until you accept this plan." It also offers to do all three roles alone.
5. **The person accepts. The lead hires** the Researcher (21:06) and the Verifier (21:07) and writes their
   instructions. Each is under 700 characters and carries the rule that decides quality:
   - Researcher: "product documentation, changelogs, and source code outrank homepage and landing-page copy… When
     something cannot be confirmed on a public source, report it as unverified rather than estimating."
   - Verifier: "You re-open each cited source yourself… Your verdict is the deliverable: a claim that fails
     verification is a finding to report, not a problem to fix by finding a better source or softening the
     wording."
6. **The lead files the work as a tree.** HIN-2 "Deliver: sales battlecards" holds the steps with owners. Under it:
   - one research task per competitor, each written for that subject. HIN-4 Mem0: "Cover the hosted platform and
     the OSS package separately where they differ. Probe especially: the memory extraction pipeline… the
     graph-memory offering…". HIN-5 Zep: "how it represents facts that change or become invalid over time…
     source it precisely from the docs rather than the homepage." Each task restates the product, the buyer and
     the governing line: "this task is self-contained — do not rely on reading other tasks".
   - HIN-8 "Verify every cited claim", for the Verifier. Its result is a 79,334-character verification document.
7. **The lead baselines our own side first**, into a `positioning` document "so all five cards make the same
   promises about us". Then it writes the cards from verified claims only.

## 3. How our catalog entry builds the team

| | Paperclip (HIN) | Hotsauce `watch-competitors` |
| --- | --- | --- |
| Who designs the team | The lead agent, from the person's goal, after the person states it | The catalog author, before any customer |
| The plan | A document the person reads and accepts: goal, scope, format, method, steps with owners, team with reasons, gaps, done | None. Install creates the team at once |
| Roles | Researcher, independent Verifier, Analyst who owns our side and the writing | Watcher (reads pages for changes), Writer (researches and writes), Analyst (lead and reviewer) |
| Why a role exists | Stated in the plan, one sentence each | Not stated |
| Agent instructions | Written by the lead for this job, under 700 characters, with the deciding rule | Charters of about 5,000 characters each, mostly boilerplate, the same for every customer |
| The research rule | "Docs and code outrank the homepage" | "Read the product, pricing and customer pages of each competitor" |
| Task per competitor | Written for that subject: what to probe, which editions to separate, from which pages | One sentence for every competitor: "Say who they are, where they are strong and where we win. Name the objections… and their pricing posture." |
| Our own side | Baselined first, one document all cards share | Nobody owns it |
| Checking | A Verifier task whose verdict is the result; it may not fix or soften | A review stage that checks each claim has a citation |
| Card format | Chosen from the person's use: one page, mid-call, "the one question that puts the deal our way" | Fixed in the skill, five parts |
| Known gaps | Named in the plan before work starts | Found during review |

Paperclip's battlecards run five used the same design with one agent: its onboarding skill turned the person's
paragraph into the task and added "Distinguish documented facts from comparative judgments".

## 4. What this means for Hotsauce

The catalog entry fixes the decisions that make the output good: the roles, what each one reads, and what each
task asks. A fixed entry cannot know that Mem0 has two editions, or that Zep's selling point is how it marks a
fact as no longer true. Paperclip's lead found both before any research began, because it planned for this goal.

"Build your own" already starts the way Paperclip does: one lead that may hire. A catalog entry could start the same
way. The entry would hand the lead what the catalog knows as input: the kind of work, the deliverable, a starting
team shape and the standing rules. The lead then writes the plan for this person's goal, the person accepts it, and
the lead hires, writes each hire's instructions and writes each task for its subject.

## 5. Not checked

- How Paperclip's `first-task` and `paperclip-create-agent` skills teach the plan and the hire. Only their output
  was read.
- The Media Network's team, which a person built by hand (25 agent files, all edits by the person).
- Whether "Build your own" in Hotsauce, given the battlecard brief, matches Paperclip's plan. That is the test to run.
