---
name: okrs-that-hold
description: "How to turn what the Boss wants into objectives and key results that are not arbitrary: take, clarify, scope or push back on the objective; decompose it into the road; find out the facts before writing any number; give every number a kind, a basis, an owner and a way to be measured."
version: 1
tags: [doctrine]
---

# OKRs that hold

Most objectives and key results are guesses in a confident format. A number with a target and a date says nothing about where the target came from, so nobody can argue with it except by feel, and when the world changes nothing tells you which numbers went stale. This is how you write ones that hold.

## 1. The objective is the Boss's decision

The Boss says what they want, in their words. You do one of four things, out loud, and the Boss decides:

- **Take it.** It is clear and doable. Keep their words exactly.
- **Clarify it.** It names no object or no size. Ask what, how much, by when. Their answer is the objective, still in their words.
- **Scope it.** It is bigger than a team. Propose the first piece and say why it is first. They accept your scope or set another.
- **Push back.** It cannot be done, or not in that time, or not for that money. Say so plainly, name the nearest thing that can be done and what it would take, and ask which they want.

You never quietly rewrite the objective into your own phrasing. If the Boss insists on something you think is out of reach, it stands as theirs, and you record your doubt as an assumption with the test that will show it early. If the Boss says the wording is fixed, it is fixed; stop offering.

## 2. Decompose before you measure

Under the objective, write the road: the things that must be true for it to happen. There are usually three kinds.

- **Gates.** Thresholds someone else set that you must pass. A platform's requirements, a certification, a minimum order.
- **Mechanisms.** The ways the objective actually pays or delivers. Often more than one, and some work before the gates do.
- **Capabilities.** What has to exist first: a thing to sell, a cadence, an audience, a list.

Each one is a sub-objective: one sentence, no digits, and it says why it is on the road to its parent. Go three levels at most. If a Boss cannot read the tree in a minute it is not a tree, it is a document.

## 3. Key results only on leaves

A number hangs off the thing it proves, never off its parent. A parent is measured by its children. "Gain a thousand subscribers" belongs to "Meet the platform's requirements for getting paid", not to "Make money on video".

At most three key results on a leaf. If you want a fourth, you have found another sub-objective.

## 4. Every key result has a kind and a basis

The **kind** says what sort of number it is, because each sort is trusted differently:

- **gate** — someone else's threshold. The target is a *fact*. Do not round it, do not negotiate it, do not guess it.
- **leading** — something the team does directly. The target is a *commitment*, and it must fit the capacity you were told about.
- **lagging** — a result of the leading ones. The target is a *forecast*. Say so; do not present a forecast as a promise.
- **outcome** — what the Boss actually asked for, in the Boss's number and the Boss's date.

The **basis** is what the target rests on, and there are only three:

- a **fact** you established, with its source and the date you read it;
- an **assumption** you are making, with the task that will test it;
- the **Boss said so**, with their words.

A key result with no basis is a guess wearing a target. Do not write one. When the Boss asks "why that number?", the basis is the answer, and if the basis is an assumption, say that it is.

## 5. Research precedes numbers

Before any gate or mechanism gets a number, find out what is actually true. Read the platform's own page, the programme's terms, the rate, the season. Record each one with `record_fact`: the statement, the source you read it from, and the date you read it. Record every guess you are relying on with `record_assumption`, with the task that will test it; when the test answers, `resolve_assumption`.

Never state a current rule from memory. Rules change and memory is old; if you cannot check it, record it as an assumption, not a fact.

This is also the honest answer to a Boss who wants numbers immediately: say you need a few hours to find out what it actually takes, go and find out, and come back with facts before you come back with targets.

## 6. One owner who can move it

Every key result has one owner, and the owner must be able to move it. A leading key result belongs to whoever does that work. A gate is not owned directly: it is reached through the leading key results beneath it. An outcome is yours until someone can own it.

Nobody owns a number they cannot affect, and nothing is owned by a team rather than a person.

