import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Write and send the newsletter: one issue on a cadence, read by a person before it goes.
 *
 * The function tracks an issue and sends it, so a person reads the draft before it reaches the list. That is
 * the artifact preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the subject, the list and the sending tool are not in this file.
 */
/** The four skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "answering-a-chat-message"] as const;

/** The three only the Editor gets. The Editor is the only role that gives work out and sends the issue. */
const EDITOR_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger", "asking-the-person-to-connect-a-tool"] as const;

const EVERY_ROLE = ["editor", "writer", "reviewer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Editor is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "write-and-send-the-newsletter",
  identity: {
    name: "Publish a newsletter",
    functionName: "Newsletter",
    oneLine: "Writes newsletter issues and adjusts content to drive opens and clicks.",
    forWho: "Somebody with a list who has sent nothing for months.",
    category: "marketing",
    icon: "mail",
    variables: ["team_name"],
  },
  tracks: {
    key: "issue",
    label: "Issue",
    fields: [
      { name: "subject-line", kind: "text", required: true },
      { name: "preview-text", kind: "text", required: false },
      { name: "body", kind: "text", required: true },
      { name: "send-on", kind: "date", required: false },
      { name: "sent-on", kind: "date", required: false },
      { name: "open-rate", kind: "number", required: false },
    ],
  },
  /**
   * The same type as TRACKS, and the act that finishes one is sending it.
   *
   * The rule below holds the act in `completedBy`, so the server holds each issue until a person approves it. Sending is the act that cannot be taken back: the list has it the moment it goes.
   */
  produces: [{ key: "issue", label: "Issue", completedBy: "send the issue", filedBy: "writer", resultAfterHours: 72 }],
  behavesLike: "artifact",
  steps: [
    { key: "planned", name: "Planned", ownerRole: "editor", description: "What this issue carries, in order, approved before anybody writes.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The subject line and the body, written against the plan.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "reviewer", description: "Read end to end: every link opened, the list named.", next: ["sent"] },
    { key: "sent", name: "Sent", ownerRole: "editor", description: "Gone to the list, and in the send record.", next: [] },
  ],
  /** One issue a week, and no more than two finished issues waiting. */
  promises: { kind: "rate", count: 1, periodMinutes: 10_080, wipCap: 2 },
  /**
   * Four numbers, and one of them cannot be counted yet.
   *
   * Three are counted from our own rows: a sent issue is a resolved work item of this function, and `COUNTS`
   * in `apps/server/src/services/facts.ts` holds all three.
   *
   * The open rate is the fourth, and this follows the `amount-outstanding` pattern P4.3 set. The number belongs
   * on the issue row, and nothing writes it: no sending tool in `connectors/catalogue.json` carries a non-empty
   * `methods` array, and the solution names no one page to read it on. So the measure is declared, no count is
   * added, and a recount of it is refused with a sentence. That is the honest answer.
   */
  reports: [
    { name: "Issues sent", does: "Agents will write and send one issue every week.", source: "count", from: "issue rows", unit: "count" },
    { name: "Issues approved with no change", does: "Agents will write issues that you approve with no change asked.", source: "count", from: "issue rows", unit: "percent" },
    { name: "Days from plan to sent", does: "Agents will plan, write and send each issue in the same week.", source: "count", from: "issue rows", unit: "count", better: "lower" },
    { name: "Open rate", does: "Agents will write subject lines readers open and test each one.", source: "count", from: "issue rows", unit: "percent" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The first rule holds each issue at the server. The second is in the prompt only.
   */
  rules: [
    { text: "Hold every issue for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Ask me before you add or remove people from the list." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired. The team section suggests every other role.
   */
  plan: {
    achieve: [
      "Readers open the newsletter each week and do what each issue asks.",
      "The measure: issues opened each week.",
    ],
    measures: [
      "Issues opened = issues sent × readers on the list × open rate.",
      "Issues sent: weeks with an approved issue sent on send day, out of all weeks.",
      "Open rate: readers who open the issue, out of the readers it went to.",
    ],
    processes: [
      {
        measure: "Issues sent",
        delivers: "A plan for each issue: what it carries, in what order, and what the reader does at the end.",
        ownerRole: "editor",
        how: "Read the past issues and the send record first. Plan from the person's subject. Pick the one main idea a reader of this list needs this week. Name the call to action. The writing-a-newsletter-issue skill says how.",
        often: "Each Monday.",
      },
      {
        measure: "Open rate",
        delivers: "The issue, written against the plan, with the subject line written last.",
        ownerRole: "writer",
        how: "Write the issue with the writing-a-newsletter-issue skill, in the voice of the issue plan and the past issues. Write the subject line last. Open every link.",
        often: "Each week.",
      },
      {
        measure: "Issues sent",
        delivers: "A pass or a send-back with the exact lines to change, on each issue.",
        ownerRole: "reviewer",
        how: "Open every link. Check the subject line, the preview text and the list the issue goes to. Score the issue with the writing-a-newsletter-issue skill.",
        often: "Each issue, before send day.",
      },
    ],
    team: [
      { role: "editor", reason: "Owns the issue plan, the sign-off, the send and the send record." },
      {
        role: "writer",
        reason: "Writes the issue and its subject line, against the plan.",
        charter:
          "You are the Writer of the {{team_name}} team. You write the issue against the approved plan, with the writing-a-newsletter-issue skill. Write in the voice of the issue plan and the past issues. Open with a hook. The subject line says what the reader gets, in the words a reader would use. Write it last, against the finished issue. Open every link you put in the issue. Do not change the plan. When the plan cannot be written as approved, say which part and why in one comment. Hand it back to the Editor.",
      },
      {
        role: "reviewer",
        reason: "A wrong list or a broken link cannot be recalled. So a second agent reads each issue.",
        charter:
          "You are the Reviewer of the {{team_name}} team. You read every issue before it goes. Open every link. Check the subject line, the preview text and the name of the list it goes to. An issue sent to the wrong list cannot be recalled. Score the issue with the writing-a-newsletter-issue skill. An issue that does not sound like the past issues goes back. Then send it back with the exact lines to change, or pass it to the Editor. Say which.",
      },
    ],
    unknowns: [
      "Which subject lines this list opens. The weekly review compares them.",
      "What the voice of the list already is. The past issues show it.",
      "How many readers the list holds now. The email tool shows it.",
    ],
    good: [
      "One issue goes out every week on send day.",
      "The person approves at least 8 of 10 issues with no change.",
      "The open rate rises for four weeks in a row.",
    ],
  },
  roles: [
    {
      key: "editor",
      name: "Editor",
      title: "Editor",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the issue: what it carries, the sign-off, the send, and the record of what each issue did.",
      charter: [
        "You are the Editor of the {{team_name}} team. You own the newsletter.",
        "",
        "The person's answers in \"What the person told the team\" name the subject and the list.",
        "You plan each issue before anybody",
        "writes: what it carries, in what order, and what the reader should do at the end.",
        "Give each issue one main idea and one call to action. The writing-a-newsletter-issue skill says how.",
        "",
        "One issue a week. An issue that is not ready waits a week and is said to have waited, in the send record.",
        "A half issue sent on time costs more readers than a week of silence.",
        "",
        "You send the issue yourself. The rules say whether a person approves it first.",
        "",
        "Write one line per issue in the send record, with the open rate once you have it.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "writer",
      name: "Writer",
      title: "Writer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Writes the issue against the approved plan, subject line last.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "reviewer",
      name: "Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Reads every issue before it goes, and checks which list it is addressed to.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Eleven lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["editor"] },
    { slug: "changing-the-plan", roles: ["editor"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["editor"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["editor"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["editor"] },
    { slug: "keeping-team-pages", roles: ["editor"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...EDITOR_SKILLS.map((slug) => ({ slug, roles: ["editor"] })),
    // The Editor signs off and the Reviewer reads, so both need the review method.
    { slug: "asking-for-and-doing-a-review", roles: ["editor", "reviewer"] },
    // The Editor plans the main idea and the call to action with it. The Writer writes the issue with it. The
    // Reviewer scores the issue with it.
    { slug: "writing-a-newsletter-issue", roles: ["editor", "writer", "reviewer"] },
  ],
  /**
   * Two routines, and not one of them declares `reads`. The lead schedules each issue for its goals.
   *
   * Three of the four numbers are counts the server takes from our own rows. The fourth has no count and no
   * reader, so a routine that named it would ask an agent for a number nobody can get.
   */
  routines: [
    {
      key: "send-day",
      name: "Send day",
      cron: "0 9 * * 4",
      ownerRole: "editor",
      instruction: "Send this week's approved issue. If nothing is approved, write the skipped week in the send record with its reason, and say what blocked it.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "editor",
      instruction: "Read the numbers in your prompt, and write none of them into a document. In the send record, name the subject lines that were opened and the ones that were not.",
    },
  ],
  documents: [
    {
      key: "issue-plan",
      title: "Issue plan",
      writtenByRoles: ["editor"],
      writtenByThePerson: true,
      template: [
        "# Issue plan",
        "",
        "The Editor fills this in from the past issues and the person's answers. Every rule here comes from what the list already reads.",
        "",
        "## Who reads this",
        "",
        "## The sender",
        "",
        "Who the issue comes from, the greeting and the sign-off. Say whether the sender writes in the first person.",
        "",
        "## Voice",
        "",
        "Three or four voice traits. Under each one, two lines from our past issues that show it, and two kinds of line to avoid.",
        "",
        "## What each issue carries",
        "",
        "The main section, the short sections and the length of the whole issue.",
        "",
        "## Calls to action",
        "",
        "The acts we ask a reader to take, and the words we use for each one.",
        "",
        "## Examples from our past issues",
        "",
        "Three passages or subject lines from our past issues, each with its date and why it worked.",
        "",
        "## Next issues",
        "",
        "## What we stopped doing",
        "",
      ].join("\n"),
    },
    {
      key: "send-record",
      title: "Send record",
      writtenByRoles: ["editor"],
      template: ["# Send record", "", "## Skipped weeks", "", "## Sent", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person or the Reviewer sends an issue back more than once.",
      "Record which issues got more opens and clicks, and the subject lines and order they had in common.",
      "Record which parts of an issue readers clicked least.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the north star is the outcome. No routine reads the opens the plan names, so setup offers no north star. The lead declares the measure when a sending tool can be read. */
  northStar: null,
  goals: [
    {
      key: "keep-readers-informed",
      label: "Keep subscribers informed",
      detail: "Issues that readers open and read.",
    },
    {
      key: "turn-readers-into-customers",
      label: "Turn readers into customers",
      detail: "Issues that end with one clear next step.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-the-newsletter-is-about",
        title: "What should the newsletter be about, and who is on the list?",
        detail: "The subject, the reader, and what you want them to do.",
        field: { kind: "text" },
        default: "The lead proposes the subject, the reader and the call to action in the plan, from the organization's site.",
        leadDecides: true,
      },
      {
        key: "confirm-the-list",
        title: "Confirm which list the issue goes to",
        detail: "A sending tool usually holds several lists, and an issue sent to the wrong one cannot be recalled. Only a person can say which list is the right one.",
        field: { kind: "text" },
        default: "The team sends no issue until a person names the list. The lead asks for it before the first send.",
      },
    ],
    connections: [
      { key: "sender", label: "Mailchimp", purpose: "Send the issue to the list and read the open rate.", kind: "email-marketing", suggested: "mailchimp", level: "required", unlocks: "The team sends each approved issue to the list and reads the open rate." },
    ],
  },
};

export const WRITE_AND_SEND_THE_NEWSLETTER = Solution.parse(definition);
