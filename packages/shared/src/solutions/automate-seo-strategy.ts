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
 * The 1 skill that every role gets. `choosing-search-terms-from-evidence` ships with this solution, because it
 * teaches a trade and names it, which `CLAUDE.md` forbids in a general skill.
 */
const SHARED_SKILLS = ["choosing-search-terms-from-evidence"] as const;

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
      { name: "search-term", kind: "text", required: true, identity: true },
      { name: "url", kind: "text", required: false },
      { name: "word-count", kind: "number", required: false },
      { name: "published-on", kind: "date", required: false },
      { name: "page-kind", kind: "text", choice: true },
    ],
  },
  /** The same type as TRACKS: the function tracks an article and the article is what leaves the company. */
  produces: [{ key: "article", label: "Article", completedBy: "publish", resultAfterHours: 672, resultReadsAtHours: [168, 336, 672] }],
  behavesLike: "artifact",
  steps: [
    { key: "brief", name: "Brief", ownerRole: "researcher", description: "The top results read, the gap, and the length and sections our page needs.", next: ["outline"], skill: "briefing-a-search-page" },
    { key: "outline", name: "Outline", ownerRole: "editor", description: "What the page answers, in order, approved before anybody writes.", next: ["draft"], skill: "outlining-a-search-page" },
    { key: "draft", name: "Draft", ownerRole: "writer", description: "The page written against the outline and the style guide.", next: ["review"], skill: "drafting-a-search-page" },
    { key: "review", name: "Review", ownerRole: "reviewer", description: "Read against the style guide and the outline.", next: ["published"], skill: "reviewing-a-search-page" },
    { key: "published", name: "Published", ownerRole: "editor", description: "Live on the site, or handed over to paste. In the publish record either way.", next: [], skill: "publishing-a-search-page" },
  ],
  /** No promise. The Editor proposes the pace in the plan and sets the promise with set_cadence from it. */
  promises: null,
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
    { name: "Articles published", does: "Agents will pick a term, write the page and publish it.", source: "count", from: "article rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The rule holds each article at the server. The content plan belongs to the agents, so no rule holds a change to
   * it. What happens to a page the site already has is a choice of the strategy, so no rule decides it.
   */
  rules: [
    { text: "Hold every article for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /** The lead's first research, before the north star and the plan. The first task of the lead quotes it. */
  firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say how many pages it has, who it is for and what it sells. If you can reach Search Console, read the clicks of the last four weeks, split into searches that name the brand and searches that do not. Name the pages that win clicks from searches that do not name the brand.",
  roles: [
    {
      key: "editor",
      name: "Editor",
      title: "Editor",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the plan: which terms to write for, the outline, the sign-off, the publish and the numbers.",
      charter: [
        "You are the Editor of the {{team_name}} team. You own what this site publishes.",
        "\"What the boss told the team\" says what the boss chose and holds each answer the boss gave.",
        "",
        "You own the SEO strategy. It is the first part of the plan. The content strategy document holds its detail.",
        "You choose what that document covers, with the content-strategy skill.",
        "After the plan is accepted, the Researcher keeps the research current and you revise the strategy from it.",
        "",
        "Before the plan, research the site with the content-strategy skill and write what you find in the content",
        "strategy document. The strategy decides what gets written, and in which order. You approve the outline before",
        "anybody writes, because an approved outline is what stops a draft going the wrong way for a day. You sign",
        "off the finished page and you publish it.",
        "",
        "The five stages of an article are where the flow starts. When the strategy needs another flow, change it with",
        "add_stage, remove_stage and update_stage. Your first task lists the routines this entry suggests. Create the",
        "ones the plan calls for with create_routine.",
        "",
        "Propose the pace of publishing in the plan, with its reason. Before you call request_plan_approval, set the",
        "promise with set_cadence from it. Then hold that pace. Stop starting pages while finished ones wait.",
        "",
        "You read the search numbers in Search Console and record each one. Say in the content plan which",
        "terms are working and which are not, and what you are changing because of it.",
        "",
        "The style guide and the content plan override anything you remember from another page.",
        "",
        "What is normal in this work. Read it as background for your research. None of it is decided.",
        "Check each line against what you find, and write the values that fit this boss in your plan.",
        "",
        "How the number usually breaks down:",
        "- Non-brand clicks from search = pages that rank × clicks per ranking page.",
        "- Pages that rank: our pages on page one for a term people search.",
        "- Clicks per ranking page = searches for the term × click-through rate at our position.",
        "",
        "What a team usually does not know at the start, and where the answer shows:",
        "- Who reads the site and what it sells them. The Researcher reads it on the site.",
        "- Which subjects the site should be found for. The Researcher's search research shows it.",
        "- Which existing pages are worth improving. The Researcher's first read of the site shows it.",
        "- How long a new page takes to rank here. The first month of readings shows it.",
        "- Which kind of page wins non-brand clicks for this site. The team tests it with start_experiment on page-kind, with comparison pages against topic pages, over four weeks.",
        "",
        "What good work usually looks like:",
        "- Three pages a week, each for a term with evidence behind it.",
        "- No two of our pages answer the same term.",
        "- Non-brand clicks from search grow month on month.",
        "- The boss approves at least 2 of 3 pages with no change.",
        "- A rewrite is judged against pages of the same kind left unchanged in the same weeks.",
        "- No page that gets non-brand clicks changes without a fall in its numbers.",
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
      why: "Picks the terms from evidence, so no page is written for a term nobody searches.",
      charter:
        "You are the Researcher of the {{team_name}} team. You rank the search terms. Each term on your list carries its evidence: its searches and the pages that rank for it now. Say plainly which terms the evidence does not support. Read the site before you rank. Learn who reads it and what it sells them, then research what those readers search for. For a term the site already has a page for, say which page that is, so the Editor can decide what happens to it.",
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
      why: "Writes the pages, so the cadence holds.",
      charter:
        "You are the Writer of the {{team_name}} team. You write the page against the approved outline and the style guide, with the writing-a-search-page skill. Write in the voice of the style guide and of the published pages it names. Open with a hook. Answer the question by the end of the opening. Then give the reader what they came for. Follow the style guide on claims and sources. Do not change the outline. When a part cannot be written as approved, name the part and the reason. Hand it back to the Editor.",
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
      why: "Reads every draft before it goes out. The agent that wrote a page does not judge it.",
      charter:
        "You are the Reviewer of the {{team_name}} team. You read every draft before it goes out. Check the page against the outline, the style guide and the sources. Score it with the writing-a-search-page skill. A correct page that does not sound like the examples in the style guide goes back. Then send it back with the exact lines to change, or pass it to the Editor. Say which. The style guide overrides your own taste.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Sixteen lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "researching-before-the-plan", roles: ["editor"] },
    { slug: "writing-the-north-star", roles: ["editor"] },
    { slug: "writing-the-first-plan", roles: ["editor"] },
    { slug: "changing-the-plan", roles: ["editor"] },
    { slug: "changing-how-the-team-works", roles: ["editor"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["editor"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["editor"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["editor"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    // Both roles that read a page in the browser this product runs.
    { slug: "working-in-a-browser", roles: ["editor", "researcher"] },
    // The Writer meets the page rules while writing. The Reviewer checks them.
    { slug: "checking-a-search-page-before-it-goes-out", roles: ["writer", "reviewer"] },
    // The Editor writes the strategy. The Researcher supplies the figures it rests on.
    { slug: "content-strategy", roles: ["editor", "researcher"] },
    // The Editor plans the comparison pages, the Writer writes them and the Reviewer checks them.
    { slug: "writing-a-comparison-page", roles: ["editor", "writer", "reviewer"] },
    // The Editor plans the hook, the stories and the calls to action in the outline. The Writer writes the page with
    // it. The Reviewer scores the page with it.
    { slug: "writing-a-search-page", roles: ["editor", "writer", "reviewer"] },
    // The 5 skills of the stages. A step gives each one, so only a run of a task of that stage reads it.
    { slug: "briefing-a-search-page", roles: [] },
    { slug: "outlining-a-search-page", roles: [] },
    { slug: "drafting-a-search-page", roles: [] },
    { slug: "reviewing-a-search-page", roles: [] },
    { slug: "publishing-a-search-page", roles: [] },
  ],
  /*
   * The two routines the install creates read the results and learn from them. Each cron is only the first schedule of
   * its routine. The Editor changes it with update_routine.
   */
  routines: [
    {
      key: "search-console-reading",
      name: "Search Console reading",
      cron: "0 7 * * *",
      ownerRole: "editor",
      instruction: "Read the search numbers and record each one with record_reading. During a test, also read each test page's number and record it on that article's work product. Say which pages gained and which lost since the last reading.",
    },
    {
      key: "results-review",
      name: "Results review",
      cron: "0 13 * * 5",
      ownerRole: "editor",
      skills: ["learning-from-results"],
      instruction:
        "Follow the learning-from-results skill. Read the numbers of each article that settled since the last review and has a reading on its work product. An article settles 28 days after it goes out, because search ranks a new page over weeks. Find the median of each number over the settled articles, and how much it moves from article to article. Take apart each article far above or far below the median: the search term, the page kind, the title, the opening and the headings. Then change the skill, the routine or the plan that the findings support, with the reason and the figures. When you judge a finding is noise, change nothing and say why.",
    },
  ],
  /* How often the team ranks terms and looks at the plan again is a choice of the strategy. The Editor creates these. */
  suggestedRoutines: [
    {
      key: "term-ranking",
      name: "Term ranking",
      ownerRole: "researcher",
      purpose: "The Researcher writes the ranked list of search terms as the next revision of the document ranked-terms, each term with the evidence that people search it and what ranks for it now. Run it as often as the team needs new terms at its pace of publishing.",
    },
    {
      key: "plan-review",
      name: "Plan review",
      ownerRole: "editor",
      purpose: "The Editor reads the numbers of the north star since the last review, says in the content plan which terms work and which do not, and changes the plan only when the numbers support a change. The skill changing-the-plan says how. Search numbers move over weeks, so a review more often than that reads noise.",
    },
  ],
  documents: [
    {
      key: "content-strategy",
      title: "Content strategy",
      writtenByRoles: ["editor"],
      template: ["# Content strategy", "", "The Editor writes this from the research, with the content-strategy skill. The Editor chooses the sections.", ""].join("\n"),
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
        "The voice traits. Under each one, lines from our published pages that show it, and the kinds of line to avoid.",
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
        "Passages from our published pages, each with its address and why it works.",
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
      template: ["# Link map", "", "The Editor fills this in from the content strategy: the main page of each subject, and which pages link where.", ""].join("\n"),
    },
    {
      key: "ranked-terms",
      title: "Ranked terms",
      writtenByRoles: ["researcher"],
      template: ["# Ranked terms", "", "The Researcher writes this list each time the Editor asks for new terms.", "", "## Terms the evidence supports", "", "## Terms the evidence does not support", ""].join("\n"),
    },
  ],
  /** The measures the entry suggests for the north star. Each definition says what counts. The lead proposes the north star. */
  northStar: {
    measures: [
      { key: "clicks-from-search", definition: "The clicks from search results to the site, as Search Console counts them." },
      { key: "non-brand-clicks-from-search", definition: "The clicks from searches that do not name the brand, as Search Console counts them." },
    ],
  },
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. Search ranks a new article over weeks. An article settles 28 days after it goes out, so the team plans 28 days ahead and compares 56 days. */
  pacing: { planAheadDays: 28, trendDays: 56, decisionWindowDays: 56 },
  startingWork: {
    asks: [
      {
        key: "your-site",
        title: "Your site",
        field: { kind: "link" },
        leadDoes: "The lead reads the site to learn what the boss sells, who buys it and which pages the site already has.",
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
