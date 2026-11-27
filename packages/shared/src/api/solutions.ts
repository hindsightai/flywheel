import { z } from "zod";
import { AgentRole, HOW_YOU_WORK } from "../domain/roles";
import { Slug, slugify } from "../domain/slug";
import { ClockTime, CommitmentUpsert, DeliverableFields, DeliverableMedia, type FunctionTraits, NO_TRAITS, type TraitName } from "./business-functions";
import { ActKind, RuleSetting } from "../domain/guardrails";
import { DetectedHarnessKind } from "./instance";
import { ConnectorKindKey, findKind } from "../connectors/kinds";
import { RESULT_AFTER_HOURS_MAX, PacingChange } from "./pacing";

/**
 * A solution: one business process, declared, before anybody picks it.
 *
 * Thirteen parts. A person picks one entry and a team starts running it. Everything the team needs is in the
 * entry, so the person answers two questions and connects the tools instead of designing a team.
 *
 * A solution is TypeScript and not a row. A person writes solutions by hand, authoring is later work, and
 * instantiation reads the constant. The parts the database has no table for yet are declared here anyway:
 * `reports` and `rules` are read by later parts, and the shape is the spec's.
 */

/** The four named sets of trait answers. A screen never reads the name; it reads the seven answers. */
export const PRESET_NAMES = ["artifact", "case", "incident", "experiment"] as const;
export const PresetName = z.enum(PRESET_NAMES);
export type PresetName = z.infer<typeof PresetName>;

/** Every trait false, then the named ones true. Written this way so a preset lists only what it says yes to. */
function yesTo(...names: TraitName[]): FunctionTraits {
  const traits = { ...NO_TRAITS };
  for (const name of names) traits[name] = true;
  return traits;
}

/**
 * What each preset answers yes to.
 *
 * A preset is shorthand for a transcription a person would otherwise make seven times per entry. The database
 * stores the seven answers, and a function can differ from the preset it came from afterwards.
 */
export const PRESETS: Record<PresetName, FunctionTraits> = {
  artifact: yesTo("reviewableOutput", "hasStages", "owedToAPerson"),
  case: yesTo("hasStages", "waitsOutside", "owedToAPerson", "manyInstances"),
  incident: yesTo("hasWindow", "owedToAPerson"),
  experiment: yesTo("hasArms", "hasWindow", "owedToAPerson"),
};

/** The seven answers a preset name stands for. A copy each time, so a caller cannot edit the table. */
export function traitsOfPreset(name: PresetName): FunctionTraits {
  return { ...PRESETS[name] };
}

// ---- IDENTITY ----

/** A hole a company fills, such as `function_name`. Snake case, because the template writes `{{function_name}}`. */
export const SolutionVariable = z.string().regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and underscores");

/**
 * The part of the company a solution belongs to.
 *
 * The catalog screen filters on it. These six are the chips the catalog mock draws. A seventh is one more
 * value here and one more chip there, so the set is named rather than free text: a typo in a category would
 * put a card behind a chip nobody can press.
 *
 * The order is the order the pills are drawn, which is the order `specs/mocks/catalog.html` draws them.
 */
export const SOLUTION_CATEGORIES = ["marketing", "sales", "support", "finance", "people", "research"] as const;

/**
 * Part 6: the category of an entry that suits any work, such as "Build your own".
 *
 * It has no pill. The catalog shows its card under every pill, as `specs/mocks/catalog.html` does.
 */
export const ANY_WORK_CATEGORY = "general" as const;
export const SolutionCategory = z.enum([...SOLUTION_CATEGORIES, ANY_WORK_CATEGORY]);
export type SolutionCategory = z.infer<typeof SolutionCategory>;

/**
 * The name of a new team, by the category of the entry that makes it.
 *
 * A person who installs four marketing entries gets one Marketing team. "Build your own" has no category of work,
 * so its team starts as "New team" and takes the plan's name when the plan is accepted.
 */
export const DEFAULT_TEAM_NAMES: Record<SolutionCategory, string> = {
  marketing: "Marketing team",
  sales: "Sales team",
  support: "Support team",
  finance: "Finance team",
  people: "People team",
  research: "Research team",
  [ANY_WORK_CATEGORY]: "New team",
};

export const defaultTeamName = (category: SolutionCategory): string => DEFAULT_TEAM_NAMES[category];

export const SolutionIdentity = z
  .object({
    /** The card title: what a person gets. The business function does not take it. */
    name: z.string().min(1).max(120),
    /**
     * The name of the business function and its team, from the work it does. The install gives it to both.
     *
     * "Build your own" has a name for the time before the plan. The lead names the function in the plan.
     */
    functionName: z.string().min(1).max(120),
    /** What the solution does, in one sentence. */
    oneLine: z.string().min(1).max(300),
    /** Who it is for. */
    forWho: z.string().min(1).max(300),
    category: SolutionCategory,
    /**
     * The mark on the catalog card, by name.
     *
     * One per solution, not one per category: six marketing cards with the same megaphone on them are six
     * cards a person cannot tell apart while scanning. The screen maps the name to a drawn mark and falls back
     * to the category's own when a solution names none.
     */
    icon: z.string().max(40).default(""),
    /** The holes every template in this solution may use. */
    variables: z.array(SolutionVariable).max(20).default([]),
  })
  .meta({ id: "SolutionIdentity" });
export type SolutionIdentity = z.infer<typeof SolutionIdentity>;

// ---- TRACKS and PRODUCES ----

/**
 * A type the function tracks or produces, with its own field list.
 *
 * TRACKS names the thing the function follows and there is always one. PRODUCES names what leaves the
 * company and there may be none. The two can be the same type, as a video is, so instantiation merges a
 * PRODUCES entry into the tracked type when the keys match.
 */
export const SolutionType = z
  .object({
    key: Slug,
    label: z.string().min(1).max(120),
    fields: DeliverableFields.default([]),
    /** The act that finishes one, such as `publish`. Null for a type nothing completes. */
    completedBy: z.string().max(60).nullable().default(null),
    /** The one file the type delivers, a video or a picture. Null for a type that delivers text. */
    deliverableMedia: DeliverableMedia.nullable().default(null),
    /** This type's own size limit, in bytes. Null leaves the deliverable ceiling in place. */
    maxBytes: z.number().int().positive().nullable().default(null),
    /**
     * The role key that files one, such as `writer`. Null lets every agent of the function file it.
     *
     * Only this role reads the filing lines in its prompt. Run three's Watcher read them and filed its
     * baseline as three Battlecards.
     */
    filedBy: Slug.nullable().default(null),
    /**
     * The key of a document of the entry. A work product of this type waits until that document has a revision
     * after the one the install seeded. Null means no wait.
     */
    needsDocument: Slug.nullable().default(null),
    /**
     * PRD 4.5 and 8: the hours after one goes out before its result can be read. The install writes it on the type.
     * The person can change it. Null when the entry does not say.
     */
    resultAfterHours: z.number().int().nonnegative().max(RESULT_AFTER_HOURS_MAX).nullable().default(null),
    /**
     * Task G1: the hours after one goes out at which its result is read, one check for each. Absent reads once, at
     * `resultAfterHours`.
     */
    resultReadsAtHours: z.array(z.number().int().positive().max(RESULT_AFTER_HOURS_MAX)).max(6).optional(),
  })
  .meta({ id: "SolutionType" });
export type SolutionType = z.infer<typeof SolutionType>;

// ---- STEPS ----

export const SolutionStep = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    description: z.string().max(2000).default(""),
    /** The role key that owns this step. */
    ownerRole: Slug,
    /** The steps that may follow this one. Empty means the work finishes here. */
    next: z.array(Slug).max(10).default([]),
    /** The skill that says how the owner does the work of this step. Null: the step has none. */
    skill: Slug.nullable().default(null),
  })
  .meta({ id: "SolutionStep" });
export type SolutionStep = z.infer<typeof SolutionStep>;

/**
 * What a person gets in a month, as the discovery screen lists it.
 *
 * A line with `countsAssets` carries the number the strategies add up to, so switching one off changes the
 * figure rather than leaving a promise the team will not keep.
 */
export const SolutionOutput = z
  .object({
    label: z.string().min(1).max(120),
    detail: z.string().max(240).default(""),
    /** This line's number is the monthly production of whatever is switched on. */
    countsAssets: z.boolean().default(false),
  })
  .meta({ id: "SolutionOutput" });
export type SolutionOutput = z.infer<typeof SolutionOutput>;


// ---- STRATEGIES ----

