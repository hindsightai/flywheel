import overviewHistory from "./stage-overviews.lock.json" with { type: "json" };
import { describe, expect, it } from "vitest";
import { ANY_WORK_CATEGORY, PRESETS, SOLUTION_CATEGORIES, SolutionCategory, defaultTeamName, ROLE_CHARTER_MAX_CHARS, Solution, traitsOfPreset, installHiresOf, teamRolesOf, teamSizeOf, type PresetName } from "../../src/api/solutions";
import { slugify } from "../../src/domain/slug";
import { FEATURED_SOLUTION_KEYS, SOLUTIONS, START_FROM_NOTHING, findSolution, solutionSummaries } from "../../src/solutions/index";
import { connectionWorkTitle } from "../../src/solutions/connection-work";
import { CONNECTOR_KINDS, findKind } from "../../src/connectors/kinds";
import { PacingChange } from "../../src/api/pacing";

/**
 * P6.1 task 1.2: the twelve solutions the catalog screen needs, checked as a set.
 *
 * The thirteenth card of the catalog mock is `order-to-cash`, written in P4.3, and the fourteenth is
 * `run-a-youtube-channel`. Both have their own file of tests. These check the twelve against each other and
 * against the two checks an earlier phase turned into a hard failure: a declared skill has to exist, and a
 * declared number has to be readable.
 */

/** The twelve, with the category and the preset each one declares. One row per card in the catalog mock. */
const TWELVE: [key: string, category: SolutionCategory, preset: PresetName][] = [
  ["automate-seo-strategy", "marketing", "artifact"],
  ["get-recommended-in-ai-tools", "marketing", "artifact"],
  ["publish-long-form-content", "marketing", "artifact"],
  ["distribute-content-on-social", "marketing", "artifact"],
  ["turn-visitors-into-customers", "sales", "experiment"],
  ["book-qualified-meetings", "sales", "case"],
  ["run-social-media", "marketing", "artifact"],
  ["write-and-send-the-newsletter", "marketing", "artifact"],
  ["answer-support-tickets", "support", "case"],
  ["keep-documentation-up-to-date", "support", "artifact"],
  ["process-vendor-invoices", "finance", "case"],
  ["screen-and-schedule-job-applicants", "people", "case"],
  ["onboard-new-employees", "people", "case"],
  ["watch-competitors", "sales", "artifact"],
  ["look-for-investment-opportunities", "research", "artifact"],
];

const twelve = () => TWELVE.map(([key]) => findSolution(key)!);

/** The charter an agent of this role reads first. */
const charterOfRole = (solution: Solution, key: string): string => solution.roles.find((candidate) => candidate.key === key)!.charter;

/** The measure keys the catalog declares that this server has no count for. */
const UNCOUNTABLE = ["amount-outstanding", "amount-approved-this-month", "amount-committed", "open-rate"];

/**
 * Plan Task N2, PRD section 8: the routines each entry with deliverables keeps. An entry drops each routine that
 * starts a fixed batch of new work. The plan_ahead wake and the lead's schedule replace it. The check reads keys.
 */
const KEPT_ROUTINES: Record<string, string[]> = {
  "run-a-youtube-channel": ["results-review", "studio-reading"],
  "automate-seo-strategy": ["search-console-reading", "results-review"],
  "get-recommended-in-ai-tools": ["citation-check", "citation-reading", "weekly-review"],
  "publish-long-form-content": ["topic-research", "analytics-reading", "weekly-review"],
  "distribute-content-on-social": ["daily-schedule", "weekly-review"],
  "run-social-media": ["weekly-review", "comment-sweep"],
  "write-and-send-the-newsletter": ["send-day", "weekly-review"],
  "keep-documentation-up-to-date": ["watch-the-releases", "issue-sweep", "weekly-order", "stale-page-sweep"],
  "watch-competitors": ["watch-the-competitors", "weekly-order", "stale-card-sweep", "weekly-review"],
  "look-for-investment-opportunities": ["scouting-run", "screening-run", "memo-run", "weekly-review"],
};

/**
 * Plan Task N2, PRD 4.1 and 8: the entries that offer no north star. A count of output is not the outcome. Each
 * draft plan names an outcome that no routine of the entry reads. The lead declares that measure later.
 */
const NO_NORTH_STAR: Record<string, string> = {
  "run-social-media": "No connector reads the engagement on a post.",
  "distribute-content-on-social": "No connector reads the engagement on a post.",
  "watch-competitors": "No routine reads whether sellers trust the cards.",
  "look-for-investment-opportunities": "No routine reads the decisions on good businesses.",
  "write-and-send-the-newsletter": "No connector reads the opens of an issue.",
};

