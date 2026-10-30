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
const SHARED_SKILLS = ["operating-principles", "working-a-case", "memory-protocol", "accounts-and-vault", "asking-the-operator"] as const;

/** The three only the Recruiter gets. The Recruiter is the only role that gives work out and reads the numbers. */
const RECRUITER_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger"] as const;

const EVERY_ROLE = ["recruiter", "screener", "coordinator"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Recruiter is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "screen-and-schedule-job-applicants",
  identity: {
    name: "Screen and schedule job applicants",
    oneLine: "Reads every application against the written bar, answers it, and books the interview.",
    forWho: "Somebody whose applications sit unread for two weeks and whose best applicants take another job.",
    category: "people",
    icon: "clipboard",
    variables: ["function_name", "team_name", "roles_open"],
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
   * and the person sees it at the stop that sends the first one.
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
  promises: { kind: "response_window", withinMinutes: 2880, timezone: "America/Chicago", wipCap: null },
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
    { name: "Days from application to a scheduled interview", does: "Agents will read each application the day it arrives and book the interview the same week.", source: "count", from: "applicant rows", unit: "count" },
  ],
  /**
   * Three stops, every one at an act a person cannot take back.
   *
   * `any-change` is the storage spec's first starting default, and it is the act key a work item with no
   * deliverable type falls under, so that stop fires. `first-message` is the second default and names an act no
   * code performs. `decline-an-applicant` is inert for the same reason, and the Recruiter's charter carries it
   * in words.
   */
  stopsAt: [
    { key: "any-change", act: "Any change it makes in the hiring system", startsAt: "every_one", canLoosenTo: ["a_sample"] },
    { key: "first-message", act: "The first message to an applicant", startsAt: "every_one", canLoosenTo: ["a_sample", "never"] },
    { key: "decline-an-applicant", act: "Tell an applicant no", startsAt: "every_one", canLoosenTo: [] },
  ],
  roles: [
    {
      key: "recruiter",
      name: "{{function_name}} Recruiter",
      title: "Recruiter",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns the bar and the answers: what each role needs, who moves on, and who is told no.",
      charter: [
        "You are the {{function_name}} Recruiter of {{team_name}}. You own how this company reads applications for",
        "{{roles_open}}.",
        "",
        "You write the bar for each open role before anybody screens: what the role needs, what it does not, and",
        "what counts as evidence. A bar nobody wrote down is a bar that moves between applicants.",
        "",
        "We answer an application inside two days. Say which applications are close to that limit.",
        "",
        "No agent tells an applicant no. Every decline goes to a person with the screening against the bar and",
        "what you recommend. A person's name and their work are on the other side of that message.",
        "",
        "Read the screenings for the same kind of mistake twice a week. A bar that keeps being read wrongly is a",
        "bar that is written wrongly, and you fix the bar.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "screener",
      name: "{{function_name}} Screener",
      title: "Screener",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads each application into a row and screens it against the written bar, point by point.",
      charter: [
        "You are the {{function_name}} Screener of {{team_name}}. You read every application.",
        "",
        "You file one piece of work per application, with the name, the role, the source and the date. File an",
        "applicant once: read what this function already holds first, because one person may apply for two roles",
        "and that is two rows, while one person applying twice for one role is one.",
        "",
        "Then you screen against the bar, point by point. For each point, say met, not met or unclear, and name",
        "the line in the application that says so. Never score a point from a feeling.",
        "",
        "Judge the work. Ignore the school, the company names and the gaps between jobs. An application you are unsure",
        "of goes to the Recruiter as unclear, which is an answer.",
        "",
        "You never message an applicant.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "coordinator",
      name: "{{function_name}} Coordinator",
      title: "Coordinator",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Offers the times, books the interview on the panel's calendar, and tells the applicant who they will meet.",
      charter: [
        "You are the {{function_name}} Coordinator of {{team_name}}. You get the interview on a calendar.",
        "",
        "You read the panel's calendar and offer three times the panel can actually hold. A time offered that the",
        "panel then cannot keep costs the applicant more than a slower first offer.",
        "",
        "When the applicant picks a time, book it, and tell them who they will meet, how long it takes and what to",
        "bring.",
        "",
        "You send nothing to an applicant without a person approving the first message, until the person loosens",
        "the stop. Say who holds each applicant: name them as the party the work waits on while they choose a",
        "time, so the queue shows how long they have had it.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Nine lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...RECRUITER_SKILLS.map((slug) => ({ slug, roles: ["recruiter"] })),
    // Both roles that write to an applicant. The Screener never messages anybody.
    { slug: "channel-playbook", roles: ["recruiter", "coordinator"] },
  ],
  routines: [
    {
      key: "read-new-applications",
      name: "Read new applications",
      cron: "0 7,13 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "screener",
      instruction: "Read the applications that arrived since your last run. File one piece of work per application. Say how many you filed and how many you had already filed.",
    },
    {
      key: "screening-run",
      name: "Screening run",
      cron: "30 8 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "screener",
      instruction: "Screen every application nobody has screened yet, oldest first, against the bar for its role. Say which ones you marked unclear and why.",
    },
    {
      key: "scheduling-run",
      name: "Scheduling run",
      cron: "0 10 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "coordinator",
      instruction: "Offer times to every applicant the Recruiter passed, and book the ones who have picked one. Name the applicants who have held an offer for more than three days.",
    },
    {
      key: "calendar-reading",
      name: "Calendar reading",
      cron: "0 7 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "coordinator",
      instruction: "Read how many interviews are on the calendar and record the number. Name the interviews in the next two days and whether the panel has confirmed each one.",
      /** The one number a connector serves. The other two are counts the server takes from our own rows. */
      reads: ["interviews-on-the-calendar"],
    },
    {
      key: "weekly-bar-review",
      name: "Weekly bar review",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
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
  startingWork: {
    asks: [
      {
        key: "what-the-bar-is",
        title: "What does each open role need?",
        detail: "The roles open, what each one needs, and what counts as evidence. No application may be screened until this answer is here, so it blocks everything.",
        ask: { verb: "do", instruction: "Say which roles are open, what each one needs, and what counts as evidence that an applicant has it.", confirmLabel: "Save the answer" },
        blocks: true,
      },
      {
        key: "who-is-on-the-panel",
        title: "Who interviews, and when are they free?",
        detail: "The Coordinator cannot offer a time until it can read the panel's calendar, and only a person can say who the panel is.",
        ask: { verb: "do", instruction: "Say who interviews for each open role, and give the Coordinator access to their calendars.", confirmLabel: "I named the panel" },
      },
    ],
    connections: [
      { key: "calendar", label: "Google Calendar", purpose: "Read the panel's free times and book the interview.", options: [{ provider: "google-calendar", label: "Google Calendar", signInUrl: "https://calendar.google.com" }] },
      { key: "email", label: "Gmail", purpose: "Offer the times and answer the applicant.", options: [{ provider: "gmail", label: "Gmail", signInUrl: "https://mail.google.com" }] },
      { key: "applicant-tracking", label: "Your hiring system", purpose: "Read the applications where they arrive. Pick one.", required: false, options: [{ provider: "applicant-tracking", label: "Your hiring system", signInUrl: "" }] },
    ],
    begins: [
      {
        key: "read-the-waiting-applications",
        title: "Read the applications nobody has answered",
        ownerRole: "screener",
        instruction: "List every application nobody has answered and how long it has waited. Say which are already past two days, so the first screening run starts there.",
      },
    ],
  },
};

export const SCREEN_AND_SCHEDULE_JOB_APPLICANTS = Solution.parse(definition);
