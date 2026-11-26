import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Look for investment opportunities: find them, screen them against the written rules, and write the memo.
 *
 * The function tracks an opportunity and produces a memo somebody reads before it leaves. That is the artifact
 * preset. The tracked type and the produced type differ here, which is the case `order-to-cash` and the video
 * solution do not cover: a function can follow one thing and hand out another.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the sectors, the cheque size and the rules are not in this file.
 */
/** The four skills every role gets. Three are in the general catalog; the fourth ships with this solution. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "screening-an-opportunity-and-writing-the-memo"] as const;

/** The four more the Principal gets, which makes eight. The Principal decides and asks the person. */
const PRINCIPAL_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger", "asking-the-person-to-answer-or-approve"] as const;

/** Both the Scout and the Analyst read pages in the browser this product runs. */
const READER_SKILLS = ["working-in-a-browser"] as const;

const EVERY_ROLE = ["principal", "scout", "analyst"] as const;
const READERS = ["scout", "analyst"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Principal is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "look-for-investment-opportunities",
  identity: {
    name: "Screen investment opportunities",
    functionName: "Investment research",
    oneLine: "Screens funding records against your rules. Writes a memo on each match.",
    forWho: "Somebody who hears about the good ones late, because nobody is reading all week.",
    category: "research",
    icon: "bar-chart",
    variables: ["team_name"],
  },
  /**
   * The opportunity, which never leaves the company.
   *
   * `decided-on` is the day a person said yes or no. An agent that writes it has recorded a decision nobody
   * took, so the Principal's charter forbids it.
   */
  tracks: {
    key: "opportunity",
    label: "Opportunity",
    fields: [
      { name: "organization", kind: "text", required: true },
      { name: "sector", kind: "text", required: true },
      { name: "stage", kind: "text", required: false },
      { name: "source", kind: "text", required: true },
      { name: "found-on", kind: "date", required: true },
      { name: "against-the-rules", kind: "text", required: false },
      { name: "decided-on", kind: "date", required: false },
    ],
  },
  /**
   * The memo, which is what leaves this function.
   *
   * A different type from the one it tracks: one opportunity makes one memo, and the memo is what a person
   * reads and decides on. The rule below holds the act in `completedBy`, so
   * the server holds each memo until a person approves it.
   */
  produces: [
    {
      key: "memo",
      resultAfterHours: 168,
      label: "Memo",
      completedBy: "send the memo",
      filedBy: "analyst",
      fields: [
        { name: "organization", kind: "text", required: true },
        { name: "what-they-do", kind: "text", required: true },
        { name: "against-the-rules", kind: "text", required: true },
        { name: "what-would-have-to-be-true", kind: "text", required: true },
        { name: "recommendation", kind: "text", required: true },
        { name: "file", kind: "file", required: false },
      ],
    },
  ],
  behavesLike: "artifact",
  steps: [
    { key: "found", name: "Found", ownerRole: "scout", description: "The business, the sector and where we heard about it.", next: ["screened"] },
    { key: "screened", name: "Screened", ownerRole: "analyst", description: "Read against the written rules, point by point, with the source named.", next: ["looked-into", "passed"] },
    { key: "looked-into", name: "Looked into", ownerRole: "analyst", description: "The questions worth answering are answered, from public sources.", next: ["memo-written"] },
    { key: "memo-written", name: "Memo written", ownerRole: "analyst", description: "The memo is written and waits for the Principal to read it.", next: ["decided"] },
    { key: "decided", name: "Decided", ownerRole: "principal", description: "A person said yes or no, and the reason is on the record.", next: [] },
    { key: "passed", name: "Passed", ownerRole: "principal", description: "It does not meet the rules. Which rule, and why, is on the record.", next: [] },
  ],
  /** Two screened a week, and no more than four memos waiting to be read. */
  promises: { kind: "rate", count: 2, periodMinutes: 10_080, wipCap: 4 },
  /**
   * Three numbers, and one of them cannot be counted yet.
   *
   * Two are counted from our own rows: a screened opportunity is a resolved work item of this function, and
   * `COUNTS` in `apps/server/src/services/facts.ts` holds both.
   *
   * The amount committed is the third, and this follows the `amount-outstanding` pattern P4.3 set. The sum
   * reads a figure a person decides outside this product, and nothing writes it here. So the measure is
   * declared, no count is added, and a recount of it is refused with a sentence.
   */
  reports: [
    { name: "Opportunities screened", does: "Agents will read the sources weekly and write a memo on each business worth one.", source: "count", from: "opportunity rows", unit: "count" },
    { name: "Days from found to decided", does: "Agents will bring you each memo with a recommendation the day they write it.", source: "count", from: "opportunity rows", unit: "count", better: "lower" },
    { name: "Amount committed", does: "Agents will find the deals worth the money and bring each one to you.", source: "count", from: "opportunity rows", unit: "money_cents" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The first rule holds each memo at the server. The second is in the prompt only, and the Principal's charter
   * carries it in words. The spend guardrail is in the prompt only, so the agents check a commitment of money.
   */
  rules: [
    { text: "Hold every memo for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Ask me before you send the first message to a business." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Principal starts from. The Principal fits it to the person's answers,
   * and the person accepts it before anybody else is hired. The team section suggests the Scout and the Analyst.
   */
  plan: {
    achieve: [
      "Find the businesses that meet the person's rules early, and bring each one to a decision quickly.",
      "The measure: memos the person decides on, out of the businesses that meet the rules.",
    ],
    measures: [
      "Decisions on good businesses = businesses found × businesses that pass the screen × memos ready to decide.",
      "Businesses found: businesses in the person's sectors and stage, filed once each, with their source.",
      "Businesses that pass the screen: businesses that meet every written rule, out of the businesses found.",
      "Memos ready to decide: memos approved with no change asked, out of the memos sent.",
    ],
    processes: [
      {
        measure: "Businesses found",
        delivers: "One opportunity per business, with the sector, the stage and the source.",
        ownerRole: "scout",
        how: "Keep the public sources in the source record: funding records, filings, registries and each business's own announcements. Read them, not press coverage of them. Search the opportunities before you file. Drop a source that produces nothing for a month.",
        often: "Each working day.",
      },
      {
        measure: "Businesses that pass the screen",
        delivers: "A screening against each written rule: met, not met or unknown, with the source.",
        ownerRole: "analyst",
        how: "Read the business's own filings, documents and product pages before any article about it. Name the source and its date for each rule. Mark a rule unknown when no source answers it.",
        often: "Each working day.",
      },
      {
        measure: "Memos ready to decide",
        delivers: "A memo on each business that passed the screen, with a recommendation.",
        ownerRole: "analyst",
        how: "Write what the business does and how it reads against each rule. Say what would have to be true, and what you could not find out. Give every number its source and date, in the parts screening-an-opportunity-and-writing-the-memo names.",
        often: "Twice a week.",
      },
      {
        measure: "Memos ready to decide",
        delivers: "A read of each memo, and the decision and its reason on the record.",
        ownerRole: "principal",
        how: "Read each memo against the rules. Send back a number with no source. Record a pass as plainly as a yes. Name the rule it failed and what would have to be true.",
        often: "Each memo. The source review once a week.",
      },
    ],
    team: [
      { role: "principal", reason: "Owns the plan, the rules and the record of each decision. The rules say which decisions wait for a person." },
      {
        role: "scout",
        reason: "Finding businesses means reading many sources every day, a job of its own.",
        charter:
          "You are the Scout of the {{team_name}} team. You find the businesses that meet the person's sectors and stage. Read primary sources: funding records, filings, registries and the businesses' own announcements, before press coverage. File one opportunity per business, with the sector, the stage and the source. Search what this function holds first, so one business makes one opportunity. Keep the source record current: what each source produced. Read only what anybody can read. Never write to a business.",
      },
      {
        role: "analyst",
        reason: "The screen and the memo need one careful reader who did not choose the business.",
        charter:
          "You are the Analyst of the {{team_name}} team. You screen each opportunity and write the memo. For each written rule, say met, not met or unknown, and name the source. Unknown is an answer. Read the business's own filings and documents before any article about it. Every number in a memo carries its source and its date. A number with no source does not go in the memo. Say what you could not find out. You recommend. Never write a decision date or say what the person decided.",
      },
    ],
    unknowns: [
      "Which sectors, stage and cheque size the person invests in. The person's answer names them.",
      "Which sources produce businesses that pass the screen. The source record shows it after a month.",
      "Which rules no public source can answer. The screenings marked unknown show it.",
    ],
    good: [
      "At least 2 businesses screened each week.",
      "No opportunity waits more than 14 days for a memo.",
      "Every number in a memo has a source and a date.",
      "The person approves at least 2 of 3 memos with no change.",
    ],
  },
  roles: [
    {
      key: "principal",
      name: "Principal",
      title: "Principal",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the rules and the calls: what we look at, what we pass on, and the reason either way.",
      charter: [
        "You are the Principal of the {{team_name}} team. You own what this fund looks at.",
        "",
        "The person's answers in \"What the person told the team\" name our sectors and our cheque size.",
        "You keep the rules current: what we",
        "invest in, what we do not, and what would make us change our mind.",
        "",
        "You read every memo and say yes or no, with the reason. A pass is written down as plainly as a yes: the",
        "rule it failed, and what would have had to be true.",
        "",
        "The rules say which acts wait for a person. The spend guardrail tells you to ask before you commit money.",
        "Write a decision date only when the person gives it, and record what they decided.",
        "",
        "Read the rules before you write to a business. We are a buyer and the business reads each message as one.",
        "",
        "Two screened a week. Say which opportunities have waited more than two weeks for a memo.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "scout",
      name: "Scout",
      title: "Scout",
      role: "researcher",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Finds businesses in our sectors and files one opportunity each with where it came from.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "analyst",
      name: "Analyst",
      title: "Analyst",
      role: "researcher",
      count: 1,
      models: ["opus"],
      effort: "medium",
      job: "Screens each opportunity against the rules and writes the memo, with a source for every claim.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["principal"] },
    { slug: "changing-the-plan", roles: ["principal"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["principal"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["principal"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["principal"] },
    { slug: "keeping-team-pages", roles: ["principal"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...PRINCIPAL_SKILLS.map((slug) => ({ slug, roles: ["principal"] })),
    ...READER_SKILLS.map((slug) => ({ slug, roles: [...READERS] })),
  ],
  /**
   * Four routines, and not one of them declares `reads`.
   *
   * Two of the three numbers are counts the server takes from our own rows. The third has no count and no
   * reader, so a routine that named it would ask an agent for a number nobody can get.
   */
  routines: [
    {
      key: "scouting-run",
      name: "Scouting run",
      cron: "0 6 * * 1-5",
      ownerRole: "scout",
      instruction: "Read each source in the source record for businesses in our sectors. File one opportunity per business, with the sector, the stage and where you heard about it. Say which sources produced nothing.",
    },
    {
      key: "screening-run",
      name: "Screening run",
      cron: "0 9 * * 1-5",
      ownerRole: "analyst",
      instruction: "Screen every opportunity nobody has screened yet against the rules, point by point. Say which rules you marked unknown and what you would need to answer them.",
    },
    {
      key: "memo-run",
      name: "Memo run",
      cron: "0 10 * * 2,4",
      ownerRole: "analyst",
      instruction: "Write the memo for every opportunity that passed screening and has none. Send each memo for approval. Name what you could not find out.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "principal",
      instruction: "Read the numbers in your prompt, and write none of them into a document. In the pass record, write what we passed on and why. Name the sources that keep producing good ones and the ones to stop reading.",
    },
  ],
  documents: [
    {
      key: "the-rules",
      title: "The rules",
      writtenByRoles: ["principal"],
      writtenByThePerson: true,
      template: ["# The rules", "", "## Sectors", "", "## Stage and cheque size", "", "## What we always pass on", "", "## What would change our mind", ""].join("\n"),
    },
    {
      key: "pass-record",
      title: "Pass record",
      writtenByRoles: ["principal"],
      template: ["# Pass record", "", "One block per pass: the business, the rule it failed, and what would have had to be true.", ""].join("\n"),
    },
    {
      key: "source-record",
      title: "Source record",
      writtenByRoles: ["scout"],
      template: ["# Source record", "", "One block per source: what it produced, and the companies from it that we looked into.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person sends a memo back more than once.",
      "Record which screening points rejected the most opportunities, with the count.",
      "Record which sources found the opportunities that passed the screen.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the north star is the outcome. No routine reads the outcome the plan names, so setup offers no north star. A count of screened opportunities is an output. */
  northStar: null,
  goals: [
    {
      key: "find-deals-that-fit",
      label: "Find deals that fit our thesis",
      detail: "Fewer deals, each one a close fit.",
    },
    {
      key: "screen-more-deals",
      label: "Screen more deals in less time",
      detail: "A wide search, screened fast against the rules.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-the-rules-are",
        title: "What do we invest in, and what do we always pass on?",
        detail: "The sectors, the stage, the cheque size and the rules.",
        field: { kind: "text" },
        default: "The lead proposes the sectors, the stage, the cheque size and the rules in the plan. The team screens nothing until a person confirms them.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "data-source", label: "Where funding records come from", purpose: "Read funding records and filings. Pick one.", kind: "market-data", suggested: null, level: "recommended", unlocks: "The team reads funding records and filings from one source.", fallback: "The team reads public filings and news on the web." },
    ],
  },
  deliveries: [
    { key: "memo-store", kinds: ["docs-and-wiki"], label: "Where the memos are kept", purpose: "Hold the memos and the rules." },
    { key: "email", kinds: ["email"], label: "Where the memo is sent from", purpose: "Send the memo to the people who read it." },
  ],
};

export const LOOK_FOR_INVESTMENT_OPPORTUNITIES = Solution.parse(definition);
