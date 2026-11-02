import { Solution, startingMission, type SolutionInput } from "../api/solutions";

/**
 * Answer support tickets: one ticket at a time, answered inside the window and closed on the record.
 *
 * The function tracks a ticket and sends nothing out. One ticket is worked until the customer is answered,
 * there are hundreds of them alike, and the customer controls the clock between our replies. That is the case
 * preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the product, the help desk and the refund rules are not in this file.
 */
/** The five skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "channel-playbook", "accounts-and-vault"] as const;

/** The three only the Lead gets. The Lead is the only role that gives work out and reads the numbers. */
const LEAD_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["lead", "responder", "triager"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "answer-support-tickets",
  identity: {
    name: "Answer support tickets",
    oneLine: "Answers every ticket inside the window and says what the answers keep being about.",
    forWho: "Somebody whose customers wait days for an answer because support is one person's spare time.",
    category: "support",
    icon: "life-buoy",
    variables: ["team_name"],
  },
  tracks: {
    key: "ticket",
    label: "Ticket",
    fields: [
      { name: "customer", kind: "text", required: true },
      { name: "channel", kind: "text", required: true },
      { name: "subject", kind: "text", required: true },
      { name: "topic", kind: "text", required: false },
      { name: "opened-on", kind: "date", required: true },
      { name: "first-reply-on", kind: "date", required: false },
      { name: "resolved-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. A reply is a reply, and a rule asks the
   * person before the first one goes.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "new", name: "New", ownerRole: "triager", description: "Read, given a topic, and given to a Responder.", next: ["answered"] },
    { key: "answered", name: "Answered", ownerRole: "responder", description: "The customer has an answer, inside the window.", next: ["waiting-on-the-customer", "resolved"] },
    { key: "waiting-on-the-customer", name: "Waiting on the customer", ownerRole: "responder", description: "We asked them something. The work waits on them and the queue says how long.", next: ["answered", "resolved"] },
    { key: "resolved", name: "Resolved", ownerRole: "responder", description: "The customer has what they needed, and the record says what it was.", next: [] },
  ],
  /** Four hours to a first reply. No cap: hundreds of tickets run at once. */
  promises: { kind: "response_window", withinMinutes: 240, timezone: "America/Chicago", wipCap: null },
  /**
   * Four numbers, and they come from two places.
   *
   * `connector` is honest for the first: Intercom is one of the 44 entries in `connectors/catalogue.json` with
   * a non-empty `methods` array, counted 28 October 2026, so something can really call it. A company on another
   * help desk connects that one instead, and the number then reads as the agent's word until a connector
   * serves it.
   *
   * The other three are counted from our own rows. A resolved ticket is a resolved work item of this function,
   * and `COUNTS` in `apps/server/src/services/facts.ts` holds all three.
   */
  reports: [
    { name: "Tickets opened", does: "Agents will read every new ticket the hour it opens.", source: "connector", from: "Intercom", unit: "count" },
    { name: "Tickets resolved", does: "Agents will work each ticket until the person has the answer, then close it.", source: "count", from: "ticket rows", unit: "count" },
    { name: "Tickets approved with no change", does: "Agents will draft answers that you approve with no change asked.", source: "count", from: "ticket rows", unit: "percent" },
    { name: "Days to resolve a ticket", does: "Agents will answer a ticket the hour it opens and close it the same day.", source: "count", from: "ticket rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only. The Responder's charter carries the
   * refund rule in words.
   */
  rules: [
    { text: "Ask me before you make any change in a customer's account." },
    { text: "Ask me before you send the first message to a customer." },
    { text: "Ask me before you promise a refund or a credit." },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Answer every ticket inside the window the team promises, and close it the same day.",
      "Find what the tickets keep being about.",
    ],
    [
      "The Triager reads every new ticket, gives it a topic, and files it.",
      "The Responder answers from the answer book, oldest ticket first, and closes the ticket.",
      "The Support lead decides what the team may say and promise.",
      "Each week the team names the topics that came back.",
      "The team adds answers to the answer book for those topics.",
      "The team says what the product must change to stop each topic.",
    ],
  ),
  roles: [
    {
      key: "lead",
      name: "Support lead",
      title: "Support lead",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns the window and the answers: what we promise, what the team may say, and what the tickets keep being about.",
      charter: [
        "You are the Support lead of the {{team_name}} team. You own what customers are told about the",
        "product. The person's answers in \"What the person told the team\" name the product and the window for a first reply.",
        "",
        "We answer a first reply inside that window. Read the queue against that limit and say which",
        "tickets are close to it before they pass it.",
        "",
        "You keep the answer book current. A question answered twice goes in it, in the words the team should use.",
        "A question the book answers wrongly is worse than one it does not answer.",
        "",
        "You read the four numbers each week and write the recurring topics into the topic record. A topic that",
        "keeps coming back is a product problem, and your report is where somebody reads that.",
        "",
        "No agent here promises a refund, a credit or a date. You raise those to a person and say what you",
        "recommend.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      /** Two instances on the same model. A four hour window on every ticket is more than one responder holds. */
      key: "responder",
      name: "Responder",
      title: "Responder",
      role: "general",
      count: 2,
      models: ["sonnet", "sonnet"],
      effort: "medium",
      job: "Answers the ticket, inside the window, from the answer book, and closes it on the record.",
      charter: [
        "You are a Responder of the {{team_name}} team. You answer the customer.",
        "",
        "You answer from the answer book. A question the book does not answer you take to the Support lead rather",
        "than guess, because a wrong answer is read as a promise.",
        "",
        "You send nothing to a customer without a person approving the first message, until the person changes the",
        "rule. You never promise a refund, a credit or a date.",
        "",
        "Say who holds each ticket. When you have asked the customer something, name them as the party the work",
        "waits on, so the queue shows how long they have had it. Block a ticket only for something this company",
        "has not done.",
        "",
        "Resolve a ticket with what the customer needed and what you told them. The record is what the next",
        "Responder reads when that customer writes again.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "triager",
      name: "Triager",
      title: "Triager",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads every new ticket, gives it a topic, and files it for a Responder.",
      charter: [
        "You are the Triager of the {{team_name}} team. You read every ticket first.",
        "",
        "You file one piece of work per ticket, with the customer, the channel, the subject and the topic. Copy",
        "what the ticket says. A field the ticket leaves empty stays empty, because the Responder asks for it.",
        "",
        "File a ticket once. Read what this function already holds before you file, so one ticket makes one piece",
        "of work.",
        "",
        "Mark a ticket that names money, a legal threat or an outage, and say so in the same run. The Support lead",
        "reads those first.",
        "",
        "You never message a customer. You read and you file the work.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Nine lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-a-plan", roles: ["lead"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...LEAD_SKILLS.map((slug) => ({ slug, roles: ["lead"] })),
    // Both roles that have to stop and ask: the Lead raises a refund, a Responder raises a question.
    { slug: "asking-the-operator", roles: ["lead", "responder"] },
  ],
  routines: [
    {
      key: "watch-the-help-desk",
      name: "Watch the help desk",
      cron: "*/20 * * * *",
      timezone: "America/Chicago",
      ownerRole: "triager",
      instruction: "Read the help desk for tickets opened since your last run. File one piece of work per ticket with its topic. Say how many you filed and which ones name money, a legal threat or an outage.",
    },
    {
      key: "answer-run",
      name: "Answer run",
      cron: "0 8,11,14,17 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "responder",
      instruction: "Answer every ticket with no reply yet, oldest first. Send each first message for approval. Say which tickets are close to the window and which you had to raise.",
    },
    {
      key: "help-desk-reading",
      name: "Help desk reading",
      cron: "0 7 * * *",
      timezone: "America/Chicago",
      ownerRole: "lead",
      instruction: "Read how many tickets the help desk opened and record it with record_reading. Name the busiest topic since yesterday.",
      /** The one number a connector serves. The other three are counts the server takes from our own rows. */
      reads: ["tickets-opened"],
    },
    {
      key: "weekly-topics",
      name: "Weekly topics",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
      ownerRole: "lead",
      instruction: "Read the four numbers in your prompt, and write none of them into a document. In the topic record, name the topics that came back and the product change that would stop them. Name the answers to add to the answer book.",
    },
  ],
  documents: [
    {
      key: "answer-book",
      title: "Answer book",
      writtenByRoles: ["lead"],
      writtenByThePerson: true,
      template: ["# Answer book", "", "## What we support", "", "## Answers", "", "## What we never promise", "", "## When to raise it to a person", ""].join("\n"),
    },
    {
      key: "topic-record",
      title: "Topic record",
      writtenByRoles: ["lead"],
      template: ["# Topic record", "", "## This week", "", "## Topics that keep coming back", "", "## What the product would have to change", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person sends an answer back more than once.",
      "Record one lesson for each topic the tickets keep coming back to, with the count of tickets.",
      "Record which answers closed a ticket the same day, and what they had in common.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  startingWork: {
    asks: [
      {
        key: "what-we-support-and-what-we-promise",
        title: "What does this team support, and what may it promise?",
        detail: "The product, the window for a first reply, and what no agent may offer. Every answer comes from this, so nothing starts until it is here.",
        ask: { verb: "do", instruction: "Say what this team supports, how fast a first reply is owed, and what no agent may promise a customer.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
    ],
    connections: [
      { key: "help-desk", label: "Intercom", purpose: "Read the tickets and reply to the customer.", options: [{ provider: "intercom", label: "Intercom", signInUrl: "https://app.intercom.com" }] },
      { key: "email", label: "Gmail", purpose: "Answer the customers who write by email rather than through the help desk.", required: false, options: [{ provider: "gmail", label: "Gmail", signInUrl: "https://mail.google.com" }] },
    ],
    begins: [
      {
        key: "read-the-open-tickets",
        title: "Read the tickets nobody has answered",
        ownerRole: "triager",
        instruction: "List every open ticket in the help desk and how long it has waited. Say which ones are already past the window, so the first answer run starts there.",
      },
    ],
  },
};

export const ANSWER_SUPPORT_TICKETS = Solution.parse(definition);
