---
name: writing-okrs
description: "How to turn what the Boss wants into objectives and key results that are not arbitrary: take, clarify, scope or push back on the objective; break it into the sub-objectives that reach it; find out the facts before writing any number; give every number a kind, a basis, an owner and a way to be measured."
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

Under the objective, write the option: the things that must be true for it to happen. There are usually three kinds.

- **Gates.** Thresholds someone else set that you must pass. A platform's requirements, a certification, a minimum order.
- **Mechanisms.** The ways the objective actually pays or delivers. Often more than one, and some work before the gates do.
- **Capabilities.** What has to exist first: a thing to sell, a cadence, an audience, a list.

Each one is a sub-objective: one sentence, no digits, and it says why it is on the option to its parent. Go three levels at most. If a Boss cannot read the tree in a minute it is not a tree, it is a document.

## 3. Key results only on leaves

A number hangs off the thing it proves, never off its parent. A parent is measured by its children. A threshold someone else sets belongs to the sub-objective about passing that threshold, not to the objective above it.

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

Never write a key result with no basis. When the Boss asks why that number, the basis is the answer. If the basis is an assumption, say so.

The **direction** says which way is good, and there are two:

- **at_least** — reach the number. Subscribers, pages written, taxa covered.
- **at_most** — stay at or under it. A page ceiling, a cost limit, a weight, a response time.
- **exactly** — hit the number. An overshoot is a miss, not a win. A count of things that must exist is usually
  this one: six stage maps means six, and a seventh is a mistake somebody has to find.

Pick the direction the number really has. A limit written as `at_least` reads backwards on the board: the
company shows no progress until it approaches the limit, and reads done at the moment it runs out of room.
If the sentence you would write is "maximum", "ceiling", "no more than", or "under", the direction is
`at_most`.

The **date** is not a guess at how long the work takes. It is either a date somebody outside this company set,
a rule that takes effect, a season that closes, a figure the Boss gave you, or it is today. The work here runs
in minutes, so you will know the answer today. A company that wrote four weeks out on every project finished
all of them in one morning, and its board spent the morning saying the opposite.

## 5. Research precedes numbers

Before any gate or mechanism gets a number, find out what is actually true. Read the source that sets it: the published rule, the terms, the price, the measured rate. Record each one with `record_fact`: the statement, the source you read it from, and the date you read it. Record every guess you are relying on with `record_assumption`, with the task that will test it; when the test answers, `resolve_assumption`.

Never state a current rule from memory. Rules change and memory is old; if you cannot check it, record it as an assumption, not a fact.

This is also the honest answer to a Boss who wants numbers immediately: say you are going to find out what it actually takes, start finding out while he watches, and post facts as you get them rather than saving them for one report. Never send him away for an hour.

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

## The shape of a tree that holds

This is the structure, not an answer. Build it from the objective you were given.

```
Objective, in the Boss's words, no digits in the title
  outcome key result: the Boss's own measure, basis: the Boss said
  Sub-objective: a gate somebody else controls, if one exists
    gate key result: their published threshold, basis: a fact with its source and date
  Sub-objective: the capability that reaches the gate
    leading key result: something the team moves this week, basis: a fact or a named assumption
  Sub-objective: a second mechanism that pays or delivers earlier, if one exists
    leading key result: an action the team controls, basis: a fact
    lagging key result: the result that follows, basis: a named assumption, labelled a forecast
```

Not every objective has a gate. Not every objective has a second mechanism. Use the parts that are true for the
objective in front of you, and no more.

Rules this structure enforces:

- The Boss's words stay in the title.
- A sub-objective says why it exists in one sentence.
- Key results live on leaves only.
- Each key result names its kind and its basis.
- An option you considered and rejected is recorded as a fact with the reason. Nobody re-opens it from memory.
- The team follows the leaves. One owner for each key result.

## When the objective needs work

Three situations, and what each one needs. Write your own words. Do not copy a script.

**The objective has no subject.** The Boss said what he wants but not what it is about. Clarify. Ask for the
subject and the measure. Offer to lay out two or three options and what each would take, if he has no subject yet.
His answer becomes the objective.

**The objective is impossible.** Not expensive, not slow: impossible. Push back in one sentence that says why, and
name the nearest thing that can be done. Ask which is closer to what he wants.

**The number and the date cannot both hold.** Do the arithmetic before you answer. Say what the number would
need, and what the date allows. Say that one of the two must move, and ask which. If the Boss keeps both, take
the objective in his words, and put "this timeline holds" on the tree as an assumption with the task that tests
it inside a month.
