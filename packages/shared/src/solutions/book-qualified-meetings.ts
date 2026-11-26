import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Book qualified meetings: find the people worth talking to, write to them, and put the meeting on a calendar.
 *
 * The function tracks a lead and sends nothing out. One lead is worked until it books or it is dropped, there
 * are hundreds of them alike, and the person on the other end controls the clock. That is the case preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So who we sell to, what we sell and the words of the first message are not in this file.
 */
/** The five skills both roles get. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "answering-a-chat-message"] as const;

/** The four more the Representative gets, which makes nine. It writes to people and reads the numbers. */
const REPRESENTATIVE_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger", "asking-the-person-to-answer-or-approve"] as const;

/** The Researcher opens a company page in the browser this product runs. */
const RESEARCHER_SKILLS = ["working-in-a-browser"] as const;

const EVERY_ROLE = ["representative", "researcher"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the Researcher as well: it files leads and never gives work out. */
const DENIED_TO_RESEARCHER = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "book-qualified-meetings",
  identity: {
    name: "Book sales meetings",
    functionName: "Outbound sales",
    oneLine: "Find leads and manage cold outbound email campaigns to grow sales.",
    forWho: "Somebody whose calendar is empty because nobody is doing the writing and the chasing.",
    category: "sales",
    icon: "calendar",
    variables: ["team_name"],
  },
  tracks: {
    key: "lead",
    label: "Lead",
    fields: [
      { name: "organization", kind: "text", required: true },
      { name: "contact", kind: "text", required: true },
      { name: "email", kind: "text", required: false },
      { name: "why-them", kind: "text", required: true },
      { name: "first-contact-on", kind: "date", required: false },
      { name: "meeting-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. A message is a message, and a rule asks
   * the person before the first one goes.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "found", name: "Found", ownerRole: "researcher", description: "The organization, the contact and the reason this one is worth writing to.", next: ["written-to"] },
    { key: "written-to", name: "Written to", ownerRole: "representative", description: "The first message has gone.", next: ["replied"] },
    { key: "replied", name: "Replied", ownerRole: "representative", description: "They answered. The work now waits on them between our replies.", next: ["qualified", "dropped"] },
    { key: "qualified", name: "Qualified", ownerRole: "representative", description: "They match who we sell to, and they want the meeting.", next: ["booked"] },
    { key: "booked", name: "Booked", ownerRole: "representative", description: "The meeting is on a calendar, with the time confirmed.", next: [] },
    { key: "dropped", name: "Dropped", ownerRole: "representative", description: "They said no, or they do not match. The reason is on the record.", next: [] },
  ],
  /** One business day to answer a reply. No cap: hundreds of leads run at once. */
  promises: { kind: "response_window", withinMinutes: 1440, wipCap: null },
  /**
   * Three numbers, and they come from two places.
   *
   * `connector` is honest for the first: Calendly is one of the 44 entries in `connectors/catalogue.json`
   * with a non-empty `methods` array, counted 28 October 2026, so something can really call it.
   *
   * The other two are counted from our own rows. A booked meeting is a resolved work item of this function,
   * and `COUNTS` in `apps/server/src/services/facts.ts` holds both counts.
   */
  reports: [
    { name: "Meetings booked", does: "Agents will find the people worth talking to and write to them until they book a meeting.", source: "connector", from: "Calendly", unit: "count" },
    { name: "Leads approved with no change", does: "Agents will write to each lead in words you approve with no change asked.", source: "count", from: "lead rows", unit: "percent" },
    { name: "Days from first contact to a meeting", does: "Agents will follow up every lead until it books a meeting.", source: "count", from: "lead rows", unit: "count", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you make any change outside Hindsight OS." },
    { text: "Ask me before you send the first message to a person outside the organization." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the site and its research, and the
   * person accepts it before anybody else is hired. The team section suggests every other role.
   */
  plan: {
    firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say what it sells, who it sells to and how a buyer books a meeting now.",
    achieve: [
      "Book meetings with people who match who we sell to.",
      "The measure: qualified meetings booked each week.",
    ],
    measures: [
      "Qualified meetings = leads that match × leads that reply × replies that book a meeting.",
      "Leads that match: leads with a sourced reason to buy now, out of the leads found.",
      "Leads that reply: leads that answer a message, out of the leads written to.",
      "Replies that book: replies that end in a confirmed meeting, out of all replies.",
    ],
    processes: [
      {
        measure: "Leads that match",
        delivers: "One lead per organization, with the contact and one sourced reason to buy now.",
        ownerRole: "researcher",
        how: "Start from who we sell to in the plan the person accepted. Read the organization's own pages, job posts and announcements for a reason that is true now. Give the page and the date. Read what this function already holds first, so one organization makes one lead.",
        often: "Each working day.",
      },
      {
        measure: "Leads that reply",
        delivers: "A first message to each lead, about the reason the Researcher found.",
        ownerRole: "representative",
        how: "Write to one person at a time, about that organization's reason. A message that reads the same to any organization gets no reply. The rules say which acts wait for a person.",
        often: "Each working day.",
      },
      {
        measure: "Replies that book",
        delivers: "An answer to each reply inside one business day, and a chase until the lead books or drops.",
        ownerRole: "representative",
        how: "Read the calendar first, so nobody writes to an organization that already talks to us. Answer the question the lead asked. Drop a lead that does not match, with the reason.",
        often: "Each working day.",
      },
    ],
    team: [
      { role: "representative", reason: "Owns each lead from the first message to the booked meeting." },
      {
        role: "researcher",
        reason: "Finding a true reason to write is its own job. A message is only as good as its reason.",
        charter:
          "You are the Researcher of the {{team_name}} team. You find the people worth writing to. Read who we sell to in the \"Who we sell to\" document first. File one lead per organization, with the contact and one line on why this organization, now. Take that line from the organization's own pages, job posts or announcements, with the page and the date. A line that fits any organization is no line. Read what this function already holds before you file. You never message anybody and you never write to the CRM.",
      },
    ],
    unknowns: [
      "What we sell and who we sell it to. The Representative reads it on the site and proposes it in this plan.",
      "Which kinds of organization reply. The weekly review names them.",
      "Which reasons to write get a reply. The outreach record shows it.",
      "How many leads a week the market holds. The first two weeks of research show it.",
    ],
    good: [
      "At least 1 in 10 leads written to replies.",
      "Every reply gets an answer inside one business day.",
      "The person approves at least 9 of 10 messages with no change.",
    ],
  },
  roles: [
    {
      key: "representative",
      name: "Representative",
      title: "Representative",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      webAccess: true,
      lead: true,
      job: "Owns every lead from the first message to the booked meeting: the writing, the replies and the chase.",
      charter: [
        "You are the Representative of the {{team_name}} team. You turn a list of names into meetings.",
        "",
        "The person's answer in \"What the person told the team\" names our site.",
        "Read the site to learn what we sell and who we sell it to. Propose both in the plan.",
        "After the plan is accepted, write them into the \"Who we sell to\" document.",
        "",
        "You write to one person at a time, about the reason the",
        "Researcher gave for that organization. A message that would read the same to any organization is a message that",
        "gets no reply.",
        "",
        "The rules say which acts wait for a person. Read them before you send the first message or a chase.",
        "",
        "Say who holds each lead. Name the party whenever the work waits on somebody outside this organization, and the",
        "queue shows how long they have had it. Block a lead only for something this organization has not done.",
        "",
        "A lead that does not match who we sell to is dropped, and you write the reason. Do not keep it warm, so",
        "the Researcher stops filing that kind.",
        "",
        "We answer a reply inside one business day. Say which leads are close to that limit.",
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
      effort: "low",
      job: "Finds organizations that match who we sell to, and files one lead each with the reason it matches.",
      toolsDenied: DENIED_TO_RESEARCHER,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["representative"] },
    { slug: "changing-the-plan", roles: ["representative"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["representative"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["representative"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["representative"] },
    { slug: "keeping-team-pages", roles: ["representative"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...REPRESENTATIVE_SKILLS.map((slug) => ({ slug, roles: ["representative"] })),
    ...RESEARCHER_SKILLS.map((slug) => ({ slug, roles: ["researcher"] })),
  ],
  routines: [
    {
      key: "find-leads",
      name: "Find leads",
      cron: "0 6 * * 1-5",
      ownerRole: "researcher",
      instruction: "Find organizations that match who we sell to and file one lead each, with the contact and the reason it matches. Say how many you filed and how many you had already filed.",
    },
    {
      key: "first-message-run",
      name: "First message run",
      cron: "30 9 * * 1-5",
      ownerRole: "representative",
      instruction: "Write to every lead nobody has written to yet. Send each message for approval. Name the reason you used for each organization.",
    },
    {
      key: "reply-and-chase",
      name: "Reply and chase",
      cron: "0 14 * * 1-5",
      ownerRole: "representative",
      instruction: "Answer every reply, and chase the leads the plan says to chase today. Send each message for approval. Name who holds each lead and how long they have had it.",
    },
    {
      key: "calendar-reading",
      name: "Calendar reading",
      cron: "0 7 * * *",
      ownerRole: "representative",
      instruction: "Read how many meetings are booked and record it with record_reading. Name the meetings booked since yesterday and the leads they came from.",
      /** The one number a connector serves. The other two are counts the server takes from our own rows. */
      reads: ["meetings-booked"],
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "representative",
      instruction: "Read the three numbers in your prompt, and write none of them into a document. In the outreach record, name the kinds of organization that replied and the kinds that did not.",
    },
  ],
  documents: [
    {
      key: "who-we-sell-to",
      title: "Who we sell to",
      writtenByRoles: ["representative"],
      writtenByThePerson: true,
      template: ["# Who we sell to", "", "## The organizations", "", "## The person inside them", "", "## What they already use", "", "## Who we do not sell to", ""].join("\n"),
    },
    {
      key: "message-record",
      title: "Message record",
      writtenByRoles: ["representative"],
      template: ["# Message record", "", "One line per message sent: the lead, the date, who it went to and what it asked for.", ""].join("\n"),
    },
    {
      key: "outreach-record",
      title: "Outreach record",
      writtenByRoles: ["representative"],
      template: ["# Outreach record", "", "## This week", "", "## What replied", "", "## What did not", "", "## What we changed", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person sends a message back more than once.",
      "Record which leads replied and booked a meeting, and what those leads had in common.",
      "Record which messages got a reply, with the reply count for each kind of message.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  goals: [
    {
      key: "fill-the-calendar",
      label: "Fill the sales calendar with qualified meetings",
      detail: "Meetings with the buyers we sell to now.",
    },
    {
      key: "open-a-new-market",
      label: "Open a new market",
      detail: "Meetings with a kind of buyer we do not sell to yet.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-site",
        title: "Which site is ours?",
        detail: "The team reads our site to learn what we sell and who we sell it to. It proposes both in the plan.",
        field: { kind: "text" },
        default: "The lead finds the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "email", label: "Gmail", purpose: "Send the first message and the chases, and read the replies.", kind: "email", suggested: "gmail", level: "recommended", unlocks: "The team sends the first message and the chases, and reads the replies.", fallback: "The team finds the leads and writes each message. You send it." },
      { key: "booking", label: "Calendly", purpose: "Offer the times and read how many meetings are booked.", kind: "scheduling", suggested: "calendly", level: "recommended", unlocks: "The team offers open times and counts the meetings booked.", fallback: "The team asks each lead for a time in the message." },
    ],
  },
  deliveries: [
    { key: "crm", kinds: ["crm"], label: "Where your leads live", purpose: "Record the lead where the rest of the organization reads it." },
  ],
};

export const BOOK_QUALIFIED_MEETINGS = Solution.parse(definition);
