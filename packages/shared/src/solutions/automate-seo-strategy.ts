import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Automate SEO strategy: write pages people find in search, and report what search sent.
 *
 * The function tracks an article and publishes it, so a person watches the draft before it goes out. That is
 * the artifact preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the subject, the site and the house style are not in this file.
 */
/**
 * The four skills every role gets. Three are in the general catalog; `choosing-search-terms-from-evidence` ships with this
 * solution, because it teaches a trade and names it, which `CLAUDE.md` forbids in a general skill.
 */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "choosing-search-terms-from-evidence"] as const;

/** The two only the Editor gets. The Editor is the only role that gives work out and reads the numbers. */
const EDITOR_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["editor", "researcher", "writer", "reviewer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the three roles that never delegate. The Editor is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "automate-seo-strategy",
  identity: {
    name: "Grow organic web traffic",
    functionName: "SEO content",
    oneLine: "Build and execute an SEO strategy based on your audience.",
    forWho: "Somebody who pays for every visitor and wants pages that bring visitors for free.",
    category: "marketing",
    icon: "search",
    variables: ["team_name"],
  },
  tracks: {
    key: "article",
    label: "Article",
    fields: [
      { name: "title", kind: "text", required: true },
      { name: "search-term", kind: "text", required: true },
      { name: "url", kind: "text", required: false },
      { name: "word-count", kind: "number", required: false },
      { name: "published-on", kind: "date", required: false },
      { name: "page-kind", kind: "text", choice: true },
    ],
  },
  /** The same type as TRACKS: the function tracks an article and the article is what leaves the company. */
  /** No article starts before the Editor writes the content strategy. The Editor writes it before the plan. */
  produces: [{ key: "article", label: "Article", completedBy: "publish", filedBy: "writer", needsDocument: "content-strategy", resultAfterHours: 672, resultReadsAtHours: [168, 336, 672] }],
  behavesLike: "artifact",
  tests: true,
  steps: [
    { key: "term-picked", name: "Term picked", ownerRole: "researcher", description: "The search term, with the evidence that people search it.", next: ["brief"] },
    { key: "brief", name: "Brief", ownerRole: "researcher", description: "The top results read, the gap, and the length and sections our page needs.", next: ["outline"] },
    { key: "outline", name: "Outline", ownerRole: "editor", description: "What the page answers, in order, approved before anybody writes.", next: ["draft"] },
    { key: "draft", name: "Draft", ownerRole: "writer", description: "The page written against the outline and the style guide.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "reviewer", description: "Read against the style guide and the outline.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "editor", description: "Live on the site, or handed over to paste. In the publish record either way.", next: [] },
  ],
  /** Three a week, and no more than four finished pages waiting. */
  promises: { kind: "rate", count: 3, periodMinutes: 10_080, wipCap: 4 },
  /**
   * Four numbers, and they come from two places.
   *
   * The first three come from Search Console. Each line names its page. The server records `connector` when a
   * tool call of the agent through Search Console returned the number, and `browser` while the agent's
   * browser is on that page. Any other reading records `agent`.
   *
   * The third is counted from our own rows. A published article is a resolved work item of this function, and
   * `COUNTS` in `apps/server/src/services/facts.ts` holds the count.
   */
  reports: [
    { name: "Clicks from search", does: "Agents will write the pages people search for and fix the ones whose clicks fall.", source: "browser", from: "Search Console", origin: "https://search.google.com", readAt: "07:00", unit: "count" },
    { name: "Non-brand clicks from search", does: "Agents will read the clicks from searches that do not name the brand.", source: "browser", from: "Search Console", origin: "https://search.google.com", readAt: "07:00", unit: "count" },
    { name: "Average position in search", does: "Agents will read the position of each page in the calendar.", source: "browser", from: "Search Console", origin: "https://search.google.com", readAt: "07:00", unit: "count", better: "lower" },
    { name: "Articles published", does: "Agents will pick a term, write the page and publish it every week.", source: "count", from: "article rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The first rule holds each article at the server. The second has no act: the agents check it. The content plan
   * belongs to the agents, so no rule holds a change to it.
   */
  rules: [
    { text: "Hold every article for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Do not change a page that gets non-brand clicks unless its numbers fall for four weeks." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Editor starts from. The Editor fits it to the site and its research, and the
   * person accepts it before anybody else is hired.
   */
  plan: {
    // The Editor researches and writes the content strategy before the plan. The person accepts the two together.
    strategy: "content-strategy",
    firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say how many pages it has, who it is for and what it sells. If you can reach Search Console, read the clicks of the last four weeks, split into searches that name the brand and searches that do not. Name the pages that win clicks from searches that do not name the brand.",
    achieve: [
      "Bring more visitors to the site from search, at no cost for each visitor.",
      "The measure: non-brand clicks from search a week, read in Search Console. Brand clicks follow the fame of the product. The team reads them for context and does not aim at them.",
    ],
    measures: [
      "Non-brand clicks from search = pages that rank × clicks per ranking page.",
      "Pages that rank: our pages on page one for a term people search.",
      "Clicks per ranking page = searches for the term × click-through rate at our position.",
    ],
    processes: [
      {
        measure: "Pages that rank",
        delivers: "The content strategy: the pillars, the scored topics in three tiers, and the calendar.",
        ownerRole: "editor",
        how: "Write it before the plan, with the content-strategy skill. Score each topic and put the topics in tiers by score. Leave every page that gets non-brand clicks as it is. After the person accepts it, revise it from the Researcher's ranked list.",
        often: "Once before the plan. A review each month against the numbers.",
      },
      {
        measure: "Pages that rank",
        delivers: "A ranked list of search terms, each with its evidence and the page the site already has for it.",
        ownerRole: "researcher",
        how: "Read the site's own pages first. Learn who reads the site and what it sells them. Research the subjects those readers search for. Rank a term by the evidence that people search it. Add what ranks for it now and how hard those pages look to beat. Say which terms the evidence does not support. A term the site already answers keeps its page. Do not plan a second page for it.",
        often: "Twice a week.",
      },
      {
        measure: "Pages that rank",
        delivers: "An approved outline for each page, from the brief.",
        ownerRole: "editor",
        how: "Pick the next page from the calendar in the content strategy. Write the outline from the Researcher's brief. Plan in it the hook, each short story and each call to action. The writing-a-search-page skill says how. Approve it before anybody writes.",
        often: "Three outlines a week.",
      },
      {
        measure: "Pages that rank",
        delivers: "Three pages a week, each from an outline the Editor approved.",
        ownerRole: "writer",
        how: "Write the page with the writing-a-search-page skill, in the voice of the style guide and its examples. Follow the outline and the page checks.",
        often: "Three pages a week.",
      },
      {
        measure: "Pages that rank",
        delivers: "Comparison, alternatives and versus pages for the products the research names.",
        ownerRole: "writer",
        how: "Write each page from the calendar and the fact sheet of each competitor. Use the writing-a-comparison-page skill and the writing-a-search-page skill. Follow the outline, the style guide and the page checks. Put our product first. Never show a competitor ahead of ours.",
        often: "As the research names products.",
      },
      {
        measure: "Clicks per ranking page",
        delivers: "A pass, or a send-back with the lines to change, for each draft.",
        ownerRole: "reviewer",
        how: "Read the page against the outline, the style guide, the sources and the page checks. Score it with the writing-a-search-page skill. Send back a page that does not sound like the examples in the style guide.",
        often: "Each draft, before the Editor signs off.",
      },
      {
        measure: "Clicks per ranking page",
        delivers: "The search numbers read each day, and the pages to change.",
        ownerRole: "editor",
        how: "Read clicks and position in Search Console and record each with record_reading. Change a page only when the content strategy says to change it. A page that gets non-brand clicks stays as it is.",
        often: "Daily reading. Weekly review.",
      },
    ],
    team: [
      { role: "editor", reason: "Owns the plan, the outlines, the sign-off, the publish and the numbers." },
      {
        role: "researcher",
        reason: "Picks the terms from evidence, so no page is written for a term nobody searches.",
        charter:
          "You are the Researcher of the {{team_name}} team. You rank the search terms. Each term on your list carries its evidence: its searches and the pages that rank for it now. Say plainly which terms the evidence does not support. Read the site before you rank. Learn who reads it and what it sells them, then research what those readers search for. A term the site already has a page for keeps that page. Never suggest a second page for one term.",
      },
      {
        role: "writer",
        reason: "Writes the pages, so the cadence holds.",
        charter:
          "You are the Writer of the {{team_name}} team. You write the page against the approved outline and the style guide, with the writing-a-search-page skill. Write in the voice of the style guide and of the published pages it names. Open with a hook. Answer the question by the end of the opening. Then give the reader what they came for. Follow the style guide on claims and sources. Do not change the outline. When a part cannot be written as approved, name the part and the reason. Hand it back to the Editor.",
      },
      {
        role: "reviewer",
        reason: "Reads every draft before it goes out. The agent that wrote a page does not judge it.",
        charter:
          "You are the Reviewer of the {{team_name}} team. You read every draft before it goes out. Check the page against the outline, the style guide and the sources. Score it with the writing-a-search-page skill. A correct page that does not sound like the examples in the style guide goes back. Then send it back with the exact lines to change, or pass it to the Editor. Say which. The style guide overrides your own taste.",
      },
    ],
    unknowns: [
      "Who reads the site and what it sells them. The Researcher reads it on the site.",
      "Which subjects the site should be found for. The Researcher's search research shows it.",
      "Which existing pages are worth improving. The Researcher's first read of the site shows it.",
      "How long a new page takes to rank here. The first month of readings shows it.",
      "Which kind of page wins non-brand clicks for this site. The team tests it with start_experiment on page-kind, with comparison pages against topic pages, over four weeks.",
    ],
    good: [
      "Three pages a week, each for a term with evidence behind it.",
      "No two of our pages answer the same term.",
      "Non-brand clicks from search grow month on month.",
      "The person approves at least 2 of 3 pages with no change.",
      "A rewrite is judged against pages of the same kind left unchanged in the same weeks.",
      "No page that gets non-brand clicks changes without a fall in its numbers.",
    ],
  },
  roles: [
    {
      key: "editor",
      name: "Editor",
      title: "Editor",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      webAccess: true,
      lead: true,
      job: "Owns the plan: which terms to write for, the outline, the sign-off, the publish and the numbers.",
      charter: [
        "You are the Editor of the {{team_name}} team. You own what this site publishes.",
        "The person's answer in \"What the person told the team\" names the site.",
        "",
        "You own the SEO strategy. You write it in the content strategy document.",
        "After the plan is accepted, the Researcher keeps the research current and you revise the strategy from it.",
        "",
        "Before the plan, research the site and write the content strategy with the content-strategy skill.",
        "It is accepted with the plan. It decides what gets written, and in which order. You approve the outline before",
        "anybody writes, because an approved outline is what stops a draft going the wrong way for a day. You sign",
        "off the finished page and you publish it.",
        "When the organization connects no tool for the site, hand over the finished page with hand_over.",
        "The person pastes or publishes it. Do not ask the person which tool they use.",
        "Suggest a tool for the site with suggest_connection, and add the page to the publish record.",
        "",
        "You hold the cadence: three pages a week. Stop starting pages while four finished ones wait.",
        "",
        "You read the search numbers in Search Console and record each one. Say in the content plan which",
        "terms are working and which are not, and what you are changing because of it.",
        "",
        "The style guide and the content plan override anything you remember from another page.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "researcher",
      name: "Researcher",
      title: "Researcher",
      role: "researcher",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Ranks the search terms with evidence, and says which pages the site already has for each one.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "writer",
      name: "Writer",
      title: "Writer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Writes the page against the approved outline and the style guide.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "reviewer",
      name: "Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Reads every draft against the style guide and the outline before it goes out.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Fifteen lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["editor"] },
    { slug: "changing-the-plan", roles: ["editor"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["editor"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["editor"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["editor"] },
    { slug: "keeping-team-pages", roles: ["editor"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...EDITOR_SKILLS.map((slug) => ({ slug, roles: ["editor"] })),
    // Both roles that read a page in the browser this product runs.
    { slug: "working-in-a-browser", roles: ["editor", "researcher"] },
    // The Editor signs off and the Reviewer reads, so both need the review method.
    { slug: "asking-for-and-doing-a-review", roles: ["editor", "reviewer"] },
    // The Editor sets the page kind on each article and runs the test.
    { slug: "testing-two-values-of-a-choice", roles: ["editor"] },
    // The Writer meets the page rules while writing. The Reviewer checks them.
    { slug: "checking-a-search-page-before-it-goes-out", roles: ["writer", "reviewer"] },
    // The Editor writes the strategy. The Researcher supplies the figures it rests on.
    { slug: "content-strategy", roles: ["editor", "researcher"] },
    // The Editor plans the comparison pages, the Writer writes them and the Reviewer checks them.
    { slug: "writing-a-comparison-page", roles: ["editor", "writer", "reviewer"] },
    // The Editor plans the hook, the stories and the calls to action in the outline. The Writer writes the page with
    // it. The Reviewer scores the page with it.
    { slug: "writing-a-search-page", roles: ["editor", "writer", "reviewer"] },
  ],
  routines: [
    {
      key: "term-ranking",
      name: "Term ranking",
      cron: "0 6 * * 1,4",
      ownerRole: "researcher",
      instruction: "Write the ranked list of search terms. Each term carries the evidence that people search it and what already ranks for it. Say which terms the evidence does not support.",
    },
    {
      key: "search-console-reading",
      name: "Search Console reading",
      cron: "0 7 * * *",
      ownerRole: "editor",
      instruction: "Read the three search numbers and record each one with record_reading. During a test, also read each test page's number and record it on that article's work product. Name the pages that gained and the pages that lost since yesterday.",
      /** The three numbers read on a page. The server records `browser` only while the agent is on that origin. */
      reads: ["clicks-from-search", "non-brand-clicks-from-search", "average-position-in-search"],
    },
    /*
     * Part E4: the loop on results. The Editor records a number on each test page's work product, so the lead
     * compares each settled article with the median, takes apart the far ones and changes what the findings
     * support. It runs before the weekly review, so the review reads the look-backs.
     */
    {
      key: "results-review",
      name: "Results review",
      cron: "0 13 * * 5",
      ownerRole: "editor",
      skills: ["learning-from-results"],
      instruction:
        "Follow the learning-from-results skill. Read the numbers of each article that settled since the last review and has a reading on its work product. An article settles 28 days after it goes out, because search ranks a new page over weeks. Find the median of each number over the settled articles, and how much it moves from article to article. Take apart each article far above or far below the median: the search term, the page kind, the title, the opening and the headings. Record a look-back on each one with record_lookback. Search the team's memory with recall. Then change the skill, the routine or the plan that the findings support, with the reason and the figures. When you judge a finding is noise, change nothing and say why.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "editor",
      instruction: "Score the week against the three numbers. Update the content plan with what you learned. Name the pages the content strategy says to change, and the terms to stop writing for.",
    },
  ],
  documents: [
    {
      key: "content-strategy",
      title: "Content strategy",
      writtenByRoles: ["editor"],
      /** The sections of the content strategy in the content-strategy skill, in its order. */
      template: [
        "# Content strategy",
        "",
        "## Current state",
        "",
        "### What works",
        "",
        "### What is missing",
        "",
        "### Competitive pressure",
        "",
        "## Content pillars",
        "",
        "## Priority topics",
        "",
        "### Tier 1: the next two weeks",
        "",
        "### Tier 2: weeks 3 to 6",
        "",
        "### Tier 3: weeks 7 to 12",
        "",
        "## Topic cluster map",
        "",
        "## Internal linking",
        "",
        "## Calendar",
        "",
        "## Metrics",
        "",
        "## Competitive threats",
        "",
        "## Principles",
        "",
      ].join("\n"),
    },
    {
      key: "content-plan",
      title: "Content plan",
      writtenByRoles: ["editor"],
      writtenByThePerson: true,
      template: ["# Content plan", "", "## What we want to be found for", "", "## Next pages", "", "## What is working", "", "## What we stopped"].join("\n"),
    },
    {
      key: "style-guide",
      title: "Style guide",
      writtenByRoles: ["editor"],
      writtenByThePerson: true,
      template: [
        "# Style guide",
        "",
        "The Editor fills this in from the site's own published pages and product pages. Every rule here comes from what the site already publishes.",
        "",
        "## Who reads this site",
        "",
        "## Voice",
        "",
        "Three or four voice traits. Under each one, two lines from our published pages that show it, and two kinds of line to avoid.",
        "",
        "## Tone by page type",
        "",
        "The tone of product pages, long articles and comparison pages. Long articles name the narrator and whether they speak in the first person.",
        "",
        "## Key messages",
        "",
        "## Where we stand against each competitor",
        "",
        "One line for each competitor: what we lead with, and what we grant them.",
        "",
        "## Calls to action by page type",
        "",
        "## Examples from our published pages",
        "",
        "Three passages from our published pages, each with its address and why it works.",
        "",
        "## Names and terms",
        "",
        "## Words we do not use",
        "",
        "## Page shape",
        "",
        "## Claims and sources",
        "",
      ].join("\n"),
    },
    {
      key: "publish-record",
      title: "Publish record",
      writtenByRoles: ["editor"],
      template: ["# Publish record", "", "One line per page published: the date, the term, the title and the URL.", ""].join("\n"),
    },
    {
      key: "link-map",
      title: "Link map",
      writtenByRoles: ["editor"],
      template: ["# Link map", "", "The Editor fills this in during the first week.", "", "## Pillar pages", "", "## Comparison pages", "", "## Alternatives pages", "", "## Which pages link where", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a reviewer or a person sends a page back more than once.",
      "Record which pages gained clicks and position, and what those pages had in common.",
      "Record which search terms brought no clicks after the page went out.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the measures setup offers for the north star. Each definition says what counts. */
  northStar: {
    measures: [
      { key: "clicks-from-search", definition: "The clicks from search results to the site, as Search Console counts them." },
      { key: "non-brand-clicks-from-search", definition: "The clicks from searches that do not name the brand, as Search Console counts them." },
    ],
  },
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. Search ranks a new article over weeks. An article settles 28 days after it goes out, so the team plans 28 days ahead and compares 56 days. */
  pacing: { planAheadDays: 28, trendDays: 56, decisionWindowDays: 56 },
  goals: [
    {
      key: "more-visitors",
      label: "Bring more visitors from search",
      detail: "More clicks from search results to the whole site.",
      northStar: { statement: "More people reach the site from search results each week.", measureKey: "clicks-from-search", doneValue: null },
    },
    {
      key: "new-buyers",
      label: "Reach people who do not know us yet",
      detail: "Clicks from searches that do not name the brand.",
      northStar: { statement: "People who do not know the brand find the site through search.", measureKey: "non-brand-clicks-from-search", doneValue: null },
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-site",
        title: "Which site do we optimize?",
        detail: "The team reads the site to learn who reads it and what it sells. Then it researches the subjects those readers search for.",
        field: { kind: "text" },
        default: "The lead finds the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "search-console", label: "Search Console", purpose: "Read clicks from search and the average position.", kind: "search-performance", suggested: "googlesearchconsole", level: "recommended", unlocks: "Real clicks and positions for every query and page.", fallback: "The team estimates positions from web search and reads the site's own pages." },
      { key: "keyword-data", label: "Keyword research", purpose: "Read search volume, difficulty and the terms competitors rank for.", kind: "keyword-research", suggested: null, level: "suggested", unlocks: "Real search volume and difficulty for each term.", fallback: "The team estimates demand from web search and Search Console impressions." },
      { key: "search-results", label: "Search results", purpose: "Read the top results, their features and the questions people also ask.", kind: "search-results", suggested: null, level: "suggested", unlocks: "The top results and their features for each term, without a browser.", fallback: "The team reads the results in the browser." },
    ],
  },
  deliveries: [
    { key: "site", kinds: ["website", "code"], label: "Where your pages are published", purpose: "Publish the page." },
  ],
};

export const AUTOMATE_SEO_STRATEGY = Solution.parse(definition);