/**
 * One way this process works, which a person can switch off before they pick it.
 *
 * The discovery screen is where somebody decides what they are buying, so it shows the strategies with a toggle
 * on each and a live count: four of four strategies, six agents. Switching one off hires fewer agents and
 * produces less, and the screen says so before the pick rather than after.
 *
 * A strategy names the roles it needs. The roles themselves stay in ROLES, so one role serving two strategies is
 * hired once.
 */
export const SolutionStrategyItem = z
  .object({
    label: z.string().min(1).max(120),
    output: z.string().max(120).default(""),
    /** How many things it publishes in a month, when they can be counted. Null for work nobody counts that way. */
    producesPerMonth: z.number().int().nonnegative().nullable().default(null),
  })
  .meta({ id: "SolutionStrategyItem" });
export type SolutionStrategyItem = z.infer<typeof SolutionStrategyItem>;

export const SolutionStrategy = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    description: z.string().min(1).max(400),
    /** The roles this strategy needs, by their key in ROLES. Several strategies may need the same role. */
    roles: z.array(Slug).min(1).max(10),
    /**
     * The routines that belong to it, by their key in ROUTINES.
     *
     * A strategy that is switched off leaves its routines disabled. This is what makes a toggle mean something
     * when two strategies share a team: the same people make shorts and long form, and turning long form off
     * stops the weekly explainer rather than firing anybody.
     */
    routines: z.array(Slug).max(20).default([]),
    /** What it produces, in the words a person would use: `4 articles a month`. */
    output: z.string().max(120).default(""),
    /** The parts of it, when it has more than one. Each carries its own output. */
    items: z.array(SolutionStrategyItem).max(6).default([]),
    /** Whether it starts switched on. A strategy nobody asked for starts off. */
    on: z.boolean().default(true),
    /** Switched off, this one cannot be switched on: the process does not work without it. */
    required: z.boolean().default(false),
    /** How many things it publishes in a month. Null when it has items that carry their own counts, or counts nothing. */
    producesPerMonth: z.number().int().nonnegative().nullable().default(null),
  })
  .meta({ id: "SolutionStrategy" });
export type SolutionStrategy = z.infer<typeof SolutionStrategy>;

// ---- REPORTS ----

/**
 * Where a number comes from. An agent's word shows as unverified until a connector or a count backs it.
 *
 * `browser` means a machine read a rendered page. It is here because the three YouTube numbers have no API:
 * both YouTube entries in `connectors/catalogue.json` carry `methods: []`, so no connector can read a view
 * count today. A page read is more trustworthy than an agent's recollection and less trustworthy than an API,
 * so it is its own value rather than a fourth meaning of one of the other three.
 */
export const REPORT_SOURCES = ["connector", "count", "agent", "browser"] as const;
export const ReportSource = z.enum(REPORT_SOURCES);
export type ReportSource = z.infer<typeof ReportSource>;

/** What a number is measured in. The tile formats on this, so a percent never renders as a count. */
export const MEASURE_UNITS = ["count", "percent", "money_cents", "seconds"] as const;
export const MeasureUnit = z.enum(MEASURE_UNITS);
export type MeasureUnit = z.infer<typeof MeasureUnit>;

/** Which way a number gets better: as it goes up, or as it goes down. */
export const MEASURE_BETTER = ["higher", "lower"] as const;
export const MeasureBetter = z.enum(MEASURE_BETTER);
export type MeasureBetter = z.infer<typeof MeasureBetter>;

export const SolutionReport = z
  .object({
    name: z.string().min(1).max(120),
    source: ReportSource,
    /** What supplies it, named: `YouTube Studio`, or `deal rows`. */
    from: z.string().min(1).max(120),
    /**
     * The page the number is read on, as a URL. Null for every source but `browser`.
     *
     * The server compares this to the origin the agent's browser is on now, and records `browser` only when the
     * two match. So a `browser` line names the page, and a source nothing can check cannot be declared.
     */
    origin: z.url().max(2048).nullable().default(null),
    /**
     * What the team does about this number, in one sentence.
     *
     * The catalog is where somebody decides whether they want this at all, and a bare metric name tells them
     * nothing. "Video views" is a word; "Agents will build a content strategy to get more views" is the offer.
     */
    does: z.string().max(240).default(""),
    /** The time of day it is read. Null for a number counted from our own rows. */
    readAt: ClockTime.nullable().default(null),
    /** What it is measured in. The tile formats on this, so a percent never renders as a count. */
    unit: MeasureUnit.default("count"),
    /**
     * Which way the number gets better. Most numbers get better as they go up. A position in search, a count of
     * days or an amount still owed gets better as it goes down. The screens read it to say "better" or "worse".
     */
    better: MeasureBetter.default("higher"),
  })
  .refine((report) => report.source !== "browser" || report.origin !== null, {
    message: "A number read in the browser names the page it is read on",
    path: ["origin"],
  })
  .meta({ id: "SolutionReport" });
export type SolutionReport = z.infer<typeof SolutionReport>;

/** The key a REPORTS line gets: the slug of its name. A name no slug survives falls back to its position. */
export function measureKeyOf(report: Pick<SolutionReport, "name">, index: number): string {
  const derived = slugify(report.name);
  return Slug.safeParse(derived).success ? derived : `measure-${index + 1}`;
}

/**
 * Which way a measure of a function gets better, from the REPORTS line it came from.
 *
 * A measure is a row the install wrote from a REPORTS line, and its key is that line's `measureKeyOf`. A measure
 * that no line of the solution declares gets better as it goes up.
 */
export function betterOf(solution: Pick<Solution, "reports"> | null | undefined, measureKey: string): MeasureBetter {
  const index = solution?.reports.findIndex((report, position) => measureKeyOf(report, position) === measureKey) ?? -1;
  return index < 0 ? "higher" : solution!.reports[index]!.better;
}

// ---- RULES ----

/**
 * One rule an entry declares. The install writes it as an active rule, with the source `entry`.
 *
 * The text is the sentence the person would write. A rule with an act is one the server holds. A rule with no act
 * is in the prompt only. Every team also gets the standard guardrails, so an entry never declares them.
 */
export const SolutionRule = z
  .object({
    text: z.string().trim().min(1).max(500),
    act: ActKind.optional(),
    setting: RuleSetting.optional(),
  })
  .meta({ id: "SolutionRule" });
export type SolutionRule = z.infer<typeof SolutionRule>;

// ---- ROLES ----

/** How hard the model thinks. The `claude_local` harness takes these names. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export const Effort = z.enum(EFFORT_LEVELS);
export type Effort = z.infer<typeof Effort>;

/**
 * One environment variable of a role's runs. It has a literal value or the connection that holds the value, and
 * never both. A secret is always a connection, so the catalog text never holds one.
 */
export const RoleEnv = z
  .object({
    name: z.string().regex(/^[A-Z][A-Z0-9_]*$/).max(100),
    value: z.string().max(500).optional(),
    fromConnection: Slug.optional(),
  })
  .superRefine((row, ctx) => {
    if (row.value !== undefined && row.fromConnection !== undefined) ctx.addIssue({ code: "custom", message: "Give a value or a connection, never both", path: ["fromConnection"] });
    if (row.value === undefined && row.fromConnection === undefined) ctx.addIssue({ code: "custom", message: "Give a value or a connection", path: ["value"] });
  });
export type RoleEnv = z.infer<typeof RoleEnv>;

/**
 * One role to hire, and how many of it.
 *
 * A role declares a count and one model per instance, because the live channel runs two Editors with
 * byte-identical instructions on different models and compares the output. Effort varies by role too: the
 * Producer runs high and the Publisher runs low, and one model for everybody starves one and wastes the other.
 */
