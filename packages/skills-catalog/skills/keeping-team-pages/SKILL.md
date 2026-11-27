---
name: keeping-team-pages
description: "Open this when you lead a team and you read, make, change or retire a team page. Read here how to read the team's pages, and when to make, change and retire a team page that the memory writes from the team's facts."
version: 2
tags: [doctrine, memory]
requires: [starting-and-ending-a-task, memory-protocol]
---

# Keeping team pages

A page is a short text that the memory writes from the facts of the team. The memory refreshes it as new facts come in. No agent writes the body of a page.

The server keeps some pages. It keeps a page on the north star, on each goal and on each hypothesis. It keeps a page on what the team tried, and one on the effect of its decisions.

The team keeps its own team pages. Any agent of the team may make, change or retire one. The lead decides which pages the team keeps.

## 1. Read the pages first

Read the pages in your prompt before you act. A page that did not fit is listed by name and id. Read it with `read_team_page`.

List every page of the function with `list_team_pages`. Search the pages by words with `search_team_pages`.

When a page does not answer your question, search the memory with `recall`. Filter on the tags of the facts you need.

## 2. Make a page for a question the team asks again

Make a page for a question that the team asks again and again, and that results answer over time.

Do not make a page for a fixed rule. A fixed rule goes into a skill or the plan.

Do not make a page that repeats a page the server keeps. Read the list of pages first. Do not make a page that repeats "What works" or a model of one entity.

The function keeps a limited number of team pages. When the limit stops you, retire a page that the team no longer reads.

## 3. Write the source query and the tags

Write the source query as a question about the events in the team's memory. The memory answers the question from those events only.

Name the tags that hold those events. The server adds the tag of the function. A tag you give must be one that you can recall.

A page may filter on the label keys. The keys are `goal`, `hypothesis`, `measure`, `test`, `effect`, `cause`, `choice` and `pace`. The memory writes these labels on each fact that speaks to them.

Give the slug, the name, the query, the tags, `readBy` and the reason to `keep_team_page`.

## 4. Choose who reads the page

Set `readBy` to the ids of the routines whose runs need the page. Read the ids with `list_routines`. Use `all` only when every run needs the page.

A page that every run reads takes room in every prompt. Room in a prompt is limited.

## 5. Change and retire pages at the review

Read each team page at the review of the strategy. Ask whether the page still answers a question the team asks.

Change the name, the query, the tags or `readBy` with `change_team_page`. A new query or new tags refresh the page at once.

Retire a page that has had no new evidence for 4 weeks. Retire a page whose question the team no longer asks. Retire it with `retire_team_page`, and give the reason.

A retired page stops its refresh. It stays readable with `read_team_page`. A page the server keeps cannot change or retire.

## 6. Decide whether a finding is real

You decide whether what a page says is real. No fixed count of events is required. Read the events behind the page with `recall` when the page is not clear.

Name the events and the numbers when you act on a page. Do not act on a page alone when its events disagree with it.

The rules decide whether a person approves first. When a person must approve, the answer says so. You are woken when the person decides.
