import { Solution, startingMission, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "diligence-notes"] as const;

/** The four more the Principal gets, which makes eight. The Principal decides and asks the person. */
const PRINCIPAL_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger", "asking-the-operator"] as const;

/** Both the Scout and the Analyst read pages in the browser this product runs. */
const READER_SKILLS = ["hosted-browser"] as const;

const EVERY_ROLE = ["principal", "scout", "analyst"] as const;
const READERS = ["scout", "analyst"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Principal is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "look-for-investment-opportunities",
  identity: {
    name: "Look for investment opportunities",
    oneLine: "Finds businesses worth looking at, screens each one against the written rules, and writes the memo.",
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
    { key: "found", name: "Found", ownerRole: "scout", description: "The company, the sector and where we heard about it.", next: ["screened"] },
    { key: "screened", name: "Screened", ownerRole: "analyst", description: "Read against the written rules, point by point, with the source named.", next: ["looked-into", "passed"] },
    { key: "looked-into", name: "Looked into", ownerRole: "analyst", description: "The questions worth answering are answered, from public sources.", next: ["memo-written"] },
    { key: "memo-written", name: "Memo written", ownerRole: "analyst", description: "The memo is written and waits for the Principal to read it.", next: ["decided"] },
    { key: "decided", name: "Decided", ownerRole: "principal", description: "A person said yes or no, and the reason is on the record.", next: [] },
    { key: "passed", name: "Passed", ownerRole: "principal", description: "It does not meet the rules. Which rule, and why, is on the record.", next: [] },
  ],
  /** Two screened a week, and no more than four memos waiting to be read. */
  promises: { kind: "rate", count: 2, periodMinutes: 10_080, timezone: "America/Chicago", wipCap: 4 },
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
    { name: "Days from found to decided", does: "Agents will bring you each memo with a recommendation the day they write it.", source: "count", from: "opportunity rows", unit: "count" },
    { name: "Amount committed", does: "Agents will find the deals worth the money and bring each one to you.", source: "count", from: "opportunity rows", unit: "money_cents" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The first rule holds each memo at the server. The second is in the prompt only, and the Principal's charter
   * carries it in words. The spend guardrail holds a commitment of money.
   */
  rules: [
    { text: "Hold every memo for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Ask me before you send the first message to a business." },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Find the businesses worth investing in early.",
      "Decide on each one quickly, with a memo and a recommendation.",
    ],
    [
      "The Scout reads the sources for businesses in our sectors and files one opportunity for each.",
      "The Analyst screens each opportunity against the written rules, point by point.",
      "The Analyst writes a memo for each one that passes, with a source for every claim.",
      "The Principal makes the call and records the reason.",
      "Each week the team keeps the sources that produce good ones and stops reading the others.",
    ],
  ),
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
        "No agent commits money and no agent writes a decision date. A person decides, and you record what they",
        "decided.",
        "",
        "Nobody writes to a company without a person approving it. We are a buyer and the message is read as one.",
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
      job: "Finds companies in our sectors and files one opportunity each with where it came from.",
      charter: [
        "You are the Scout of the {{team_name}} team. You find the companies worth looking at.",
        "",
        "The person's answers in \"What the person told the team\" name our sectors.",
        "You file one piece of work per company, with the sector, the stage and where you",
        "heard about it. Where it came from matters as much as the company, because a source that keeps producing",
        "good ones is worth more time.",
        "",
        "File a company once. Read what this function already holds before you file, so one company makes one",
        "opportunity.",
        "",
        "Read only what anybody can read. You never write to a company and you never ask for anything",
        "confidential.",
      ].join("\n"),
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
      charter: [
        "You are the Analyst of the {{team_name}} team. You screen the opportunity and write the memo.",
        "",
        "You screen against the written rules, point by point. For each rule say met, not met or unknown, and name",
        "the source that says so. Unknown is an answer, and it is the honest one more often than it is used.",
        "",
        "Then you write the memo: what the company does, how it reads against each rule, what would have to be",
        "true for this to work, and what you recommend. Say what you could not find out.",
        "",
        "Every number in a memo carries its source and its date. A number with no source does not go in the memo,",
        "because a person is about to decide on it.",
        "",
        "Never write a decision date and never say what the fund decided. You recommend; the Principal records",
        "what a person decided.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-a-plan", roles: ["principal"] },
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
      timezone: "America/Chicago",
      ownerRole: "scout",
      instruction: "Read the sources for businesses in our sectors. File one opportunity per business, with the sector, the stage and where you heard about it. Say which sources produced nothing.",
    },
    {
      key: "screening-run",
      name: "Screening run",
      cron: "0 9 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Screen every opportunity nobody has screened yet against the rules, point by point. Say which rules you marked unknown and what you would need to answer them.",
    },
    {
      key: "memo-run",
      name: "Memo run",
      cron: "0 10 * * 2,4",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Write the memo for every opportunity that passed screening and has none. Send each memo for approval. Name what you could not find out.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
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
      template: ["# Pass record", "", "One block per pass: the company, the rule it failed, and what would have had to be true.", ""].join("\n"),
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
  startingWork: {
    asks: [
      {
        key: "what-the-rules-are",
        title: "What do we invest in, and what do we always pass on?",
        detail: "The sectors, the stage, the cheque size and the rules. Nothing may be screened until this answer is here, so it blocks everything.",
        ask: { verb: "do", instruction: "Say what this fund invests in: the sectors, the stage, the cheque size, and what it always passes on.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
    ],
    connections: [
      { key: "memo-store", label: "Notion", purpose: "Hold the memos and the rules.", options: [{ provider: "notion", label: "Notion", signInUrl: "https://notion.so" }] },
      { key: "email", label: "Gmail", purpose: "Send the memo to the people who read it.", required: false, options: [{ provider: "gmail", label: "Gmail", signInUrl: "https://mail.google.com" }] },
      { key: "data-source", label: "Where funding records come from", purpose: "Read funding records and filings. Pick one.", required: false, options: [{ provider: "market-data", label: "Market data", signInUrl: "" }] },
    ],
    begins: [
      {
        key: "read-the-sources",
        title: "List the sources worth reading every day",
        ownerRole: "scout",
        instruction: "List the public sources that announce businesses in our sectors, and say what each one publishes and how often. The scouting run reads this list, so write it before the first run.",
      },
    ],
  },
};

export const LOOK_FOR_INVESTMENT_OPPORTUNITIES = Solution.parse(definition);