export const SolutionRole = z
  .object({
    key: Slug,
    /** The agent's name: the role alone, such as `Producer`. The page header shows the team once. */
    name: z.string().min(1).max(120),
    title: z.string().min(1).max(120),
    /** The hire preset the agent starts from. */
    role: AgentRole.default("general"),
    /** How many agents this role is. The Editors are one role with two instances. */
    count: z.number().int().min(1).max(10).default(1),
    /** One model per instance, in order. */
    models: z.array(z.string().min(1).max(60)).min(1).max(10),
    effort: Effort.default("medium"),
    /**
     * Whether the role reads the web with WebSearch and WebFetch. Left out, the hire preset decides.
     *
     * A lead whose first look reads a site needs it. Without it the run says "the permission is not granted".
     */
    webAccess: z.boolean().optional(),
    /** Exactly one role in a solution leads. */
    lead: z.boolean().default(false),
    /**
     * Part 6: the install makes sure this role can hire with hire_agent.
     *
     * The standard trust already lets an agent hire. This flag keeps the claim on, so a role that must grow
     * the team cannot lose it at install. A role that may not use the "Agent" tool never delegates, so it
     * cannot declare this.
     */
    canHire: z.boolean().default(false),
    /** What the role owns, in one line. */
    job: z.string().min(1).max(500),
    /**
     * The lead's instructions template. Part 9, Task 9.4: only the lead has one. The install hires only the lead.
     * Every other role is a suggestion in the draft plan, and the lead writes its charter when it hires it.
     */
    charter: z.string().max(20_000).default(""),
    /** The tools this role may not call. The CLI never offers them to this role. */
    toolsDenied: z.array(z.string().min(1).max(60)).max(40).default([]),
    /** Bash and the file tools. The install grants it to every role that sets it, and each hire of the role gets it. */
    codeAccess: z.boolean().optional(),
    /** The Agent tool, and the model its sub-agents run on. */
    subAgents: z.object({ model: z.string().min(1).max(60) }).optional(),
    /** CLAUDE_CODE_AUTO_COMPACT_WINDOW, for long builds. */
    compactWindow: z.number().int().min(10_000).max(1_000_000).optional(),
    /** Turns and wall-clock seconds per run. */
    limits: z.object({ maxTurns: z.number().int().min(1).max(5000), timeoutSec: z.number().int().min(60).max(86_400) }).partial().optional(),
    /** Environment for the run. A secret comes from a connection, never from a literal. */
    env: z.array(RoleEnv).max(40).optional(),
    /** MCP servers the role needs, by the connection that provides each one. */
    mcp: z.array(z.object({ connection: Slug })).max(10).optional(),
  })
  .refine((role) => role.models.length === role.count, { message: "Give one model per instance", path: ["models"] })
  .refine((role) => !(role.canHire && role.toolsDenied.includes("Agent")), { message: "A role that may not delegate cannot hire", path: ["canHire"] })
  .meta({ id: "SolutionRole" });
export type SolutionRole = z.infer<typeof SolutionRole>;

// ---- SKILLS ----

/**
 * One skill, and which roles get it. Skills are not uniform: two of the six roles never judge a video. A skill with
 * no role is given to no agent. A step gives it to its stage, and the run of that stage's task reads it.
 */
export const SolutionSkill = z
  .object({ slug: Slug, roles: z.array(Slug).max(20) })
  .meta({ id: "SolutionSkill" });
export type SolutionSkill = z.infer<typeof SolutionSkill>;

// ---- ROUTINES ----

/**
 * One recurring piece of work.
 *
 * A solution declares a routine only for a role that starts work. The Editors and the Reviewer get their work
 * as issues from the Producer, so neither owns a routine.
 */
export const SolutionRoutine = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    /** The five standard cron fields. */
    cron: z.string().min(1).max(100),
    /**
     * The zone the cron is read in. Null leaves it to the install: the timezone of the person who installs, and
     * UTC when that person has none.
     */
    timezone: z.string().min(1).max(64).nullable().default(null),
    ownerRole: Slug,
    /** What one run does. It becomes the routine's instructions. */
    instruction: z.string().min(1).max(50_000),
    /**
     * The measure keys this run reads, if any. A key is the slug of a REPORTS line's name.
     *
     * The run's task names each key and the page to read it on, so the agent posts one fact per key. A routine
     * that reads no number leaves this empty.
     */
    reads: z.array(Slug).max(20).default([]),
    /**
     * Plan 2026-11-24, Part B: the slugs of the skills the routine gives to the run of its task.
     * Each is a skill the solution ships or an organization skill. The install installs the solution's skills first.
     */
    skills: z.array(z.string()).max(20).default([]),
    /** False for a routine that ships paused. */
    enabled: z.boolean().default(true),
  })
  .meta({ id: "SolutionRoutine" });
export type SolutionRoutine = z.infer<typeof SolutionRoutine>;

// ---- DOCUMENTS ----

/**
 * A living document the function keeps.
 *
 * The solution declares the document, who may write it, and what it says on day one. It does not declare the
 * contents, which the function writes as it runs. A document the function writes outranks the skill the
 * solution shipped, which is how a team's own way of working survives.
 */
export const SolutionDocument = z
  .object({
    key: Slug,
    title: z.string().min(1).max(120),
    /** The role keys that may write it. */
    writtenByRoles: z.array(Slug).max(20).default([]),
    /** True when the team lead writes it. */
    writtenByTeamLead: z.boolean().default(false),
    /** True when the person writes it too. */
    writtenByThePerson: z.boolean().default(false),
    /** What it says on day one. */
    template: z.string().max(50_000).default(""),
  })
  .meta({ id: "SolutionDocument" });
export type SolutionDocument = z.infer<typeof SolutionDocument>;

// ---- MISSION ----

/** The four sections every mission has, in order, under the title `# Mission`. */
export const MISSION_HEADINGS = ["What we are trying to achieve", "Our strategy now", "What we are testing", "What we learned"] as const;

// ---- PLAN ----

/**
 * Part 9, Task 9.1: the seven sections of a catalog draft plan, in order, under the title `# Plan`.
 *
 * Part F: the server checks no heading. The lead writes the plan under headings of its own. Only the catalog drafts
 * and the first plan of a team from nothing use these seven.
 */
export const PLAN_HEADINGS = [
  "What we are trying to achieve",
  "The measures that multiply into it",
  "The process for each measure",
  "The team",
  "What we do not know yet",
  "What good looks like",
  "Where the work is delivered",
] as const;

/** The key and the title of the business function's document that holds its plan. */
export const PLAN_DOCUMENT = { key: "plan", title: "Plan" } as const;

/** The longest plan the lead may write. The prompt shows at most this much of one. */
export const PLAN_MAX_CHARS = 20_000;

/** The plan's headings that the body does not have as a heading line, in order. Empty when it has all seven. */
export function missingPlanHeadings(body: string): string[] {
  const present = new Set(
    body
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1]?.trim().toLowerCase())
      .filter((heading): heading is string => Boolean(heading)),
  );
  return PLAN_HEADINGS.filter((heading) => !present.has(heading.toLowerCase()));
}

/** The plan's headings that have no text under them, in order. A heading the body lacks counts as empty. */
export function emptyPlanSections(body: string): string[] {
  const text = new Map<string, boolean>();
  const sections = new Set<string>(PLAN_HEADINGS.map((heading) => heading.toLowerCase()));
  let current: { heading: string; level: number } | null = null;
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const match = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (match) {
      const level = match[1]!.length;
      const heading = match[2]!.trim().toLowerCase();
      // Part 9 pass test, M3: a deeper heading under a plan section is a subheading. Its text is the section's text.
      if (current !== null && level > current.level && sections.has(current.heading) && !sections.has(heading)) continue;
      current = { heading, level };
      if (!text.has(heading)) text.set(heading, false);
    } else if (current !== null && line.trim().length > 0) text.set(current.heading, true);
  }
  return PLAN_HEADINGS.filter((heading) => text.get(heading.toLowerCase()) !== true);
}

/** The plan a team from nothing starts with: the title and the seven headings, with nothing under them. */
export function startingPlan(): string {
  return ["# Plan", "", ...PLAN_HEADINGS.flatMap((heading) => [`## ${heading}`, ""])].join("\n");
}

/** Task 9.4: the longest charter the draft plan suggests for one role. The lead rewrites it for the job. */
export const SUGGESTED_CHARTER_MAX_CHARS = 700;

/**
 * Part 9, Task 9.4: one process of a draft plan. It moves one measure of the breakdown.
 *
 * `how` names the sources and the method that make the output good. It never gives the answer.
 */
export const SolutionPlanProcess = z
  .object({
    /** The measure of the breakdown that this process moves. */
    measure: z.string().trim().min(1).max(200),
    delivers: z.string().trim().min(1).max(400),
    /** The role key that owns the process. */
    ownerRole: Slug,
    how: z.string().trim().min(1).max(1200),
    often: z.string().trim().min(1).max(200),
  })
  .meta({ id: "SolutionPlanProcess" });
export type SolutionPlanProcess = z.infer<typeof SolutionPlanProcess>;

/**
 * Task 9.4: one role the draft plan suggests, with the reason it exists and a short charter.
 *
 * The charter carries the rule that decides whether the role's work is good. The lead writes the real charter from
 * it when it hires the role. The lead's own suggestion has no charter: the install hires the lead with its own.
 */