describe("the entries with deliverables and the outcome loop", () => {
  const withDeliverables = () => Object.values(SOLUTIONS).filter((solution) => solution.produces.length > 0);

  it("are the entries the list of kept routines names", () => {
    expect(withDeliverables().map((solution) => solution.key).sort()).toEqual(Object.keys(KEPT_ROUTINES).sort());
  });

  it("each name the measures of the north star, or have no routine that reads the outcome", () => {
    for (const solution of withDeliverables()) {
      if (solution.key in NO_NORTH_STAR) expect(solution.northStar, solution.key).toBeNull();
      else expect(solution.northStar?.measures.length ?? 0, solution.key).toBeGreaterThan(0);
    }
  });

  it("give the skill for the plan to each weekly review", () => {
    const reviews = Object.values(SOLUTIONS).flatMap((solution) => solution.routines.filter((candidate) => candidate.key === "weekly-review").map((routine) => ({ entry: solution.key, routine })));
    expect(reviews).toHaveLength(9);
    for (const { entry, routine } of reviews) expect(routine.skills, entry).toEqual(["changing-the-plan"]);
  });

  it("each set a result wait on each deliverable type", () => {
    for (const solution of withDeliverables()) {
      for (const type of solution.produces) expect(type.resultAfterHours, `${solution.key}/${type.key}`).toBeGreaterThan(0);
    }
    expect(findSolution("automate-seo-strategy")!.produces.find((type) => type.key === "article")!.resultAfterHours).toBe(672);
  });

  it("each give pacing that a change of the settings accepts, or none", () => {
    for (const solution of withDeliverables()) {
      if (solution.pacing !== null) expect(PacingChange.safeParse(solution.pacing).success, solution.key).toBe(true);
    }
  });

  it("each keep only the routines the list names", () => {
    for (const solution of withDeliverables()) {
      expect(solution.routines.map((routine) => routine.key), solution.key).toEqual(KEPT_ROUTINES[solution.key]);
    }
  });

  /**
   * 2026-11-30: seven entries set a pace at install and their lead held it before any plan existed. The lead
   * proposes the pace in the plan and sets the promise after the boss accepts the plan. The promise an entry keeps
   * is the time to answer work that arrives.
   */
  it("no entry promises a pace at install", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      if (solution.promises !== null) expect(solution.promises.kind, solution.key).toBe("response_window");
    }
    const paced = ["automate-seo-strategy", "run-a-youtube-channel", "distribute-content-on-social", "get-recommended-in-ai-tools", "look-for-investment-opportunities", "publish-long-form-content", "run-social-media", "watch-competitors", "write-and-send-the-newsletter"];
    for (const key of paced) {
      const solution = findSolution(key)!;
      expect(solution.promises, key).toBeNull();
      const charter = solution.roles.find((role) => role.lead)!.charter.replace(/\s+/g, " ");
      // Part 3: the YouTube lead works through its getting-started steps, and the plan task is one of them.
      expect(charter, key).toContain(key === "run-a-youtube-channel" ? 'Until the boss accepts the plan, work through your getting-started tasks' : 'Until the boss accepts the plan, follow your first task, "Write the plan".');
      expect(charter, key).toContain("Set no promise and create no routine before the boss accepts the plan.");
      expect(charter, key).toMatch(/After the boss accepts the plan, .*set the promise with set_cadence from the (pace|cadence) of the plan\./);
      expect(charter, key).not.toMatch(/You hold the cadence[.:]|\b(one|two|three|four|six|\d+) (post|posts|slots|pieces|issue|issues|source pages|pages|screened|card refreshed|finished ones)\b/i);
      expect(solution.identity.oneLine, key).not.toMatch(/\b(one|two|three|\d+) a (day|week|month)\b|every (day|week|month)\b/);
      for (const report of solution.reports) expect(report.does, `${key}/${report.name}`).not.toMatch(/(every|a|each) (day|week|month)\b/);
    }
  });

  /**
   * A pace of making work is a choice of the strategy. The install creates only the routines that read results and learn
   * from them. No entry suggests a review of the plan: the server gives each lead the review of the strategy.
   */
  it("the video entry and the SEO entry suggest the routines that hold a choice of the strategy, each with what it is for and no schedule", () => {
    const suggested = (key: string) => findSolution(key)!.suggestedRoutines;
    expect(suggested("run-a-youtube-channel").map((routine) => routine.key)).toEqual(["report-to-the-boss", "topic-backlog", "channel-scouting", "comment-replies"]);
    expect(suggested("automate-seo-strategy").map((routine) => routine.key)).toEqual(["term-ranking"]);
    for (const solution of Object.values(SOLUTIONS)) expect(solution.suggestedRoutines.map((routine) => routine.key), solution.key).not.toContain("plan-review");
    for (const key of ["run-a-youtube-channel", "automate-seo-strategy"]) {
      for (const routine of suggested(key)) {
        expect(Object.keys(routine).sort(), `${key}/${routine.key}`).toEqual(["key", "name", "ownerRole", "purpose"]);
        expect(routine.purpose, `${key}/${routine.key}`).not.toMatch(/\b(daily|weekly|every (day|week)|each (day|week)|once a|twice a)\b/i);
      }
    }
  });

  it("refuses a suggested routine with the key of a routine the install creates, or with a role the entry does not have", () => {
    const seo = findSolution("automate-seo-strategy")!;
    const suggestion = seo.suggestedRoutines[0]!;
    expect(Solution.safeParse({ ...seo, suggestedRoutines: [{ ...suggestion, key: "results-review" }] }).success).toBe(false);
    expect(Solution.safeParse({ ...seo, suggestedRoutines: [{ ...suggestion, ownerRole: "nobody" }] }).success).toBe(false);
  });
});

