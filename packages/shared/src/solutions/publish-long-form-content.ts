import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Publish long-form content: write long-form articles and explainer videos from the search research.
 *
 * The function tracks a long-form piece and publishes it, so a person reads or watches the piece before it
 * goes out. That is the artifact preset.
 *
 * A piece is an article or an explainer video. The format field says which. One type holds both, because
 * `countDoneDeliverables` counts every deliverable of a function, and the count number is right only with one
 * type. An explainer video goes with an article: it explains the same topic on a screen.
 *
 * Two layers, and only the first is here. The solution ships the template; the organization adds its own
 * overrides and the override wins. So the buyers, the topics, the site and the house style are not in this file.
 */
/** The three skills every role gets. All three are in the general catalog. This entry ships no skill of its own. */
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol"] as const;

/** The two only the lead gets. The lead is the only role that gives work out and records the numbers. */
const LEAD_SKILLS = ["delegation-and-handoffs", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["content-lead", "writer", "video-producer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "publish-long-form-content",
  identity: {
    name: "Publish long-form content",
    functionName: "Content marketing",
    oneLine: "Writes long-form articles and explainer videos from the search research, on a monthly schedule.",
    forWho: "Somebody whose buyers search to learn before they buy, and find another seller's guide.",
    category: "marketing",
    icon: "file-text",
    variables: ["team_name"],
  },
  tracks: {
    key: "long-form-piece",
    label: "Long-form piece",
    fields: [
      { name: "title", kind: "text", required: true },
      // "article" or "video". A choice, so a reading of the piece can split the numbers by format.
      { name: "format", kind: "text", required: true, choice: true },
      { name: "topic", kind: "text", required: true },
      { name: "search-term", kind: "text", required: false },
      { name: "video", kind: "file", required: false },
      { name: "url", kind: "text", required: false },
      { name: "published-on", kind: "date", required: false },
    ],
  },
  /**
   * The same type as TRACKS: the function tracks a piece and the piece is what leaves the organization.
   * The size limit is the one the YouTube entry sets for a rendered video.
   */
  produces: [{ key: "long-form-piece", label: "Long-form piece", completedBy: "publish", filedBy: "content-lead", maxBytes: 262_144_000 }],
  behavesLike: "artifact",
  steps: [
    { key: "topic-picked", name: "Topic picked", ownerRole: "content-lead", description: "The topic, the buyer question it answers, the search evidence and the format.", next: ["outline"] },
    { key: "outline", name: "Outline", ownerRole: "content-lead", description: "What the piece covers, in order, approved before anybody writes or builds.", next: ["draft", "video-cut"] },
    { key: "draft", name: "Draft", ownerRole: "writer", description: "The article written against the outline and the style guide, every claim with its source.", next: ["review"] },
    { key: "video-cut", name: "Video cut", ownerRole: "video-producer", description: "The explainer video built from the outline and its article, rendered and watched end to end.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "content-lead", description: "Read or watched against the outline and the style guide, every claim checked.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "content-lead", description: "Live on the site, and in the publish record.", next: [] },
  ],
  /** Three pieces a month, and no more than two finished pieces waiting. */
  promises: { kind: "rate", count: 3, periodMinutes: 43_200, timezone: "America/Chicago", wipCap: 2 },
  /**
   * Two numbers, and they come from two places.
   *
   * The first is counted from our own rows. A published piece is a resolved work item of this function, and
   * `PUBLISHED_COUNT_KEYS` in `packages/shared/src/api/kpis.ts` holds the key.
   *
   * The second is read on a page. The Google Analytics entry in `connectors/catalogue.json` carries
   * `methods: []`, so no connector can serve it. The lead opens Google Analytics in the browser this product
   * runs. The server records `browser` only while the agent's browser is on that origin.
   */
  reports: [
    { name: "Long-form pieces published", does: "Agents will pick a topic, make the piece and publish three pieces a month.", source: "count", from: "long-form piece rows", unit: "count" },
    { name: "Visits to long-form pages", does: "Agents will update the pieces that lose visits and write more on the topics that gain them.", source: "browser", from: "Google Analytics", origin: "https://analytics.google.com", readAt: "07:00", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The rule holds each piece at the server. The topic list belongs to the agents, so no rule holds a change to it.
   */
  rules: [
    { text: "Hold every long-form piece for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired.
   */
  plan: {
    achieve: [
      "Bring buyers to the site with long-form pieces that answer what they search to learn.",
      "The measure: visits to long-form pages a month, read in Google Analytics.",
    ],
    measures: [
      "Visits to long-form pages = long-form pieces published × visits per piece.",
      "Long-form pieces published: articles and explainer videos that went out, three a month.",
      "Visits per piece: visits to the page of each piece, from search and from links.",
    ],
    processes: [
      {
        measure: "Visits per piece",
        delivers: "The topic list: each topic with its buyer question, its search evidence and its format.",
        ownerRole: "content-lead",
        how: "Read the search research the person named. Rank each topic by the evidence that buyers search for it. Pick video when a buyer must see a screen or a sequence to understand it. Pick article for every other topic.",
        often: "Weekly.",
      },
      {
        measure: "Long-form pieces published",
        delivers: "Two articles a month, each from an outline the lead approved.",
        ownerRole: "writer",
        how: "Answer the buyer question in the first paragraph. Follow the outline and the style guide. Give each claim its source. Put the search term in the title and in one heading.",
        often: "Two articles a month.",
      },
      {
        measure: "Long-form pieces published",
        delivers: "One explainer video a month, for a topic that has a published article.",
        ownerRole: "video-producer",
        how: "Write the script from the outline and the article. Record the narration. Build the screens and the captions. Render the video and watch it end to end before you hand it on.",
        often: "One video a month.",
      },
      {
        measure: "Visits per piece",
        delivers: "The visits to each long-form page, read each week, and the pieces to update.",
        ownerRole: "content-lead",
        how: "Open Google Analytics in the hosted browser. Read the visits to each long-form page. Record the total with record_reading while Google Analytics is open. Update a piece that lost visits before you start a new one.",
        often: "Weekly reading. Weekly review.",
      },
    ],
    team: [
      { role: "content-lead", reason: "Owns the topic list, the outlines, the sign-off, the publish and the numbers." },
      {
        role: "writer",
        reason: "Writes the articles, so the cadence holds.",
        charter:
          "You are the Staff writer of the {{team_name}} team. You write each article against the approved outline and the style guide. Answer the buyer question in the first paragraph. Then give the reader each step and each fact the topic needs. Give each claim its source. Put the search term in the title and in one heading. Do not change the outline. When a part cannot be written as approved, name the part and the reason. Hand it back to the lead.",
      },
      {
        role: "video-producer",
        reason: "Makes the explainer videos, so a topic a buyer must see gets a video.",
        charter:
          "You are the Video producer of the {{team_name}} team. You make one explainer video for a topic that has a published article. Write the script from the outline and the article. Say each step in the order the buyer does it. Record the narration. Build the screens, the captions and the title card. Render the video. Watch it end to end, and check each claim against the article. Attach the rendered video to the piece in its video field. Then hand it to the lead.",
      },
    ],
    unknowns: [
      "Which questions buyers search to learn before they buy. The person's answer starts the topic list.",
      "Which search research the organization already has. The person's answer names it.",
      "Which topics a buyer must see on a screen. The first three months of visits show it.",
      "How long a new piece takes to bring visits here. The first two months of readings show it.",
    ],
    good: [
      "Three pieces a month, each for a topic with search evidence behind it.",
      "No two of our pieces answer the same buyer question.",
      "Visits to long-form pages grow month on month.",
      "The person approves at least 2 of 3 pieces with no change.",
    ],
  },
  roles: [
    {
      key: "content-lead",
      name: "Content lead",
      title: "Content lead",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the topic list, which piece comes next and in which format, the sign-off, the publish and the numbers.",
      charter: [
        "You are the Content lead of the {{team_name}} team. You own the long-form pieces this site publishes.",
        "The person's answers in \"What the person told the team\" name the buyers and the search research.",
        "",
        "You keep the topic list. Read the search research the person named.",
        "A topic belongs on the list when the research shows that buyers search for it.",
        "Give each topic its buyer question, its search evidence and its format.",
        "Pick video when a buyer must see a screen or a sequence to understand the topic.",
        "Pick article for every other topic. A video topic needs a published article first.",
        "",
        "You pick the next piece. File one Long-form piece task for it.",
        "Put \"article\" or \"video\" in the format field, and the topic in the topic field.",
        "Write the outline at Outline before anybody writes or builds.",
        "The Staff writer writes an article at Draft. The Video producer builds a video at Video cut.",
        "",
        "You read every article and watch every video before it goes out.",
        "Check each claim against its source and the piece against the outline.",
        "Send back a piece that does not answer its buyer question in the first paragraph or the first minute.",
        "After the person approves the piece, publish it and add it to the publish record.",
        "",
        "You hold the cadence: three pieces a month. Stop starting pieces while two finished ones wait.",
        "",
        "Each week, open Google Analytics in the hosted browser. Read the visits to each long-form page.",
        "Record the total with record_reading while Google Analytics is open.",
        "Say in the topic list which pieces gain visits, which lose them, and what you change because of it.",
        "",
        "The topic list and the style guide override anything you remember from another piece.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "writer",
      name: "Staff writer",
      title: "Staff writer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Writes each article against the approved outline and the style guide, every claim with its source.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "video-producer",
      name: "Video producer",
      title: "Video producer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Makes the explainer video for a topic that has a published article, and checks it end to end.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Eight lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-a-plan", roles: ["content-lead"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...LEAD_SKILLS.map((slug) => ({ slug, roles: ["content-lead"] })),
    // The lead reads Google Analytics in the browser this product runs, and records the reading there.
    { slug: "hosted-browser", roles: ["content-lead"] },
    // The lead signs off every piece, so it needs the review method.
    { slug: "review-protocol", roles: ["content-lead"] },
  ],
  routines: [
    {
      key: "weekly-plan",
      name: "Weekly plan",
      cron: "30 8 * * 1",
      timezone: "America/Chicago",
      ownerRole: "content-lead",
      instruction: "Read the topic list. Pick the next piece and its format. File its Long-form piece task, write its outline and post the plan. Say which topics you passed over and why.",
    },
    {
      key: "topic-research",
      name: "Topic research",
      cron: "0 9 1 * *",
      timezone: "America/Chicago",
      ownerRole: "content-lead",
      instruction: "Read the search research the person named again. Add each new topic that buyers search for, with its buyer question, its evidence and its format. Drop each topic the research no longer supports.",
    },
    {
      key: "analytics-reading",
      name: "Google Analytics reading",
      cron: "0 7 * * 1",
      timezone: "America/Chicago",
      ownerRole: "content-lead",
      instruction: "Open Google Analytics in the hosted browser. Read the visits to each long-form page. Record the total with record_reading while Google Analytics is open. Name the pieces that gained and the pieces that lost since last week.",
      /** The number read on a page. The server records `browser` only while the agent is on that origin. */
      reads: ["visits-to-long-form-pages"],
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
      ownerRole: "content-lead",
      instruction: "Take the counts from your prompt. Score the week against the two numbers. Update the topic list with what you learned. Name the pieces to update and the topics to stop.",
    },
  ],
  documents: [
    {
      key: "topic-list",
      title: "Topic list",
      writtenByRoles: ["content-lead"],
      writtenByThePerson: true,
      template: ["# Topic list", "", "## Who our buyers are", "", "## Where the search research is", "", "## Next topics", "", "## What is working", "", "## Topics we stopped"].join("\n"),
    },
    {
      key: "style-guide",
      title: "Style guide",
      writtenByRoles: ["content-lead"],
      writtenByThePerson: true,
      template: ["# Style guide", "", "## Who reads and watches", "", "## How we sound", "", "## Article shape", "", "## Video shape", "", "## Words we do not use"].join("\n"),
    },
    {
      key: "publish-record",
      title: "Publish record",
      writtenByRoles: ["content-lead"],
      template: ["# Publish record", "", "One line per piece published: the date, the format, the topic, the title and the URL.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason the lead or a person sends a piece back more than once.",
      "Record which pieces gained visits, their format, and what those pieces had in common.",
      "Record which topics brought no visits two months after the piece went out.",
      "Record which topics did better as a video than as an article, and the reverse.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  startingWork: {
    asks: [
      {
        key: "what-buyers-want-to-learn",
        title: "What do buyers search to learn before they buy from us?",
        detail: "Who buys, what we sell them, and what they want to learn before they choose. Every topic starts from this answer, so nothing starts until it is here.",
        ask: { verb: "do", instruction: "Say who buys from us, what we sell them, and what they search to learn before they choose.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
      {
        key: "search-research",
        title: "Where is the organization's search research?",
        detail: "The lead picks each topic from the search research. Name the documents, the reports or the team that keeps the search terms.",
        ask: { verb: "do", instruction: "Name where the organization keeps its search research, and the search terms it already ranks.", confirmLabel: "Save the answer", inWords: true },
      },
    ],
    connections: [
      { key: "google-analytics", label: "Google Analytics", purpose: "Read the visits to each long-form page.", options: [{ provider: "google-analytics", label: "Google Analytics", signInUrl: "https://analytics.google.com" }] },
      { key: "site", label: "Where your pages are published", purpose: "Publish the article. Pick the tool the site runs on.", required: false, options: [{ provider: "cms", label: "Website builder", signInUrl: "" }] },
      { key: "video-host", label: "Where your videos are published", purpose: "Publish the explainer video. Pick the tool that hosts it.", required: false, options: [{ provider: "video-host", label: "Video host", signInUrl: "" }] },
    ],
  },
};

export const PUBLISH_LONG_FORM_CONTENT = Solution.parse(definition);