export const SolutionTeamSuggestion = z
  .object({
    role: Slug,
    reason: z.string().trim().min(1).max(400),
    charter: z.string().trim().max(SUGGESTED_CHARTER_MAX_CHARS).default(""),
  })
  .meta({ id: "SolutionTeamSuggestion" });
export type SolutionTeamSuggestion = z.infer<typeof SolutionTeamSuggestion>;

/**
 * Task 9.4: the draft plan a catalog entry hands its lead, one part per heading of `PLAN_HEADINGS`.
 *
 * The install writes it as revision 1 of the plan. The lead fits it to the person's answers before the person
 * accepts it. Every part may be empty: "Build your own" starts with nothing under any heading.
 */
export const SolutionDraftPlan = z
  .object({
    achieve: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
    measures: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
    processes: z.array(SolutionPlanProcess).max(12).default([]),
    team: z.array(SolutionTeamSuggestion).max(20).default([]),
    unknowns: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
    good: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
    /**
     * Part 1: the lead's first research, before it writes the plan. A sentence or two. The lead posts what it found
     * as a comment on the plan task. An entry with no obvious first look leaves it out.
     */
    firstLook: z.string().trim().min(1).max(600).optional(),
    /**
     * The key of one of the entry's documents. The lead researches and writes it before the plan, and the plan
     * card shows it above the plan. The person accepts the two together.
     */
    strategy: z.string().trim().min(1).max(64).optional(),
  })
  .meta({ id: "SolutionDraftPlan" });
export type SolutionDraftPlan = z.infer<typeof SolutionDraftPlan>;
export type SolutionDraftPlanInput = z.input<typeof SolutionDraftPlan>;

/** The key and the title of the organization's document that holds the organization's mission. */
export const ORGANIZATION_MISSION_DOCUMENT = { key: "mission", title: "The organization's mission" } as const;

/** The body of the organization's mission when the organization has no mission text. */
export const ORGANIZATION_MISSION_TEMPLATE = "# The organization's mission\n\n## What we are trying to achieve\n";

/** The longest mission an agent may write. The prompt shows at most this much of one. */
export const MISSION_MAX_CHARS = 20_000;

/**
 * A starting mission, from the two sections an entry writes.
 *
 * The entry writes what the team is trying to achieve and its strategy now. The two other sections start
 * empty: the team writes them as it tests and learns. Each argument is a list of lines.
 */
export function startingMission(achieve: string[], strategy: string[]): string {
  const [purpose, now, testing, learned] = MISSION_HEADINGS;
  return ["# Mission", "", `## ${purpose}`, "", ...achieve, "", `## ${now}`, "", ...strategy, "", `## ${testing}`, "", `## ${learned}`, ""].join("\n");
}

// ---- STARTING WORK ----

/**
 * What a setup question asks the person for.
 *
 * Two verbs. `decide` carries the options a person picks from. `do` carries a job only a person can do, such
 * as signing in to an account. The install makes a request on a task from it.
 *
 * A `do` with `inWords` is a question the person answers in their own words. The request shows a text field,
 * and the words are the answer. A `do` without it is a plain yes or no.
 */
export const SetupAsk = z
  .discriminatedUnion("verb", [
    z.object({
      verb: z.literal("decide"),
      options: z
        .array(z.object({ key: Slug, label: z.string().min(1).max(200), detail: z.string().max(2000).default("") }))
        .min(1)
        .max(20),
    }),
    z.object({ verb: z.literal("do"), instruction: z.string().min(1).max(5000), confirmLabel: z.string().min(1).max(60), inWords: z.boolean().default(false) }),
  ])
  .meta({ id: "SetupAsk" });
export type SetupAsk = z.infer<typeof SetupAsk>;

/**
 * The kind of field a setup question is on the Start form.
 *
 * `text`: the person answers in their own words. `choice`: the person picks one of the options.
 */
export const SetupField = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("text") }),
    z.object({
      kind: z.literal("choice"),
      options: z
        .array(z.object({ key: Slug, label: z.string().min(1).max(200) }))
        .min(2)
        .max(20),
    }),
  ])
  .meta({ id: "SetupField" });
export type SetupField = z.infer<typeof SetupField>;

/**
 * A setup question. It is a field on the Start form, and it never becomes a task.
 *
 * The person may leave a field empty. The team then uses `default`. For a text field, `default` is the words the
 * team reads. For a choice field, it is the key of an option. A required field has no default: the install
 * refuses a start without it.
 */
export const SolutionAsk = z
  .object({
    key: Slug,
    /** The question, as the label of the field. */
    title: z.string().min(1).max(200),
    /** The help under the field. */
    detail: z.string().max(5000).default(""),
    field: SetupField,
    /** True only when no work can start without the answer. */
    required: z.boolean().default(false),
    /** What the team uses when the field is empty. A goal can give its own. */
    default: z.string().max(1000).default(""),
    /** True when an empty field means the lead decides it in the plan. The default says how. */
    leadDecides: z.boolean().default(false),
  })
  .superRefine((ask, ctx) => {
    if (!ask.required && ask.default.trim() === "") ctx.addIssue({ code: "custom", path: ["default"], message: `Ask ${ask.key} is optional, so it needs a default` });
    if (ask.field.kind === "choice" && ask.default !== "" && !ask.field.options.some((option) => option.key === ask.default)) {
      ctx.addIssue({ code: "custom", path: ["default"], message: `The default of ${ask.key} is not one of its options` });
    }
  })
  .meta({ id: "SolutionAsk" });
export type SolutionAsk = z.infer<typeof SolutionAsk>;

/**
 * A job only a person can do, such as a sign-in to a bank. It becomes a setup task owed to a person, with a
 * request to confirm it is done.
 */
export const SolutionJob = z
  .object({
    key: Slug,
    title: z.string().min(1).max(200),
    detail: z.string().max(5000).default(""),
    instruction: z.string().min(1).max(5000),
    confirmLabel: z.string().min(1).max(60),
    /** True when the function can do nothing until the person does it. */
    blocks: z.boolean().default(false),
  })
  .meta({ id: "SolutionJob" });
export type SolutionJob = z.infer<typeof SolutionJob>;

/** How much a function needs a connection. See `SolutionConnection.level`. */
export const ConnectionLevel = z.enum(["required", "recommended", "suggested"]);
export type ConnectionLevel = z.infer<typeof ConnectionLevel>;

/**
 * A tool the function reads from, by kind. It becomes a task owed to a person. The task lists every tool of the
 * kind.
 */
export const SolutionConnection = z
  .object({
    key: Slug,
    /** The capability, in the words of the job: `Web analytics`. */
    label: z.string().min(1).max(120),
    /** What the function needs it for. */
    purpose: z.string().min(1).max(500),
    /**
     * How much the function needs the tool.
     *
     * `required`: the function can do nothing without it. Its task blocks the start and counts in "Waiting on you".
     * `recommended`: asked for at setup, never blocking. The team uses the fallback until it is connected.
     * `suggested`: not asked for at setup. The lead raises it with suggest_connection when the work shows it would help.
     */
    level: ConnectionLevel,
    /** What the tool makes possible, in one sentence the person reads: "Real positions for every query." */
    unlocks: z.string().min(1).max(300),
    /** What the team does without it. Empty only for a required slot. */
    fallback: z.string().max(300).default(""),
    /** The kind of tool the slot needs. The setup task offers every tool of the kind. */
    kind: ConnectorKindKey,
    /**
     * A tool of that kind, by catalogue identity, or null. The setup task lists it first unless another tool of
     * the kind is already connected.
     */
    suggested: z.string().min(1).max(120).nullable().default(null),
    /**
     * The strategy that needs it, by key. Null for a capability every pick needs.
     *
     * Switch that strategy off and this slot is not asked for, so the discovery screen's count of connections
     * is the count the setup screen will actually show.
     */
    needs: Slug.nullable().default(null),
  })
  .superRefine((slot, ctx) => {
    if (slot.level !== "required" && slot.fallback.trim().length === 0) ctx.addIssue({ code: "custom", path: ["fallback"], message: `Slot ${slot.key} is ${slot.level}, so it needs a fallback` });
  })
  .meta({ id: "SolutionConnection" });
export type SolutionConnection = z.infer<typeof SolutionConnection>;