describe("the twelve solutions", () => {
  it("are all in the catalog, each parsing against the schema", () => {
    expect(Object.keys(SOLUTIONS)).toHaveLength(18);
    for (const [key] of TWELVE) {
      const solution = findSolution(key);
      expect(solution, key).not.toBeNull();
      expect(Solution.safeParse(solution).success, key).toBe(true);
      expect(solution!.key).toBe(key);
    }
  });

  it("declare the category and the preset the catalog mock draws them under", () => {
    for (const [key, category, preset] of TWELVE) {
      const solution = findSolution(key)!;
      expect(solution.identity.category, key).toBe(category);
      expect(solution.behavesLike, key).toBe(preset);
    }
  });

  /**
   * UX fixes, Task 5: the name of the business function is not the name of the catalog entry.
   *
   * The card says what a person gets. The function has a name from the work it does, in plain business words.
   */
  it("each declare a function name from the work, different from the card title", () => {
    const names = Object.values(SOLUTIONS).map((solution) => solution.identity.functionName);
    expect(new Set(names).size).toBe(names.length);
    for (const solution of Object.values(SOLUTIONS)) {
      const { name, functionName } = solution.identity;
      expect(functionName, solution.key).toBeTruthy();
      expect(functionName.toLowerCase(), solution.key).not.toBe(name.toLowerCase());
      expect(functionName.split(/\s+/).length, `${solution.key}: ${functionName}`).toBeLessThanOrEqual(3);
      expect(functionName, solution.key).not.toMatch(/build your own/i);
    }
    expect(findSolution("watch-competitors")!.identity.functionName).toBe("Battlecards");
  });

  /** The six chips of the catalog mock, and how many cards sit behind each one. */
  it("fill all six categories, with the seventeen cards the list shows spread across them and one for any work", () => {
    const counts = new Map<string, number>(SOLUTION_CATEGORIES.map((category) => [category, 0]));
    for (const entry of solutionSummaries()) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({ marketing: 6, sales: 3, support: 2, finance: 2, people: 2, research: 1, general: 1 });
  });

  /**
   * The first function that behaves like an experiment.
   *
   * The program plan kept the preset unbuilt until a solution needed one. This is the one that needs it: the
   * work has two arms and a window, and nothing it makes is watched before it goes out.
   */
  it("include the first experiment, and no incident", () => {
    const presets = twelve().map((solution) => solution.behavesLike);
    expect(presets.filter((preset) => preset === "experiment")).toHaveLength(1);
    expect(presets).not.toContain("incident");
    const traits = PRESETS[findSolution("turn-visitors-into-customers")!.behavesLike];
    expect(traits).toMatchObject({ hasArms: true, hasWindow: true, owedToAPerson: true, reviewableOutput: false });
  });

  it("each hire between two and five agents, with exactly one lead", () => {
    for (const solution of twelve()) {
      const agents = solution.roles.reduce((total, role) => total + role.count, 0);
      expect(agents, solution.key).toBeGreaterThanOrEqual(2);
      expect(agents, solution.key).toBeLessThanOrEqual(5);
      expect(solution.roles.filter((role) => role.lead), solution.key).toHaveLength(1);
      // Task 9.4: the catalog's team size is the team the draft plan suggests. The install hires only the lead.
      expect(teamSizeOf(solution), solution.key).toBe(agents);
      expect(installHiresOf(solution, {}).map((hire) => hire.role.key), solution.key).toEqual([solution.roles.find((role) => role.lead)!.key]);
      // One model per instance, which the schema also refuses: a role of two names two models.
      for (const role of solution.roles) expect(role.models.length, `${solution.key}/${role.key}`).toBe(role.count);
    }
  });

  it("each run at least one routine, and give every routine to a role that exists", () => {
    for (const solution of twelve()) {
      expect(solution.routines.length, solution.key).toBeGreaterThan(0);
      const roleKeys = new Set(solution.roles.map((role) => role.key));
      for (const routine of solution.routines) {
        expect(roleKeys.has(routine.ownerRole), `${solution.key}/${routine.key}`).toBe(true);
        // The install gives the routine the zone of the person who installs.
        expect(routine.timezone, `${solution.key}/${routine.key}`).toBeNull();
      }
    }
  });

  /** The Boss's rule of 2026-11-12: an entry holds no choice a person made for one setup. A timezone is one. */
  it("leave every timezone to the install, in every entry of the catalog", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const routine of solution.routines) expect(routine.timezone, `${solution.key}/${routine.key}`).toBeNull();
      expect(solution.promises?.timezone ?? null, solution.key).toBeNull();
    }
  });

  /**
   * Rule: a `browser` number names the page it is read on.
   *
   * P3 compares that page to the origin the agent's browser is on now, and records `browser` only when the two
   * match. So a page nothing can check cannot be declared, and the schema refuses one too.
   */
  it("name the page for every number read in a browser, and name a source for every number", () => {
    for (const solution of twelve()) {
      for (const report of solution.reports) {
        expect(report.from.length, `${solution.key}/${report.name}`).toBeGreaterThan(0);
        if (report.source === "browser") expect(report.origin, `${solution.key}/${report.name}`).toMatch(/^https:\/\//);
        else expect(report.origin, `${solution.key}/${report.name}`).toBeNull();
        // Nothing declares `agent`: a number the function reports on a tile is read by something better.
        expect(report.source, `${solution.key}/${report.name}`).not.toBe("agent");
      }
    }
  });

  /** A metric name alone tells a person nothing. Every REPORTS line says what the team does about it. */
  it("says what the team does about every number it reports", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const report of solution.reports) expect(report.does, `${solution.key}/${report.name}`).toMatch(/^Agents will /);
    }
  });

  /**
   * Rule: only the four numbers named here have no count behind them.
   *
   * They follow the `amount-outstanding` pattern P4.3 set. The measure is declared, no count is added, and a
   * recount is refused with a sentence. Every other `count` number declares a count operation that the server
   * test checks against this list.
   */
  it("leave exactly four count numbers with no count, and they are the four money and open rate figures", () => {
    const uncounted = twelve()
      .flatMap((solution) => solution.reports.map((report) => slugify(report.name)))
      .filter((key) => UNCOUNTABLE.includes(key));
    expect(uncounted.sort()).toEqual(["amount-approved-this-month", "amount-committed", "open-rate"]);
  });

  /**
   * The rules an entry declares. Every team also starts with the standard rules, which the install adds.
   *
   * A rule is one sentence a person would write. A rule with an act is one the server holds. A rule with no act
   * is in the prompt only.
   */
  it("declare rules, except the entry that starts from nothing", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      if (solution.key === START_FROM_NOTHING.key) {
        expect(solution.rules, solution.key).toEqual([]);
        continue;
      }
      expect(solution.rules.length, solution.key).toBeGreaterThan(0);
      for (const rule of solution.rules) {
        expect(rule.text.split(/\s+/).length, `${solution.key}: ${rule.text}`).toBeLessThan(20);
        expect(rule.text, solution.key).toMatch(/^[A-Z].*\.$/);
      }
    }
  });

  /**
   * The server holds a deliverable at the rule with the act `send_out_deliverable`. So an entry that produces
   * something declares that rule, in the words of its deliverable.
   */
  it("give every solution that produces something a rule that holds the deliverable", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const holds = solution.rules.filter((rule) => rule.act === "send_out_deliverable");
      if (solution.produces.length === 0) {
        expect(holds, solution.key).toEqual([]);
        continue;
      }
      expect(holds.map((rule) => rule.text), solution.key).toEqual(
        solution.produces.map((produced) => `Hold every ${produced.label.toLowerCase()} for my approval before it goes out.`),
      );
    }
  });

  /** Part C2: agents change their skills with no approval. Only the person adds a rule that holds a skill change. */
  it("give no solution a rule that holds a skill change", () => {
    for (const solution of Object.values(SOLUTIONS)) expect(solution.rules.filter((rule) => rule.act === "change_skill"), solution.key).toEqual([]);
  });

  /**
   * Task 9.4: the work starts when the person accepts the plan. The lead files the first task of each process,
   * written for its subject. So no entry fixes a task text in advance.
   */
  it("start no work before the plan, and fix no task text for a subject", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      expect(JSON.stringify(solution), solution.key).not.toMatch(/pricing posture|customer pages|product, pricing and customer/i);
    }
  });

  /**
   * Run seven, fault N5 and the card quality read: the Watcher read home, pricing and customer pages, searched for
   * customer stories the person forbids, and read no documentation. Its charter starts from the person's limits and
   * ranks documentation and source above marketing pages.
   */
  it("watch-competitors sends the Watcher to the boss's limits first, then to both products' documentation", () => {
    const entry = findSolution("watch-competitors")!;
    const watcher = charterOfRole(entry, "watcher");
    for (const text of [watcher]) {
      expect(text).not.toMatch(/customers and announcements|customer pages/);
      expect(text).toMatch(/a seller may claim/);
      expect(text).toMatch(/[Dd]ocumentation, changelog/);
      expect(text).toMatch(/outrank home, pricing and blog pages/);
      expect(text).toMatch(/our documentation on the same point/);
    }
    expect(watcher).toContain("report it as unverified");
  });

  /** One open card per competitor. The competitor field says which card a new one replaces. */
  it("watch-competitors names the competitor as the identity of a card", () => {
    const entry = findSolution("watch-competitors")!;
    expect(entry.tracks!.fields.filter((field) => field.identity).map((field) => field.name)).toEqual(["competitor"]);
  });

  /** Part 4: a number lives in a reading. A Weekly review counted lines in its own document and said 0 after 3. */
  it("keep no table of numbers in any document template", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const document of solution.documents) {
        const where = `${solution.key}/${document.key}`;
        expect(document.template, where).not.toMatch(/^\s*\|.*\|\s*$/m);
        expect(document.template, where).not.toMatch(/weekly counts|how many/i);
      }
    }
  });

  it("tell no routine to write a number into a document", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const routine of solution.routines) {
        expect(routine.instruction, `${solution.key}/${routine.key}`).not.toMatch(/write the week into|with those counts|how often/i);
      }
    }
    const review = findSolution("watch-competitors")!.routines.find((routine) => routine.key === "weekly-review")!;
    expect(review.instruction).toContain("Take the counts from your prompt.");
    expect(review.instruction).not.toContain("card record");
  });

  /** Part 4: a card records no choice. Only a type whose numbers split by a choice declares one. */
  it("watch-competitors declares no choice on a card", () => {
    const entry = findSolution("watch-competitors")!;
    expect(entry.tracks!.fields.filter((field) => field.choice)).toEqual([]);
  });

  it("each name a tool to connect or a home for the work", () => {
    for (const solution of twelve()) {
      const { connections } = solution.startingWork;
      expect(connections.length + solution.deliveries.length, solution.key).toBeGreaterThan(0);
    }
  });

  /** §3.2: a slot names a kind. The task title names the kind, so a new tool of the kind needs no new title. */
  it("names a kind on every slot of every entry, and titles its task by the kind", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const slot of solution.startingWork.connections) {
        const at = `${solution.key}/${slot.key}`;
        const kind = findKind(slot.kind);
        expect(kind, at).not.toBeNull();
        expect(connectionWorkTitle(slot), at).toBe(`Connect ${kind!.phrase}`);
        expect("options" in slot, at).toBe(false);
      }
    }
  });

  it("each keep at least two living documents, every one written by a role that exists", () => {
    for (const solution of twelve()) {
      expect(solution.documents.length, solution.key).toBeGreaterThanOrEqual(2);
      const roleKeys = new Set(solution.roles.map((role) => role.key));
      for (const document of solution.documents) {
        for (const role of document.writtenByRoles) expect(roleKeys.has(role), `${solution.key}/${document.key}`).toBe(true);
        expect(document.template.length, `${solution.key}/${document.key}`).toBeGreaterThan(0);
      }
    }
  });

  /**
   * A hole and its declaration agree, both ways.
   *
   * A template that writes `{{site}}` and an identity that declares nothing leaves `{{site}}` on the screen a
   * person reads. An identity that declares `site` and no template that writes it asks the person a question
   * nothing uses.
   */
  /**
   * Task 3.1: an agent is named by its role.
   *
   * A name that starts with the function's name makes every agent of a team read the same in a list that
   * cuts the text. The team name shows once, in the page header.
   */
  it("name every role by its role alone, with no function name in it", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const role of solution.roles) {
        expect(role.name, `${solution.key}/${role.key}`).not.toContain("{{");
        expect(role.name, `${solution.key}/${role.key}`).toBe(role.title);
      }
    }
  });

  it("declare exactly the holes their templates write", () => {
    for (const solution of twelve()) {
      const used = new Set<string>();
      const scan = (text: string) => {
        for (const match of text.matchAll(/\{\{([a-z][a-z0-9_]*)\}\}/g)) used.add(match[1]!);
      };
      for (const role of solution.roles) [role.name, role.title, role.job, role.charter].forEach(scan);
      for (const routine of solution.routines) [routine.name, routine.instruction].forEach(scan);
      for (const document of solution.documents) [document.title, document.template].forEach(scan);
      for (const ask of solution.startingWork.asks) [ask.title, ask.detail, ask.leadDoes].forEach(scan);
      expect([...used].sort(), solution.key).toEqual([...solution.identity.variables].sort());
      expect(used.has("team_name"), solution.key).toBe(true);
    }
  });

  /**
   * Task 2.1: the server fills the team's name, and an entry declares nothing else.
   *
   * Every other hole waited for a value the web never sends. The person answers a setup question instead,
   * and the answer lands in "What the boss told the team". The team and the function take one name, so a
   * charter names the team once and never uses `function_name`.
   */
  it("declare no variable other than the team's name", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      expect([...solution.identity.variables], solution.key).toEqual(["team_name"]);
    }
  });
});

