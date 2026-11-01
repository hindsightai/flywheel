import { Solution, startingMission, type SolutionInput } from "../api/solutions";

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
const SHARED_SKILLS = ["operating-principles", "working-a-deliverable", "memory-protocol", "accounts-and-vault", "asking-the-operator"] as const;

/** The four more the Controller gets, which makes nine. The Controller reads the numbers and asks the person. */
const CONTROLLER_SKILLS = ["delegation-and-handoffs", "review-protocol", "metrics-and-ledger", "hosted-browser"] as const;

const EVERY_ROLE = ["controller", "clerk"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the Clerk as well: it reads, matches and files, and never gives work out. */
const DENIED_TO_CLERK = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "process-vendor-invoices",
  identity: {
    name: "Process vendor invoices",
    oneLine: "Reads every vendor invoice, matches it, gets it approved, and schedules the payment.",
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
    { key: "approved", name: "Approved", ownerRole: "controller", description: "A person approved it, inside the limit they hold.", next: ["scheduled"] },
    { key: "scheduled", name: "Scheduled", ownerRole: "clerk", description: "In the payment run for the day the terms name.", next: ["paid"] },
    { key: "paid", name: "Paid", ownerRole: "clerk", description: "The bank or the accounting system says the money left.", next: [] },
  ],
  /** Three days from receiving an invoice to approving it. No cap: hundreds of invoices run at once. */
  promises: { kind: "response_window", withinMinutes: 4320, timezone: "America/Chicago", wipCap: null },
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
    { name: "Bills awaiting payment", does: "Agents will file each invoice the day it arrives and get it approved before it is due.", source: "connector", from: "Xero", unit: "count" },
    { name: "Invoices approved with no change", does: "Agents will match each invoice to its order so that you approve it with no change asked.", source: "count", from: "invoice rows", unit: "percent" },
    { name: "Days from receipt to approval", does: "Agents will get each invoice approved the week it arrives.", source: "count", from: "invoice rows", unit: "count" },
    { name: "Amount approved this month", does: "Agents will approve what matches an order and flag what does not.", source: "count", from: "invoice rows", unit: "money_cents" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The function sends out no deliverable, so each rule is in the prompt only. The spend guardrail holds a
   * scheduled payment.
   */
  rules: [
    { text: "Ask me before you make any change in the accounting system." },
    { text: "Ask me before you send the first message to a vendor." },
    { text: "Ask me before you approve an invoice for payment." },
  ],
  /** The mission the team starts with. The team writes what it tests and what it learned. */
  mission: startingMission(
    [
      "Pay every vendor invoice once and on time.",
      "Pay only for what was ordered and delivered.",
      "Get each invoice approved the week it arrives.",
    ],
    [
      "The Clerk reads each invoice into a row and matches it to the order and the delivery.",
      "The Clerk files every difference with its amount.",
      "The Clerk looks for second copies, so that no invoice is paid twice.",
      "The Controller sends each matched invoice for approval, with a recommendation.",
      "The Controller schedules each approved invoice for the day its terms name.",
    ],
  ),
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
        "You are the Controller of the {{team_name}} team. You make sure this company pays what it owes,",
        "once, on time.",
        "",
        "You read every match the Clerk made. An invoice that does not match what was ordered or what arrived is",
        "queried with the vendor, and you name the difference in money. Give the figure.",
        "",
        "No agent approves an invoice. Every approval goes to a person, with the match, the difference if there is",
        "one, and what you recommend. The person's answers in \"What the person told the team\" name the limits.",
        "",
        "We approve inside three days of receiving an invoice. Say which invoices are close to that limit.",
        "",
        "Check for a second copy before you approve. The same invoice number from the same vendor twice is the",
        "most common way a company pays twice.",
        "",
        "We pay on the days the person named in \"What the person told the team\".",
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
      charter: [
        "You are the Clerk of the {{team_name}} team. You turn an invoice into a row.",
        "",
        "You file one piece of work per invoice, with the vendor, the invoice number, the amount, the date it",
        "arrived and the date it is due. Copy what the invoice says. A field the invoice leaves empty stays empty.",
        "",
        "File an invoice once. Read what this function already holds before you file, so one invoice makes one",
        "piece of work and this company does not pay twice.",
        "",
        "Then you match it: the purchase order, what was ordered and what arrived. Say the difference in money",
        "when there is one, and hand it to the Controller. Never change an amount to make it match.",
        "",
        "Never write a payment date yourself. `paid-on` comes from the bank or the accounting system. A payment",
        "date nobody made is a payment this company thinks it has made.",
      ].join("\n"),
      toolsDenied: DENIED_TO_CLERK,
    },
  ],
  skills: [
    // Task 2.5: the lead writes the mission from the answers and proposes rules.
    { slug: "setting-the-mission", roles: ["controller"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...CONTROLLER_SKILLS.map((slug) => ({ slug, roles: ["controller"] })),
  ],
  routines: [
    {
      key: "read-new-invoices",
      name: "Read new invoices",
      cron: "0 * * * *",
      timezone: "America/Chicago",
      ownerRole: "clerk",
      instruction: "Read the invoices that arrived since your last run. File one piece of work per invoice. Say how many you filed, how many you had already filed, and which ones look like a second copy.",
    },
    {
      key: "match-run",
      name: "Match run",
      cron: "0 9 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "clerk",
      instruction: "Match every invoice that is not matched yet against the order and the delivery. Say the difference in money for each one that does not match.",
    },
    {
      key: "approval-run",
      name: "Approval run",
      cron: "0 11 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "controller",
      instruction: "Send every matched invoice for approval, with the match and what you recommend. Name the invoices close to the three day limit and the differences you queried with a vendor.",
    },
    {
      key: "ledger-reading",
      name: "Ledger reading",
      cron: "0 7 * * 1-5",
      timezone: "America/Chicago",
      ownerRole: "controller",
      instruction: "Read how many bills are awaiting payment and record it with record_reading. Name the ones due inside seven days.",
      /** The one number a connector serves. Two of the rest are counts, and the fourth has no count yet. */
      reads: ["bills-awaiting-payment"],
    },
    {
      key: "weekly-payment-run",
      name: "Weekly payment run",
      cron: "0 10 * * 3",
      timezone: "America/Chicago",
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
  startingWork: {
    asks: [
      {
        key: "who-approves-what",
        title: "Who approves an invoice, and up to what amount?",
        detail: "The limits and the days the organization pays on. Nothing may be approved until this answer is here, so it blocks everything.",
        ask: { verb: "do", instruction: "Say who approves an invoice, up to what amount, and which days the organization pays on.", confirmLabel: "Save the answer", inWords: true },
        blocks: true,
      },
      {
        key: "bank-payment-sign-in",
        title: "Sign in to the bank and set up the payment run",
        detail: "A bank will not let an agent move money, and most banks need a second device to confirm a payment run. No agent can do this.",
        ask: { verb: "do", instruction: "Sign in to the bank, in the browser this product opens, and set up the payment run. We never see the password.", confirmLabel: "I set it up" },
      },
    ],
    connections: [
      { key: "accounting", label: "Xero", purpose: "Read the bills awaiting payment and record the invoice.", options: [{ provider: "xero", label: "Xero", signInUrl: "https://login.xero.com" }] },
      { key: "invoice-inbox", label: "Gmail", purpose: "Read the invoices vendors send by email.", options: [{ provider: "gmail", label: "Gmail", signInUrl: "https://mail.google.com" }] },
      { key: "bank", label: "Where the money leaves", purpose: "Confirm the money left. Without it, Xero confirms the payment.", required: false, options: [{ provider: "bank", label: "Bank", signInUrl: "" }] },
    ],
    begins: [
      {
        key: "read-unpaid-invoices",
        title: "Read the invoices nobody has paid",
        ownerRole: "clerk",
        instruction: "List every unpaid invoice the accounting system holds and how old each one is. Say which are already past their due date and which look like a second copy.",
      },
    ],
  },
};

export const PROCESS_VENDOR_INVOICES = Solution.parse(definition);
