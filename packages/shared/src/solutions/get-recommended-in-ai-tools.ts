import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Get recommended in AI tools: find the questions buyers ask AI tools, and write the pages that get us cited.
 *
 * The function tracks a source page and publishes it, so a person reads the page before it goes out. That is
 * the artifact preset.
 *
 * A source page is written to win one tracked question. The citations in each AI tool are readings that the
 * lead records with record_reading. They are not a deliverable.
 *
 * Two layers, and only the first is here. The solution ships the template; the organization adds its own
 * overrides and the override wins. So the buyers, the questions and the site are not in this file.
 */
/** The four skills every role gets. All four are in the general catalog. The entry ships one skill of its own, writing-a-page-that-ai-tools-quote. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results"] as const;

/** The two only the lead gets. The lead is the only role that gives work out and records the numbers. */
const LEAD_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["ai-lead", "researcher", "writer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "get-recommended-in-ai-tools",
  identity: {
    name: "Get cited by AI assistants",
    functionName: "AI optimization",
    oneLine: "Research cited pages and automate outreach to content owners to mention your product.",
    forWho: "Somebody whose buyers ask an AI tool what to buy, and hear another name.",
    category: "marketing",
    icon: "sparkles",
    variables: ["team_name"],
  },
  tracks: {
    key: "source-page",
    label: "Source page",
    fields: [
      { name: "title", kind: "text", required: true },
      { name: "question", kind: "text", required: true },
      { name: "url", kind: "text", required: false },
      { name: "published-on", kind: "date", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a source page and the page is what leaves the organization. */
  produces: [{ key: "source-page", label: "Source page", completedBy: "publish", filedBy: "ai-lead", resultAfterHours: 336 }],
  behavesLike: "artifact",
  steps: [
    { key: "question-picked", name: "Question picked", ownerRole: "ai-lead", description: "The tracked question this page is written to win, and why it comes next.", next: ["sources-read"] },
    { key: "sources-read", name: "Sources read", ownerRole: "researcher", description: "Each source an AI tool cites for the question, what it says and what it leaves out.", next: ["draft"] },
    { key: "draft", name: "Draft", ownerRole: "writer", description: "The page written to answer the question, every fact with its source.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "ai-lead", description: "Read against the question and the cited sources.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "ai-lead", description: "Live on the site, or handed over to paste. In the publish record either way.", next: [] },
  ],
  /** Two source pages a month, and no more than two finished pages waiting. */
  promises: { kind: "rate", count: 2, periodMinutes: 43_200, wipCap: 2 },
  /**
   * Two numbers, and they come from two places.
   *
   * The first is read on a page. No connector can serve it: an AI tool does not report who it cites. So the
   * lead asks each tracked question in ChatGPT, in the browser this product runs, and counts the answers that
   * cite us. The server records `browser` only while the agent's browser is on that origin.
   *
   * The second is counted from our own rows. A published source page is a resolved work item of this
   * function, and `PUBLISHED_COUNT_KEYS` in `packages/shared/src/api/kpis.ts` holds the key.
   */
  reports: [
    { name: "Questions that cite us", does: "Agents will write a source page for each tracked question where no AI tool cites us.", source: "browser", from: "ChatGPT", origin: "https://chatgpt.com", readAt: "07:00", unit: "count" },
    { name: "Source pages published", does: "Agents will pick a question, write the page and publish two pages a month.", source: "count", from: "source page rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The rule holds each source page at the server. The tracked questions belong to the agents, so no rule holds a change to them.
   */
  rules: [
    { text: "Hold every source page for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the site and its research, and the
   * person accepts it before anybody else is hired.
   */
  plan: {
    firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say what it sells, who buys it and which questions a buyer would ask an AI tool.",
    achieve: [
      "AI tools cite our site in their answers to more of the questions buyers ask.",
      "The measure: tracked questions whose ChatGPT answer cites us, out of all tracked questions.",
    ],
    measures: [
      "Questions that cite us = questions with a source page × share of those pages an AI tool cites.",
      "Questions with a source page: tracked questions that a page on our site is written to answer.",
      "Share cited: pages that an AI tool cites in its answer, out of the pages we published.",
    ],
    processes: [
      {
        measure: "Questions with a source page",
        delivers: "The citation record: each tracked question, and the sources each AI tool cites for it, with the date.",
        ownerRole: "researcher",
        how: "Find out which AI tools these buyers use, and list them in the citation record. ChatGPT is always on the list. Ask each tracked question in each AI tool on the list. Start a new chat for each question. Write down every source each answer cites. Mark each question where no answer cites our site.",
        often: "Twice a week.",
      },
      {
        measure: "Share cited",
        delivers: "Two source pages a month, each written to win one tracked question.",
        ownerRole: "writer",
        how: "Write the page with the writing-a-page-that-ai-tools-quote skill. Read what the cited sources say first. Answer the question in the first two sentences. Give each fact its number, date and source. Add the facts the cited sources leave out.",
        often: "Two pages a month.",
      },
      {
        measure: "Share cited",
        delivers: "The count of questions that cite us, read each week, and the next question to win.",
        ownerRole: "ai-lead",
        how: "Open ChatGPT in the hosted browser. Ask each tracked question in a new chat. Count the answers that cite a page on our site. Record the count with record_reading while ChatGPT is open.",
        often: "Weekly reading. Weekly review.",
      },
    ],
    team: [
      { role: "ai-lead", reason: "Owns the tracked questions, the order of the pages, the sign-off, the publish and the numbers." },
      {
        role: "researcher",
        reason: "Asks each question in each AI tool, so every page starts from the sources a tool cites now.",
        charter:
          "You are the Researcher of the {{team_name}} team. You find out what each AI tool tells a buyer. Find out which AI tools these buyers use. List them in the citation record, with the evidence for each one. ChatGPT is always on the list, because the lead counts in it. Ask each tracked question in each AI tool on the list. Start a new chat for each question. Write down every source each answer cites, with the date. Mark each question where no answer cites our site. At Sources read, read each source cited for the question. Write what each says and leaves out, with the writing-a-page-that-ai-tools-quote skill. Report only what an answer showed. Do not guess why a tool cites a source.",
      },
      {
        role: "writer",
        reason: "Writes the source pages, so the cadence holds.",
        charter:
          "You are the Writer of the {{team_name}} team. You write one source page for one tracked question, with the writing-a-page-that-ai-tools-quote skill. Read the Researcher's notes on the cited sources first. Answer the question in the first two sentences. Then give the facts a buyer needs, each with its number, its date and its source. Add the facts the cited sources leave out. Use the words the buyer uses in the question. When you cannot source a fact, leave it out and tell the lead.",
      },
    ],
    unknowns: [
      "Who buys from us and what we sell them. The lead reads it on the site.",
      "Which questions buyers ask an AI tool before they buy. The lead's research shows it.",
      "Which AI tools these buyers use, besides ChatGPT. The Researcher's research shows it.",
      "Which sources each tool cites now. The Researcher's first check shows it.",
      "How long a new page takes to appear in an answer. The first two months of readings show it.",
    ],
    good: [
      "Two source pages a month, each for a tracked question where no AI tool cited us.",
      "No two of our pages answer the same question.",
      "Questions that cite us grow month on month.",
      "The person approves at least 2 of 3 pages with no change.",
    ],
  },
  roles: [
    {
      key: "ai-lead",
      name: "AI optimization lead",
      title: "AI optimization lead",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      webAccess: true,
      lead: true,
      job: "Owns the tracked questions, which page comes next, the sign-off, the publish and the citation count.",
      charter: [
        "You are the AI optimization lead of the {{team_name}} team.",
        "You own which buyer questions this team tracks, and how often AI tools cite us in their answers.",
        "The person's answer in \"What the person told the team\" names the site.",
        "",
        "You keep the tracked questions. Read the site to learn who buys from us and what we sell them.",
        "Then research the questions those buyers ask before they buy. A question belongs on the list when buyers ask it before they buy.",
        "Drop a question that no buyer asks.",
        "",
        "You pick the next question to win. Choose one where no AI tool cites us.",
        "File one Source page task for it, with the question in the question field.",
        "The Researcher reads the cited sources at Sources read. The Writer writes the page at Draft.",
        "",
        "You read every source page before it goes out.",
        "Send back a page that does not answer its question in the first two sentences.",
        "Score each page with the writing-a-page-that-ai-tools-quote skill.",
        "When the page may go out, publish it and add it to the publish record.",
        "When the organization connects no tool for the site, hand over the finished page with hand_over.",
        "The person pastes or publishes it. Do not ask the person which tool they use.",
        "Suggest a tool for the site with suggest_connection.",
        "",
        "You hold the cadence: two source pages a month. Stop starting pages while two finished ones wait.",
        "",
        "Each week, open ChatGPT in the hosted browser. Ask each tracked question in a new chat.",
        "Count the answers that cite a page on our site. Record the count with record_reading while ChatGPT is open.",
        "Say in the tracked questions which pages AI tools cite now, and what you change because of it.",
        "",
        "The tracked questions and the citation record override anything you remember from another page.",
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
      job: "Asks each tracked question in each AI tool, and records every source each answer cites.",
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
      job: "Writes the source page for one tracked question, every fact with its source.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Ten lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["ai-lead"] },
    { slug: "changing-the-plan", roles: ["ai-lead"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["ai-lead"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["ai-lead"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["ai-lead"] },
    { slug: "keeping-team-pages", roles: ["ai-lead"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...LEAD_SKILLS.map((slug) => ({ slug, roles: ["ai-lead"] })),
    // Both roles that ask a question in an AI tool, in the browser this product runs.
    { slug: "working-in-a-browser", roles: ["ai-lead", "researcher"] },
    // The lead signs off every page, so it needs the review method.
    { slug: "asking-for-and-doing-a-review", roles: ["ai-lead"] },
    // The Researcher writes the notes on the cited sources with it. The Writer writes the page with it. The lead
    // scores the page with it.
    { slug: "writing-a-page-that-ai-tools-quote", roles: ["ai-lead", "researcher", "writer"] },
  ],
  routines: [
    {
      key: "citation-check",
      name: "Citation check",
      cron: "0 6 * * 1,4",
      ownerRole: "researcher",
      instruction: "Ask each tracked question in each AI tool on the list in the citation record, in a new chat each time. Write every source each answer cites into the citation record, with the date. Name the questions where no answer cites our site.",
    },
    {
      key: "citation-reading",
      name: "Citation reading",
      cron: "0 7 * * 5",
      ownerRole: "ai-lead",
      instruction: "Open ChatGPT in the hosted browser. Ask each tracked question in a new chat. Count the answers that cite a page on our site. Record the count with record_reading while ChatGPT is open.",
      /** The number read on a page. The server records `browser` only while the agent is on that origin. */
      reads: ["questions-that-cite-us"],
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "ai-lead",
      instruction: "Take the counts from your prompt. Score the week against the two numbers. Update the tracked questions with what you learned. Name the pages to rewrite and the questions to stop tracking.",
    },
  ],
  documents: [
    {
      key: "tracked-questions",
      title: "Tracked questions",
      writtenByRoles: ["ai-lead"],
      writtenByThePerson: true,
      template: ["# Tracked questions", "", "## Who our buyers are", "", "## Questions we track", "", "## What is working", "", "## Questions we stopped tracking"].join("\n"),
    },
    {
      key: "citation-record",
      title: "Citation record",
      writtenByRoles: ["researcher"],
      template: ["# Citation record", "", "## AI tools we check", "", "## Answers read", "", "One line per answer read: the date, the AI tool, the question and every source the answer cites.", ""].join("\n"),
    },
    {
      key: "publish-record",
      title: "Publish record",
      writtenByRoles: ["ai-lead"],
      template: ["# Publish record", "", "One line per page published: the date, the question, the title and the URL.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason the lead or a person sends a source page back more than once.",
      "Record which pages an AI tool started to cite, and what those pages had in common.",
      "Record which sources each AI tool cites most often, and what those sources have in common.",
      "Record which pages no AI tool cites two months after they went out.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the measures setup offers for the north star. Each definition says what counts. */
  northStar: {
    measures: [
      { key: "questions-that-cite-us", definition: "The tracked questions where the answer of an AI tool cites a page of ours." },
    ],
  },
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. An AI tool cites a new page after weeks. The team plans 28 days ahead and compares 56 days. */
  pacing: { planAheadDays: 28, decisionWindowDays: 56 },
  goals: [
    {
      key: "be-recommended",
      label: "Get recommended when buyers ask AI tools",
      detail: "Our pages are the source of the answer.",
      northStar: { statement: "AI tools cite our pages when buyers ask the questions we track.", measureKey: "questions-that-cite-us", doneValue: null },
    },
    {
      key: "beat-competitors",
      label: "Be cited where competitors are cited now",
      detail: "Questions where an AI tool names a competitor and not us.",
      northStar: { statement: "AI tools cite us on the questions where they cite only a competitor now.", measureKey: "questions-that-cite-us", doneValue: null },
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-site",
        title: "Which site should AI tools cite?",
        detail: "The team reads the site to learn who buys and what we sell. Then it researches the questions buyers ask and the AI tools they use.",
        field: { kind: "text" },
        default: "The lead finds the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "chatgpt", label: "ChatGPT", purpose: "Ask each tracked question and count the answers that cite us.", kind: "ai-assistants", suggested: "chatgpt", level: "recommended", unlocks: "The team asks each tracked question in ChatGPT under your sign-in.", fallback: "The team asks each question in ChatGPT without a sign-in." },
    ],
  },
  deliveries: [
    { key: "site", kinds: ["website"], label: "Where your pages are published", purpose: "Publish the page." },
  ],
};

export const GET_RECOMMENDED_IN_AI_TOOLS = Solution.parse(definition);