/**
 * Part 9, Task 9.4: an entry declares a draft plan. The install writes it as revision 1 of the plan, and the lead
 * fits it to the person's answers before the person accepts it.
 */
/**
 * Part E4: an entry that records a number on each piece of its work reviews the results each week. The lead reads
 * the pieces that settled, takes apart the ones far from the median and changes what the findings support. An entry with
 * no number on each piece gets no review: it has no piece to compare.
 */
describe("the results review", () => {
  /** A routine tells an agent to record a reading on one piece: on the piece's work product, or for its piece. */
  const recordsEachPiece = (solution: Solution) => solution.routines.some((routine) => /record[^.]*(on (that|its) [^.]*work product|for its \w+)/i.test(routine.instruction));

  it("finds the entries that record a number on each piece: the YouTube entry and the SEO entry", () => {
    const keys = Object.values(SOLUTIONS).filter(recordsEachPiece).map((solution) => solution.key).sort();
    expect(keys).toEqual(["automate-seo-strategy", "run-a-youtube-channel"]);
  });

  it("gives each entry with a number on each piece a weekly review owned by the lead, and no other entry one", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const review = solution.routines.find((routine) => routine.key === "results-review");
      if (!recordsEachPiece(solution)) {
        expect(review, solution.key).toBeUndefined();
        continue;
      }
      expect(review?.name, solution.key).toBe("Results review");
      expect(review?.ownerRole, solution.key).toBe(solution.roles.find((role) => role.lead)!.key);
      // Once a week: a day of the week, and every day of the month.
      const [, , dayOfMonth, month, dayOfWeek] = review!.cron.split(" ");
      expect([dayOfMonth, month], solution.key).toEqual(["*", "*"]);
      expect(dayOfWeek, solution.key).toMatch(/^[0-6]$/);
      const text = review!.instruction;
      for (const words of ["settled since the last review", "median", "Take apart each", "learning-from-results"]) expect(text, `${solution.key}: ${words}`).toContain(words);
      // The routine says how many days a piece needs to settle for this function.
      expect(text, solution.key).toMatch(/\b\d+ days\b/);
    }
  });
});

describe("what each entry gives its lead in place of a plan", () => {
  const BANNED = /\b(objectives?|key results?|assumptions?|org proposals?|workstreams?|chief of staff|compan(y|ies))\b/i;
  const CATALOG = Object.keys(SOLUTIONS).filter((key) => key !== START_FROM_NOTHING.key);
  const leadCharter = (key: string) => SOLUTIONS[key]!.roles.find((role) => role.lead)!.charter;

  it.each(Object.keys(SOLUTIONS))("%s declares no plan text", (key) => {
    expect(SOLUTIONS[key]).not.toHaveProperty("plan");
  });

  /** What is normal in the work is knowledge for the lead's research. One skill of the entry holds it, the lead has that skill, and no charter repeats it. */
  it.each(CATALOG)("%s gives its lead one skill that says what is normal in the work, and keeps it out of the charter", (key) => {
    const solution = SOLUTIONS[key]!;
    const lead = solution.roles.find((role) => role.lead)!;
    expect(solution.knowledge, key).toMatch(/^what-is-normal-/);
    expect(solution.skills.find((skill) => skill.slug === solution.knowledge)?.roles).toEqual([lead.key]);
    for (const role of solution.roles) expect(role.charter, role.key).not.toMatch(/What is normal in this work|How the number usually breaks down|What good work usually looks like/);
    expect(solution).not.toHaveProperty("firstLook");
  });

  it("gives the lead of a team from nothing no such skill", () => {
    expect(START_FROM_NOTHING.knowledge).toBeNull();
    expect(leadCharter(START_FROM_NOTHING.key)).toContain("only when its input exists");
    expect(leadCharter(START_FROM_NOTHING.key)).not.toContain("What is normal in this work.");
  });

  it("keeps the evidence and revision boundary in the shared lead charter", () => {
    const charter = leadCharter(START_FROM_NOTHING.key);
    expect(charter).toContain("A before-and-after comparison alone");
    expect(charter).toContain("keep the approved version intact");
    expect(charter).toContain("Record verified readings before writing the recap");
  });

  it("refuses an entry whose knowledge is a skill the lead does not hold", () => {
    const seo = findSolution("automate-seo-strategy")!;
    expect(Solution.safeParse({ ...seo, knowledge: "briefing-a-search-page" }).success).toBe(false);
    expect(Solution.safeParse({ ...seo, knowledge: "no-such-skill" }).success).toBe(false);
  });

  /** The lead's first task lists each role with its job and why the team needs it. Each role has a charter, and each role but the lead a short one. */
  it.each(CATALOG)("%s lists the lead first, says why the team needs each other role, and gives each role a charter", (key) => {
    const solution = SOLUTIONS[key]!;
    const team = teamRolesOf(solution);
    expect(team.map((role) => role.key)).toEqual([...solution.roles].sort((left, right) => Number(right.lead) - Number(left.lead)).map((role) => role.key));
    expect(team[0]!.lead).toBe(true);
    for (const role of team) {
      expect(role.charter.length, `${key}/${role.key}`).toBeGreaterThan(0);
      if (role.lead) continue;
      expect(role.why.length, `${key}/${role.key}`).toBeGreaterThan(0);
      expect(role.why, `${key}/${role.key}`).not.toMatch(BANNED);
      expect(role.charter.length, `${key}/${role.key}`).toBeLessThanOrEqual(ROLE_CHARTER_MAX_CHARS);
    }
  });

  /** The plan is its own document. A declared document with the same key would collide. */
  it.each(Object.keys(SOLUTIONS))("%s declares no other document called plan or direction", (key) => {
    const keys = SOLUTIONS[key]!.documents.map((document) => document.key);
    expect(keys).not.toContain("plan");
    expect(keys).not.toContain("direction");
  });
});

