import { describe, expect, it } from "vitest";
import { PRESETS, Solution } from "../../src/api/solutions";
import { ORDER_TO_CASH } from "../../src/solutions/order-to-cash";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { findSolution, solutionSummaries } from "../../src/solutions/index";

/**
 * The second catalog entry, against the schema and against the spec's worked example.
 *
 * The constant parses at import, so a broken entry fails every suite that touches it. These tests say which
 * figure moved when one does: two agents, nine skills, four routines, three documents, six work items.
 */
describe("order to cash", () => {
  it("parses against the schema", () => {
    expect(Solution.safeParse(ORDER_TO_CASH).success).toBe(true);
  });

  it("is in the catalog, under finance", () => {
    expect(findSolution("order-to-cash")).toBe(ORDER_TO_CASH);
    expect(solutionSummaries().map((entry) => entry.key)).toContain("order-to-cash");
    expect(solutionSummaries().find((entry) => entry.key === "order-to-cash")).toEqual({ key: "order-to-cash", name: "Turn orders into cash", oneLine: ORDER_TO_CASH.identity.oneLine, category: "finance", behavesLike: "case", roleCount: 2, routineCount: 4, measures: ["Invoices approved with no change", "Days from close to cash", "Amount outstanding"], tools: ["hubspot", "salesforce", "pipedrive", "mercury", "attio"] });
  });

  /** The line the plan turns on: a case has no deliverable, so nothing this function makes leaves the company. */
  it("tracks a deal and declares no deliverable type", () => {
    expect(ORDER_TO_CASH.tracks!.key).toBe("deal");
    expect(ORDER_TO_CASH.tracks!.fields.map((field) => field.name)).toEqual(["customer", "amount", "closed-on", "po-number", "ap-contact", "portal", "paid-on"]);
    expect(ORDER_TO_CASH.produces).toEqual([]);
  });

  it("behaves like a case, which answers the three traits the video solution answers the other way", () => {
    expect(ORDER_TO_CASH.behavesLike).toBe("case");
    const traits = PRESETS[ORDER_TO_CASH.behavesLike];
    const video = PRESETS[RUN_A_YOUTUBE_CHANNEL.behavesLike];
    expect(traits).toMatchObject({ reviewableOutput: false, waitsOutside: true, manyInstances: true, hasStages: true, owedToAPerson: true });
    for (const trait of ["reviewableOutput", "waitsOutside", "manyInstances"] as const) expect(traits[trait]).toBe(!video[trait]);
  });

  it("runs six steps, the first owned by the CRM watcher and the rest by the Collector", () => {
    expect(ORDER_TO_CASH.steps.map((step) => [step.key, step.ownerRole])).toEqual([
      ["closed", "crm-watcher"],
      ["details-gathered", "collector"],
      ["invoice-drafted", "collector"],
      ["submitted", "collector"],
      ["chasing", "collector"],
      ["paid", "collector"],
    ]);
    expect(ORDER_TO_CASH.steps.at(-1)?.next).toEqual([]);
  });

  it("promises the first email inside two business days, and caps nothing", () => {
    expect(ORDER_TO_CASH.promises).toMatchObject({ kind: "response_window", withinMinutes: 2880, wipCap: null, times: [] });
  });

  it("suggests two agents in its draft plan, the Collector leading", () => {
    expect(ORDER_TO_CASH.plan!.team.map((member) => member.role)).toEqual(["collector", "crm-watcher"]);
    expect(ORDER_TO_CASH.plan!.team[1]!.charter.length).toBeLessThanOrEqual(700);
    const byKey = new Map(ORDER_TO_CASH.roles.map((role) => [role.key, role]));
    expect(ORDER_TO_CASH.roles.reduce((total, role) => total + role.count, 0)).toBe(2);
    expect(byKey.get("collector")).toMatchObject({ models: ["sonnet"], effort: "medium", count: 1, lead: true });
    expect(byKey.get("crm-watcher")).toMatchObject({ models: ["sonnet"], effort: "low", count: 1, lead: false });
  });

  /** Ten skills, every one in the general catalog. This solution ships no trade skill of its own. */
  it("gives fifteen skills to the Collector and five to the CRM watcher", () => {
    const skillsOf = (role: string) => ORDER_TO_CASH.skills.filter((skill) => skill.roles.includes(role)).map((skill) => skill.slug);
    expect(ORDER_TO_CASH.skills).toHaveLength(15);
    expect(skillsOf("collector")).toEqual(["writing-the-first-plan", "changing-the-plan", "keeping-hypotheses", "planning-the-schedule-of-a-goal", "reviewing-the-strategy", "keeping-team-pages", "starting-and-ending-a-task", "handing-work-to-another-agent", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "asking-the-person-to-answer-or-approve", "asking-for-and-doing-a-review", "metrics-and-ledger", "working-in-a-browser"]);
    expect(skillsOf("crm-watcher")).toEqual(["starting-and-ending-a-task", "handing-work-to-another-agent", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool"]);
  });

  /**
   * Every number is counted from our own rows, and no routine posts one.
   *
   * A routine that names a measure key tells its agent to post a fact, which the server records as the
   * agent's word. A count the server makes itself is the whole point of the `count` source.
   */
  it("counts all three numbers from our own rows, and declares no routine that posts one", () => {
    expect(ORDER_TO_CASH.reports.map((report) => [report.name, report.source, report.unit])).toEqual([
      ["Invoices approved with no change", "count", "percent"],
      ["Days from close to cash", "count", "count"],
      ["Amount outstanding", "count", "money_cents"],
    ]);
    for (const report of ORDER_TO_CASH.reports) {
      expect(report.from).toBe("deal rows");
      expect(report.origin).toBeNull();
      expect(report.readAt).toBeNull();
    }
    for (const routine of ORDER_TO_CASH.routines) expect(routine.reads).toEqual([]);
  });

  /** The three acts section 9 names. Order to cash sends out no deliverable, so each rule is in the prompt only. */
  it("asks before the three acts the spec names, in the prompt only", () => {
    expect(ORDER_TO_CASH.rules).toEqual([
      { text: "Ask me before you send an invoice." },
      { text: "Ask me before you send any email." },
      { text: "Ask me before you write off a debt." },
    ]);
  });

  it("declares four routines, all of them running, and gives the CRM watcher only the watch", () => {
    const byKey = new Map(ORDER_TO_CASH.routines.map((routine) => [routine.key, routine]));
    expect(ORDER_TO_CASH.routines).toHaveLength(4);
    expect(ORDER_TO_CASH.routines.filter((routine) => routine.enabled)).toHaveLength(4);
    expect(byKey.get("watch-for-closed-deals")).toMatchObject({ cron: "10 * * * *", ownerRole: "crm-watcher" });
    expect(byKey.get("first-invoice-run")).toMatchObject({ cron: "30 9 * * 1-5", ownerRole: "collector" });
    expect(byKey.get("daily-chase")).toMatchObject({ cron: "0 14 * * 1-5", ownerRole: "collector" });
    expect(byKey.get("weekly-debt-review")).toMatchObject({ cron: "0 15 * * 5", ownerRole: "collector" });
  });

  it("keeps three documents, one of which the person writes too", () => {
    const byKey = new Map(ORDER_TO_CASH.documents.map((doc) => [doc.key, doc]));
    expect(ORDER_TO_CASH.documents.map((doc) => doc.key)).toEqual(["collection-policy", "chase-record", "aged-debt"]);
    expect(byKey.get("collection-policy")).toMatchObject({ writtenByRoles: ["collector"], writtenByThePerson: true });
    expect(byKey.get("chase-record")).toMatchObject({ writtenByRoles: ["collector"], writtenByThePerson: false });
  });

  it("asks a person two things, needs two tools connected, names two delivery homes, and starts no work before the plan", () => {
    const { asks, jobs, connections, begins } = ORDER_TO_CASH.startingWork;
    // Each invoice is drafted on our terms. An empty field gives net 30.
    expect(asks.map((ask) => [ask.key, ask.field.kind, ask.required])).toEqual([["our-payment-terms", "text", false]]);
    expect(asks[0]!.default).toMatch(/^Net 30/);
    // A portal sign-in is a job only a person can do. It is a setup task that holds nothing.
    expect(jobs.map((job) => [job.key, job.blocks])).toEqual([["vendor-portal-sign-in", false]]);
    expect(connections.map((connection) => [connection.key, connection.level])).toEqual([
      ["crm", "required"],
      ["bank", "required"],
    ]);
    expect(ORDER_TO_CASH.deliveries.map((delivery) => [delivery.key, delivery.kinds.join(" or ")])).toEqual([
      ["email", "email"],
      ["accounting", "accounting"],
    ]);
    expect(begins).toEqual([]);
  });
});
