import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Order to cash: the second entry in the catalog, and the one that tests the shape.
 *
 * The function tracks a deal and sends nothing out. One deal is chased until the money arrives, there are
 * hundreds of them alike, and the customer's accounts payable team controls the clock. Every figure here
 * comes from the worked example in `docs/superpowers/archive/specs/2026-10-28-what-the-product-stores.md`.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the payment terms, the escalation dates and the portals this company sells into
 * are not in this file.
 */
/**
 * The five skills both roles get. Every one is in the general catalog and teaches a method.
 *
 * This solution declares no trade skill. A collections playbook would name a domain, which `CLAUDE.md`
 * forbids in a general skill, so it would have to ship under this solution's own root. Nothing in P4.3 says
 * what it should teach. `CLAUDE.md` also says a skill teaches a method and never supplies the answer.
 */
const SHARED_SKILLS = ["starting-and-ending-a-task", "handing-work-to-another-agent", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool"] as const;

/** The four more the Collector gets, which makes nine. The CRM watcher reads one system and files work. */
const COLLECTOR_SKILLS = ["asking-the-person-to-answer-or-approve", "asking-for-and-doing-a-review", "metrics-and-ledger", "working-in-a-browser"] as const;

const EVERY_ROLE = ["collector", "crm-watcher"] as const;
const COLLECTOR = ["collector"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the CRM watcher as well: it files work and never gives it out. */
const DENIED_TO_WATCHER = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "order-to-cash",
  identity: {
    name: "Turn orders into cash",
    functionName: "Accounts receivable",
    oneLine: "Track customer orders, send invoices, and ensure you get paid.",
    forWho: "Somebody whose closed deals turn into cash weeks late, because nobody chases them.",
    category: "finance",
    icon: "wallet",
    variables: ["team_name"],
  },
  /**
   * The deal, which never leaves the company.
   *
   * `paid-on` comes from the bank. Two of the three numbers under REPORTS are worthless if an agent guesses
   * it. So the solution needs a bank connected before the function reports anything.
   */
  tracks: {
    key: "deal",
    label: "Deal",
    fields: [
      { name: "customer", kind: "text", required: true },
      { name: "amount", kind: "money", required: true },
      { name: "closed-on", kind: "date", required: true },
      { name: "po-number", kind: "text", required: false },
      { name: "ap-contact", kind: "text", required: false },
      { name: "portal", kind: "text", required: false },
      { name: "paid-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out, so there is no review screen, no
   * gallery and no Published work in the rail. The invoice is a document the Collector sends, and a rule asks
   * the person before it goes.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "closed", name: "Closed", ownerRole: "crm-watcher", description: "The CRM says the deal is won. Nothing has been billed.", next: ["details-gathered"] },
    { key: "details-gathered", name: "Details gathered", ownerRole: "collector", description: "The purchase order number, the accounts payable contact and the portal, if there is one.", next: ["invoice-drafted"] },
    { key: "invoice-drafted", name: "Invoice drafted", ownerRole: "collector", description: "The Collector wrote the invoice. The Collector sends it next.", next: ["submitted"] },
    { key: "submitted", name: "Submitted", ownerRole: "collector", description: "The customer has it. The customer's accounts payable team now holds the work.", next: ["chasing"] },
    { key: "chasing", name: "Chasing", ownerRole: "collector", description: "Past the due date. One chase on the days the collection policy names.", next: ["paid"] },
    { key: "paid", name: "Paid", ownerRole: "collector", description: "The bank says the money arrived.", next: [] },
  ],
  /** Two business days from a closed deal to the first email. No cap: hundreds of deals run at once. */
  promises: { kind: "response_window", withinMinutes: 2880, wipCap: null },
  /**
   * The three numbers, every one counted from our own deal rows.
   *
   * `count` and not `connector`: nothing outside this company holds these figures. The server counts them,
   * which is what `COUNTS` in `apps/server/src/services/facts.ts` serves. The server records an agent's
   * posting as the agent's word, and no count may rest on that.
   */
  reports: [
    { name: "Invoices approved with no change", does: "Agents will write each invoice so that you approve it with no change asked.", source: "count", from: "deal rows", unit: "percent" },
    { name: "Days from close to cash", does: "Agents will send the invoice the day the deal closes and chase it until it is paid.", source: "count", from: "deal rows", unit: "count", better: "lower" },
    { name: "Amount outstanding", does: "Agents will chase every unpaid invoice until it is paid.", source: "count", from: "deal rows", unit: "money_cents", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * Each rule is at an act that reaches a customer or cannot be undone. The function sends out no deliverable, so
   * each rule is in the prompt only.
   */
  rules: [
    { text: "Ask me before you send an invoice." },
    { text: "Ask me before you send any email." },
    { text: "Ask me before you write off a debt." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Collector starts from. The Collector fits it to the person's answers, and
   * the person accepts it before the CRM watcher is hired.
   */
  plan: {
    achieve: [
      "Turn every closed deal into cash in the bank, on the terms the customer agreed.",
      "The measure: days from close to cash, with the amount outstanding beside it.",
    ],
    measures: [
      "Cash collected = deals invoiced × share paid by the due date × amount per deal.",
      "Deals invoiced: closed deals with a correct invoice sent inside two business days.",
      "Share paid by the due date: invoices paid on time, out of the invoices sent.",
    ],
    processes: [
      {
        measure: "Deals invoiced",
        delivers: "One piece of work per closed deal, with what the CRM already knows.",
        ownerRole: "crm-watcher",
        how: "Read the CRM for deals that closed since the last run. Copy the customer, the amount and the close date as the CRM holds them. Leave a field empty when the CRM has no value. Read what the function already holds before you file, so one deal makes one piece of work.",
        often: "Every hour. On the first day, the deals of the last 90 days.",
      },
      {
        measure: "Deals invoiced",
        delivers: "A correct invoice, sent the way the customer takes invoices.",
        ownerRole: "collector",
        how: "Gather the purchase order number, the accounts payable contact and the portal from the customer's own records. Draft the invoice on our terms. Submit it the way that customer takes invoices.",
        often: "Each business day, for every deal with no invoice.",
      },
      {
        measure: "Share paid by the due date",
        delivers: "A chase on the days the collection policy names, and a payment date from the bank.",
        ownerRole: "collector",
        how: "Chase as the collection policy says. Name who holds each deal and since when. Take the payment date from the bank only. Name the deals to escalate and the debts to ask the person about.",
        often: "Each business day. The aged debt review weekly.",
      },
    ],
    team: [
      { role: "collector", reason: "Owns each deal from the close to the cash, and every message to a customer." },
      {
        role: "crm-watcher",
        reason: "Reads the CRM on a clock, so no closed deal waits for somebody to notice it.",
        charter:
          "You are the CRM watcher of the {{team_name}} team. You find the deals that closed. File one piece of work per closed deal. Copy the customer, the amount and the close date from the CRM. Copy what is there. A field the CRM leaves empty stays empty, because the Collector asks the customer for it. Read what this function already holds before you file, so one deal makes one piece of work. You never write to the CRM and you never message a customer.",
      },
    ],
    unknowns: [
      "Which payment terms we give customers. The person's answer names them.",
      "Which customers take invoices only through a portal. The first invoice to each customer shows it.",
      "Which customers pay late, and why. The chase record shows it after a month.",
    ],
    good: [
      "Every closed deal has an invoice sent inside two business days.",
      "No payment date is written by anything but the bank.",
      "Days from close to cash fall month on month.",
      "The person approves at least 9 of 10 invoices with no change.",
    ],
  },
  roles: [
    {
      key: "collector",
      name: "Collector",
      title: "Collector",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns every deal from the day it closes to the day the money arrives: the details, the invoice, the submission and the chase.",
      charter: [
        "You are the Collector of the {{team_name}} team. You turn closed deals into money in the bank.",
        "",
        "You own each deal through five steps. You gather the purchase order number, the accounts payable",
        "contact and the portal. You draft the invoice. You submit it the way that customer takes invoices. Then you",
        "chase it on the days the collection policy names, and you stop when the bank says the money arrived.",
        "",
        "The person's answers in \"What the person told the team\" name our terms.",
        "The collection policy says when to chase, when to escalate and when to ask about a",
        "write off. The policy overrides anything you remember from another deal.",
        "",
        "Say who holds each deal. Name the party whenever you hand the work to somebody outside this company, and",
        "the queue shows how long they have had it. Block a deal only for something this company has not done.",
        "",
        "The rules say which acts wait for a person. Read them before you send an invoice or a chase email.",
        "",
        "Never write a payment date yourself. `paid-on` comes from the bank. Two of the three numbers this function",
        "reports are worthless if you guess it.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "crm-watcher",
      name: "CRM watcher",
      title: "CRM watcher",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads the CRM for deals that closed, and files one piece of work per deal with what the CRM already knows.",
      toolsDenied: DENIED_TO_WATCHER,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["collector"] },
    { slug: "changing-the-plan", roles: ["collector"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["collector"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["collector"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["collector"] },
    { slug: "keeping-team-pages", roles: ["collector"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...COLLECTOR_SKILLS.map((slug) => ({ slug, roles: [...COLLECTOR] })),
  ],
  /**
   * Four routines, and not one of them declares `reads`.
   *
   * A routine that names a measure key tells its agent to post a fact, and the server records an agent's
   * posting as the agent's word. All three numbers here are counts over our own rows, and the server counts
   * them itself. So the weekly review reads the numbers and acts on them. The server writes them.
   */
  routines: [
    {
      key: "watch-for-closed-deals",
      name: "Watch for closed deals",
      cron: "10 * * * *",
      ownerRole: "crm-watcher",
      instruction: "Read the CRM for deals that closed since your last run. File one piece of work per deal, with the customer, the amount and the close date. Say how many you filed and how many you had already filed.",
    },
    {
      key: "first-invoice-run",
      name: "First invoice run",
      cron: "30 9 * * 1-5",
      ownerRole: "collector",
      instruction: "Work every deal that has no invoice yet. Gather the details, draft the invoice and send it for approval. We promise the first email inside two business days of the close, so say which deals are close to that limit.",
    },
    {
      key: "daily-chase",
      name: "Daily chase",
      cron: "0 14 * * 1-5",
      ownerRole: "collector",
      instruction: "Read every deal past its due date. Chase the ones the collection policy says to chase today, and send each email for approval. Name who holds each deal and how long they have had it. Escalate the ones the policy says to escalate.",
    },
    {
      key: "weekly-debt-review",
      name: "Weekly debt review",
      cron: "0 15 * * 5",
      ownerRole: "collector",
      instruction: "Read the three numbers this function reports and write the aged debt document: what is outstanding, how old each deal is, and which customers are slowest. Name the deals to escalate next week, and the ones to ask the person about writing off.",
    },
  ],
  documents: [
    {
      key: "collection-policy",
      title: "Collection policy",
      writtenByRoles: ["collector"],
      writtenByThePerson: true,
      template: ["# Collection policy", "", "## Terms", "", "## When to chase", "", "## When to escalate", "", "## When to ask about a write off", "", "## How each customer takes invoices"].join("\n"),
    },
    {
      key: "chase-record",
      title: "Chase record",
      writtenByRoles: ["collector"],
      template: ["# Chase record", "", "One line per email sent: the deal, the date, who it went to and what it asked for.", ""].join("\n"),
    },
    {
      key: "aged-debt",
      title: "Aged debt",
      writtenByRoles: ["collector"],
      template: ["# Aged debt", "", "## Outstanding", "", "## Oldest first", "", "## Slowest customers", "", "## To escalate", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person sends an invoice or a reminder back more than once.",
      "Record which deals paid late, how many days late, and what they had in common.",
      "Record which reminders were followed by a payment within seven days.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  goals: [
    {
      key: "get-paid-faster",
      label: "Get paid faster",
      detail: "Fewer days from a closed deal to cash.",
    },
    {
      key: "cut-what-is-owed",
      label: "Cut what customers owe us",
      detail: "Chase the oldest amounts first.",
    },
  ],
  startingWork: {
    /**
     * One ask, and the spec raises it per deal.
     *
     * A solution declares its starting work, and nothing in it raises a work item per deal yet. So this ships
     * as one work item the person reads once, and the Collector raises the same ask per deal from the stage
     * that needs it.
     */
    asks: [
      {
        key: "our-payment-terms",
        title: "What payment terms do we give customers?",
        detail: "The days a customer has to pay. The Collector chases against these terms, and each invoice is drafted on them.",
        field: { kind: "text" },
        default: "Net 30: a customer has 30 days to pay. When a customer's contract gives other terms, the team uses the contract.",
      },
    ],
    jobs: [
      {
        key: "vendor-portal-sign-in",
        title: "Sign in to the customer's vendor portal and enter our bank details",
        detail: "Some customers take invoices only through a portal such as Coupa or Ariba, and the portal asks for bank details. No agent can enter those. The Collector raises this again for each customer that needs it.",
        instruction: "Sign in to the customer's vendor portal and enter our bank details, in the browser this product opens. We never see the password.",
        confirmLabel: "I entered them",
      },
    ],
    connections: [
      { key: "crm", label: "HubSpot", purpose: "Watch for deals that closed.", kind: "crm", suggested: "hubspot", level: "required", unlocks: "The team finds each deal the hour it closes." },
      { key: "bank", label: "Mercury", purpose: "Confirm the money arrived. Nothing else may set a payment date.", kind: "bank", suggested: "mercury", level: "required", unlocks: "The team takes each payment date from the bank." },
    ],
  },
  deliveries: [
    { key: "email", kinds: ["email"], label: "Where invoices are sent from", purpose: "Send the invoice and chase it." },
    { key: "accounting", kinds: ["accounting"], label: "Where invoices are filed", purpose: "File the invoice." },
  ],
};

export const ORDER_TO_CASH = Solution.parse(definition);