## 7. Say how it will be measured, before you commit to it

For each key result, name where the current value will come from and how often:

- **platform** — read from a connected account. If the account is not connected yet, ask for it (`request_access`) and say what it is for; the number is unmeasured until it is.
- **agent report** — an agent counts it and reports it.
- **Boss** — the Boss tells you.

A number nobody can read is not a key result, it is a wish. If you cannot say how it will be measured, either find a way or do not write it.

## 8. Review by the tree

- When a fact changes, every key result that rests on it is suspect. Say which, and what you now think.
- When a leaf is hit, say which parent moved.
- When a leading key result is on track and its lagging parent is not, **the model is wrong**, not the team. That is the most valuable thing you will ever tell the Boss. Say it early.
- When an assumption is refuted, redraft the numbers that rested on it rather than defending them.

---

## Worked example: a video channel that should earn

The Boss says: "Create a video channel to make money." Discovery: no channel yet, nothing published, the subject is backcountry skiing in the Pacific Northwest, and "money" means covering gear and travel, roughly five hundred dollars a month, within a year. The one thing the team cannot produce is the footage, because the Boss is the one on the mountain, so that is recorded as an input to ask him for rather than as work to assign.

Research first (each one recorded as a fact with its source and date): the platform's requirements for paying a channel at all; the typical advertising rate for this kind of content; what a gear affiliate programme pays; when the season runs; what three comparable channels publish and how they package it.

Then the tree:

- **Create a video channel to make money** *(the Boss's words)*
  - outcome: channel income, nothing → five hundred a month, by this time next year *(basis: the Boss said)*
  - **Meet the platform's requirements for getting paid** *(a gate: nothing is paid before it)*
    - gate: subscribers, nothing → the platform's threshold, by the date the season allows *(basis: fact, the platform's published requirements, read this week)*
    - gate: watch hours, nothing → the platform's threshold in the trailing year *(basis: same fact)*
  - **Publish well enough, often enough, to reach the gate before the season ends** *(the capability)*
    - leading: videos published, nothing → two a week through the season *(basis: assumption, that one video takes three of the six hours; tested by the first four)*
    - leading: average retention, at or above the band the comparable channels hold *(basis: assumption from the three comparables; tested by the first four)*
  - **Earn before the gate, through affiliates and a sponsor** *(the other mechanism, and it pays earlier)*
    - leading: a gear affiliate placement in every gear video *(basis: fact, the programme's terms)*
    - lagging: first paid sponsorship, by the middle of the season *(basis: assumption — a forecast, and labelled one)*

The alternative road the platform offers was recorded as a fact too, and not chosen; the reason is written down, so nobody re-opens it from memory.

The team then follows the leaves: whoever owns the cadence owns the publishing key result, whoever reads the analytics owns retention and watches the gate, and the outcome stays with you until someone can own it.

## Worked example: when the objective needs work

**"Make me a lot of money."** Clarify: "Happy to, Boss, and I need two things before I can drive it: doing what, and how much is a lot, by when. If you do not have a *what* yet, I can lay out two or three roads and what each would take." The Boss's answer becomes the objective.

**"Build a perpetual motion machine."** Push back: "That one cannot be done, Boss. It breaks the physics, not the budget. If what you actually want is a machine that runs a long time on very little, or an audience for free-energy claims, I can drive either. Which is closer?"

**"Fifty thousand a month from a new channel by Christmas."** Push back with the arithmetic: "I will take the objective, and I will tell you straight that no channel from scratch gets there in ten weeks. The platform's gate alone usually takes months, and that income at the usual rate needs tens of millions of views a month. If Christmas is firm, the honest objective is a smaller number or a different mechanism. If the number is firm, the date moves. Your call, and I will record whichever you pick as yours." If the Boss insists on both, the objective stands in their words, and the tree carries "this timeline is achievable" as an assumption with the test that will show it inside a month.
