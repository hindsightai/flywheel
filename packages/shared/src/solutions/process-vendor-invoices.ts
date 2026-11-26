import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Process vendor invoices: read the invoice, match it, get it approved, and schedule the payment.
 *
 * The function tracks an invoice and sends nothing out. One invoice is worked until it is paid, there are
 * hundreds of them alike, and the vendor and the approver both hold the work at times. That is the case preset.
 *
 * It is the other half of `order-to-cash`: money leaving rather than money arriving.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the approval limits, the vendors and the payment days are not in this file.
 */
/** The five skills both roles get. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "asking-the-person-to-answer-or-approve"] as const;

/** The four more the Controller gets, which makes nine. The Controller reads the numbers and asks the person. */
const CONTROLLER_SKILLS = ["handing-work-to-another-agent", "asking-for-and-doing-a-review", "metrics-and-ledger", "working-in-a-browser"] as const;

const EVERY_ROLE = ["controller", "clerk"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the Clerk as well: it reads, matches and files, and never gives work out. */
const DENIED_TO_CLERK = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "process-vendor-invoices",
  identity: {
    name: "Pay vendor bills",
    functionName: "Accounts payable",
    oneLine: "Track invoices and make sure vendors get paid.",
    forWho: "Somebody who pays invoices late, twice, or without anybody checking what was ordered.",
    category: "finance",
    icon: "receipt",
    variables: ["team_name"],
  },
  /**
   * The invoice, which never leaves the company.
   *
   * `paid-on` comes from the bank or the accounting system. An agent that writes it itself has recorded a
   * payment nobody made, so the Clerk's charter forbids it.
   */
  tracks: {
    key: "invoice",
    label: "Invoice",
    fields: [
      { name: "vendor", kind: "text", required: true },
      { name: "invoice-number", kind: "text", required: true },
      { name: "amount", kind: "money", required: true },
      { name: "received-on", kind: "date", required: true },
      { name: "due-on", kind: "date", required: false },
      { name: "purchase-order", kind: "text", required: false },
      { name: "approved-on", kind: "date", required: false },
      { name: "paid-on", kind: "date", required: false },
    ],
  },
  /**
   * No deliverable type.
   *
   * Nothing this function makes is watched or read before it goes out. The payment is the act, and a rule asks
   * the person before an invoice is approved for payment.
   */
  produces: [],
  behavesLike: "case",
  steps: [
    { key: "received", name: "Received", ownerRole: "clerk", description: "The invoice is read: the vendor, the number, the amount and the dates.", next: ["matched"] },
    { key: "matched", name: "Matched", ownerRole: "clerk", description: "Matched to what was ordered and what arrived, or the difference is named.", next: ["approved", "queried"] },
    { key: "queried", name: "Queried", ownerRole: "controller", description: "We asked the vendor about a difference. The work waits on them.", next: ["matched"] },
    { key: "approved", name: "Approved", ownerRole: "controller", description: "The Controller approved the invoice for payment, inside the limits in the answers.", next: ["scheduled"] },
    { key: "scheduled", name: "Scheduled", ownerRole: "clerk", description: "In the payment run for the day the terms name.", next: ["paid"] },
    { key: "paid", name: "Paid", ownerRole: "clerk", description: "The bank or the accounting system says the money left.", next: [] },
  ],
  /** Three days from receiving an invoice to approving it. No cap: hundreds of invoices run at once. */
  promises: { kind: "response_window", withinMinutes: 4320, wipCap: null },
  /**
   * Four numbers, and one of them cannot be counted yet.
   *
   * `connector` is honest for the first: Xero is one of the 44 entries in `connectors/catalogue.json` with a
   * non-empty `methods` array, counted 28 October 2026, so something can really call it.
   *
   * Two are counted from our own rows, and `COUNTS` in `apps/server/src/services/facts.ts` holds both.
   *
   * The amount approved is the fourth, and this follows the `amount-outstanding` pattern P4.3 set. The sum
   * reads the `amount` an agent copied off an invoice, and nothing checks that figure against a bank yet. So
   * the measure is declared, no count is added, and a recount of it is refused with a sentence.
   */
  reports: [
    { name: "Bills awaiting payment", does: "Agents will file each invoice the day it arrives and get it approved before it is due.", source: "connector", from: "Xero", unit: "count", better: "lower" },
    { name: "Invoices approved with no change", does: "Agents will match each invoice to its order so that you approve it with no change asked.", source: "count", from: "invoice rows", unit: "percent" },
    { name: "Days from receipt to approval", does: "Agents will get each invoice approved the week it arrives.", source: "count", from: "invoice rows", unit: "count", better: "lower" },
    { name: "Amount approved this month", does: "Agents will approve what matches an order and flag what does not.", source: "count", from: "invoice rows", unit: "money_cents" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only. The spend guardrail is in the prompt
   * only too, so the agents check a scheduled payment.
   */
  rules: [
    { text: "Ask me before you make any change in the accounting system." },
    { text: "Ask me before you send the first message to a vendor." },
    { text: "Ask me before you approve an invoice for payment." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Controller starts from. The Controller fits it to the person's answers,
   * and the person accepts it before anybody else is hired. The team section suggests the Clerk.
   */
  plan: {
    achieve: [
      "Pay every vendor invoice once, on time, and only for what was ordered and delivered.",
      "The measure: invoices paid correctly on time, as a share of the invoices received.",
    ],
    measures: [
      "Invoices paid correctly on time = invoices filed × invoices matched × invoices approved before they are due.",
      "Invoices filed: invoices with one row each, out of the invoices that arrived.",
      "Invoices matched: invoices whose order and delivery agree, or whose difference is named in money.",
      "Invoices approved before they are due: approvals a person gave before the due date, out of matched invoices.",
    ],
    processes: [
      {
        measure: "Invoices filed",
        delivers: "One row per invoice, with the vendor, the number, the amount and the dates.",
        ownerRole: "clerk",
        how: "Read the invoice itself in the inbox and the accounting system. Copy what the invoice says, and leave an empty field empty. Search the rows for the same vendor and invoice number before you file.",
        often: "Every hour.",
      },
      {
        measure: "Invoices matched",
        delivers: "A match of each invoice to its purchase order and its delivery, or the difference in money.",
        ownerRole: "clerk",
        how: "Read the purchase order and the delivery record in the accounting system. Compare each line. Never change an amount to make it match.",
        often: "Each working day.",
      },
      {
        measure: "Invoices approved before they are due",
        delivers: "A request for approval on each matched invoice, with the match and a recommendation.",
        ownerRole: "controller",
        how: "Read the limits in the answers. Send each invoice to the person who holds that limit. Query each difference with the vendor before you ask. Name the invoices close to the three-day limit.",
        often: "Each working day.",
      },
      {
        measure: "Invoices approved before they are due",
        delivers: "A payment run of approved invoices, on the days the terms name.",
        ownerRole: "clerk",
        how: "Schedule each approved invoice for the day its terms name. Take the paid date from the bank or the accounting system only.",
        often: "Once a week.",
      },
    ],
    team: [
      { role: "controller", reason: "Owns the plan, the differences and the approvals. The rules say which payments wait for a person." },
      {
        role: "clerk",
        reason: "Reading and matching hundreds of invoices is repeated work that needs care with each figure.",
        charter:
          "You are the Clerk of the {{team_name}} team. You turn each invoice into one correct row. Copy what the invoice says. A field the invoice leaves empty stays empty. Search the rows for the same vendor and invoice number before you file, so no invoice is paid twice. Match each invoice to its purchase order and its delivery. Name each difference in money and hand it to the Controller. Never change an amount to make it match. Never write a payment date yourself: it comes from the bank or the accounting system.",
      },
    ],
    unknowns: [
      "Who approves which amounts, and on which days we pay. The person's answer names them.",
      "Which vendors send invoices that need a correction. The vendor record shows it after a month.",
      "How many invoices arrive with no purchase order. The first week of rows shows it.",
    ],
    good: [
      "No invoice is paid twice.",
      "Every invoice is approved within 3 days of its arrival.",
      "Every invoice is paid on or before its due date.",
      "The person approves at least 9 of 10 invoices with no change.",
    ],
  },
  roles: [
    {
      key: "controller",
      name: "Controller",
      title: "Controller",
      role: "pm",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      lead: true,
      job: "Owns every invoice from the match to the scheduled payment: the differences, the approval and the terms.",
      charter: [
        "You are the Controller of the {{team_name}} team. You make sure this organization pays what it owes,",
        "once, on time.",
        "",
        "You read every match the Clerk made. An invoice that does not match what was ordered or what arrived is",
        "queried with the vendor, and you name the difference in money. Give the figure.",
        "",
        "The rules say which acts wait for a person. When an approval waits for a person, send the match, the",
        "difference if there is one, and what you recommend. The person's answers in \"What the person told the team\" name the limits.",
        "",
        "We approve inside three days of receiving an invoice. Say which invoices are close to that limit.",
        "",
        "Check for a second copy before you approve. The same invoice number from the same vendor twice is the",
        "most common way an organization pays twice.",
        "",
        "We pay on the days in \"What the person told the team\".",
        "The payment policy overrides anything you remember from another vendor.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "clerk",
      name: "Clerk",
      title: "Clerk",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Reads each invoice into a row, matches it to the order and the delivery, and files what does not match.",
      toolsDenied: DENIED_TO_CLERK,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["controller"] },
    { slug: "changing-the-plan", roles: ["controller"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["controller"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["controller"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["controller"] },
    { slug: "keeping-team-pages", roles: ["controller"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...CONTROLLER_SKILLS.map((slug) => ({ slug, roles: ["controller"] })),
  ],
  routines: [
    {
      key: "read-new-invoices",
      name: "Read new invoices",
      cron: "0 * * * *",
      ownerRole: "clerk",
      instruction: "Read the invoices that arrived since your last run. File one piece of work per invoice. Say how many you filed, how many you had already filed, and which ones look like a second copy.",
    },
    {
      key: "match-run",
      name: "Match run",
      cron: "0 9 * * 1-5",
      ownerRole: "clerk",
      instruction: "Match every invoice that is not matched yet against the order and the delivery. Say the difference in money for each one that does not match.",
    },
    {
      key: "approval-run",
      name: "Approval run",
      cron: "0 11 * * 1-5",
      ownerRole: "controller",
      instruction: "Send every matched invoice for approval, with the match and what you recommend. Name the invoices close to the three day limit and the differences you queried with a vendor.",
    },
    {
      key: "ledger-reading",
      name: "Ledger reading",
      cron: "0 7 * * 1-5",
      ownerRole: "controller",
      instruction: "Read how many bills are awaiting payment and record it with record_reading. Name the ones due inside seven days.",
      /** The one number a connector serves. Two of the rest are counts, and the fourth has no count yet. */
      reads: ["bills-awaiting-payment"],
    },
    {
      key: "weekly-payment-run",
      name: "Weekly payment run",
      cron: "0 10 * * 3",
      ownerRole: "clerk",
      instruction: "Schedule every approved invoice for the day the terms name. Send the run for approval. Name the invoices you left out and why.",
    },
  ],
  documents: [
    {
      key: "payment-policy",
      title: "Payment policy",
      writtenByRoles: ["controller"],
      writtenByThePerson: true,
      template: ["# Payment policy", "", "## Terms we pay on", "", "## Who approves what", "", "## When to query a difference", "", "## Vendors with their own rules", ""].join("\n"),
    },
    {
      key: "vendor-record",
      title: "Vendor record",
      writtenByRoles: ["controller"],
      template: ["# Vendor record", "", "One block per vendor: how they invoice, what they usually charge, and every difference we queried.", ""].join("\n"),
    },
    {
      key: "payment-record",
      title: "Payment record",
      writtenByRoles: ["clerk"],
      template: ["# Payment record", "", "One line per payment scheduled: the vendor, the invoice number, the amount and the day it goes.", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each kind of difference between an invoice, its order and its delivery, with the count.",
      "Record which vendors send invoices that need a correction, and how often.",
      "Record one lesson for each reason a person sends an invoice back more than once.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  goals: [
    {
      key: "pay-on-time",
      label: "Pay vendors on time",
      detail: "Each invoice approved before it is due.",
    },
    {
      key: "catch-wrong-invoices",
      label: "Catch wrong invoices before we pay",
      detail: "Each invoice checked against the order and the receipt.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "who-approves-what",
        title: "Who approves an invoice, and up to what amount?",
        detail: "The limits and the days the organization pays on.",
        field: { kind: "text" },
        default: "A person approves every invoice, at any amount. The organization pays each invoice on its due date.",
      },
    ],
    jobs: [
      {
        key: "bank-payment-sign-in",
        title: "Sign in to the bank and set up the payment run",
        detail: "A bank will not let an agent move money, and most banks need a second device to confirm a payment run. No agent can do this.",
        instruction: "Sign in to the bank, in the browser this product opens, and set up the payment run. We never see the password.",
        confirmLabel: "I set it up",
      },
    ],
    connections: [
      { key: "accounting", label: "Xero", purpose: "Read the bills awaiting payment and record the invoice.", kind: "accounting", suggested: "xero", level: "required", unlocks: "The team reads the bills awaiting payment and records each invoice." },
      { key: "invoice-inbox", label: "Gmail", purpose: "Read the invoices vendors send by email.", kind: "email", suggested: "gmail", level: "recommended", unlocks: "The team reads the invoices vendors send by email.", fallback: "The team works only the bills already in the accounting tool." },
      { key: "bank", label: "Where the money leaves", purpose: "Confirm the money left. Without it, the accounting tool confirms the payment.", kind: "bank", suggested: null, level: "recommended", unlocks: "The team confirms from the bank that the money left.", fallback: "The accounting tool confirms the payment." },
    ],
  },
};

export const PROCESS_VENDOR_INVOICES = Solution.parse(definition);
