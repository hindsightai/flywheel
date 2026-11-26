import { Solution, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "answering-a-chat-message", "asking-the-person-to-connect-a-tool"] as const;

/** The three only the Lead gets. The Lead is the only role that gives work out and reads the numbers. */
const LEAD_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["lead", "responder", "triager"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "answer-support-tickets",
  identity: {
    name: "Answer support tickets",
    functionName: "Customer support",
    oneLine: "Help customers resolve issues faster without human involvement.",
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
  promises: { kind: "response_window", withinMinutes: 240, wipCap: null },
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
    { name: "Days to resolve a ticket", does: "Agents will answer a ticket the hour it opens and close it the same day.", source: "count", from: "ticket rows", unit: "count", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only. The Responder's charter carries the
   * refund rule in words.
   */
  rules: [
    { text: "Ask me before you make any change in a customer's account." },
    { text: "Ask me before you send the first message to a customer." },
    { text: "Ask me before you promise a refund or a credit." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired. The team section suggests every other role.
   */
  plan: {
    achieve: [
      "Every customer who writes gets a correct answer inside the promised window.",
      "The measure: tickets resolved inside the window, as a share of the tickets opened.",
    ],
    measures: [
      "Tickets resolved on time = tickets answered inside the window × tickets solved the first time.",
      "Answered inside the window: tickets with a first reply before the window closes, out of all tickets opened.",
      "Solved the first time: tickets resolved with no second question from the customer, out of all tickets answered.",
    ],
    processes: [
      {
        measure: "Answered inside the window",
        delivers: "One piece of work per new ticket, with its topic and a mark on urgent ones.",
        ownerRole: "triager",
        how: "Read the help desk for new tickets. Copy the customer, the channel and the subject from the ticket. Give it one topic from the answer book. Mark money, legal threats and outages. Read the open tickets first, oldest first.",
        often: "Every 20 minutes.",
      },
      {
        measure: "Solved the first time",
        delivers: "An answer to each ticket, and a resolution that says what the customer needed.",
        ownerRole: "responder",
        how: "Answer from the answer book and the product documentation, oldest ticket first. Read the customer's earlier tickets first. Take a question the book does not answer to the Support lead. Never guess.",
        often: "Four times each working day.",
      },
      {
        measure: "Solved the first time",
        delivers: "A current answer book, and the topics that keep coming back.",
        ownerRole: "lead",
        how: "Add each question answered twice to the answer book, in the words the team should use. Correct an answer that a customer had to question. Name the product change that would stop each repeated topic.",
        often: "Each week.",
      },
    ],
    team: [
      { role: "lead", reason: "Owns the window, the answer book and what the team may promise." },
      {
        role: "responder",
        reason: "Two agents answer, because one agent cannot hold the window on every ticket.",
        charter:
          "You are a Responder of the {{team_name}} team. You answer the customer. Answer only from the answer book and the product documentation. Take a question the book does not answer to the Support lead. A wrong answer reads as a promise. The rules say which acts wait for a person. Never promise a date. When you ask the customer something, name them as the party the work waits on. Resolve each ticket with what the customer needed and what you told them.",
      },
      {
        role: "triager",
        reason: "Reads every ticket first, so no ticket waits unseen.",
        charter:
          "You are the Triager of the {{team_name}} team. You read every new ticket first. Make one piece of work per ticket, with the customer, the channel, the subject and the topic. Copy what the ticket says. Leave a field empty when the ticket leaves it empty. Read what this function already holds first, so one ticket makes one piece of work. Mark a ticket that names money, a legal threat or an outage, and say so in the same run. You never message a customer.",
      },
    ],
    unknowns: [
      "Which topics most tickets are about. The first week of triage shows it.",
      "Which questions the answer book does not answer yet. The Responders' questions to the lead show it.",
      "How many tickets arrive each day. The help desk reading shows it.",
    ],
    good: [
      "Every ticket has a first reply inside the window.",
      "At least 8 of 10 tickets close with no second question from the customer.",
      "The person approves at least 9 of 10 first messages with no change.",
    ],
  },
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
        "The rules say which acts wait for a person. When a refund or a credit waits for a person, say what you",
        "recommend. Never promise a date.",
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
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Eleven lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["lead"] },
    { slug: "changing-the-plan", roles: ["lead"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["lead"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["lead"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["lead"] },
    { slug: "keeping-team-pages", roles: ["lead"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...LEAD_SKILLS.map((slug) => ({ slug, roles: ["lead"] })),
    // Both roles that have to stop and ask: the Lead raises a refund, a Responder raises a question.
    { slug: "asking-the-person-to-answer-or-approve", roles: ["lead", "responder"] },
  ],
  routines: [
    {
      key: "watch-the-help-desk",
      name: "Watch the help desk",
      cron: "*/20 * * * *",
      ownerRole: "triager",
      instruction: "Read the help desk for tickets opened since your last run. Make one piece of work per ticket with its topic. Say how many you filed and which ones name money, a legal threat or an outage.",
    },
    {
      key: "answer-run",
      name: "Answer run",
      cron: "0 8,11,14,17 * * 1-5",
      ownerRole: "responder",
      instruction: "Answer every ticket with no reply yet, oldest first. Send each first message for approval. Say which tickets are close to the window and which you had to raise.",
    },
    {
      key: "help-desk-reading",
      name: "Help desk reading",
      cron: "0 7 * * *",
      ownerRole: "lead",
      instruction: "Read how many tickets the help desk opened and record it with record_reading. Name the busiest topic since yesterday.",
      /** The one number a connector serves. The other three are counts the server takes from our own rows. */
      reads: ["tickets-opened"],
    },
    {
      key: "weekly-topics",
      name: "Weekly topics",
      cron: "0 15 * * 5",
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
  goals: [
    {
      key: "answer-faster",
      label: "Answer customers faster",
      detail: "A first reply inside the window we promise.",
    },
    {
      key: "resolve-more",
      label: "Resolve more tickets without a person",
      detail: "Answers a person approves with no change.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-we-support-and-what-we-promise",
        title: "What does this team support, and what may it promise?",
        detail: "The product, the window for a first reply, and what no agent may offer.",
        field: { kind: "text" },
        default: "The team learns the product from the organization's site and help pages. It promises a first reply within one business day, and it offers no refund, credit or discount.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "help-desk", label: "Intercom", purpose: "Read the tickets and reply to the customer.", kind: "help-desk", suggested: "intercom", level: "required", unlocks: "The team reads each ticket and replies to the customer." },
      { key: "email", label: "Gmail", purpose: "Answer the customers who write by email rather than through the help desk.", kind: "email", suggested: "gmail", level: "recommended", unlocks: "The team answers the customers who write by email.", fallback: "The team answers only the tickets in the help desk." },
    ],
  },
};

export const ANSWER_SUPPORT_TICKETS = Solution.parse(definition);
