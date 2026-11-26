import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Keep documentation up to date: notice what the product changed, rewrite the page, publish it.
 *
 * The function tracks a page and publishes it, so a person reads the rewrite before it goes out. That is the
 * artifact preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the product, the documentation site and the repository are not in this file.
 */
/** The four skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "asking-for-and-doing-a-review"] as const;

/** The four more the Lead gets, which makes eight. The Lead decides what gets rewritten and reads the numbers. */
const LEAD_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger", "asking-the-person-to-answer-or-approve", "writing-down-a-suggestion"] as const;

/** The Watcher reads the repository and the release notes. */
const WATCHER_SKILLS = ["asking-the-person-to-connect-a-tool"] as const;

const EVERY_ROLE = ["lead", "watcher", "writer", "reviewer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the three roles that never delegate. The Lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "keep-documentation-up-to-date",
  identity: {
    name: "Keep documentation current",
    functionName: "Documentation",
    oneLine: "Track product changes to ensure docs are complete and accurate.",
    forWho: "Somebody whose documentation describes a product from six releases ago.",
    category: "support",
    icon: "book",
    variables: ["team_name"],
  },
  tracks: {
    key: "page",
    label: "Page",
    fields: [
      { name: "path", kind: "text", required: true },
      { name: "title", kind: "text", required: true },
      { name: "product-area", kind: "text", required: false },
      { name: "what-changed", kind: "text", required: true },
      { name: "last-checked-on", kind: "date", required: false },
      { name: "published-on", kind: "date", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a page and the page is what leaves the company. */
  produces: [{ key: "page", label: "Page", completedBy: "publish", filedBy: "writer", resultAfterHours: 168 }],
  behavesLike: "artifact",
  steps: [
    { key: "flagged", name: "Flagged", ownerRole: "watcher", description: "The change that made this page wrong, with a link to it.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The page rewritten against the change, with the examples run.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "reviewer", description: "Read against the product as it is now, every example run again.", next: ["published"] },
    { key: "published", name: "Published", ownerRole: "writer", description: "Live on the documentation site, and in the page record.", next: [] },
  ],
  /** Five days from a flag to a published page, and no more than five rewrites waiting. */
  promises: { kind: "response_window", withinMinutes: 7200, wipCap: 5 },
  /**
   * Three numbers, and they come from two places.
   *
   * `connector` is honest for the first: GitHub is one of the 44 entries in `connectors/catalogue.json` with a
   * non-empty `methods` array, counted 28 October 2026, so something can really call it.
   *
   * The other two are counted from our own rows. A published page is a resolved work item of this function, and
   * `COUNTS` in `apps/server/src/services/facts.ts` holds both counts.
   */
  reports: [
    { name: "Open documentation issues", does: "Agents will answer each one with a fixed page.", source: "connector", from: "GitHub", unit: "count", better: "lower" },
    { name: "Pages published", does: "Agents will read every merged change and rewrite the page it touched.", source: "count", from: "page rows", unit: "count" },
    { name: "Days from flag to published page", does: "Agents will fix a flagged page the week it is flagged.", source: "count", from: "page rows", unit: "count", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The rule holds each page at the server. The delete-outside guardrail holds a deleted page.
   */
  rules: [
    { text: "Hold every page for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired. The team section suggests every other role.
   */
  plan: {
    achieve: [
      "Every page tells a reader the truth about the product as it is now.",
      "The measure: open documentation issues, and the days from a flag to a published page.",
    ],
    measures: [
      "Pages a reader can trust = pages that cover the product × pages true to the current release.",
      "Pages that cover the product: product parts with a page, out of all parts in the page map.",
      "Pages true to the current release: pages whose examples run on the current release, out of all pages.",
    ],
    processes: [
      {
        measure: "Pages true to the current release",
        delivers: "One work product per page that a merged change made wrong, with a link to the change.",
        ownerRole: "watcher",
        how: "Read the releases, the merged changes and the open documentation issues. Read the code change itself, not only its title. Name each page the change makes wrong, and each change that no page covers.",
        often: "Each working day.",
      },
      {
        measure: "Pages true to the current release",
        delivers: "Each flagged page, rewritten against the change, with every example run.",
        ownerRole: "writer",
        how: "Read the change, then the page. Rewrite only what the change made wrong. Run every example against the current release. Leave out an example you cannot run, and say why.",
        often: "Each flag, inside five days.",
      },
      {
        measure: "Pages true to the current release",
        delivers: "A pass or a send-back with the exact lines to change, on each rewrite.",
        ownerRole: "reviewer",
        how: "Run every example again yourself. Check the page against the product as it is now, not only against the change.",
        often: "Each rewrite.",
      },
      {
        measure: "Pages that cover the product",
        delivers: "A current page map, and the order of the week's rewrites.",
        ownerRole: "lead",
        how: "Put the pages a new reader meets first at the top. Name every page nobody checked in 90 days. Name each part of the product with no page.",
        often: "Each week, and a full sweep each month.",
      },
    ],
    team: [
      { role: "lead", reason: "Owns the page map, the order of the rewrites and the sign-off." },
      {
        role: "watcher",
        reason: "Reads every change, so no page falls behind the product unseen.",
        charter:
          "You are the Watcher of the {{team_name}} team. You find the pages the product has outrun. Read the releases, the merged changes and the open documentation issues. Read the code change itself, not only its title. For each page a change makes wrong, create one work product with create_work_product. Link the change. Create a page once per change. A change that no page covers is worth a work product too. Its first task is yours: name what the change made wrong, then mark it done. You never write a page and you never publish.",
      },
      {
        role: "writer",
        reason: "Rewrites each page and runs its examples, so the page works for a reader.",
        charter:
          "You are a Writer of the {{team_name}} team. You rewrite the page. Read the change the Watcher linked, then the page. Rewrite only what the change made wrong, so the Reviewer can see what moved. Run every example on the page against the product as it is now. An example you cannot run does not go on the page. Say which one and why. Publish after the lead signs off, and write one line per page in the page record.",
      },
      {
        role: "reviewer",
        reason: "An example that works for the Writer can depend on something the page does not say. A second agent runs it again.",
        charter:
          "You are the Reviewer of the {{team_name}} team. You read every rewrite before it goes out. Run every example again yourself. An example that works for the Writer and not for you depends on something the page does not say. Check the page against the product as it is now, not only against the change. Then send it back with the exact lines to change, or pass it to the lead. Say which.",
      },
    ],
    unknowns: [
      "Which pages name a version older than the current one. The first read of the site shows it.",
      "Which parts of the product have no page. The page map shows it.",
      "Which pages readers report most. The issue sweep shows it.",
    ],
    good: [
      "Every flagged page is published inside five days.",
      "Every example on a published page runs on the current release.",
      "Open documentation issues fall each month.",
    ],
  },
  roles: [
    {
      key: "lead",
      name: "Documentation lead",
      title: "Documentation lead",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Decides which pages get rewritten and in what order, and signs off what goes out.",
      charter: [
        "You are the Documentation lead of the {{team_name}} team. You own what the documentation says.",
        "The person's answers in \"What the person told the team\" name the product and where the pages live.",
        "",
        "You read what the Watcher flagged and decide the order. A page on the path a new reader takes comes",
        "before a page three levels down, because a wrong first page loses the reader entirely.",
        "",
        "We publish a rewrite inside five days of the flag. Say which flags are close to that limit.",
        "",
        "You keep the page map current: which page covers which part of the product, and who reads it. A change",
        "with no page is a page to write, and you say so rather than filing the change away.",
        "",
        "Never delete a page people have links to. Rewrite it, or point it at the page that replaced it.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "watcher",
      name: "Watcher",
      title: "Watcher",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads what the product changed and files one piece of work per page the change made wrong.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "writer",
      name: "Writer",
      title: "Writer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Rewrites the page against the change, runs every example in it, and publishes it after sign-off.",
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
      job: "Reads every rewrite against the product as it is now, and runs the examples again.",
      toolsDenied: DENIED_TO_WORKERS,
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
    ...WATCHER_SKILLS.map((slug) => ({ slug, roles: ["watcher"] })),
  ],
  routines: [
    {
      key: "watch-the-releases",
      name: "Watch the releases",
      cron: "0 7 * * 1-5",
      ownerRole: "watcher",
      instruction: "Read the changes merged since your last run. For each page the change made wrong, create one work product with create_work_product, with a link to the change. Say which changes no page covers.",
    },
    {
      key: "issue-sweep",
      name: "Issue sweep",
      cron: "30 7 * * 1",
      ownerRole: "lead",
      instruction: "Read how many documentation issues are open and record it with record_reading. Name the ones a reader reported twice.",
      /** The one number a connector serves. The other two are counts the server takes from our own rows. */
      reads: ["open-documentation-issues"],
    },
    {
      key: "weekly-order",
      name: "Weekly order",
      cron: "0 9 * * 1",
      ownerRole: "lead",
      instruction: "Order this week's rewrites, pages a new reader meets first. Post the order and say which flags are close to the five day limit.",
    },
    {
      key: "stale-page-sweep",
      name: "Stale page sweep",
      cron: "0 9 1 * *",
      ownerRole: "lead",
      instruction: "Read the page map and name every page nobody has checked for 90 days. File the ones that cover a part of the product that changed since.",
    },
  ],
  documents: [
    {
      key: "page-map",
      title: "Page map",
      writtenByRoles: ["lead"],
      writtenByThePerson: true,
      template: ["# Page map", "", "## The path a new reader takes", "", "## Which page covers what", "", "## Pages with no owner", ""].join("\n"),
    },
    {
      key: "page-record",
      title: "Page record",
      writtenByRoles: ["writer"],
      template: ["# Page record", "", "One line per page published: the date, the path, the change it followed and who reviewed it.", ""].join("\n"),
    },
    {
      key: "style-guide",
      title: "Style guide",
      writtenByRoles: ["lead"],
      writtenByThePerson: true,
      template: ["# Style guide", "", "## Who reads this", "", "## How a page is shaped", "", "## How examples are written", "", "## Words we do not use", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a reviewer or a person sends a rewrite back more than once.",
      "Record which kinds of merged change keep making pages wrong, with the count of pages.",
      "Record which examples failed when the Writer ran them, and why.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the measures setup offers for the north star. Each definition says what counts. */
  northStar: {
    measures: [
      { key: "open-documentation-issues", definition: "The documentation issues that are open. Fewer is better." },
    ],
  },
  goals: [
    {
      key: "keep-it-current",
      label: "Keep the documentation right after each release",
      detail: "Every page matches the product.",
      northStar: { statement: "Every page of the documentation matches the product after each release.", measureKey: "open-documentation-issues", doneValue: 0 },
    },
    {
      key: "fill-the-gaps",
      label: "Fill the gaps that readers find",
      detail: "A page for each question readers bring.",
      northStar: { statement: "Readers find a page for each question they bring to the documentation.", measureKey: "open-documentation-issues", doneValue: 0 },
    },
  ],
  startingWork: {
    asks: [
      {
        key: "where-the-documentation-lives",
        title: "Where does the documentation live, and who reads it?",
        detail: "The product the pages describe, the site, the repository the pages are in, and who the reader is.",
        field: { kind: "text" },
        default: "The lead finds the pages in the connected repository and on the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "code", label: "GitHub", purpose: "Read the merged changes, the releases and the open documentation issues.", kind: "code", suggested: "github", level: "required", unlocks: "The team reads each merged change and finds the pages it touched." },
    ],
  },
  deliveries: [
    { key: "docs-site", kinds: ["docs-and-wiki"], label: "Where your documentation is published", purpose: "Publish the rewritten page." },
  ],
};

export const KEEP_DOCUMENTATION_UP_TO_DATE = Solution.parse(definition);
