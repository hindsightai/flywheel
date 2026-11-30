---
name: content-strategy
description: "Open this when you must write the content strategy of a site. Read here how to research the site, choose the pillars, score the topics, and plan the links, the calendar and the measures."
version: 6
tags: [solution, search, strategy]
requires: []
---

# Content strategy

The content strategy decides what the team writes, in which order, and why. Write it as part of your research, before
the plan. The strategy in the plan says the same in a few lines and points at this document for the detail.

Every claim in the strategy rests on a figure or a page you read. Give the figure, the tool or page it came from,
and the date you read it. When you have no figure, write "no figure". Do not estimate a figure to fill the gap.

## Do the research first

Answer these four groups of questions before you choose a topic.

1. The business. Read the site. What does it sell, and to whom? What problems does the product solve? What is the
   goal of the content: traffic, leads or authority? "What the boss told the team" overrides what you infer.
2. The customers. What do they ask before they buy? What objections do they have? What words do they use for their
   problem? Read the sources you can reach: the site's own pages, forums, public discussions, reviews and any
   sales or support notes the boss gave.
3. The current state. Which pages win clicks now? Read the clicks of each page for the last four weeks in Search
   Console, split into searches that name the brand and searches that do not. Which subjects does the site cover,
   and which does it not?
4. The competitors. Which products do readers compare with ours? Which sites rank for our subjects? List the terms
   they rank for and we do not. Read their content: the subjects they repeat, the subjects they miss and the pages
   that are out of date.

## Searchable and shareable

Each topic is searchable, shareable, or both. Say which.

- A searchable topic answers a term people already search. It captures demand. It targets one term and matches
  the intent of that term.
- A shareable topic gives a new insight, original data or an argued position. It creates demand. People pass it
  on.

Put searchable topics first. Search traffic is the base the shareable topics build on.

## Choose the pillars

Choose 3 to 5 pillars. A pillar is a subject the site will own. Find candidates from four directions:

- the product: the problems it solves;
- the audience: what the readers need to learn;
- the search data: the subjects with search volume;
- the competitors: the subjects they rank for.

A pillar aligns with the product, matches what the readers care about, has search volume or shares, and is broad
enough for many topics.

For each pillar, write:

- why the site should own it, with the figure behind it;
- the hub page, and whether it exists now or is new;
- whether the pillar is searchable, shareable or both;
- how it connects to the product;
- its cluster of topics. Mark each one as an existing page or a new one.

## Map each topic to a buyer stage

Put each topic in one of four stages. The modifiers in the search term show the stage.

- Awareness: "what is", "how to", "guide to", "introduction to". The reader learns the subject.
- Consideration: "best", "top", "vs", "alternatives", "comparison". The reader compares options.
- Decision: "pricing", "reviews", "demo", "trial", "buy". The reader is close to a choice.
- Implementation: "templates", "examples", "tutorial", "how to use", "setup". The reader uses the product.

A topic that fits two stages goes in the stage nearer the choice.

## Name the content type

Give each topic one type:

- use-case: a persona with a use-case;
- hub or spoke: a hub covers a subject at a high level, and each spoke covers one part in depth;
- template or example: high intent and a direct path to the product;
- comparison: our product against a competitor, or alternatives to one;
- thought leadership, data, case study or roundup: shareable types.

Build the hub before its spokes. Most pages can live under the blog with good links. Use a separate hub address
only for a subject with many layers of depth.

## Score each topic

Score each topic from 1 to 10 on four factors. Apply the weights, and give the total to one decimal place.

- Customer impact, 40%: how often the subject came up in the research, how many customers face it, and how
  strongly they feel it.
- Content-market fit, 30%: how directly the product solves it, whether the team has its own insight or data, and
  whether the page leads to interest in the product.
- Search potential, 20%: the monthly searches, the difficulty, the related long-tail terms, and whether interest
  grows or falls.
- Resource requirements, 10%: whether the team can write it with authority, and the research and assets it needs.
  A higher score means fewer resources.

Write the score of each factor next to the total. A factor with no figure scores 0 and says "no figure".

## Write the strategy

Write the document under its headings, in this order.

1. Current state. What works, with the pages and their non-brand clicks. What is missing. The competitive
   pressure, competitor by competitor, with what each one publishes.
2. Content pillars. Each pillar with the parts listed under "Choose the pillars".
3. Priority topics. The next 12 topics in three tiers. Tier 1 is the next two weeks. Tier 2 is weeks 3 to 6. Tier
   3 is weeks 7 to 12. For each topic give the topic, the type, the pillar, searchable or shareable, the target
   term, the buyer stage and the score. Under each tier, say why those topics come first.
4. Topic cluster map. Each pillar's hub and its pages, with the address of each existing page and the planned
   address of each new one.
5. Internal linking. How links flow from the spokes to the hub and from the hub to the product. The pages every new
   page links to. The links between pillars.
6. Calendar. Months 1 to 3, week by week: the topic, the type, the pillar and the planned length.
7. Metrics. Leading numbers each month, lagging numbers each quarter, and the checks on each page's quality. Name
   the source of each number.
8. Competitive threats. Each threat, its priority and the content that answers it.
9. Principles. The rules this strategy follows for this site, each with its reason.

## Leave the pages that win

A page that gets non-brand clicks stays as it is. Read the clicks from searches that do not name the brand. A page
with those clicks shows what the site already wins. A change can lose those clicks.

Put a winning page in the cluster map as an existing page. Link to it from the new pages. Do not change its text,
its title or its term.

## Change a page that loses

A page changes only for one of two reasons:

- The numbers show a fall in its clicks over at least four weeks.
- The page ranks on page two for a term in the calendar, and it gets no non-brand clicks. No other page of ours can
  own that term.

A page on page two that gets non-brand clicks is a page that wins. It stays as it is.

Before the change, record the page's clicks and its position for each of its terms. Give the dates the figures
cover.

When two or more pages change for these reasons, start a test with `start_experiment`. Change some of the pages
first. The pages you change later are the other value. Compare the two groups over the same weeks, because clicks
change from week to week for every page.

## Keep the strategy current

Review the strategy once a month against the numbers. Read the clicks and the position of each page since the last
review. Move topics between the tiers by what the numbers show. Score new topics the same way.

Write what changed in the strategy and why. Give the figure behind each change.

The next pages come from the calendar and from the last revision of the document `ranked-terms`. Put 1 item on the
schedule for each page. Give the item the search term as the field `search-term`.
Give it the title of the page as the field `title`. The type needs both fields. Write into the item what the ranked
list says about the term: its searches, what ranks now, and the gap. The owner of the first stage starts from that
text.