/** Work that starts with no answer. It becomes a task on the agent of its role. May be empty. */
export const SolutionBegin = z
  .object({
    key: Slug,
    title: z.string().min(1).max(200),
    ownerRole: Slug,
    instruction: z.string().min(1).max(5000),
    /**
     * The work reads what the person answers, so it waits until setup is done.
     *
     * Its task is created in the backlog with no wake. The last answer moves it to todo, and that wakes it.
     */
    afterSetup: z.boolean().default(false),
  })
  .meta({ id: "SolutionBegin" });
export type SolutionBegin = z.infer<typeof SolutionBegin>;

/**
 * Where the team puts its work for people to read: the store the cards go in, the channel sellers read.
 *
 * A delivery names no product and makes no setup task. The lead picks the tool in the plan, from the
 * organization's connections.
 */
export const SolutionDelivery = z
  .object({
    key: Slug,
    /** The kinds of home this delivery accepts. */
    kinds: z.array(ConnectorKindKey).min(1).max(5),
    /** The home in the words of the job: `Where sellers read`. */
    label: z.string().min(1).max(120),
    /** What the team puts there. */
    purpose: z.string().min(1).max(500),
  })
  .meta({ id: "SolutionDelivery" });
export type SolutionDelivery = z.infer<typeof SolutionDelivery>;

export const SolutionStartingWork = z
  .object({
    /** The questions on the Start form. None becomes a task. */
    asks: z.array(SolutionAsk).max(20).default([]),
    /** The jobs only a person can do. Each one becomes a setup task. */
    jobs: z.array(SolutionJob).max(10).default([]),
    connections: z.array(SolutionConnection).max(20).default([]),
    begins: z.array(SolutionBegin).max(20).default([]),
  })
  .meta({ id: "SolutionStartingWork" });
export type SolutionStartingWork = z.infer<typeof SolutionStartingWork>;

/**
 * PRD 4.1: the measures a north star of this entry can read. Each key names a REPORTS line, so the install
 * declares it. The definition says what counts, in words the person reads on the Start form.
 */
export const SolutionNorthStar = z
  .object({
    measures: z
      .array(z.object({ key: Slug, definition: z.string().trim().min(1).max(1000) }))
      .min(1)
      .max(10),
  })
  .meta({ id: "SolutionNorthStar" });
export type SolutionNorthStar = z.infer<typeof SolutionNorthStar>;

/** A north star as an entry writes it: the outcome in one sentence, the measure, and the done value or null. */
export const SolutionNorthStarDefault = z
  .object({
    statement: z.string().trim().min(1).max(500),
    measureKey: Slug,
    doneValue: z.number().nullable().default(null),
  })
  .meta({ id: "SolutionNorthStarDefault" });
export type SolutionNorthStarDefault = z.infer<typeof SolutionNorthStarDefault>;

/**
 * What the person is trying to do with the team. It is the first field of the Start form.
 *
 * The first goal is preselected. The chosen goal sets the north star and the defaults of the other fields, and it
 * names the fields the form shows up front.
 */
export const SolutionGoal = z
  .object({
    key: Slug,
    /** What the person is trying to do, in their words. */
    label: z.string().min(1).max(120),
    /** One line under the label. */
    detail: z.string().max(300).default(""),
    /** The north star this goal sets. Null only when the entry declares no north star. */
    northStar: SolutionNorthStarDefault.nullable().default(null),
    /** The asks the form shows up front for this goal, by key. The rest wait behind "Change the defaults". */
    shows: z.array(Slug).max(10).default([]),
    /** The asks this goal leaves out, by key. The form does not show them and the install refuses an answer. */
    omits: z.array(Slug).max(10).default([]),
    /** A default per ask, by key, in place of the ask's own default. */
    defaults: z.record(Slug, z.string().min(1).max(1000)).default({}),
  })
  .meta({ id: "SolutionGoal" });
export type SolutionGoal = z.infer<typeof SolutionGoal>;

/**
 * Part 5, Task 5.4: what the team's memory learns from its work.
 *
 * `observations` is the team's observations mission in the organization's bank. The install sets it as the
 * consolidation strategy for the scope `fn:<function slug>`. Another team's strategy stays as it was.
 */
export const SolutionMemory = z
  .object({
    observations: z.string().trim().min(1).max(4000),
  })
  .meta({ id: "SolutionMemory" });
export type SolutionMemory = z.infer<typeof SolutionMemory>;

// ---- the whole thing ----

/**
 * The thirteen parts, checked against each other.
 *
 * Every cross reference is a key somebody typed: a step's owner, a skill's role, a routine's owner. A typo in
 * one of them is a function with a stage nobody owns, and it is found here rather than three screens later.
 */
