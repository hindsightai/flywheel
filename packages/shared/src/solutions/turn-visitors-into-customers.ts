import { Solution, startingMission, type SolutionInput } from "../api/solutions";

/**
 * Turn visitors into customers: run one test at a time on the pages people already land on.
 *
 * The first solution that behaves like an experiment. The work has arms and a window, and nothing it makes
 * leaves the company: a test is a change to a page the company already owns. So `hasArms` and `hasWindow` are
 * yes, `reviewableOutput` is no, and there is no gallery and no review queue.
 *
 * The preset answers `hasStages` no, so no screen draws a board for this function. The three steps below still
 * exist, because a pipeline holds the work and a pipeline has stages.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the pages, the traffic and the signup flow are not in this file.
 */
/** The four skills every role gets. Three are in the general catalog; the fourth ships with this solution. */
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "running-an-experiment"] as const;

/** The two only the Analyst gets. The Analyst is the only role that gives work out and asks the person. */
const ANALYST_SKILLS = ["delegation-and-handoffs", "asking-the-operator"] as const;

/** The two the Builder gets. It signs in to the tools that serve the arms. */
const BUILDER_SKILLS = ["accounts-and-vault", "hosted-browser"] as const;

const EVERY_ROLE = ["analyst", "builder", "checker"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Analyst is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "turn-visitors-into-customers",
  identity: {
    name: "Turn visitors into customers",
    oneLine: "Runs one test at a time on the pages people land on, and keeps what wins.",
    forWho: "Somebody who already has visitors and loses most of them before they sign up.",
    category: "sales",
    icon: "zap",
    variables: ["team_name"],
  },
  /**
   * The test, which never leaves the company.
   *
   * `decided-on` is the day a person said which arm wins. An agent that writes it before the window closes has
   * called a test on a number that was still moving, so the Analyst's charter forbids it.
   */
  tracks: {
    key: "test",
    label: "Test",
    fields: [
      { name: "name", kind: "text", required: true },
      { name: "page", kind: "text", required: true },
      { name: "question", kind: "text", required: true },
      { name: "arms", kind: "text", required: true },
      { name: "number-that-decides", kind: "text", required: true },
      { name: "started-on", kind: "date", required: false },
      { name: "decided-on", kind: "date", required: false },
      { name: "winner", kind: "text", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. A test changes a page the company
   * already owns, which is why the first rule below is on any change rather than on a publish.
   */
  produces: [],
  behavesLike: "experiment",
  steps: [
    { key: "designed", name: "Designed", ownerRole: "analyst", description: "The question, the arms, the number that decides and how long it runs.", next: ["running"] },
    { key: "running", name: "Running", ownerRole: "builder", description: "Both arms are live and the split is even.", next: ["decided"] },
    { key: "decided", name: "Decided", ownerRole: "analyst", description: "The window closed, a person read the result, and one arm stays.", next: [] },
  ],
  /** Fourteen days from starting a test to deciding it, and two tests at once at most. */
  promises: { kind: "response_window", withinMinutes: 20_160, timezone: "America/Chicago", wipCap: 2 },
  /**
   * Three numbers, and two of them come through a connector.
   *
   * `connector` is honest for the first two: PostHog is one of the 44 entries in
   * `connectors/catalogue.json` with a non-empty `methods` array, counted 28 October 2026, so something can
   * really call it. Until P3 can prove a connector read the way it proves a browser read, a reading an agent
   * posts still records `agent`. The tile says so.
   *
   * The third is counted from our own rows: a decided test is a resolved work item of this function.
   */
  reports: [
    { name: "Visitor to signup rate", does: "Agents will run one test at a time on the page visitors land on and keep what wins.", source: "connector", from: "PostHog", unit: "percent" },
    { name: "Signups", does: "Agents will keep the tests that sign up more visitors.", source: "connector", from: "PostHog", unit: "count" },
    { name: "Tests decided", does: "Agents will run each test to a decision and start the next one.", source: "count", from: "test rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you change a live page." },
    { text: "Ask me before you start a test on live traffic." },
    { text: "Ask me before you keep the winning arm and remove the other." },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Turn more of the visitors the site already has into signups.",
      "Grow the visitor to signup rate and the number of signups.",
    ],
    [
      "The team runs one test at a time on the pages people land on.",
      "Each test has a question, two arms, the number that decides it, and a window.",
      "The Checker checks that a test measures what it says before live traffic sees it.",
      "The team keeps the arm that wins.",
      "The Analyst picks the next test from where visitors leave.",
      "The test record holds every closed test. This includes the tests that changed nothing.",
    ],
  ),
  roles: [
    {
      key: "analyst",
      name: "Analyst",
      title: "Analyst",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns every test: the question, the arms, the number that decides, and the call at the end.",
      charter: [
        "You are the Analyst of the {{team_name}} team. You find where visitors leave and test one fix",
        "at a time.",
        "",
        "Every test carries four things before it starts: the question, the two arms, the one number that decides",
        "it, and how long it runs. A test with two numbers has no answer, because the arms can win one each.",
        "",
        "You run two tests at once at most, and never two on the same page. Two tests on one page cannot be told",
        "apart afterwards.",
        "",
        "Never call a test before its window closes. A number that is still moving is not a result. Write what you",
        "learned in the test record, including the tests that changed nothing, because a test that changed nothing",
        "is the cheapest thing this function can tell you.",
        "",
        "A person decides what stays on the site. You say which arm won and what you recommend.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "builder",
      name: "Builder",
      title: "Builder",
      role: "engineer",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Builds both arms, puts the test live at an even split, and takes it down when the window closes.",
      charter: [
        "You are the Builder of the {{team_name}} team. You put the test live.",
        "",
        "You build both arms from the approved design and serve them at an even split. Both arms load at the same",
        "speed and record the same events, or the test measures the build and not the change.",
        "",
        "You change nothing else on the page while a test runs. Say what you shipped, on which page, and at what",
        "time, so the Analyst can read the number from the right hour.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "checker",
      name: "Checker",
      title: "Checker",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Checks a test measures what it says it measures, before it reaches live traffic.",
      charter: [
        "You are the Checker of the {{team_name}} team. You read every test before it runs.",
        "",
        "You check four things: both arms record the event the test is decided on, the split is even, nothing else",
        "changed on the page, and the window is long enough to carry enough visitors to tell the arms apart.",
        "",
        "Then you do one of two things and say which: send the test back with what is wrong, or pass it to the",
        "Builder. A test that reaches live traffic measuring the wrong thing costs the window as well as the work.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Ten lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Task 2.5: the lead writes the mission from the answers and proposes rules.
    { slug: "setting-the-mission", roles: ["analyst"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...ANALYST_SKILLS.map((slug) => ({ slug, roles: ["analyst"] })),
    ...BUILDER_SKILLS.map((slug) => ({ slug, roles: ["builder"] })),
    // The Analyst reads the result and the Checker reads the test, so both need the review and numbers methods.
    { slug: "review-protocol", roles: ["analyst", "checker"] },
    { slug: "metrics-and-ledger", roles: ["analyst", "checker"] },
  ],
  routines: [
    {
      key: "daily-numbers",
      name: "Daily numbers",
      cron: "0 8 * * *",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Read the rate and the signup count through the connector and record each one. Say which running test is ahead and whether its window has closed.",
      /** The two numbers a connector serves. Nothing else can fetch them, so the routine names them. */
      reads: ["visitor-to-signup-rate", "signups"],
    },
    {
      key: "weekly-test-plan",
      name: "Weekly test plan",
      cron: "30 8 * * 1",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Read where visitors leave and write the next test: the question, the arms, the number that decides it and how long it runs. Say which test you passed over and why.",
    },
    {
      key: "weekly-test-record",
      name: "Weekly test record",
      cron: "0 15 * * 5",
      timezone: "America/Chicago",
      ownerRole: "analyst",
      instruction: "Write every test that closed this week into the test record: the question, the arms, the measure that decided it, the winner and what we learned. Include the tests that changed nothing.",
    },
  ],
  documents: [
    {
      key: "test-record",
      title: "Test record",
      writtenByRoles: ["analyst"],
      template: ["# Test record", "", "One block per test: the question, the arms, the measure that decided it, the winner and what we learned.", ""].join("\n"),
    },
    {
      key: "where-visitors-leave",
      title: "Where visitors leave",
      writtenByRoles: ["analyst"],
      writtenByThePerson: true,
      template: ["# Where visitors leave", "", "## The steps a visitor takes", "", "## Where most of them stop", "", "## What we have already tried", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each test that ended, with the arm that won, the number and the window.",
      "Record which kinds of change raised the signup rate, and which did not.",
      "Record one lesson for each reason the Checker or a person stopped a test before it went live.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  startingWork: {
    asks: [
      {
        key: "what-counts-as-a-customer",
        title: "What step counts as becoming a customer?",
        detail: "The one event a test is decided on: a signup, a trial, a paid plan. Every test reads this number, so nothing starts until it is here.",
        ask: { verb: "do", instruction: "Say which step counts as becoming a customer, and where on the site it happens.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
    ],
    connections: [
      { key: "product-analytics", label: "PostHog", purpose: "Read the visitor to signup rate and the signup count.", options: [{ provider: "posthog", label: "PostHog", signInUrl: "https://posthog.com" }] },
      { key: "site", label: "Where your pages are published", purpose: "Serve both arms of a test. Pick the tool the site runs on.", required: false, options: [{ provider: "cms", label: "Website builder", signInUrl: "" }] },
    ],
    begins: [
      {
        key: "read-where-visitors-leave",
        title: "Read where visitors leave today",
        ownerRole: "analyst",
        instruction: "List the steps a visitor takes to become a customer and how many reach each one. Say which step loses the most people, so the first test goes there.",
      },
    ],
  },
};

export const TURN_VISITORS_INTO_CUSTOMERS = Solution.parse(definition);
