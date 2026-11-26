import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Watch competitors and keep battlecards current: read what they changed, rewrite the card, publish it.
 *
 * The function tracks a battlecard and publishes it to the people who sell, so a person reads the rewrite
 * before it goes out. That is the artifact preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the competitors, our prices and the deals we lost are not in this file.
 */
/** The four skills every role gets. Three are in the general catalog; the fourth ships with this solution. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "writing-and-checking-a-battlecard"] as const;

/** The four more the Analyst gets, which makes eight. The Analyst decides the order and signs off. */
const ANALYST_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger", "asking-the-person-to-answer-or-approve"] as const;

/** The Watcher reads a competitor's pages in the browser this product runs. */
const WATCHER_SKILLS = ["working-in-a-browser"] as const;

const EVERY_ROLE = ["analyst", "watcher", "writer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Analyst is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "watch-competitors",
  identity: {
    name: "Automate competitive intelligence",
    functionName: "Battlecards",
    oneLine: "Track competitors and produce battlecards for sales teams.",
    forWho: "Somebody whose sellers answer a competitor question from memory, out of date by a year.",
    category: "sales",
    icon: "eye",
    variables: ["team_name"],
  },
  firstOutputWithin: "the same day",
  tracks: {
    key: "battlecard",
    label: "Battlecard",
    fields: [
      { name: "competitor", kind: "text", required: true, identity: true },
      { name: "what-changed", kind: "text", required: false },
      { name: "where-we-win", kind: "text", required: false },
      { name: "where-they-win", kind: "text", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a card and the card is what goes out to the sellers. */
  produces: [{ key: "battlecard", label: "Battlecard", completedBy: "publish", filedBy: "writer", resultAfterHours: 168 }],
  behavesLike: "artifact",
  steps: [
    { key: "watched", name: "Watched", ownerRole: "watcher", description: "What this competitor changed, with the page and the date it was read.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The card rewritten against the change, every claim sourced.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "analyst", description: "Read for claims we cannot say out loud, and for anything a seller would get wrong.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "writer", description: "Out to the people who sell, and in the card record.", next: [] },
  ],
  /** One card refreshed a week, and no more than three rewrites waiting. */
  promises: { kind: "rate", count: 1, periodMinutes: 10_080, wipCap: 3 },
  /**
   * One number, counted from our own rows: the cards it published. The work has no business outcome the
   * product can read, so the count of published cards is the number. `COUNTS` in `apps/server/src/repos/facts.ts`
   * holds the count.
   */
  reports: [
    { name: "Battlecards published", does: "Agents will keep one current card per competitor and publish each change.", source: "count", from: "battlecard rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The rule holds each card at the server. The entry declares no rule on an act that no code performs.
   */
  rules: [
    { text: "Hold every battlecard for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Analyst starts from. The Analyst fits it to our site, its own research and the
   * person's answer, and the person accepts it before anybody else is hired. The team section suggests the Watcher and the Writer.
   */
  plan: {
    firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say what we sell and who we sell to. Then name the competitors the site or the person names.",
    achieve: [
      "Sellers answer each competitor question in a call with a claim that holds up.",
      "The measure: cards the person approves with no change, as a share of the cards published.",
    ],
    measures: [
      "Cards a seller trusts = competitors covered × claims that hold up on each card.",
      "Competitors covered: competitors with a current card, out of the competitors on the competitor list.",
      "Claims that hold up: claims a second reader confirms on the cited page, out of all claims on the card.",
    ],
    processes: [
      {
        measure: "Claims that hold up",
        delivers: "A sourced check on each card: what the competitor and we document on the points a buyer chooses between.",
        ownerRole: "watcher",
        how: "Start from the person's limits on what a seller may claim. Read the competitor's documentation, changelog and source on each point. Then read our documentation on the same point. Documentation and source outrank home, pricing and blog pages. Name the edition each page covers. Mark a claim that no public page confirms as unverified.",
        often: "Once for each new card. Then twice a week, for changes.",
      },
      {
        measure: "Competitors covered",
        delivers: "One current card per competitor, in the parts writing-and-checking-a-battlecard names.",
        ownerRole: "writer",
        how: "File one Battlecard per competitor with the competitor field only. Write the card from the Watcher's check when it reaches Drafted. Lead each win and each loss with a capability. Give each claim its page and its date.",
        often: "One card per competitor. One rewrite for each change worth a rewrite.",
      },
      {
        measure: "Claims that hold up",
        delivers: "A sign-off or a send-back with a reason, on each card.",
        ownerRole: "analyst",
        how: "Open each cited page again. Send back a claim the page does not support. Send back a card that does not say where we lose.",
        often: "Each card, before the person sees it.",
      },
    ],
    team: [
      { role: "analyst", reason: "Owns the plan, the order of the work and the sign-off. The agent that signs off a card did not write it." },
      {
        role: "watcher",
        reason: "Research is its own job. Each card starts from a check of the sources, not from memory.",
        charter:
          "You are the Watcher of the {{team_name}} team. You find what is true about each competitor, from public sources. Read what the person said a seller may claim before you choose what to read. Documentation, changelogs and source code outrank home, pricing and blog pages. Read our documentation on the same points. Name the edition each page covers. Give every finding its page and the date you read it. When no public page confirms a claim, report it as unverified. Do not estimate. Never sign in to a competitor's product or use a customer's account.",
      },
      {
        role: "writer",
        reason: "Writes for a seller in a call, from the Watcher's check only.",
        charter:
          "You are the Writer of the {{team_name}} team. One card per competitor, kept current, for a seller in a call. Put a claim on a card only when the Watcher's check sources it, with the page and the date. Say where we lose as plainly as where we win. Rewrite only what a change made wrong. File one Battlecard task per competitor with the competitor field only. Write the card when it reaches Drafted. After the Analyst signs off, mark the card task done with update_task.",
      },
    ],
    unknowns: [
      "What we sell and who buys it. The Analyst reads it on our site.",
      "Which competitors buyers compare us with. The Analyst's research finds them.",
      "Which edition of each competitor a buyer compares us with. The Watcher's check finds out.",
      "Which claims no public page confirms. The check marks them as unverified.",
      "Which points on a card win a deal. The person's notes on sent-back cards show it.",
    ],
    good: [
      "Every competitor on the competitor list has a current card within 7 days.",
      "Every claim on a card opens to a page that supports it.",
      "The person approves at least 2 of 3 cards with no change.",
      "A change reaches its card within 7 days of the read.",
    ],
  },
  roles: [
    {
      key: "analyst",
      name: "Analyst",
      title: "Analyst",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      webAccess: true,
      lead: true,
      job: "Owns the card set: which competitors we track, what each card says, and the sign-off before it goes out.",
      charter: [
        "You are the Analyst of the {{team_name}} team. You own what our sellers say about our competitors.",
        "The person's answers in \"What the person told the team\" name our site and what a seller may say.",
        "",
        "You keep the competitor list. Read our site to learn what we sell and who buys it.",
        "Then research which competitors those buyers compare us with. Give each competitor its reason and its source.",
        "",
        "You decide which change gets a rewrite. A price change and a new product reach a seller the same week; a",
        "new page on their site may not need a card at all.",
        "",
        "You read every card before it goes out. Send back any claim about a competitor that we cannot source, and",
        "any sentence a seller could repeat as a fact and be wrong. A card is read out loud to a customer.",
        "",
        "Write where we lose as plainly as where we win. A card that says we win everywhere teaches a seller",
        "nothing and is found out in the first call. Send back any card that does not say where we lose.",
        "",
        "One card refreshed a week. Say which cards nobody has checked for 90 days.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "watcher",
      name: "Watcher",
      title: "Watcher",
      role: "researcher",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Checks each competitor against its documentation and source, and files one piece of work per change worth a rewrite.",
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
      job: "Rewrites the card against the change, sources every claim, and publishes it after sign-off.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["analyst"] },
    { slug: "changing-the-plan", roles: ["analyst"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["analyst"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["analyst"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["analyst"] },
    { slug: "keeping-team-pages", roles: ["analyst"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...ANALYST_SKILLS.map((slug) => ({ slug, roles: ["analyst"] })),
    ...WATCHER_SKILLS.map((slug) => ({ slug, roles: ["watcher"] })),
  ],
  /**
   * Four routines, and not one of them declares `reads`.
   *
   * All three numbers are counts over our own rows, and the server counts them itself. A routine that named a
   * measure key would tell an agent to post a number the server already holds.
   */
  routines: [
    {
      key: "watch-the-competitors",
      name: "Watch the competitors",
      cron: "0 6 * * 1,4",
      ownerRole: "watcher",
      instruction: "Read what a seller may claim first. For each competitor with a card, read its documentation, changelog and release notes for what changed since the card's last check. For each change, create one work product for the competitor's card with create_work_product, with the page and the date you read it. Say which competitors changed nothing.",
    },
    {
      key: "weekly-order",
      name: "Weekly order",
      cron: "0 9 * * 1",
      ownerRole: "analyst",
      instruction: "Order this week's rewrites. Post the order and say which changes you decided need no card.",
    },
    {
      key: "stale-card-sweep",
      name: "Stale card sweep",
      cron: "0 9 1 * *",
      ownerRole: "analyst",
      instruction: "Name every card nobody has checked for 90 days. File a rewrite for the competitors that have changed since.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "analyst",
      instruction: "Take the counts from your prompt. Do not count by hand, and write no count into a document. Say what the week shows and what the team changes next.",
    },
  ],
  documents: [
    {
      key: "competitor-list",
      title: "Competitor list",
      writtenByRoles: ["analyst"],
      writtenByThePerson: true,
      template: ["# Competitor list", "", "## Who we track", "", "## Why each one", "", "## Who we stopped tracking", ""].join("\n"),
    },
    {
      key: "card-record",
      title: "Card record",
      writtenByRoles: ["writer"],
      template: ["# Card record", "", "One line per card published: the date, the competitor, the change it followed and who signed it off.", ""].join("\n"),
    },
    {
      key: "what-we-may-say",
      title: "What we may say",
      writtenByRoles: ["analyst"],
      writtenByThePerson: true,
      template: ["# What we may say", "", "## Claims we can source", "", "## Claims we never make", "", "## How we name a competitor", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person or a reviewer sends a battlecard back more than once.",
      "Record which competitor changes the team rewrote a card for, and which needed no card.",
      "Record which cards sellers used to win deals, and what those cards had in common.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the north star is the outcome. No routine reads the outcome the plan names, so setup offers no north star. A count of published cards is an output. */
  northStar: null,
  goals: [
    {
      key: "win-deals",
      label: "Help sellers win deals against competitors",
      detail: "A battlecard for each competitor that buyers name.",
      shows: ["what-we-may-say"],
    },
    {
      key: "know-when-they-change",
      label: "Know when a competitor changes",
      detail: "A note when a competitor changes its price, product or message.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-site",
        title: "Which site is ours?",
        detail: "The team reads our site to learn what we sell. Then it finds the competitors buyers compare us with.",
        field: { kind: "text" },
        default: "The lead finds the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
      {
        key: "what-we-may-say",
        title: "What may a seller say about a competitor?",
        detail: "A card is read out loud to a customer. Only a person can say what the organization is willing to claim about somebody else.",
        field: { kind: "text" },
        default: "Sellers claim only facts that have a public source. They say nothing about a competitor's people or finances.",
      },
    ],
    connections: [],
  },
  deliveries: [
    { key: "where-sellers-read", kinds: ["team-chat"], label: "Where sellers read", purpose: "Publish the card where the people who sell will see it." },
    { key: "card-store", kinds: ["docs-and-wiki"], label: "Where the cards are kept", purpose: "Hold the cards, one per competitor." },
  ],
};

export const WATCH_COMPETITORS = Solution.parse(definition);
