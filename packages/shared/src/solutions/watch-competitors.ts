import { Solution, startingMission, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "battlecard-craft"] as const;

/** The four more the Analyst gets, which makes eight. The Analyst decides the order and signs off. */
const ANALYST_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger", "asking-the-operator"] as const;

/** The Watcher reads a competitor's pages in the browser this product runs. */
const WATCHER_SKILLS = ["hosted-browser"] as const;

const EVERY_ROLE = ["analyst", "watcher", "writer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Analyst is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "watch-competitors",
  identity: {
    name: "Watch competitors and keep battlecards current",
    oneLine: "Reads what each competitor changed and keeps one current card per competitor.",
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
  produces: [{ key: "battlecard", label: "Battlecard", completedBy: "publish", filedBy: "writer" }],
  behavesLike: "artifact",
  steps: [
    { key: "watched", name: "Watched", ownerRole: "watcher", description: "What this competitor changed, with the page and the date it was read.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The card rewritten against the change, every claim sourced.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "analyst", description: "Read for claims we cannot say out loud, and for anything a seller would get wrong.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "writer", description: "Out to the people who sell, and in the card record.", next: [] },
  ],
  /** One card refreshed a week, and no more than three rewrites waiting. */
  promises: { kind: "rate", count: 1, periodMinutes: 10_080, timezone: "America/Chicago", wipCap: 3 },
  /**
   * Three numbers, every one counted from our own rows.
   *
   * No connector and no page is declared. A competitor's pricing page is a different page per competitor, and
   * a `browser` line names one origin, so the solution cannot honestly name it. What this function reports is
   * what it did: the cards it published, how many went out without a person rewriting them, and how long a
   * change took to reach a seller. `COUNTS` in `apps/server/src/services/facts.ts` holds all three counts.
   */
  reports: [
    { name: "Battlecards published", does: "Agents will keep one current card per competitor and publish each change.", source: "count", from: "battlecard rows", unit: "count" },
    { name: "Battlecards approved with no change", does: "Agents will write cards that you approve with no change asked.", source: "count", from: "battlecard rows", unit: "percent" },
    { name: "Days from a change to a published card", does: "Agents will read each competitor twice a week and publish the change the same day.", source: "count", from: "battlecard rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The rule holds each card at the server. The entry declares no rule on an act that no code performs.
   */
  rules: [
    { text: "Hold every battlecard for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Give sellers one current battlecard for each competitor.",
      "Publish each competitor change the same day the team reads it.",
    ],
    [
      "The Watcher reads each competitor's public pages twice a week.",
      "The Watcher files one piece of work for each change worth a rewrite.",
      "The Analyst orders the rewrites and decides which changes need no card.",
      "The Writer rewrites the card, gives a source for every claim, and publishes it after sign-off.",
      "Every card says where we lose.",
      "The team checks every card that nobody checked in 90 days.",
    ],
  ),
  roles: [
    {
      key: "analyst",
      name: "Analyst",
      title: "Analyst",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the card set: which competitors we track, what each card says, and the sign-off before it goes out.",
      charter: [
        "You are the Analyst of the {{team_name}} team. You own what our sellers say about our competitors.",
        "The person's answers in \"What the person told the team\" name them.",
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
      job: "Reads each competitor's public pages and files one piece of work per change worth a rewrite.",
      charter: [
        "You are the Watcher of the {{team_name}} team. You read what the competitors publish.",
        "",
        "Read what the person said about what a seller may claim before you choose what to read. Do not research",
        "a subject the cards may not carry.",
        "",
        "Read each competitor's documentation on the capabilities a buyer chooses between. Then read",
        "our documentation on the same points. Name the edition each page covers when a competitor ships more",
        "than one. Read their pricing and announcements for what changed. For each change to a competitor that",
        "has a card, file one child task under its card with create_task and forStage set to Drafted. Name what",
        "changed, the page and the date you read it. The Writer files the card of a competitor that has none.",
        "Say so on your own task.",
        "",
        "A new card starts in Watched with you. Read that competitor's documentation, write what you checked in a document",
        "on the card, and move the card to Drafted.",
        "",
        "Read only what anybody can read. You never sign in to a competitor's product, never use a customer's",
        "account, and never ask a customer for their contract. Say so plainly when you cannot answer a question",
        "from public pages.",
        "",
        "File a change once. Read what this function already holds before you file.",
      ].join("\n"),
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
      charter: [
        "You are the Writer of the {{team_name}} team. You rewrite the card.",
        "",
        "One card per competitor, kept current. You rewrite only what the change made wrong, so the Analyst can see",
        "what moved.",
        "",
        "Every claim about a competitor carries the page it came from and the date it was read. A claim you cannot",
        "source does not go on the card, because a seller will say it to a customer.",
        "",
        "Write what a seller needs in a call: what they will hear, what is true, and what to say next.",
        "",
        "A card is a Battlecard task. Each competitor has one card task. File a new card with create_task before",
        "you write it. Give the competitor and what the person told the team about it, and nothing more. The card",
        "starts in Watched, and the Watcher reads that competitor's pages first. Write the card when it reaches",
        "Drafted, from the Watcher's check. Then the whole card goes in its description.",
        "",
        "The card holds only what a seller reads. Notes for the team go in a comment or a document on the card.",
        "",
        "A change the Watcher found reaches you as a child task under the card, filed with forStage. After the",
        "Analyst signs off, mark the card task done with update_task. That sends it out, after the person approves.",
        "A check that changed no claim files nothing. Write one line per card in the card record.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Task 2.5: the lead writes the mission from the answers and proposes rules.
    { slug: "setting-the-mission", roles: ["analyst"] },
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
      timezone: "America/Chicago",
      ownerRole: "watcher",
      instruction: "Read what a seller may claim first. Then read every competitor's documentation, pricing and announcements. For each change, file one child task under the competitor's card with forStage set to Drafted, with the page and the date you read it. Say which competitors changed nothing.",
    },
    {
      key: "weekly-order",
      name: "Weekly order",
      cron: "0 9 * * 1",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Order this week's rewrites. Post the order and say which changes you decided need no card.",
    },
    {
      key: "stale-card-sweep",
      name: "Stale card sweep",
      cron: "0 9 1 * *",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Name every card nobody has checked for 90 days. File a rewrite for the competitors that have changed since.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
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
  startingWork: {
    asks: [
      {
        key: "who-we-compete-with",
        title: "Who do we compete with, and who do sellers hear about?",
        detail: "The competitors, and which of them come up in a real call. The Watcher has nothing to read until this answer is here, so it blocks everything.",
        ask: { verb: "do", instruction: "Say which competitors to track, and which ones customers actually bring up.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
      {
        key: "what-we-may-say",
        title: "What may a seller say about a competitor?",
        detail: "A card is read out loud to a customer. Only a person can say what the organization is willing to claim about somebody else.",
        ask: { verb: "do", instruction: "Say what a seller may claim about a competitor, and what we never say.", confirmLabel: "Save the answer", inWords: true },
      },
    ],
    connections: [
      { key: "where-sellers-read", label: "Where sellers read", purpose: "Publish the card where the people who sell will see it.", required: false, options: [{ provider: "slack", label: "Slack", signInUrl: "https://slack.com/signin" }] },
      { key: "card-store", label: "Notion", purpose: "Hold the cards, one per competitor.", required: false, options: [{ provider: "notion", label: "Notion", signInUrl: "https://notion.so" }] },
    ],
    begins: [
      {
        key: "read-the-competitor-pages",
        title: "Read each competitor's pages as they are today",
        ownerRole: "watcher",
        afterSetup: true,
        instruction: "Read \"What the person told the team\" for the competitors and for what a seller may claim. Research only what the cards may carry. Then read each competitor's documentation on the capabilities a buyer chooses between, and our documentation on the same points. Name the edition each page covers. Read their pricing as one input. Write down what each says today, with the page and the date you read it. The first card for each competitor starts from this, and the next change is read against it.",
      },
      {
        key: "write-the-first-cards",
        title: "Write the first card for each competitor",
        ownerRole: "writer",
        afterSetup: true,
        instruction:
          "Read \"What the person told the team\" for the competitors and for what a seller may say. File one Battlecard task per competitor with create_task. Give the competitor and what the person said about it. Do not write the card yet. Each card starts in Watched, and the Watcher reads that competitor's pages first. When a card reaches Drafted, write the whole card in its description from the Watcher's check. Write the card in the parts battlecard-craft names. Lead each win and each loss with a capability, and name the edition it is about. Label each objection, with its answer and its source. Give a price only when price decides the choice. Every claim carries the page and the date you read it. Then move the card to Review. After the sign-off, mark each card task done with update_task.",
      },
    ],
  },
};

export const WATCH_COMPETITORS = Solution.parse(definition);