export const Solution = z
  .object({
    /** Stable, and what the instantiate route takes in its path. */
    key: Slug,
    identity: SolutionIdentity,
    /**
     * The thing the function follows from start to finish.
     *
     * Null for an entry that starts with no deliverable type, such as "Build your own". Its lead declares
     * a type when the work needs one.
     */
    tracks: SolutionType.nullable().default(null),
    /** What leaves the company. Zero or more. An SRE solution produces nothing. */
    produces: z.array(SolutionType).max(10).default([]),
    behavesLike: PresetName,
    /** Does the team test what it tries? Yes turns the trait `hasArms` on at install, whatever the preset says. */
    tests: z.boolean().default(false),
    /** The stages of the work. Empty for an entry that starts with no deliverable type. */
    steps: z.array(SolutionStep).max(40).default([]),
    /**
     * The timing promise and the work in progress cap. Null for a solution that promises nothing.
     *
     * The entry names no timezone. The install fills it: the timezone of the person who installs, and UTC when
     * that person has none. A clock slot promise is checked after that, so it always has a zone.
     */
    promises: CommitmentUpsert.nullable().default(null),
    /** The ways this process works, each one a person can switch off before they pick it. */
    strategies: z.array(SolutionStrategy).max(10).default([]),
    /** What it hands over in a month. The discovery screen lists these. */
    outputs: z.array(SolutionOutput).max(10).default([]),
    /** When the first thing lands, in the words a person reads: `within 24 hours`. Empty promises nothing. */
    firstOutputWithin: z.string().max(80).default(""),
    reports: z.array(SolutionReport).max(20).default([]),
    rules: z.array(SolutionRule).max(20).default([]),
    roles: z.array(SolutionRole).min(1).max(20),
    skills: z.array(SolutionSkill).max(40).default([]),
    routines: z.array(SolutionRoutine).max(40).default([]),
    documents: z.array(SolutionDocument).max(20).default([]),
    /**
     * Part 9, Task 9.4: the draft plan the lead starts from. The install writes it as revision 1 of the plan.
     *
     * Optional only so that an object written before Task 9.4 still parses. Every catalog entry declares one.
     */
    plan: SolutionDraftPlan.optional(),
    /**
     * Deprecated by Task 9.4. Nothing reads it. The web's test fixtures still write it, so the field stays until
     * they drop it. An entry declares `plan` instead.
     */
    mission: z.string().max(50_000).optional(),
    /** What the team's memory learns from. Null: the bank-wide observations apply to the team. */
    memory: SolutionMemory.nullable().default(null),
    startingWork: SolutionStartingWork,
    /** The measures a north star of this entry can read. Null: the install sets no north star. */
    northStar: SolutionNorthStar.nullable().default(null),
    /** What a person can be trying to do with the team. The first is the default. Empty: the form shows no goal. */
    goals: z.array(SolutionGoal).max(4).default([]),
    /** Where the team puts its work for people to read. The plan names each one by its key. */
    deliveries: z.array(SolutionDelivery).max(10).default([]),
    /**
     * PRD 4.12 and 8: the settings where this kind of work differs from the defaults. The install writes them as the
     * function's stored settings. The person can change each one. Null keeps every default.
     */
    pacing: PacingChange.nullable().default(null),
  })
  .superRefine((solution, ctx) => {
    const strategyKeys = new Set<string>();
    solution.strategies.forEach((strategy, index) => {
      if (strategyKeys.has(strategy.key)) ctx.addIssue({ code: "custom", message: "Name each strategy once", path: ["strategies", index, "key"] });
      strategyKeys.add(strategy.key);
    });

    const at = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", message, path });
    const roleKeys = new Set(solution.roles.map((role) => role.key));
    if (roleKeys.size !== solution.roles.length) at(["roles"], "Name each role once");
    if (solution.roles.filter((role) => role.lead).length !== 1) at(["roles"], "Exactly one role leads");
    const stepKeys = new Set(solution.steps.map((step) => step.key));
    if (stepKeys.size !== solution.steps.length) at(["steps"], "Name each step once");
    solution.steps.forEach((step, index) => {
      if (!roleKeys.has(step.ownerRole)) at(["steps", index, "ownerRole"], `No role called ${step.ownerRole}`);
      for (const next of step.next) if (!stepKeys.has(next)) at(["steps", index, "next"], `No step called ${next}`);
      if (step.skill !== null && !solution.skills.some((skill) => skill.slug === step.skill)) at(["steps", index, "skill"], `No skill called ${step.skill}`);
    });
    const stepSkills = new Set(solution.steps.map((step) => step.skill));
    solution.skills.forEach((skill, index) => {
      // A skill with no role reaches a run only through a stage. With no step that gives it, no run would read it.
      if (skill.roles.length === 0 && !stepSkills.has(skill.slug)) at(["skills", index, "roles"], `No role gets ${skill.slug}, and no step gives it`);
      for (const role of skill.roles) if (!roleKeys.has(role)) at(["skills", index, "roles"], `No role called ${role}`);
    });
    if (solution.tracks && solution.tracks.filedBy !== null && !roleKeys.has(solution.tracks.filedBy)) at(["tracks", "filedBy"], `No role called ${solution.tracks.filedBy}`);
    solution.produces.forEach((type, index) => {
      if (type.filedBy !== null && !roleKeys.has(type.filedBy)) at(["produces", index, "filedBy"], `No role called ${type.filedBy}`);
      if (type.needsDocument !== null && !solution.documents.some((doc) => doc.key === type.needsDocument)) at(["produces", index, "needsDocument"], `No document called ${type.needsDocument}`);
    });
    if (solution.strategies.length > 0 && !solution.strategies.some((strategy) => strategy.required || strategy.on)) {
      at(["strategies"], "At least one strategy starts switched on, or the function does nothing");
    }
    // A strategy that names a role nothing declares would hire nobody and promise work anyway.
    solution.strategies.forEach((strategy, index) => {
      for (const role of strategy.roles) if (!roleKeys.has(role)) at(["strategies", index, "roles"], `No role called ${role}`);
      for (const key of strategy.routines) if (!solution.routines.some((routine) => routine.key === key)) at(["strategies", index, "routines"], `No routine called ${key}`);
    });
    // A slot that names a strategy nothing declares would vanish from the setup screen without a word.
    const strategyNames = new Set(solution.strategies.map((strategy) => strategy.key));
    solution.startingWork.connections.forEach((slot, index) => {
      if (slot.needs !== null && !strategyNames.has(slot.needs)) at(["startingWork", "connections", index, "needs"], `No strategy called ${slot.needs}`);
    });
    // A suggestion is a tool of the slot's kind, or the setup task would list a tool that does another job.
    solution.startingWork.connections.forEach((slot, index) => {
      if (slot.suggested !== null && !findKind(slot.kind)?.tools.some((tool) => tool.identity === slot.suggested)) {
        at(["startingWork", "connections", index, "suggested"], `${slot.suggested} is not a tool of ${slot.kind}`);
      }
    });
    // A slot and a delivery share one key space: the plan names a delivery by its key.
    const slotKeys = new Set(solution.startingWork.connections.map((slot) => slot.key));
    solution.deliveries.forEach((delivery, index) => {
      if (slotKeys.has(delivery.key)) at(["deliveries", index, "key"], `A slot already uses the key ${delivery.key}`);
    });
    // A REPORTS line's key is the slug of its name, which is what a routine's `reads` names.
    const reportKeys = new Set(solution.reports.map((report) => slugify(report.name)));
    // The install declares a measure for each REPORTS line. A north star measure is one of them.
    const measureKeys = new Set(solution.reports.map((report, index) => measureKeyOf(report, index)));
    solution.northStar?.measures.forEach((measure, index) => {
      if (!measureKeys.has(measure.key)) at(["northStar", "measures", index, "key"], `No number called ${measure.key}`);
    });
    // The goals: a north star for each when the entry declares measures, and every key a goal names is an ask.
    const askOf = new Map(solution.startingWork.asks.map((ask) => [ask.key, ask]));
    if (askOf.size !== solution.startingWork.asks.length) at(["startingWork", "asks"], "Name each ask once");
    if (solution.goals.length > 0 && solution.goals.length < 2) at(["goals"], "Offer at least two goals, or none");
    if (new Set(solution.goals.map((goal) => goal.key)).size !== solution.goals.length) at(["goals"], "Name each goal once");
    const northStarKeys = new Set(solution.northStar?.measures.map((measure) => measure.key) ?? []);
    if (solution.northStar && solution.goals.length === 0) at(["goals"], "An entry with a north star offers goals, and each goal sets one");
    solution.goals.forEach((goal, index) => {
      if (solution.northStar && !goal.northStar) at(["goals", index, "northStar"], `Goal ${goal.key} needs a north star`);
      if (!solution.northStar && goal.northStar) at(["goals", index, "northStar"], "The entry declares no north star measures");
      if (goal.northStar && !northStarKeys.has(goal.northStar.measureKey)) at(["goals", index, "northStar", "measureKey"], `No north star measure called ${goal.northStar.measureKey}`);
      for (const key of [...goal.shows, ...goal.omits]) if (!askOf.has(key)) at(["goals", index], `No ask called ${key}`);
      for (const [key, value] of Object.entries(goal.defaults)) {
        const ask = askOf.get(key);
        if (!ask) at(["goals", index, "defaults", key], `No ask called ${key}`);
        else if (ask.field.kind === "choice" && !ask.field.options.some((option) => option.key === value)) at(["goals", index, "defaults", key], `${value} is not an option of ${key}`);
      }
    });
    solution.routines.forEach((routine, index) => {
      if (!roleKeys.has(routine.ownerRole)) at(["routines", index, "ownerRole"], `No role called ${routine.ownerRole}`);
      for (const key of routine.reads) if (!reportKeys.has(key)) at(["routines", index, "reads"], `No number called ${key}`);
    });
    solution.documents.forEach((doc, index) => {
      if (doc.key === PLAN_DOCUMENT.key || doc.key === "mission") at(["documents", index, "key"], "The plan is its own part, not a document");
      for (const role of doc.writtenByRoles) if (!roleKeys.has(role)) at(["documents", index, "writtenByRoles"], `No role called ${role}`);
    });
    solution.startingWork.begins.forEach((begin, index) => {
      if (!roleKeys.has(begin.ownerRole)) at(["startingWork", "begins", index, "ownerRole"], `No role called ${begin.ownerRole}`);
    });
    // Task 9.4: the install hires only the lead, with its own charter.
    const lead = solution.roles.find((role) => role.lead);
    if (lead && lead.charter.trim() === "") at(["roles"], "The lead needs a charter");
    // Task 9.4: the draft plan suggests every role once, with a reason. Each role but the lead gets a short charter.
    if (solution.plan) {
      const suggested = new Set<string>();
      solution.plan.team.forEach((member, index) => {
        if (!roleKeys.has(member.role)) at(["plan", "team", index, "role"], `No role called ${member.role}`);
        if (suggested.has(member.role)) at(["plan", "team", index, "role"], "Suggest each role once");
        suggested.add(member.role);
        const isLead = member.role === lead?.key;
        if (!isLead && member.charter === "") at(["plan", "team", index, "charter"], "Suggest a charter for each role but the lead");
      });
      // An empty team is an empty draft, as "Build your own" has. A team that names anybody names everybody.
      if (suggested.size > 0) for (const key of roleKeys) if (!suggested.has(key)) at(["plan", "team"], `The plan suggests no ${key}`);
      solution.plan.processes.forEach((process, index) => {
        if (!roleKeys.has(process.ownerRole)) at(["plan", "processes", index, "ownerRole"], `No role called ${process.ownerRole}`);
      });
      const strategy = solution.plan.strategy;
      if (strategy !== undefined && !solution.documents.some((doc) => doc.key === strategy)) at(["plan", "strategy"], `No document called ${strategy}`);
    }
  })
  .meta({ id: "Solution" });
export type Solution = z.infer<typeof Solution>;

/** Every type an entry declares: the tracked type, if any, then what it produces. A key may appear twice. */
export function declaredTypesOf(solution: Pick<Solution, "tracks" | "produces">): SolutionType[] {
  return solution.tracks ? [solution.tracks, ...solution.produces] : [...solution.produces];
}
/** What a catalog entry is written as: every part with a default may be left out. */
export type SolutionInput = z.input<typeof Solution>;