/** P18: an agent reads every string of an entry. None of them calls the person "the Boss". */
describe("the words an agent reads", () => {
  it.each(Object.keys(SOLUTIONS))("%s never says Boss", (key) => {
    expect(JSON.stringify(SOLUTIONS[key])).not.toMatch(/\bBoss\b/);
  });

  it.each(Object.keys(SOLUTIONS))("%s never writes \"a\" before a role that starts with a vowel", (key) => {
    for (const role of SOLUTIONS[key]!.roles) expect(charterOfRole(SOLUTIONS[key]!, role.key), `${key}/${role.key}`).not.toMatch(/\b[Aa] [AEIOU][a-z]/);
  });
});

/** Run three, section 5: the faults in the watch-competitors data, each one checked here. */
describe("the watch-competitors entry agrees with itself", () => {
  const entry = () => findSolution("watch-competitors")!;
  const field = (name: string) => entry().tracks!.fields.find((candidate) => candidate.name === name);
  const charterOf = (key: string) => charterOfRole(entry(), key);

  /** Battlecards have no business outcome the product can read, so the entry reports one number: the cards it published. */
  it("reports one number, the battlecards published", () => {
    expect(entry().reports.map((report) => report.name)).toEqual(["Battlecards published"]);
  });

  it("does not require what changed, because a first card follows no change", () => {
    expect(field("what-changed")?.required).toBe(false);
  });

  it("asks for no date the server already knows", () => {
    expect(field("published-on")).toBeUndefined();
    expect(field("last-checked-on")).toBeUndefined();
  });

  it("declares one rule, the hold on each card", () => {
    expect(entry().rules).toEqual([{ text: "Hold every battlecard for my approval before it goes out.", act: "send_out_deliverable" }]);
  });

  it("tells the Writer to keep one card per competitor current", () => {
    expect(charterOf("writer")).toMatch(/one card per competitor, kept current/i);
    expect(charterOf("writer")).not.toMatch(/each version/i);
  });

  it("leaves the delivery commitment to the approved plan", () => {
    expect(charterOf("analyst")).toContain("from the pace of the plan");
    expect(charterOf("analyst")).not.toContain("reach a seller the same week");
  });
  it("requires candid comparison without forcing a particular finding", () => {
    expect(charterOf("analyst")).toContain("Write where we lose as plainly as where we win.");
    expect(charterOf("analyst")).toContain("Send back any claim about a competitor that we cannot source");
    expect(charterOf("analyst")).not.toContain("Send back any card that does not say where we lose.");
  });

  it("asks the weekly review for nothing it cannot read", () => {
    const review = entry().routines.find((routine) => routine.key === "weekly-review")!;
    expect(review.instruction).not.toMatch(/sellers asked/);
  });

  it("names where sellers read and where the cards are kept as delivery homes, and asks for no connection", () => {
    expect(entry().deliveries.map((delivery) => [delivery.key, delivery.kinds.join(" or ")])).toEqual([
      ["where-sellers-read", "team-chat"],
      ["card-store", "docs-and-wiki"],
    ]);
    expect(entry().startingWork.connections).toEqual([]);
  });
});

/**
 * Part 6, Task 6.1: start from nothing.
 *
 * One agent, an empty plan and the standard rules. The person's first answer is the lead's first task.
 * The entry declares no type, no routine, no number and no rule. The lead adds each one when the work needs it.
 */
