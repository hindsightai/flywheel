import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Onboard new employees: everything a new person needs, ready before their first day.
 *
 * The function tracks a new hire and sends nothing out. One hire is worked from the accepted offer to the end
 * of the first week, there are many of them alike, and the manager, the vendor and the new person all hold the
 * work at times. That is the case preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the equipment, the accounts and the first week plan are not in this file.
 */
/** The five skills both roles get. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "asking-the-person-to-answer-or-approve"] as const;

/** The four more the Lead gets, which makes nine. The Lead owns the checklist and the numbers. */
const LEAD_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger", "answering-a-chat-message"] as const;

const EVERY_ROLE = ["lead", "coordinator"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the Coordinator as well: it works the checklist and never gives work out. */
const DENIED_TO_COORDINATOR = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "onboard-new-employees",
  identity: {
    name: "Onboard new employees",
    functionName: "Employee onboarding",
    oneLine: "Get employees set up with accounts and equipment before their start date.",
    forWho: "Somebody whose new people spend their first week waiting for a laptop and a password.",
    category: "people",
    icon: "user-check",
    variables: ["team_name"],
  },
  tracks: {
    key: "new-hire",
    label: "New hire",
    fields: [
      { name: "name", kind: "text", required: true },
      { name: "role", kind: "text", required: true },
      { name: "manager", kind: "text", required: true },
      { name: "start-date", kind: "date", required: true },
      { name: "equipment-ordered-on", kind: "date", required: false },
      { name: "accounts-ready-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. The work is accounts, equipment and a
   * plan, and a rule asks the person before each change.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "offer-accepted", name: "Offer accepted", ownerRole: "coordinator", description: "The name, the role, the manager and the start date are on the record.", next: ["accounts-requested"] },
    { key: "accounts-requested", name: "Accounts requested", ownerRole: "coordinator", description: "Every account the role needs is asked for, and who has to grant it is named.", next: ["equipment-ordered"] },
    { key: "equipment-ordered", name: "Equipment ordered", ownerRole: "coordinator", description: "Ordered, with the date it is promised for. The work waits on the vendor.", next: ["ready-for-day-one"] },
    { key: "ready-for-day-one", name: "Ready for day one", ownerRole: "coordinator", description: "Accounts work, equipment has arrived, and the first week is planned.", next: ["first-week-done"] },
    { key: "first-week-done", name: "First week done", ownerRole: "lead", description: "The new person says what was missing, and the checklist is changed.", next: [] },
  ],
  /** Seven days from the accepted offer to everything being ready. No cap: several hires run at once. */
  promises: { kind: "response_window", withinMinutes: 10_080, wipCap: null },
  /**
   * Three numbers, every one counted from our own rows.
   *
   * No connector is declared. The people systems in `connectors/catalogue.json` carry `methods: []`, so a
   * connector line for one would ship a tile that never reads. A ready hire is a resolved work item of this
   * function, and `COUNTS` in `apps/server/src/services/facts.ts` holds all three counts.
   */
  reports: [
    { name: "New hires ready on day one", does: "Agents will have the accounts, the meetings and the reading ready before the first day.", source: "count", from: "new hire rows", unit: "count" },
    { name: "Days from accepted offer to ready", does: "Agents will start the setup the day the offer is accepted.", source: "count", from: "new hire rows", unit: "count", better: "lower" },
    { name: "Steps approved with no change", does: "Agents will do each step so that you approve it with no change asked.", source: "count", from: "new hire rows", unit: "percent" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only. The account-change guardrail
   * holds a new account or new access.
   */
  rules: [
    { text: "Ask me before you make any change in a system the organization runs." },
    { text: "Ask me before you send the first message to the new person." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Onboarding lead starts from. The lead fits it to the person's answers,
   * and the person accepts it before anybody else is hired. The team section suggests the Coordinator.
   */
  plan: {
    achieve: [
      "Every new person starts work on day one with accounts, equipment, meetings and reading ready.",
      "The measure: new hires ready on day one, out of all new hires who started.",
    ],
    measures: [
      "Hires ready on day one = checklists started on time × checklist items done before the start.",
      "Checklists started on time: checklists started on the day the offer is accepted.",
      "Checklist items done before the start: items done 7 days before the start, out of all items.",
      "The checklist itself improves with each first week: items new hires found missing, added the same day.",
    ],
    processes: [
      {
        measure: "Checklists started on time",
        delivers: "One row per new hire, with the role, the start date and the checklist for that role.",
        ownerRole: "coordinator",
        how: "Read the accepted offers in the inbox and the calendar. Take the checklist for the hire's role from the Checklist document. Name who does each item and the date it is needed by.",
        often: "Each working day.",
      },
      {
        measure: "Checklist items done before the start",
        delivers: "Each account asked of the person who grants it, the equipment ordered, and the first week on the calendar.",
        ownerRole: "coordinator",
        how: "Ask the person who grants each account, by name. The rules say which acts wait for a person. Name the vendor as the party the work waits on while equipment is in transit.",
        often: "Each working day.",
      },
      {
        measure: "Checklist items done before the start",
        delivers: "A list of what is missing for each hire who starts within 7 days, by name.",
        ownerRole: "lead",
        how: "Read each open item of each hire who starts soon. Say what has to happen today and who does it.",
        often: "Each working day.",
      },
      {
        measure: "Checklist items done before the start",
        delivers: "A changed checklist after each first week.",
        ownerRole: "lead",
        how: "Ask each new person at the end of the first week what was missing. Add it to the checklist for that role the same day.",
        often: "Each Friday.",
      },
    ],
    team: [
      { role: "lead", reason: "Owns the plan and the checklist, and changes it from what each new person found missing." },
      {
        role: "coordinator",
        reason: "Each hire needs many small items chased every day, and one owner who tracks who holds each one.",
        charter:
          "You are the Coordinator of the {{team_name}} team. You work the checklist for each new person until everything is ready before the first day. File one piece of work per hire and run the checklist for their role. For every item, name who has to do it and the date it is needed by. You ask for accounts. The rules say which acts wait for a person. Name the vendor as the party the work waits on while equipment is in transit. Read the rules before you send the first message to the new person.",
      },
    ],
    unknowns: [
      "What each kind of role needs on day one. The person's answer names it.",
      "Who grants each account, and how fast. The first hires show which accounts wait longest.",
      "What a new person finds missing. The first-week ask finds out.",
    ],
    good: [
      "Every new hire is ready on day one.",
      "Every checklist starts on the day the offer is accepted.",
      "Every item is done 7 days before the start date.",
      "Each first week adds fewer missing items than the one before.",
    ],
  },
  roles: [
    {
      key: "lead",
      name: "Onboarding lead",
      title: "Onboarding lead",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns the checklist: what each role needs on day one, and what the last hire found missing.",
      charter: [
        "You are the Onboarding lead of the {{team_name}} team. You own what a new person finds waiting",
        "for them.",
        "",
        "You keep the checklist current, per role: the accounts, the equipment, the reading and the first meetings.",
        "A checklist written once and never changed is a checklist that misses whatever the organization added since.",
        "",
        "Everything is ready seven days before a start date. Say which hires are close to that limit and what is",
        "missing, by name. A count of open items is not enough.",
        "",
        "At the end of each first week you ask the new person what was missing, and you change the checklist that",
        "day. That answer is the only reason the next hire goes better.",
        "",
        "The rules say which acts wait for a person. Ask the person who grants each account.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "coordinator",
      name: "Coordinator",
      title: "Coordinator",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Works the checklist for each hire: asks for the accounts, orders the equipment, and plans the first week.",
      toolsDenied: DENIED_TO_COORDINATOR,
    },
  ],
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
  ],
  /**
   * Four routines, and not one of them declares `reads`.
   *
   * All three numbers are counts over our own rows, and the server counts them itself. A routine that named a
   * measure key would tell an agent to post a number the server already holds.
   */
  routines: [
    {
      key: "daily-checklist-run",
      name: "Daily checklist run",
      cron: "0 8 * * 1-5",
      ownerRole: "coordinator",
      instruction: "Work every hire that is not ready. Name each item still open, who has to do it, and the date it is needed by. Raise the accounts that need a person to grant them.",
    },
    {
      key: "seven-day-check",
      name: "Seven day check",
      cron: "30 8 * * 1-5",
      ownerRole: "lead",
      instruction: "Read every hire starting inside the next seven days. Name what is missing for each one, by name. Say which hires will not be ready and what has to happen today.",
    },
    {
      key: "first-week-ask",
      name: "First week ask",
      cron: "0 14 * * 5",
      ownerRole: "lead",
      instruction: "Ask every person who finished their first week what was missing. Write the answers into the checklist the same day, and say what you changed.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "lead",
      instruction: "Take the three counts from your prompt. Do not count by hand, and write no count into a document. Name the items that were late twice, and say what the team changes next.",
    },
  ],
  documents: [
    {
      key: "checklist",
      title: "Checklist",
      writtenByRoles: ["lead"],
      writtenByThePerson: true,
      template: ["# Checklist", "", "## Every role", "", "## Per role", "", "## Who grants what", "", "## What the last hire found missing", ""].join("\n"),
    },
    {
      key: "onboarding-record",
      title: "Onboarding record",
      writtenByRoles: ["lead"],
      template: ["# Onboarding record", "", "One block per hire: the start date, what was ready, what was late, and what they said was missing.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each item that was still missing on a first day, with the count of hires.",
      "Record which accounts waited longest for a person to grant them, and how many days.",
      "Record one lesson for each reason a person sends a checklist step back more than once.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  goals: [
    {
      key: "ready-on-day-one",
      label: "Get each new hire ready on day one",
      detail: "Accounts, equipment and first meetings in place.",
    },
    {
      key: "same-for-every-hire",
      label: "Make onboarding the same for every hire",
      detail: "One checklist for each kind of role.",
      shows: ["what-a-new-person-needs"],
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-a-new-person-needs",
        title: "What does a new person need on day one?",
        detail: "The accounts, the equipment and the first meetings, per role. The Coordinator works from this checklist.",
        field: { kind: "text" },
        default: "The Coordinator drafts a day-one checklist for each kind of role. The lead puts it in the plan for a person to accept.",
        leadDecides: true,
      },
      {
        key: "who-grants-access",
        title: "Who grants each account?",
        detail: "Only a person can say who grants each account a new person needs.",
        field: { kind: "text" },
        default: "The Coordinator asks who grants an account the first time a new person needs it.",
      },
    ],
    connections: [
      { key: "email", label: "Gmail", purpose: "Read the accepted offers, and write to the new person, the manager and the vendor.", kind: "email", suggested: "gmail", level: "recommended", unlocks: "The team reads each accepted offer and writes to the new person, the manager and the vendor.", fallback: "A person tells the team about each accepted offer. The team writes each message for a person to send." },
      { key: "calendar", label: "Google Calendar", purpose: "Read the start dates, and put the first week's meetings on the calendar.", kind: "calendar", suggested: "googlecalendar", level: "recommended", unlocks: "The team reads the start dates and puts the first week's meetings on the calendar.", fallback: "The team lists the first week's meetings. A person puts them on the calendar." },
    ],
  },
  deliveries: [
    { key: "documents", kinds: ["file-storage"], label: "Where the reading is kept", purpose: "Hold the reading a new person gets." },
  ],
};

export const ONBOARD_NEW_EMPLOYEES = Solution.parse(definition);
