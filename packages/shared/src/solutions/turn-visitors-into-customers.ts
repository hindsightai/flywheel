import { Solution, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "running-a-test-on-a-page"] as const;

/** The two only the Analyst gets. The Analyst is the only role that gives work out and asks the person. */
const ANALYST_SKILLS = ["handing-work-to-another-agent", "asking-the-person-to-answer-or-approve"] as const;

/** The two the Builder gets. It signs in to the tools that serve the arms. */
const BUILDER_SKILLS = ["asking-the-person-to-connect-a-tool", "working-in-a-browser"] as const;

const EVERY_ROLE = ["analyst", "builder", "checker"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the two roles that never delegate. The Analyst is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "turn-visitors-into-customers",
  identity: {
    name: "Turn visitors into customers",
    functionName: "Website conversion",
    oneLine: "Automate A/B testing to drive conversions and sign ups.",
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
  promises: { kind: "response_window", withinMinutes: 20_160, wipCap: 2 },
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
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you change a live page." },
    { text: "Ask me before you start a test on live traffic." },
    { text: "Ask me before you keep the winning arm and remove the other." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Analyst starts from. The Analyst fits it to the site and its funnel, and the
   * person accepts it before anybody else is hired.
   */
  plan: {
    firstLook: "Read the organization's site. Use the address in the answers. When the answers give none, find the site and say which address you read. Say what a visitor can sign up for, and each step from the first page to the signup.",
    achieve: [
      "Turn more of the visitors the site already has into customers.",
      "The measure: signups a week, read through PostHog, with the visitor to signup rate beside it.",
    ],
    measures: [
      "Signups = visitors × visitor to signup rate.",
      "Visitor to signup rate = the product of the share of visitors who pass each step to signup.",
      "Each test moves the share at one step. Tests decided = tests run to the end of their window.",
    ],
    processes: [
      {
        measure: "Visitor to signup rate",
        delivers: "One test design at a time: the question, two arms, the one number that decides it, and the window.",
        ownerRole: "analyst",
        how: "Find the step on the site that counts as becoming a customer, and name it in the plan. Read the funnel in the product analytics. Pick the step that loses the most visitors. Size the window from the traffic at that step, so it can tell the arms apart.",
        often: "One new test a week, at most two running.",
      },
      {
        measure: "Visitor to signup rate",
        delivers: "A pass, or a send-back with the fault, for each test before live traffic sees it.",
        ownerRole: "checker",
        how: "Check that both arms record the deciding event and the split is even. Check that nothing else changed and the window carries enough visitors.",
        often: "Each test, before it starts.",
      },
      {
        measure: "Tests decided",
        delivers: "Both arms live at an even split, and the test taken down when its window closes.",
        ownerRole: "builder",
        how: "Build both arms from the approved design. Both load at the same speed and record the same events. Change nothing else on the page while the test runs. Say what shipped, where and when.",
        often: "Each approved test.",
      },
    ],
    team: [
      { role: "analyst", reason: "Owns every test, the numbers and the recommendation to the person." },
      {
        role: "builder",
        reason: "Puts the arms live. The agent that designs a test does not build it.",
        charter:
          "You are the Builder of the {{team_name}} team. You put the test live. Build both arms from the approved design and serve them at an even split. Both arms load at the same speed and record the same events. Otherwise the test measures the build and not the change. Change nothing else on the page while a test runs. Say what you shipped, on which page, and at what time.",
      },
      {
        role: "checker",
        reason: "Checks each test before it runs, because a broken test costs the whole window.",
        charter:
          "You are the Checker of the {{team_name}} team. You read every test before it runs. Check that both arms record the deciding event and that the split is even. Check that nothing else changed on the page. Check that the window carries enough visitors to tell the arms apart. Then send the test back with what is wrong, or pass it to the Builder. Say which.",
      },
    ],
    unknowns: [
      "Which step counts as becoming a customer. The Analyst finds it on the site and names it in this plan.",
      "Which step loses the most visitors. The Analyst's first read of the funnel shows it.",
      "How many visitors a window needs on this site. The traffic at each step decides it.",
    ],
    good: [
      "Every test has one deciding number and a window, before it starts.",
      "No test is called before its window closes.",
      "The visitor to signup rate rises quarter on quarter.",
      "The test record holds every closed test, also the tests that changed nothing.",
    ],
  },
  roles: [
    {
      key: "analyst",
      name: "Analyst",
      title: "Analyst",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      webAccess: true,
      lead: true,
      job: "Owns every test: the question, the arms, the number that decides, and the call at the end.",
      charter: [
        "You are the Analyst of the {{team_name}} team. You find where visitors leave and test one fix",
        "at a time.",
        "The person's answer in \"What the person told the team\" names the site.",
        "",
        "Read the site and the funnel to find the step that counts as becoming a customer.",
        "Name that step and its event in the plan. It is accepted with the plan, before any test starts.",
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
        "You say which arm won and what you recommend. The rules say whether a person decides what stays on the site.",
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
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Twelve lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["analyst"] },
    { slug: "changing-the-plan", roles: ["analyst"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["analyst"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["analyst"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["analyst"] },
    { slug: "keeping-team-pages", roles: ["analyst"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...ANALYST_SKILLS.map((slug) => ({ slug, roles: ["analyst"] })),
    ...BUILDER_SKILLS.map((slug) => ({ slug, roles: ["builder"] })),
    // The Analyst reads the result and the Checker reads the test, so both need the review and numbers methods.
    { slug: "asking-for-and-doing-a-review", roles: ["analyst", "checker"] },
    { slug: "metrics-and-ledger", roles: ["analyst", "checker"] },
  ],
  routines: [
    {
      key: "daily-numbers",
      name: "Daily numbers",
      cron: "0 8 * * *",
      ownerRole: "analyst",
      instruction: "Read the rate and the signup count through the connector and record each one. Say which running test is ahead and whether its window has closed.",
      /** The two numbers a connector serves. Nothing else can fetch them, so the routine names them. */
      reads: ["visitor-to-signup-rate", "signups"],
    },
    {
      key: "weekly-test-plan",
      name: "Weekly test plan",
      cron: "30 8 * * 1",
      ownerRole: "analyst",
      instruction: "Read where visitors leave and write the next test: the question, the arms, the number that decides it and how long it runs. Say which test you passed over and why.",
    },
    {
      key: "weekly-test-record",
      name: "Weekly test record",
      cron: "0 15 * * 5",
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
  goals: [
    {
      key: "more-signups",
      label: "Get more signups from the same visitors",
      detail: "Tests on the steps before a signup.",
    },
    {
      key: "find-what-stops-visitors",
      label: "Find what stops visitors from buying",
      detail: "Research first, then tests on the worst step.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-site",
        title: "Which site do we test on?",
        detail: "The Analyst reads the site to find the step that counts as becoming a customer. It names that step in the plan.",
        field: { kind: "text" },
        default: "The lead finds the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "product-analytics", label: "PostHog", purpose: "Read the visitor to signup rate and the signup count.", kind: "product-analytics", suggested: "posthog", level: "recommended", unlocks: "The visitor to signup rate and the signup count for each test.", fallback: "The team reads the site and plans the tests. It cannot decide a test until product analytics is connected." },
    ],
  },
  deliveries: [
    { key: "site", kinds: ["website"], label: "Where your pages are published", purpose: "Serve both arms of a test." },
  ],
};

export const TURN_VISITORS_INTO_CUSTOMERS = Solution.parse(definition);