/** The solutions a person can pick, and the one entry in the catalog. */
export const SolutionSummary = z
  .object({
    key: Slug,
    name: z.string(),
    oneLine: z.string(),
    category: SolutionCategory,
    behavesLike: PresetName,
    roleCount: z.number().int().positive(),
    routineCount: z.number().int().nonnegative(),
    /** The names of the numbers the team reports, from REPORTS, in order. Empty for an entry that reports none. */
    measures: z.array(z.string()).default([]),
    /** Tools of the kinds the entry connects to, by catalogue identity: a few from each kind, the needed kinds first. */
    tools: z.array(z.string()).default([]),
  })
  .meta({ id: "SolutionSummary" });
export type SolutionSummary = z.infer<typeof SolutionSummary>;

export const SolutionSummaryList = z.object({ items: z.array(SolutionSummary) }).meta({ id: "SolutionSummaryList" });
export type SolutionSummaryList = z.infer<typeof SolutionSummaryList>;

/** What picking a solution made. Enough for a screen to go straight to the function it just created. */
export const SolutionInstantiated = z
  .object({
    teamId: z.uuid(),
    businessFunctionId: z.uuid(),
    /**
     * The slugs, beside the ids.
     *
     * Every screen that routes to what a pick just made needs a slug, and the response carried only ids. The
     * organization's is here too, because `POST /solutions/{key}/start` makes one when the install has none, so
     * the screen cannot know it in advance. The ids stay for anything that works on rows.
     */
    organizationSlug: Slug,
    teamSlug: Slug,
    businessFunctionSlug: Slug,
    pipelineId: z.uuid(),
    agentIds: z.array(z.uuid()),
    /** One per SKILLS line, installed and given to every instance of every role that line names. */
    skillIds: z.array(z.uuid()),
    routineIds: z.array(z.uuid()),
    documentIds: z.array(z.uuid()),
    /**
     * Every task the install made: one per required field the start left empty, one per job only a person can
     * do, one per connection, and the lead's plan task when the function asks the person nothing.
     */
    taskIds: z.array(z.uuid()),
    /** One per REPORTS line, and the KPI that reads each one. Neither has a fact yet. */
    measureIds: z.array(z.uuid()),
    kpiIds: z.array(z.uuid()),
    /** The rules the install wrote for the new function: the standard guardrails, then the entry's own rules. The organization guardrails are not in it. */
    ruleIds: z.array(z.uuid()),
  })
  .meta({ id: "SolutionInstantiated" });
export type SolutionInstantiated = z.infer<typeof SolutionInstantiated>;

/** Where the install puts the function: a new team by name, or a team that exists. Null takes the default. */
export const SolutionTeamChoice = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("new"), name: z.string().trim().min(1).max(120) }),
    z.object({ kind: z.literal("existing"), teamId: z.uuid() }),
  ])
  .meta({ id: "SolutionTeamChoice" });
export type SolutionTeamChoice = z.infer<typeof SolutionTeamChoice>;

/** What the person called the function, the holes they filled, and what they set on the Start form. */
export const SolutionInstantiate = z
  .object({
    /** What this copy of the solution is called. Empty takes the entry's function name. */
    name: z.string().trim().max(120).default(""),
    /** A value per variable the solution declares. A hole nothing fills stays as it was written. */
    variables: z.record(SolutionVariable, z.string().max(500)).default({}),
    /**
     * The strategies that are on, as the discovery screen left them.
     *
     * The whole set rather than a list of exclusions: a strategy can ship switched off, and a diff of what was
     * switched off could never say that somebody turned it on. Null takes each strategy's own default. A role
     * no surviving strategy needs is not hired, and a routine no surviving strategy owns ships disabled.
     */
    strategies: z.array(Slug).max(10).nullable().default(null),
    /**
     * What the hires run on, as the discovery screen left it.
     *
     * Null takes the machine's own recommendation, which is what the pick did before anybody could choose.
     * `model` is an override for every hire; null keeps the model the solution gives each role, because a
     * solution that asks for opus on the producer and sonnet on the second editor means it.
     *
     * Every hire can be changed afterwards on its own Harness page. This sets where they start.
     */
    harness: z
      .object({ kind: DetectedHarnessKind, model: z.string().max(80).nullable().default(null) })
      .nullable()
      .default(null),
    /**
     * The team the function goes in. `name` above still names the function.
     *
     * Null takes the default. The default is the existing team with the entry's default team name. When no team
     * has that name, the install makes a new team with it. For "Build your own", null always makes a new team.
     */
    team: SolutionTeamChoice.nullable().default(null),
    /** The goal the person chose, by key. Null takes the entry's first goal. */
    goal: Slug.nullable().default(null),
    /**
     * The fields of the Start form the person filled, by ask key. A field left empty is left out, and the team
     * uses its default. A text answer is the person's words. A choice answer is the key of an option.
     */
    answers: z.record(Slug, z.string().trim().max(2000)).default({}),
    /** The north star the person changed on the form. Null takes the goal's north star. */
    northStar: z
      .object({ statement: z.string().trim().max(500).default(""), measureKey: Slug, doneValue: z.number().nullable().default(null) })
      .nullable()
      .default(null),
    /** The browser's timezone, such as Europe/London. Null takes the timezone of the person who installs. */
    timezone: z.string().trim().min(1).max(64).nullable().default(null),
  })
  .meta({ id: "SolutionInstantiate" });
export type SolutionInstantiate = z.infer<typeof SolutionInstantiate>;
export type SolutionInstantiateInput = z.input<typeof SolutionInstantiate>;

/** One agent to hire: which role it is, which instance, and the model that instance runs. */
export interface Hire {
  role: SolutionRole;
  name: string;
  model: string;
}

/** One role of the draft plan's team: the role, why it exists, and the charter the plan suggests for it. */
export interface SuggestedMember {
  role: SolutionRole;
  reason: string;
  charter: string;
}

/**
 * Task 9.4: the team the draft plan suggests, the lead first, in the plan's order.
 *
 * A role no switched-on strategy needs is left out. An entry with no draft plan suggests every role it declares,
 * with no reason. The catalog's team size and its role chips read this.
 */
export function suggestedTeamOf(solution: Solution, chosen: readonly string[] | null = null): SuggestedMember[] {
  const wanted = rolesWanted(solution, chosen);
  const order = solution.plan && solution.plan.team.length > 0 ? solution.plan.team : solution.roles.map((role) => ({ role: role.key, reason: "", charter: "" }));
  const members: SuggestedMember[] = [];
  for (const member of order) {
    const role = solution.roles.find((candidate) => candidate.key === member.role);
    if (!role) continue;
    if (!role.lead && wanted !== null && !wanted.has(role.key)) continue;
    members.push({ role, reason: member.reason, charter: member.charter });
  }
  return members.sort((left, right) => Number(right.role.lead) - Number(left.role.lead));
}

/** The number of agents a team would be, as the plan suggests it: each suggested role as many times as it counts. */
export function suggestedTeamSize(solution: Solution, chosen: readonly string[] | null = null): number {
  return suggestedTeamOf(solution, chosen).reduce((total, member) => total + member.role.count, 0);
}

/** Every agent the plan suggests, in order, with the model each instance runs. The lead comes first. */
export function hiresOf(solution: Solution, values: Record<string, string>, chosen: readonly string[] | null = null): Hire[] {
  const hires: Hire[] = [];
  for (const { role } of suggestedTeamOf(solution, chosen)) {
    const base = fillVariables(role.name, values);
    for (let index = 0; index < role.count; index += 1) {
      hires.push({ role, name: instanceName(role, base, index), model: role.models[index] ?? role.models[0] ?? "" });
    }
  }
  return hires;
}

/**
 * Task 9.4: the agents an install hires. Only the lead. The lead hires the rest after the plan is accepted.
 */
export function installHiresOf(solution: Solution, values: Record<string, string>): Hire[] {
  return hiresOf(solution, values).filter((hire) => hire.role.lead);
}

/**
 * Task 9.4: the draft plan as the text of revision 1, under the seven headings.
 *
 * The team section names each suggested role by its key, so the lead can hire it with hire_agent and `roleKey`.
 * A process owned by a role that is left out is left out too. An entry with no draft plan gets the seven empty
 * headings.
 */
