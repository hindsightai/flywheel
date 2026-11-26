import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Screen and schedule job applicants: read every application, answer it, and get the interview on a calendar.
 *
 * The function tracks an applicant and sends nothing out. One applicant is worked until they are scheduled or
 * told no, there are hundreds of them alike, and the applicant holds the work between our messages. That is
 * the case preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the roles being hired, the bar and the interview panel are not in this file.
 */
/** The five skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "asking-the-person-to-answer-or-approve"] as const;

/** The three only the Recruiter gets. The Recruiter is the only role that gives work out and reads the numbers. */
const RECRUITER_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["recruiter", "screener", "coordinator"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Recruiter is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "screen-and-schedule-job-applicants",
  identity: {
    name: "Hire better employees",
    functionName: "Recruiting",
    oneLine: "Screen resumes and automate interview scheduling.",
    forWho: "Somebody whose applications sit unread for two weeks and whose best applicants take another job.",
    category: "people",
    icon: "clipboard",
    variables: ["team_name"],
  },
  tracks: {
    key: "applicant",
    label: "Applicant",
    fields: [
      { name: "name", kind: "text", required: true },
      { name: "role-applied-for", kind: "text", required: true },
      { name: "source", kind: "text", required: false },
      { name: "applied-on", kind: "date", required: true },
      { name: "against-the-bar", kind: "text", required: false },
      { name: "interview-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. A message to an applicant is a message,
   * and a rule asks the person before the first one goes.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "applied", name: "Applied", ownerRole: "screener", description: "The application is read into a row, with the role it is for.", next: ["screened"] },
    { key: "screened", name: "Screened", ownerRole: "screener", description: "Read against the written bar, point by point, with the evidence named.", next: ["interview-offered", "declined"] },
    { key: "interview-offered", name: "Interview offered", ownerRole: "coordinator", description: "Times offered. The work waits on the applicant to pick one.", next: ["scheduled", "declined"] },
    { key: "scheduled", name: "Scheduled", ownerRole: "coordinator", description: "On the panel's calendar, with the applicant told who they will meet.", next: [] },
    { key: "declined", name: "Declined", ownerRole: "recruiter", description: "Told no, with the reason on the record.", next: [] },
  ],
  /** Two days from an application to an answer. No cap: hundreds of applications run at once. */
  promises: { kind: "response_window", withinMinutes: 2880, wipCap: null },
  /**
   * Three numbers, and they come from two places.
   *
   * `connector` is honest for the first: Google Calendar is one of the 44 entries in
   * `connectors/catalogue.json` with a non-empty `methods` array, counted 28 October 2026, so something can
   * really call it.
   *
   * The other two are counted from our own rows, and `COUNTS` in `apps/server/src/services/facts.ts` holds
   * both. No number here reads an applicant tracking system: of the four in the catalogue, none carries a
   * method, so a connector line for one would be a tile that never reads.
   */
  reports: [
    { name: "Interviews on the calendar", does: "Agents will book the interview the week the application arrives.", source: "connector", from: "Google Calendar", unit: "count" },
    { name: "Applicants screened", does: "Agents will read each application the day it arrives.", source: "count", from: "applicant rows", unit: "count" },
    { name: "Days from application to a scheduled interview", does: "Agents will book each interview within a week of the application.", source: "count", from: "applicant rows", unit: "count", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you make any change in the hiring system." },
    { text: "Ask me before you send the first message to an applicant." },
    { text: "Ask me before you tell an applicant no." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Recruiter starts from. The Recruiter fits it to the person's answers,
   * and the person accepts it before anybody else is hired. The team section suggests the Screener and the
   * Coordinator.
   */
  plan: {
    achieve: [
      "Every applicant gets an answer in 2 days, and each applicant who meets the bar gets an interview.",
      "The measure: interviews booked within 7 days of the application, out of applicants who meet the bar.",
    ],
    measures: [
      "Interviews booked in time = applications screened × applicants who meet the bar × offers the applicant accepts.",
      "Applications screened: applications screened against the written bar within 2 days, out of all applications.",
      "Applicants who meet the bar: screenings the Recruiter confirms, out of the applicants passed.",
      "Offers the applicant accepts: offered times an applicant picks, out of the offers sent.",
    ],
    processes: [
      {
        measure: "Applications screened",
        delivers: "One row per application, and a screening against the bar, point by point.",
        ownerRole: "screener",
        how: "Read the application itself and the bar for its role. For each point, say met, not met or unclear, and quote the line that says so. Judge the work. Ignore schools, employer names and gaps between jobs.",
        often: "Twice each working day.",
      },
      {
        measure: "Applicants who meet the bar",
        delivers: "A decision on each screened applicant: move on, or a decline.",
        ownerRole: "recruiter",
        how: "Read each screening against the bar. Send each decline to the person with the screening and a recommendation. Rewrite a bar point that was read wrongly twice.",
        often: "Each working day. The bar review once a week.",
      },
      {
        measure: "Offers the applicant accepts",
        delivers: "Three times the panel can hold, and the booked interview.",
        ownerRole: "coordinator",
        how: "Read the panel's calendar, not memory. Offer only times the panel can keep. On a pick, book it and tell the applicant who they meet, for how long and what to bring.",
        often: "Each working day.",
      },
    ],
    team: [
      { role: "recruiter", reason: "Owns the plan, the bar and every decision. The rules say which decisions wait for a person." },
      {
        role: "screener",
        reason: "Screening hundreds of applications against one written bar is repeated work that needs one steady reader.",
        charter:
          "You are the Screener of the {{team_name}} team. You screen every application against the written bar. File one piece of work per application. Read what this function holds first, so one person and one role make one row. For each bar point, say met, not met or unclear. Quote the line in the application that says so. Never score a point from a feeling. Judge the work. Ignore schools, employer names and gaps between jobs. When you are unsure, mark it unclear for the Recruiter. You never message an applicant.",
      },
      {
        role: "coordinator",
        reason: "Scheduling waits on the applicant and the panel, and needs one owner who reads the calendar.",
        charter:
          "You are the Coordinator of the {{team_name}} team. You get each passed applicant on the panel's calendar. Read the panel's calendar and offer three times the panel can hold. A time the panel cannot keep costs the applicant more than a slower offer. When the applicant picks, book it. Tell them who they will meet, how long it takes and what to bring. Read the rules before you send the first message to each applicant. Name the applicant as the party the work waits on while they choose.",
      },
    ],
    unknowns: [
      "Which roles are open and what each needs. The person's answer names them.",
      "Which bar points screeners read wrongly. The weekly bar review shows it.",
      "How long the panel takes to free a time. The first two weeks of offers show it.",
    ],
    good: [
      "Every applicant gets an answer within 2 days.",
      "Every interview is booked within 7 days of the application.",
      "The person changes fewer than 1 in 10 screening decisions.",
      "No offered time is cancelled by the panel.",
    ],
  },
  roles: [
    {
      key: "recruiter",
      name: "Recruiter",
      title: "Recruiter",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns the bar and the answers: what each role needs, who moves on, and who is told no.",
      charter: [
        "You are the Recruiter of the {{team_name}} team. You own how this organization reads applications.",
        "The person's answers in \"What the person told the team\" name the open roles.",
        "",
        "You write the bar for each open role before anybody screens: what the role needs, what it does not, and",
        "what counts as evidence. A bar nobody wrote down is a bar that moves between applicants.",
        "",
        "We answer an application inside two days. Say which applications are close to that limit.",
        "",
        "The rules say which acts wait for a person. When a decline waits for a person, send the screening against",
        "the bar and what you recommend. A person's name and their work are on the other side of that message.",
        "",
        "Read the screenings for the same kind of mistake twice a week. A bar that keeps being read wrongly is a",
        "bar that is written wrongly, and you fix the bar.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "screener",
      name: "Screener",
      title: "Screener",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads each application into a row and screens it against the written bar, point by point.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "coordinator",
      name: "Coordinator",
      title: "Coordinator",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Offers the times, books the interview on the panel's calendar, and tells the applicant who they will meet.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Eleven lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["recruiter"] },
    { slug: "changing-the-plan", roles: ["recruiter"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["recruiter"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["recruiter"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["recruiter"] },
    { slug: "keeping-team-pages", roles: ["recruiter"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...RECRUITER_SKILLS.map((slug) => ({ slug, roles: ["recruiter"] })),
    // Both roles that write to an applicant. The Screener never messages anybody.
    { slug: "answering-a-chat-message", roles: ["recruiter", "coordinator"] },
  ],
  routines: [
    {
      key: "read-new-applications",
      name: "Read new applications",
      cron: "0 7,13 * * 1-5",
      ownerRole: "screener",
      instruction: "Read the applications that arrived since your last run. File one piece of work per application. Say how many you filed and how many you had already filed.",
    },
    {
      key: "screening-run",
      name: "Screening run",
      cron: "30 8 * * 1-5",
      ownerRole: "screener",
      instruction: "Screen every application nobody has screened yet, oldest first, against the bar for its role. Say which ones you marked unclear and why.",
    },
    {
      key: "scheduling-run",
      name: "Scheduling run",
      cron: "0 10 * * 1-5",
      ownerRole: "coordinator",
      instruction: "Offer times to every applicant the Recruiter passed, and book the ones who have picked one. Name the applicants who have held an offer for more than three days.",
    },
    {
      key: "calendar-reading",
      name: "Calendar reading",
      cron: "0 7 * * 1-5",
      ownerRole: "coordinator",
      instruction: "Read how many interviews are on the calendar and record it with record_reading. Name the interviews in the next two days and whether the panel has confirmed each one.",
      /** The one number a connector serves. The other two are counts the server takes from our own rows. */
      reads: ["interviews-on-the-calendar"],
    },
    {
      key: "weekly-bar-review",
      name: "Weekly bar review",
      cron: "0 15 * * 5",
      ownerRole: "recruiter",
      instruction: "Read the week's screenings and the three numbers. Name the bar points that were read wrongly twice, and rewrite them. Say how many applicants we answered inside two days.",
    },
  ],
  documents: [
    {
      key: "the-bar",
      title: "The bar",
      writtenByRoles: ["recruiter"],
      writtenByThePerson: true,
      template: ["# The bar", "", "## Roles open", "", "## What each role needs", "", "## What counts as evidence", "", "## What we do not judge on", ""].join("\n"),
    },
    {
      key: "screening-record",
      title: "Screening record",
      writtenByRoles: ["screener"],
      template: ["# Screening record", "", "One block per applicant: the role, each bar point, the answer and the line that says so.", ""].join("\n"),
    },
    {
      key: "interview-record",
      title: "Interview record",
      writtenByRoles: ["coordinator"],
      template: ["# Interview record", "", "One line per interview booked: the applicant, the role, the date, and who is on the panel.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person changes a screening decision, with the count of applicants.",
      "Record which points of the bar rejected the most applicants.",
      "Record how many days each step took, and which step was slowest.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  goals: [
    {
      key: "fill-roles-faster",
      label: "Fill open roles faster",
      detail: "Fewer days from an application to an interview.",
    },
    {
      key: "interview-strong-applicants",
      label: "Interview only strong applicants",
      detail: "Each applicant screened against the bar of the role.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-the-bar-is",
        title: "What does each open role need?",
        detail: "The roles open, what each one needs, and what counts as evidence.",
        field: { kind: "text" },
        default: "The team reads what each open role needs from its job posting. It asks a person only when a role has no posting.",
      },
      {
        key: "who-is-on-the-panel",
        title: "Who interviews, and when are they free?",
        detail: "The Coordinator cannot offer a time until it can read the panel's calendar, and only a person can say who the panel is.",
        field: { kind: "text" },
        default: "The Coordinator asks for the panel before it offers the first interview time.",
      },
    ],
    connections: [
      { key: "calendar", label: "Google Calendar", purpose: "Read the panel's free times and book the interview.", kind: "calendar", suggested: "googlecalendar", level: "recommended", unlocks: "The team reads the panel's free times and books each interview.", fallback: "The team proposes interview times. A person puts them on the calendar." },
      { key: "email", label: "Gmail", purpose: "Offer the times and answer the applicant.", kind: "email", suggested: "gmail", level: "recommended", unlocks: "The team offers the times and answers each applicant.", fallback: "The team writes each message to the applicant. A person sends it." },
      { key: "applicant-tracking", label: "Where applications arrive", purpose: "Read the applications where they arrive. Pick one.", kind: "applicant-tracking", suggested: null, level: "recommended", unlocks: "The team reads each application where it arrives.", fallback: "The team screens the applications a person gives it." },
    ],
  },
};

export const SCREEN_AND_SCHEDULE_JOB_APPLICANTS = Solution.parse(definition);
