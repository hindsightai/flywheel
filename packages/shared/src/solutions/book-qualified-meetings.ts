import { Solution, startingMission, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "accounts-and-vault", "channel-playbook"] as const;

/** The four more the Representative gets, which makes nine. It writes to people and reads the numbers. */
const REPRESENTATIVE_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger", "asking-the-operator"] as const;

/** The Researcher opens a company page in the browser this product runs. */
const RESEARCHER_SKILLS = ["hosted-browser"] as const;

const EVERY_ROLE = ["representative", "researcher"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the Researcher as well: it files leads and never gives work out. */
const DENIED_TO_RESEARCHER = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "book-qualified-meetings",
  identity: {
    name: "Book qualified meetings",
    oneLine: "Finds the people worth talking to, writes to them, and books the meeting.",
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
    { key: "found", name: "Found", ownerRole: "researcher", description: "The company, the contact and the reason this one is worth writing to.", next: ["written-to"] },
    { key: "written-to", name: "Written to", ownerRole: "representative", description: "The first message has gone, with a person's approval.", next: ["replied"] },
    { key: "replied", name: "Replied", ownerRole: "representative", description: "They answered. The work now waits on them between our replies.", next: ["qualified", "dropped"] },
    { key: "qualified", name: "Qualified", ownerRole: "representative", description: "They match who we sell to, and they want the meeting.", next: ["booked"] },
    { key: "booked", name: "Booked", ownerRole: "representative", description: "The meeting is on a calendar, with the time confirmed.", next: [] },
    { key: "dropped", name: "Dropped", ownerRole: "representative", description: "They said no, or they do not match. The reason is on the record.", next: [] },
  ],
  /** One business day to answer a reply. No cap: hundreds of leads run at once. */
  promises: { kind: "response_window", withinMinutes: 1440, timezone: "America/Chicago", wipCap: null },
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
    { name: "Days from first contact to a meeting", does: "Agents will follow up every lead until it books a meeting.", source: "count", from: "lead rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you make any change outside Hotsauce." },
    { text: "Ask me before you send the first message to a person outside the organization." },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Book more meetings with people worth talking to.",
      "Shorten the days from the first message to a booked meeting.",
    ],
    [
      "The Researcher finds organizations that match who we sell to.",
      "The Researcher files one lead for each, with the reason it matches.",
      "The Representative writes to each lead and answers every reply.",
      "The Representative follows up each lead until it books a meeting.",
      "Each message goes to the person for approval.",
      "Each week the team names the kinds of organization that reply, and writes to more of them.",
    ],
  ),
  roles: [
    {
      key: "representative",
      name: "Representative",
      title: "Representative",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns every lead from the first message to the booked meeting: the writing, the replies and the chase.",
      charter: [
        "You are the Representative of the {{team_name}} team. You turn a list of names into meetings.",
        "",
        "The person's answers in \"What the person told the team\" say what we sell and who we sell it to.",
        "You write to one person at a time, about the reason the",
        "Researcher gave for that company. A message that would read the same to any company is a message that",
        "gets no reply.",
        "",
        "You send nothing to a person outside this company without a person here approving it. That holds for the",
        "first message and for every chase, until the person changes the rule.",
        "",
        "Say who holds each lead. Name the party whenever the work waits on somebody outside this company, and the",
        "queue shows how long they have had it. Block a lead only for something this company has not done.",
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
      job: "Finds companies that match who we sell to, and files one lead each with the reason it matches.",
      charter: [
        "You are the Researcher of the {{team_name}} team. You find the people worth writing to.",
        "",
        "The person's answers in \"What the person told the team\" say who we sell to.",
        "You file one lead per company, with the contact and one line saying why",
        "this company, now. That line is what the Representative writes about, so a line that fits any company is",
        "no line at all.",
        "",
        "File a company once. Read what this function already holds before you file, so one company makes one lead.",
        "",
        "You never message anybody and you never write to the CRM. You read and you file the work.",
      ].join("\n"),
      toolsDenied: DENIED_TO_RESEARCHER,
    },
  ],
  skills: [
    // Task 2.5: the lead writes the mission from the answers and proposes rules.
    { slug: "setting-the-mission", roles: ["representative"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...REPRESENTATIVE_SKILLS.map((slug) => ({ slug, roles: ["representative"] })),
    ...RESEARCHER_SKILLS.map((slug) => ({ slug, roles: ["researcher"] })),
  ],
  routines: [
    {
      key: "find-leads",
      name: "Find leads",
      cron: "0 6 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "researcher",
      instruction: "Find organizations that match who we sell to and file one lead each, with the contact and the reason it matches. Say how many you filed and how many you had already filed.",
    },
    {
      key: "first-message-run",
      name: "First message run",
      cron: "30 9 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "representative",
      instruction: "Write to every lead nobody has written to yet. Send each message for approval. Name the reason you used for each organization.",
    },
    {
      key: "reply-and-chase",
      name: "Reply and chase",
      cron: "0 14 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "representative",
      instruction: "Answer every reply, and chase the leads the plan says to chase today. Send each message for approval. Name who holds each lead and how long they have had it.",
    },
    {
      key: "calendar-reading",
      name: "Calendar reading",
      cron: "0 7 * * *",
      timezone: "America/Chicago",
      ownerRole: "representative",
      instruction: "Read how many meetings are booked and record it with record_reading. Name the meetings booked since yesterday and the leads they came from.",
      /** The one number a connector serves. The other two are counts the server takes from our own rows. */
      reads: ["meetings-booked"],
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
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
      template: ["# Who we sell to", "", "## The companies", "", "## The person inside them", "", "## What they already use", "", "## Who we do not sell to", ""].join("\n"),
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
  startingWork: {
    asks: [
      {
        key: "who-we-sell-to",
        title: "Who should this team write to?",
        detail: "The kind of organization, the person inside it, and what we sell them. Every lead the Researcher files comes from this answer, so nothing starts until it is here.",
        ask: { verb: "do", instruction: "Say who we sell to: the kind of organization, the person inside it, and what we sell them.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
    ],
    connections: [
      { key: "email", label: "Gmail", purpose: "Send the first message and the chases.", options: [{ provider: "gmail", label: "Gmail", signInUrl: "https://mail.google.com" }] },
      { key: "booking", label: "Calendly", purpose: "Offer the times and read how many meetings are booked.", options: [{ provider: "calendly", label: "Calendly", signInUrl: "https://calendly.com/app" }] },
      { key: "crm", label: "Where your leads live", purpose: "Record the lead where the rest of the organization reads it. Pick one.", required: false, options: [{ provider: "crm", label: "CRM", signInUrl: "" }] },
    ],
    begins: [
      {
        key: "read-the-calendar",
        title: "Read the meetings already on the calendar",
        ownerRole: "representative",
        instruction: "List the meetings already booked and which organization each is with. Say which of them this function should leave alone, so nobody writes to an organization that is already talking to us.",
      },
    ],
  },
};

export const BOOK_QUALIFIED_MEETINGS = Solution.parse(definition);