export function draftPlanOf(solution: Solution, values: Record<string, string> = {}, chosen: readonly string[] | null = null): string {
  const plan = solution.plan;
  if (!plan) return startingPlan();
  // The team the plan names. An empty draft names nobody, so its team section stays empty too.
  const team = plan.team.length > 0 ? suggestedTeamOf(solution, chosen) : [];
  const kept = new Set(suggestedTeamOf(solution, chosen).map((member) => member.role.key));
  const nameOf = (key: string) => solution.roles.find((role) => role.key === key)?.name ?? key;
  const bullets = (lines: string[]) => lines.map((line) => `- ${line}`);
  const processes = plan.processes
    .filter((process) => kept.has(process.ownerRole))
    .flatMap((process) => [
      `- **${process.measure}**`,
      `  - Delivers: ${process.delivers}`,
      `  - Owner: ${nameOf(process.ownerRole)} (\`${process.ownerRole}\`)`,
      `  - How: ${process.how}`,
      `  - How often: ${process.often}`,
    ]);
  const members = team.flatMap((member) => {
    const count = member.role.count > 1 ? `, ${member.role.count} agents` : "";
    const head = `- **${member.role.name}** (\`${member.role.key}\`${count}). ${member.reason}`.trimEnd();
    return member.charter ? [head, `  - Suggested charter: ${member.charter}`] : [head];
  });
  const [achieve, measures, process, teamHeading, unknown, good, delivered] = PLAN_HEADINGS;
  const section = (heading: string, lines: string[]) => [`## ${heading}`, "", ...lines, ...(lines.length > 0 ? [""] : [])];
  const text = [
    "# Plan",
    "",
    ...section(achieve, plan.achieve),
    ...section(measures, bullets(plan.measures)),
    ...section(process, processes),
    ...section(teamHeading, members),
    ...section(unknown, bullets(plan.unknowns)),
    ...section(good, bullets(plan.good)),
    // The lead writes where the work is delivered, after it reads the organization's connections.
    ...section(delivered, []),
  ].join("\n");
  return fillVariables(text, values);
}

/** `{{function_name}}` in a template, replaced by what the company supplied. A hole nothing fills is left alone. */
export function fillVariables(template: string, values: Record<string, string>): string {
  return template.replaceAll(/\{\{([a-z][a-z0-9_]*)\}\}/g, (whole, name: string) => values[name] ?? whole);
}

/** The goal the person chose, or the entry's first goal for null. Null for a key the entry does not offer. */
export function goalOf(solution: Pick<Solution, "goals">, key: string | null): SolutionGoal | null {
  if (key === null) return solution.goals[0] ?? null;
  return solution.goals.find((goal) => goal.key === key) ?? null;
}

/** The asks of the Start form under a goal: every ask but the ones the goal leaves out. */
export function asksOfGoal(solution: Pick<Solution, "startingWork">, goal: SolutionGoal | null): SolutionAsk[] {
  return solution.startingWork.asks.filter((ask) => !goal?.omits.includes(ask.key));
}

/** What the team uses when the field is empty: the goal's own default, else the ask's. */
export function defaultOfAsk(ask: SolutionAsk, goal: SolutionGoal | null): string {
  return goal?.defaults[ask.key] ?? ask.default;
}

/** The north star a start sets: the goal's, with the person's change over it. An empty statement keeps the goal's. */
export function northStarOfStart(
  solution: Pick<Solution, "northStar">,
  goal: SolutionGoal | null,
  change: SolutionInstantiate["northStar"],
): { fields: SolutionNorthStarDefault; changed: boolean } | null {
  const base = goal?.northStar ?? null;
  if (!solution.northStar || !base) return null;
  if (!change) return { fields: base, changed: false };
  const fields = { statement: change.statement.trim() || base.statement, measureKey: change.measureKey, doneValue: change.doneValue };
  const changed = fields.statement !== base.statement || fields.measureKey !== base.measureKey || fields.doneValue !== base.doneValue;
  return { fields, changed };
}

/**
 * The name of one instance of a role. The first instance keeps the role's name; the next ones are numbered.
 *
 * The server numbers the same way when the name is taken in the organization, so a second team's Writer is
 * "Writer 3" after the first team's "Writer" and "Writer 2".
 */
export function instanceName(_role: Pick<SolutionRole, "count">, name: string, index: number): string {
  return index === 0 ? name : `${name} ${index + 1}`;
}

/**
 * The charter one hire starts with.
 *
 * The role in the solution's words, then what it owns, then the working rules every hire shares. The person
 * reads the same job line in the catalog and in the agent's charter.
 */
export function composeRoleCharter(input: { roleTitle: string; roleCharter: string; job: string }): string {
  return `# ${input.roleTitle}\n\n${input.roleCharter}\n\n## What you own\n${input.job}\n\n${HOW_YOU_WORK}`;
}

/**
 * What a pick comes to, once the person has switched strategies off.
 *
 * The discovery screen reads this and so does anything that wants the same numbers, so the figure on the
 * button is the figure the pick delivers. A strategy with items counts the items that are on; one without
 * counts the roles it names. The lead is counted once, outside the strategies, because somebody owns the
 * function whatever is switched off.
 */
export interface SolutionTally {
  strategiesOn: number;
  strategiesTotal: number;
  agents: number;
  assetsPerMonth: number;
  /**
   * The connections this scope asks for at setup. A slot whose strategy is off is not one of them, and neither is a
   * suggested slot: the lead raises that one later.
   */
  connections: SolutionConnection[];
}

/**
 * Whether a strategy is on, given what the person chose.
 *
 * `chosen` is the whole set that is on, not a list of exclusions: long form ships off, so a diff of what was
 * switched off could never express turning it on. Null means nobody has chosen yet, so each strategy's own
 * default stands. A required strategy is on whatever anybody sends.
 */
export function strategyIsOn(strategy: SolutionStrategy, chosen: readonly string[] | null): boolean {
  if (strategy.required) return true;
  return chosen === null ? strategy.on : chosen.includes(strategy.key);
}

/**
 * The roles a pick keeps.
 *
 * The union, not the sum: two strategies made by the same team hire that team once. Null means the solution
 * declares no strategies, so every role is wanted.
 */
export function rolesWanted(solution: Solution, chosen: readonly string[] | null): Set<string> | null {
  if (solution.strategies.length === 0) return null;
  const wanted = new Set<string>();
  for (const strategy of solution.strategies) {
    if (!strategyIsOn(strategy, chosen)) continue;
    for (const role of strategy.roles) wanted.add(role);
  }
  return wanted;
}

/** The routines a pick leaves enabled. A routine belonging to a strategy that is off ships disabled. */
export function routinesWanted(solution: Solution, chosen: readonly string[] | null): Set<string> | null {
  if (solution.strategies.length === 0) return null;
  const owned = new Set<string>();
  const wanted = new Set<string>();
  for (const strategy of solution.strategies) {
    for (const key of strategy.routines) {
      owned.add(key);
      if (strategyIsOn(strategy, chosen)) wanted.add(key);
    }
  }
  // A routine no strategy claims belongs to the whole function, so it is left alone.
  for (const routine of solution.routines) if (!owned.has(routine.key)) wanted.add(routine.key);
  return wanted;
}

/**
 * Does this choice leave the function with something to do?
 *
 * A person may switch off any line of output, and a function with none of them does nothing at all. So the
 * screen keeps the last switch on and the pick refuses an empty choice, rather than making a team that waits
 * forever for work nobody asked it to make.
 */
export function anyStrategyOn(solution: Solution, chosen: readonly string[] | null): boolean {
  if (solution.strategies.length === 0) return true;
  return solution.strategies.some((strategy) => strategyIsOn(strategy, chosen));
}

export function tallySolution(solution: Solution, chosen: readonly string[] | null = null, withoutItems: readonly string[] = []): SolutionTally {
  const droppedItems = new Set(withoutItems);
  const on = solution.strategies.filter((strategy) => strategyIsOn(strategy, chosen));

  // Task 9.4: the team the draft plan suggests for what is switched on, each role as many times as ROLES says.
  const agents = suggestedTeamSize(solution, chosen);

  let assetsPerMonth = 0;
  for (const strategy of on) {
    if (strategy.items.length > 0) {
      for (const item of strategy.items) if (!droppedItems.has(`${strategy.key}:${item.label}`)) assetsPerMonth += item.producesPerMonth ?? 0;
    } else {
      assetsPerMonth += strategy.producesPerMonth ?? 0;
    }
  }

  const connections = solution.startingWork.connections.filter((slot) => slot.level !== "suggested" && (slot.needs === null || on.some((strategy) => strategy.key === slot.needs)));
  return { strategiesOn: on.length, strategiesTotal: solution.strategies.length, agents, assetsPerMonth, connections };
}
