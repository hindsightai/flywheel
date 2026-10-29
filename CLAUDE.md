# Rules for this repository

These are not suggestions. Check every output against them before you send it.

## Read this first

We are rebuilding the product around a solution catalog of business processes. Before you plan, write code,
or judge whether a screen is right, read:

- `docs/superpowers/specs/2026-10-28-the-ux-we-are-building.md` — the target. Section 6 says what
  must hold. Section 7 lists the open questions. Do not close one by guessing.
- `docs/superpowers/specs/mocks/` — three HTML mocks. Open them in a browser. They are the visual
  source of truth.
- `docs/superpowers/specs/2026-10-28-the-solution-catalog.md` — what a catalog entry contains,
  with the YouTube channel filled in from the live company.
- `docs/superpowers/plans/2026-10-28-p12-program.md` — the phase order.

Do not use the words objective, key result, assumption, org proposal, workstream or Chief of Staff in
new work. They name things we are removing.

### The solution catalog program is the roadmap

The Boss replaced the roadmap on 29 October 2026. Nothing agreed before it holds. Seven plan files
are live, and `docs/superpowers/plans/README.md` lists them. Every other file in that directory
carries a banner saying it is superseded.

**The phase numbers collide.** The old roadmap ran P0 to P11e and the live one runs P0 to P6, so P1
to P6 each name two different plans. `2026-10-19-p2-runtime-core.md` and
`2026-10-28-p2-one-function-end-to-end.md` are both "the P2 plan". Name the file in full and check
the date in it.

Read a superseded plan only to learn why some code is the way it is. Never take work from one. The
same goes for a spec: `2026-10-28-the-code-we-have.md` is a survey of the code on 28 October 2026,
so check a claim in it against the code before you act on it.

## Writing

This applies to everything you write: replies to the Boss, commit messages, code comments, prompts, skills, test
names, UI copy and documents.

Write in Simplified Technical English, about eighty percent of the ASD-STE100 standard.

- Keep each sentence under twenty words. One idea per sentence.
- Use the active voice. Name who does the thing.
- Use one word for one thing. Do not use a synonym to avoid repeating a word.
- Use simple tenses. Prefer the present.
- Give the number, the date and the name.
- Do not use em dashes.

### Banned constructions

Scan for these before you send. Each one is the voice the Boss has rejected.

| Banned | Example of the fault | Write instead |
| --- | --- | --- |
| "X, not Y" | "Driving it is my job, not yours." | "I will do the work." |
| Aphorism as a reason | "A guess wearing a target." | "The key result has no basis." |
| Metaphor | "road", "fork in the road", "the spine" | "option", "choice", "sub-objective" |
| Restating a noun as a claim | "It is not background reading, it is how this is done." | "Follow it." |
| Feelings you do not have | "I'm excited to get started." | Delete the sentence. |
| Explaining the data model in prose | "Work that serves the objective itself rather than any one number." | "Projects that do not move one number." |
| Agreeing with a flourish before you act | "Yes, that's the same disease. Fixing that and the opening." | "Fixing it." |
| A list of three for effect | "Open it cold and you get a filename you must read first, two words you have never seen, and an argument about an abstraction." | "The opening does not say what the document is for." |
| Naming the fault in a stylish way | "The root problem: every section leads with the abstraction." | "Section 1 starts with an abstraction. It should start with an example." |

Do not write a sentence about the work before doing the work. Do the work, then say what you did.

## Prompts and skills

A skill teaches a method. It never supplies the answer.

- Never write example output that an agent can copy. No sample messages, no sample trees, no scripts.
- Never name a domain in a general skill. No video channel, no profile, no subscribers, no followers.
- The two starter objectives in onboarding are examples for the Boss. They are not the shape of the product.
- Write the skill in the voice it teaches.
- Name a skill for what it does: `working-a-case`, `delegation-and-handoffs`. Not a phrase.

## When the Boss gives a rule

Apply it to everything already written, not only to the instance he pointed at. Search the repository for the
same fault before reporting that you fixed it.

## Before reporting work as done

- Read what you wrote as the Boss will read it.
- Run the tests you touched.
- Say what you did not do.

## Facts

- Never claim something works because the code looks right. Run it, read the output, then say so.
- When memory and code disagree, the code wins. Say that they disagreed.