describe("the entry that starts from nothing", () => {
  const entry = () => findSolution("start-from-nothing")!;

  it("is in the catalog, last, and parses against the schema", () => {
    expect(Object.keys(SOLUTIONS).at(-1)).toBe("start-from-nothing");
    expect(Solution.safeParse(entry()).success).toBe(true);
    expect(entry().identity.name).toBe("Build your own");
    expect(entry().identity.category).toBe("general");
  });

  it("hires one agent, the lead, who can hire", () => {
    expect(entry().roles).toHaveLength(1);
    expect(entry().roles[0]).toMatchObject({ key: "lead", name: "Team lead", title: "Team lead", count: 1, lead: true, canHire: true });
    expect(entry().roles[0]!.toolsDenied).not.toContain("Agent");
    expect(solutionSummaries().find((summary) => summary.key === "start-from-nothing")).toMatchObject({ roleCount: 1, routineCount: 0, measures: [] });
  });

  it("declares no rule, so the install writes the standard rules and the default hold on its deliverables", () => {
    expect(entry().rules).toEqual([]);
  });

  it("asks one thing: what the team should do, in the boss's own words", () => {
    const { asks, asksWhatToDo, connections } = entry().startingWork;
    expect(asksWhatToDo).toBe(true);
    expect(asks).toEqual([]);
    expect(connections).toEqual([]);
  });

  it("declares no deliverable type, no stage, no routine and no number", () => {
    expect(entry().tracks).toBeNull();
    expect(entry().produces).toEqual([]);
    expect(entry().steps).toEqual([]);
    expect(entry().routines).toEqual([]);
    expect(entry().reports).toEqual([]);
    expect(entry().promises).toBeNull();
  });

  it("gives the lead the general skills, and no skill of a trade", () => {
    const slugs = entry().skills.map((skill) => skill.slug);
    for (const slug of ["researching-before-the-plan", "writing-the-north-star", "writing-the-first-plan", "changing-the-plan", "changing-how-the-team-works"]) expect(slugs, slug).toContain(slug);
    for (const skill of entry().skills) expect(skill.roles, skill.slug).toEqual(["lead"]);
    expect(slugs).not.toContain("writing-and-checking-a-battlecard");
    expect(slugs).not.toContain("answering-a-chat-message");
  });

  /** The charter teaches a method. It names no domain and holds nothing an agent could copy. */
  it("teaches the lead to write the plan first, propose rules, hire the team the plan names and shape the work", () => {
    const charter = entry().roles[0]!.charter;
    expect(charter).toContain("What the boss told the team");
    for (const tool of ["write_plan", "request_plan_approval", "propose_rule", "hire_agent", "declare_deliverable_type", "create_routine", "declare_measure", "record_reading"]) expect(charter, tool).toContain(tool);
    // Part 9, Task 9.2: the plan decides who the work needs. The charter no longer forbids a team for one job.
    expect(charter).not.toMatch(/work that repeats|single piece of work|Do the work yourself when you can|Do not wait for a/i);
    expect(charter).toContain("The rules decide whether the boss accepts the plan.");
    expect(charter).toContain("While a rule holds the plan, nobody is hired before the plan is accepted.");
    expect(charter).not.toMatch(/ask the boss to accept/i);
    expect(charter).not.toMatch(/\bmission\b/i);
    expect(charter).toMatch(/moves/);
    expect(charter).toMatch(/reason/);
    expect(charter).not.toMatch(/```|example|for instance|such as|e\.g\./i);
    expect(charter).not.toMatch(/youtube|video|subscriber|invoice|competitor|newsletter|ticket/i);
    expect(charter).not.toContain("—");
    for (const sentence of charter.replace(/^#.*$/gm, "").split(/(?<=\.)\s+/)) {
      if (sentence.trim()) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    }
  });
});

/**
 * Run six, fault 3. A role that may not use the "Agent" tool loses `delegation:tasks:create` at install. Spec
 * 2026-11-03: it may still create a work product of its team, because the type's first stage names the owner. Any
 * other task it is told to file is refused, so what it is told to file is a work product.
 */
describe("what a role that never delegates is told to file", () => {
  it.each(Object.keys(SOLUTIONS))("%s tells it to create a work product, and never to file a child task", (key) => {
    const solution = SOLUTIONS[key]!;
    for (const role of solution.roles.filter((candidate) => candidate.toolsDenied.includes("Agent"))) {
      const said = [charterOfRole(solution, role.key), ...solution.routines.filter((routine) => routine.ownerRole === role.key).map((routine) => routine.instruction)].join("\n");
      expect(said, `${key}/${role.key}`).not.toMatch(/child task|forStage|move_task|deliverableTypeId/i);
    }
  });
});

describe("the default team name", () => {
  it("names a team for each category, and New team for any work", () => {
    expect(SolutionCategory.options.map((category) => [category, defaultTeamName(category)])).toEqual([
      ["marketing", "Marketing team"],
      ["sales", "Sales team"],
      ["support", "Support team"],
      ["finance", "Finance team"],
      ["people", "People team"],
      ["research", "Research team"],
      [ANY_WORK_CATEGORY, "New team"],
    ]);
  });
});

describe("the SEO entry", () => {
  it("has no entry for Grow organic traffic, and SEO content in its place", () => {
    expect(findSolution("grow-organic-traffic")).toBeNull();
    const seo = findSolution("automate-seo-strategy")!;
    expect(seo.identity.name).toBe("Grow organic web traffic");
    expect(seo.identity.functionName).toBe("SEO content");
  });

  it("an article has 5 stages, from the brief to published", () => {
    const seo = findSolution("automate-seo-strategy")!;
    expect(seo.steps.map((step) => step.key)).toEqual(["brief", "outline", "draft", "review", "published"]);
    expect(seo.steps.map((step) => step.next)).toEqual([["outline"], ["draft"], ["review"], ["published"], []]);
  });

  it("the search term is the identity of an article", () => {
    const article = findSolution("automate-seo-strategy")!.tracks!;
    expect(article.key).toBe("article");
    expect(article.fields.filter((field) => field.identity).map((field) => field.name)).toEqual(["search-term"]);
  });

  it("the Researcher writes the document of the ranked terms", () => {
    const doc = findSolution("automate-seo-strategy")!.documents.find((candidate) => candidate.key === "ranked-terms");
    expect(doc).toMatchObject({ writtenByRoles: ["researcher"], writtenByTeamLead: false });
  });

  it("each stage of an article has its skill, and no role holds a stage skill", () => {
    const seo = findSolution("automate-seo-strategy")!;
    expect(seo.steps.map((step) => step.skill)).toEqual(["briefing-a-search-page", "outlining-a-search-page", "drafting-a-search-page", "reviewing-a-search-page", "publishing-a-search-page"]);
    for (const step of seo.steps) expect(seo.skills.find((skill) => skill.slug === step.skill)?.roles, step.key).toEqual([]);
  });

  it("the suggested routine of the term ranking says where the list goes", () => {
    const routine = findSolution("automate-seo-strategy")!.suggestedRoutines.find((candidate) => candidate.key === "term-ranking")!;
    expect(routine.purpose).toContain("as the next revision of the document ranked-terms");
  });

  /** 2026-11-30: the charter of a lead told it to set a promise before the boss accepted the plan. The first task comes first. */
  it.each(Object.keys(SOLUTIONS))("the charter of the lead of %s sets no promise and creates no routine before the plan is accepted", (key) => {
    const charter = SOLUTIONS[key]!.roles.find((role) => role.lead)!.charter.replace(/\s+/g, " ");
    expect(charter).not.toMatch(/before your first task|Before you call request_plan_approval|Before the plan, /);
    if (/set_cadence/.test(charter)) expect(charter).toContain("Set no promise and create no routine before the boss accepts the plan.");
  });

  /** The skill of the last stage holds what the Editor does with no tool for the site. */
  it("the charter of the Editor holds no method of the last stage", () => {
    const charter = findSolution("automate-seo-strategy")!.roles.find((role) => role.lead)!.charter;
    expect(charter).not.toMatch(/hand_over|suggest_connection|publish record/);
  });
});

describe("the AI optimization entry", () => {
  it("get-recommended-in-ai-tools names its card and its function", () => {
    const entry = findSolution("get-recommended-in-ai-tools")!;
    expect(entry.identity.name).toBe("Get cited by AI assistants");
    expect(entry.identity.functionName).toBe("AI optimization");
    expect(entry.identity.category).toBe("marketing");
  });
});

describe("the Content marketing entry", () => {
  it("publish-long-form-content names its card and its function", () => {
    const entry = findSolution("publish-long-form-content")!;
    expect(entry.identity.name).toBe("Automate content marketing");
    expect(entry.identity.functionName).toBe("Content marketing");
    expect(entry.identity.category).toBe("marketing");
  });

  /** Task 10 tests two functions in one team that share a role key. This entry and the SEO entry share `writer`. */
  it("publish-long-form-content shares the writer role key with the SEO entry, and tracks the format of each piece", () => {
    const entry = findSolution("publish-long-form-content")!;
    expect(entry.roles.map((role) => role.key)).toContain("writer");
    expect(findSolution("automate-seo-strategy")!.roles.map((role) => role.key)).toContain("writer");
    expect(entry.tracks!.fields.find((field) => field.name === "format")).toMatchObject({ kind: "text", required: true });
  });
});

describe("the Social distribution entry", () => {
  it("distribute-content-on-social names its card and its function", () => {
    const entry = findSolution("distribute-content-on-social")!;
    expect(entry.identity.name).toBe("Share what you publish on social");
    expect(entry.identity.functionName).toBe("Social distribution");
    expect(entry.identity.category).toBe("marketing");
  });

  /** "Run social media" plans its own posts and answers replies. This entry posts versions of published work only. */
  it("distribute-content-on-social posts only versions of work the organization already published", () => {
    const entry = findSolution("distribute-content-on-social")!;
    expect(entry.rules.map((rule) => rule.text)).toContain("Post only versions of work the organization already published.");
    expect(entry.roles.find((role) => role.lead)!.charter).toMatch(/already published/);
    expect(entry.startingWork.asks.map((ask) => ask.key)).toEqual(["where-you-post"]);
    expect(entry.identity.icon).not.toBe(findSolution("run-social-media")!.identity.icon);
  });
});

/** §8: each slot of each entry, as read slot `[kind, suggested]` or as delivery `kind`. */
const AUDIT: Record<string, { reads: Record<string, [string, string | null]>; deliveries: Record<string, string> }> = {
  "run-a-youtube-channel": { reads: { google: ["video-hosting", "youtube"] }, deliveries: {} },
  "automate-seo-strategy": { reads: { "search-console": ["search-performance", "googlesearchconsole"], "keyword-data": ["keyword-research", null], "search-results": ["search-results", null] }, deliveries: { site: "website or code" } },
  "get-recommended-in-ai-tools": { reads: { chatgpt: ["ai-assistants", "chatgpt"] }, deliveries: { site: "website" } },
  "publish-long-form-content": { reads: { "google-analytics": ["web-analytics", "googleanalytics"] }, deliveries: { site: "website", "video-host": "video-hosting" } },
  "distribute-content-on-social": { reads: { "social-accounts": ["social-networks", null], "published-work": ["website", null] }, deliveries: {} },
  "turn-visitors-into-customers": { reads: { "product-analytics": ["product-analytics", "posthog"] }, deliveries: { site: "website" } },
  "book-qualified-meetings": { reads: { email: ["email", "gmail"], booking: ["scheduling", "calendly"] }, deliveries: { crm: "crm" } },
  "run-social-media": { reads: { "social-accounts": ["social-networks", null] }, deliveries: { "file-store": "file-storage" } },
  "write-and-send-the-newsletter": { reads: { sender: ["email-marketing", "mailchimp"] }, deliveries: {} },
  "answer-support-tickets": { reads: { "help-desk": ["help-desk", "intercom"], email: ["email", "gmail"] }, deliveries: {} },
  "keep-documentation-up-to-date": { reads: { code: ["code", "github"] }, deliveries: { "docs-site": "docs-and-wiki" } },
  "process-vendor-invoices": { reads: { accounting: ["accounting", "xero"], "invoice-inbox": ["email", "gmail"], bank: ["bank", null] }, deliveries: {} },
  "order-to-cash": { reads: { crm: ["crm", "hubspot"], bank: ["bank", "mercury"] }, deliveries: { email: "email", accounting: "accounting" } },
  "screen-and-schedule-job-applicants": { reads: { calendar: ["calendar", "googlecalendar"], email: ["email", "gmail"], "applicant-tracking": ["applicant-tracking", null] }, deliveries: {} },
  "onboard-new-employees": { reads: { email: ["email", "gmail"], calendar: ["calendar", "googlecalendar"] }, deliveries: { documents: "file-storage" } },
  "watch-competitors": { reads: {}, deliveries: { "where-sellers-read": "team-chat", "card-store": "docs-and-wiki" } },
  "look-for-investment-opportunities": { reads: { "data-source": ["market-data", null] }, deliveries: { "memo-store": "docs-and-wiki", email: "email" } },
};

/**
 * Part 1, Task 11: the team follows the person's style guide on sources. No entry imposes a sourcing rule of ours.
 *
 * Two entries keep the claim check, because it is the whole job: a battlecard with a false claim fails its purpose,
 * and so does an investment memo.
 */
describe("the sourcing rule", () => {
  const KEEP = new Set(["watch-competitors", "look-for-investment-opportunities"]);
  const IMPOSED = /every claim (carries|with) its source|source every claim|source each claim|give each claim its source|take every claim from|check (each|every) claim against its source|every claim checked|check every claim|a source for every claim|primary source|claim you cannot source/i;

  it("leaves every entry but two with no sourcing rule of ours", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      if (KEEP.has(solution.key)) continue;
      expect(JSON.stringify(solution), solution.key).not.toMatch(IMPOSED);
    }
  });

  it("gives each style guide and voice guide a heading the boss fills, Claims and sources", () => {
    for (const key of ["automate-seo-strategy", "publish-long-form-content", "run-social-media"]) {
      const guide = SOLUTIONS[key]!.documents.find((doc) => doc.key === "style-guide" || doc.key === "voice-guide")!;
      expect(guide.template, key).toMatch(/\n## Claims and sources\n/);
    }
  });

  it("keeps the claim check where it is the whole job", () => {
    expect(JSON.stringify(SOLUTIONS["watch-competitors"])).toMatch(/every claim sourced/);
  });
});

/** Spec §8: the level of each slot, and the asks the Start form requires. A slot is required only when the function can do nothing without it. A field asks what the person wants, so only Start from nothing requires one. */
const LEVELS: Record<string, { slots: Record<string, "required" | "recommended" | "suggested"> }> = {
  "run-a-youtube-channel": { slots: { google: "required" } },
  "automate-seo-strategy": { slots: { "search-console": "recommended", "keyword-data": "suggested", "search-results": "suggested" } },
  "get-recommended-in-ai-tools": { slots: { chatgpt: "recommended" } },
  "publish-long-form-content": { slots: { "google-analytics": "recommended" } },
  "distribute-content-on-social": { slots: { "social-accounts": "recommended", "published-work": "recommended" } },
  "turn-visitors-into-customers": { slots: { "product-analytics": "recommended" } },
  "book-qualified-meetings": { slots: { email: "recommended", booking: "recommended" } },
  "run-social-media": { slots: { "social-accounts": "recommended" } },
  "write-and-send-the-newsletter": { slots: { sender: "required" } },
  "answer-support-tickets": { slots: { "help-desk": "required", email: "recommended" } },
  "keep-documentation-up-to-date": { slots: { code: "required" } },
  "process-vendor-invoices": { slots: { accounting: "required", "invoice-inbox": "recommended", bank: "recommended" } },
  "order-to-cash": { slots: { crm: "required", bank: "required" } },
  "screen-and-schedule-job-applicants": { slots: { calendar: "recommended", email: "recommended", "applicant-tracking": "recommended" } },
  "onboard-new-employees": { slots: { email: "recommended", calendar: "recommended" } },
  "watch-competitors": { slots: {} },
  "look-for-investment-opportunities": { slots: { "data-source": "recommended" } },
};

describe("the level of each slot", () => {
  it("gives every connection slot a level, what it unlocks and the fallback without it", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const slot of solution.startingWork.connections) {
        const at = `${solution.key}/${slot.key}`;
        expect(["required", "recommended", "suggested"], at).toContain(slot.level);
        expect(slot.unlocks.length, at).toBeGreaterThan(0);
        if (slot.level !== "required") expect(slot.fallback.length, at).toBeGreaterThan(0);
      }
    }
  });
  /** The content strategy is a document of the entry like any other. No article waits for it, and no plan card shows it. */
  it("keeps the content strategy as a document of the Editor, with no fixed sections and no rule on a page that wins", () => {
    const seo = findSolution("automate-seo-strategy")!;
    const strategy = seo.documents.find((doc) => doc.key === "content-strategy")!;
    expect(strategy.title).toBe("Content strategy");
    expect(strategy.writtenByRoles).toEqual(["editor"]);
    expect(strategy.template).not.toContain("## ");
    expect(strategy.template).toContain("The Editor chooses the sections.");
    expect(seo).not.toHaveProperty("strategyDocument");
    expect(seo.produces.find((type) => type.key === "article")).not.toHaveProperty("needsDocument");
    const steps = seo.steps.map((step) => step.key);
    expect(steps.slice(0, 2)).toEqual(["brief", "outline"]);
    expect(seo.steps.find((step) => step.key === "brief")).toMatchObject({ name: "Brief", ownerRole: "researcher", next: ["outline"] });
    const holders = (slug: string) => seo.skills.find((skill) => skill.slug === slug)?.roles;
    expect(holders("content-strategy")).toEqual(["editor", "researcher"]);
    expect(holders("writing-a-comparison-page")).toEqual(["editor", "writer", "reviewer"]);
    expect(seo.rules.map((rule) => rule.text)).toEqual(["Hold every article for my approval before it goes out."]);
    expect(JSON.stringify(seo)).not.toMatch(/page two/i);
  });

  /** Teams that test: a test reads each page, so the daily reading records the number on each article's work product. */
  it("reads each page in a test onto its article's work product", () => {
    const routine = findSolution("automate-seo-strategy")!.routines.find((candidate) => candidate.key === "search-console-reading")!;
    expect(routine.instruction).toContain("During a test, also read each test page's number and record it on that article's work product.");
  });

  it.each(Object.values(SOLUTIONS).filter((entry) => entry.deliveries.some((delivery) => delivery.kinds.includes("website")) && entry.steps.some((step) => step.key === "published" && step.skill === null)).map((entry) => [entry.key, entry] as const))("%s keeps the owner's chosen destination through delivery", (_key, entry) => {
    const lead = entry.roles.find((role) => role.lead)!;
    expect(lead.charter).toContain("configure_work_product_evidence");
    expect(lead.charter).toContain("draft upload or public release");
    expect(lead.charter).toContain("manual handoff");
    expect(entry.steps.find((step) => step.key === "published")!.description).toBe("Send the approved revision to the connected destination, or hand it to the owner to publish. Record when it goes live.");
  });

  it("blocks the SEO entry on nothing, and the lead finds the site", () => {
    const seo = findSolution("automate-seo-strategy")!;
    expect(seo.startingWork.asks.find((ask) => ask.key === "your-site")).toMatchObject({ field: { kind: "link" } });
    expect(seo.startingWork.connections.filter((slot) => slot.level === "required")).toEqual([]);
  });

  it.each(Object.entries(LEVELS))("%s gives each slot the level it was given", (key, want) => {
    const entry = SOLUTIONS[key]!;
    expect(Object.fromEntries(entry.startingWork.connections.map((slot) => [slot.key, slot.level]))).toEqual(want.slots);
  });

  it("refuses a slot that is not required and has no fallback", () => {
    const seo = findSolution("automate-seo-strategy")!;
    const slot = { ...seo.startingWork.connections[0]!, fallback: "" };
    const parsed = Solution.safeParse({ ...seo, startingWork: { ...seo.startingWork, connections: [slot] } });
    expect(parsed.success).toBe(false);
  });
});

describe("the audit of the slots", () => {
  it.each(Object.entries(AUDIT))("%s names a kind on each read slot, and moves each delivery out of setup", (key, want) => {
    const entry = SOLUTIONS[key]!;
    expect(Object.fromEntries(entry.startingWork.connections.map((slot) => [slot.key, [slot.kind, slot.suggested]]))).toEqual(want.reads);
    expect(Object.fromEntries(entry.deliveries.map((delivery) => [delivery.key, delivery.kinds.join(" or ")]))).toEqual(want.deliveries);
  });

  /** A delivery is where the lead puts the work. The lead picks the tool in the plan, so the entry names none. */
  it("names no product in a delivery", () => {
    const names = CONNECTOR_KINDS.flatMap((kind) => kind.tools.map((tool) => tool.name)).filter((name) => name.length >= 4);
    for (const entry of Object.values(SOLUTIONS)) {
      for (const delivery of entry.deliveries) {
        for (const name of names) {
          const word = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
          expect(`${delivery.label} ${delivery.purpose}`, `${entry.key}/${delivery.key}`).not.toMatch(word);
        }
        for (const kind of delivery.kinds) expect(findKind(kind), `${entry.key}/${delivery.key}`).not.toBeNull();
      }
    }
  });
});

describe("the featured entries", () => {
  it("names the five shipped entries, each one in the catalog, with the numbers it reports", () => {
    expect(FEATURED_SOLUTION_KEYS).toEqual(["run-a-youtube-channel", "automate-seo-strategy", "turn-visitors-into-customers", "watch-competitors", "look-for-investment-opportunities"]);
    for (const key of FEATURED_SOLUTION_KEYS) {
      expect(findSolution(key), key).not.toBeNull();
      expect(solutionSummaries().find((summary) => summary.key === key)?.measures.length, key).toBeGreaterThan(0);
    }
  });

  /** The two social entries said the same thing, so the list shows one. The hidden entry still resolves by key. */
  it("leaves the second social entry out of the list, and still finds it by key", () => {
    expect(solutionSummaries().map((entry) => entry.key)).not.toContain("distribute-content-on-social");
    expect(findSolution("distribute-content-on-social")).not.toBeNull();
  });
});

describe("the entries that test", () => {
  it("no entry turns testing on by itself: only the preset of an entry whose work is a test does", () => {
    for (const solution of Object.values(SOLUTIONS)) expect(solution, solution.key).not.toHaveProperty("tests");
    const testing = Object.values(SOLUTIONS)
      .filter((s) => traitsOfPreset(s.behavesLike).hasArms)
      .map((s) => s.key)
      .sort();
    expect(testing).toEqual(["turn-visitors-into-customers"]);
  });
});

it("each shipped stage overview matches its latest numbered catalog revision", () => {
  const history: Record<string, string[]> = overviewHistory;
  for (const solution of Object.values(SOLUTIONS)) {
    for (const step of solution.steps) {
      const key = solution.key + "/" + step.key;
      const revisions = history[key] ?? [];
      expect(revisions.length, key + ": bump overviewRevision and append the new description to stage-overviews.lock.json").toBe(step.overviewRevision ?? 1);
      expect(revisions.at(-1), key + ": changed overview needs a new revision").toBe(step.description);
    }
  }
});
