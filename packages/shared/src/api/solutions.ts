import { DashboardPreset } from "./function-dashboard";
import { StageReview } from "./stages";
import { MetricSourceDeclaration, MeasureMeaning, MetricCalculation, MetricTimezone } from "./metric-definitions";
import { z } from "zod";
import { AgentRole } from "../domain/roles";
import { Slug, slugify } from "../domain/slug";
import { EvidenceDefinition } from "./work-evidence";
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
    /** Omitted for revision 1. Bump when changing a shipped overview and append its text to stage-overviews.lock.json. */
    overviewRevision: z.number().int().positive().optional(),
    review: StageReview.optional(),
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
 * A line with `countsAssets` carries the number the team makes in a month.
 */
export const SolutionOutput = z
  .object({
    label: z.string().min(1).max(120),
    detail: z.string().max(240).default(""),
    /** This line's number is the monthly production of the team. */
    countsAssets: z.boolean().default(false),
  })
  .meta({ id: "SolutionOutput" });
export type SolutionOutput = z.infer<typeof SolutionOutput>;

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

/**
 * What a number is measured in. The tile formats on this, so a percent never renders as a count. A `yes_no` number is
 * a fact that is true or not: a reading of it is 1 for yes or 0 for no.
 */
export const MEASURE_UNITS = ["count", "percent", "money_cents", "seconds", "yes_no"] as const;
export const MeasureUnit = z.enum(MEASURE_UNITS);
export type MeasureUnit = z.infer<typeof MeasureUnit>;

/** Which way a number gets better: as it goes up, or as it goes down. */
export const MEASURE_BETTER = ["higher", "lower"] as const;
export const MeasureBetter = z.enum(MEASURE_BETTER);
export type MeasureBetter = z.infer<typeof MeasureBetter>;

const ReportCalculation = z.object(MetricCalculation.shape).omit({ timezone: true, unit: true });

export const SolutionReport = z
  .object({
    name: z.string().min(1).max(120),
    key: Slug.optional(),
    meaning: MeasureMeaning.optional(),
    sourceBinding: MetricSourceDeclaration.optional(),
    timezone: MetricTimezone.optional(),
    calculation: ReportCalculation.optional(),
    windowDays: z.number().int().positive().max(3650).optional(),
    comparisons: z.array(z.object({ key: Slug, name: z.string().min(1).max(120), calculation: ReportCalculation })).max(8).optional(),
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
export function measureKeyOf(report: Pick<SolutionReport, "name" | "key">, index: number): string {
  if (report.key) return report.key;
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
    /** Why the team needs the role, in a sentence or two. The first task of the lead lists it with the role. Empty for the lead. */
    why: z.string().trim().max(400).default(""),
    /**
     * The role's job description, as a template. The install hires only the lead, with this text. A hire by role
     * key starts with this text unless the lead gives another. `ROLE_CHARTER_MAX_CHARS` caps every role but the lead.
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
     * Plan 2026-11-24, Part B: the slugs of the skills the routine gives to the run of its task.
     * Each is a skill the solution ships or an organization skill. The install installs the solution's skills first.
     */
    skills: z.array(z.string()).max(20).default([]),
    /** False for a routine that ships paused. */
    enabled: z.boolean().default(true),
  })
  .meta({ id: "SolutionRoutine" });
export type SolutionRoutine = z.infer<typeof SolutionRoutine>;

/**
 * A routine the entry suggests and the install does not create. How often the team makes or reviews its work is a
 * choice of the strategy, so the lead creates the routines the plan calls for, with `create_routine`, at the times the
 * plan gives. The first task of the lead lists each suggestion.
 */
export const SolutionSuggestedRoutine = z
  .object({
    key: Slug,
    name: z.string().min(1).max(120),
    /** The role that usually does the work. */
    ownerRole: Slug,
    /** What the routine is for, in one or two sentences. It gives no schedule. */
    purpose: z.string().trim().min(1).max(600),
  })
  .meta({ id: "SolutionSuggestedRoutine" });
export type SolutionSuggestedRoutine = z.infer<typeof SolutionSuggestedRoutine>;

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
    /** What belongs in it. Each prompt shows it beside the title. */
    purpose: z.string().min(1).max(300).optional(),
    /** The most characters its body may hold. A write past it is refused. */
    maxChars: z.number().int().min(1000).max(50_000).optional(),
  })
  .refine((doc) => doc.maxChars === undefined || doc.template.length <= doc.maxChars, { message: "The template is longer than maxChars.", path: ["template"] })
  .meta({ id: "SolutionDocument" });
export type SolutionDocument = z.infer<typeof SolutionDocument>;

// ---- PLAN ----

/** The key and the title of the business function's document that holds its plan. */
export const PLAN_DOCUMENT = { key: "plan", title: "Plan" } as const;

/** The key and the title of the business function's document that holds each answer of the person. */
export const ANSWERS_DOCUMENT = { key: "answers", title: "What the boss told the team" } as const;

/** The longest plan the lead may write. The prompt shows at most this much of one. */
export const PLAN_MAX_CHARS = 20_000;

/** The longest job description of a role that is not the lead. The lead rewrites it for the job. */
export const ROLE_CHARTER_MAX_CHARS = 700;

// ---- STARTING WORK ----

/**
 * What a setup task asks the person for: a job only a person can do, such as signing in to an account. The install
 * makes a request on a task from it. It is a plain yes or no.
 */
export const SetupAsk = z.object({ instruction: z.string().min(1).max(5000), confirmLabel: z.string().min(1).max(60) }).meta({ id: "SetupAsk" });
export type SetupAsk = z.infer<typeof SetupAsk>;

/**
 * The kind of field a start question is on the Start form.
 *
 * `link`: one short field for an address or a handle. `links`: one field that takes several. `choice`: the boss
 * picks one of the options with one click. `text`: one short line, for a thing that does not exist yet.
 */
export const SetupField = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("link") }),
    z.object({ kind: z.literal("links") }),
    z.object({
      kind: z.literal("choice"),
      options: z
        .array(z.object({ key: Slug, label: z.string().min(1).max(200) }))
        .min(2)
        .max(20),
    }),
    z.object({ kind: z.literal("text") }),
  ])
  .meta({ id: "SetupField" });
export type SetupField = z.infer<typeof SetupField>;

/**
 * A question on the Start form. The boss may skip it, and it never becomes a task. The answer goes into "What the
 * boss told the team".
 *
 * A question is on the form only when the lead cannot find the answer by research and the answer changes what the
 * lead does first. The boss gives a link to something that exists, or picks with one click.
 */
export const SolutionAsk = z
  .object({
    key: Slug,
    /** The question, as the label of the field. */
    title: z.string().min(1).max(200),
    /** The help under the field. */
    detail: z.string().max(500).default(""),
    field: SetupField,
    /** What the lead does with the answer. The lead reads it next to the answer, in the document and in its first task. */
    leadDoes: z.string().min(1).max(500),
    /**
     * The earlier question that decides whether the form shows this one. The form shows it while that question
     * holds `answer`: the key of an option, or null for left empty. Null shows the question always.
     */
    shownWhen: z.object({ ask: Slug, answer: Slug.nullable() }).nullable().default(null),
  })
  .meta({ id: "SolutionAsk" });
export type SolutionAsk = z.infer<typeof SolutionAsk>;

/** True when the Start form shows the question, given the answers so far. */
export function askIsShown(ask: SolutionAsk, answers: Readonly<Record<string, string>>): boolean {
  if (ask.shownWhen === null) return true;
  const given = (answers[ask.shownWhen.ask] ?? "").trim();
  return ask.shownWhen.answer === null ? given === "" : given === ask.shownWhen.answer;
}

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
     * `required`: part of the work cannot be done without it. Asked for at setup, never blocking. The team does the
     * work that needs no account first, and the lead asks for it when a task needs it.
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
  })
  .superRefine((slot, ctx) => {
    if (slot.level !== "required" && slot.fallback.trim().length === 0) ctx.addIssue({ code: "custom", path: ["fallback"], message: `Slot ${slot.key} is ${slot.level}, so it needs a fallback` });
  })
  .meta({ id: "SolutionConnection" });
export type SolutionConnection = z.infer<typeof SolutionConnection>;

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
    /** True when the Start form asks what the team should do, in the boss's own words. The form does not start without the answer. */
    asksWhatToDo: z.boolean().default(false),
    /** The questions on the Start form. None becomes a task. */
    asks: z.array(SolutionAsk).max(5).default([]),
    /** The jobs only a person can do. Each one becomes a setup task. */
    jobs: z.array(SolutionJob).max(10).default([]),
    connections: z.array(SolutionConnection).max(20).default([]),
  })
  .meta({ id: "SolutionStartingWork" });
export type SolutionStartingWork = z.infer<typeof SolutionStartingWork>;

/**
 * The measures this entry suggests for the north star. Each key names a REPORTS line, so the install declares it. The
 * definition says what counts. The lead reads them on its first task and proposes the north star itself.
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

/** The kinds of step on the getting-started path. An entry has at most one of each kind but `step`, in this order. */
export const GETTING_STARTED_KINDS = ["step", "discovery", "plan", "pilot"] as const;

/**
 * One step from install to the team's first approved work. The server opens the step's task for the lead when every
 * step in `after` is done. The step is done when the lead has what `enough` says.
 */
export const SolutionGettingStartedStep = z
  .object({
    key: Slug,
    /** What the step gets done, in a sentence. */
    goal: z.string().min(1).max(300),
    /** What the lead must have before the step is done. */
    enough: z.string().min(1).max(500),
    /** A skill the entry lists for the lead's role. The lead's task for the step carries it. */
    skill: Slug.optional(),
    /** When the boss must see the result before the step is done: what the boss sees, and what the boss is asked. */
    checkpoint: z
      .object({
        shows: z.array(z.enum(["text", "audio", "image", "video", "document"])).min(1),
        asks: z.string().min(1).max(300),
      })
      .optional(),
    /** The keys of the earlier steps that must be done first. */
    after: z.array(Slug).max(10).default([]),
    kind: z.enum(GETTING_STARTED_KINDS).default("step"),
  })
  .meta({ id: "SolutionGettingStartedStep" });
export type SolutionGettingStartedStep = z.infer<typeof SolutionGettingStartedStep>;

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
    dashboard: DashboardPreset.optional(),
    /** Suggested capture settings. Installation alone never enables export to a memory bank. */
    finalEvidence: z.array(z.object({
      typeKey: Slug, stageKey: Slug, key: Slug, definition: EvidenceDefinition,
    })).optional(),
    similarWork: z.object({
      typeKey: Slug,
      mode: z.enum(["all", "exceptions"]),
      captureStopped: z.boolean(),
      commitmentDecisionKey: Slug.optional(),
      terminals: z.array(z.object({ stageKey: Slug, outcome: Slug, evidence: z.enum(["accepted_observation", "public_youtube", "approved_summary", "bank_confirmation"]) })),
    }).optional(),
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
    /** The stages of the work. Empty for an entry that starts with no deliverable type. */
    steps: z.array(SolutionStep).max(40).default([]),
    /**
     * The timing promise and the work in progress cap. Null for a solution that promises nothing.
     *
     * The entry names no timezone. The install fills it: the timezone of the person who installs, and UTC when
     * that person has none. A clock slot promise is checked after that, so it always has a zone.
     */
    promises: CommitmentUpsert.nullable().default(null),
    /** What it hands over in a month. The discovery screen lists these. */
    outputs: z.array(SolutionOutput).max(10).default([]),
    /** When the first thing lands, in the words a person reads: `within 24 hours`. Empty promises nothing. */
    firstOutputWithin: z.string().max(80).default(""),
    reports: z.array(SolutionReport).max(20).default([]),
    rules: z.array(SolutionRule).max(20).default([]),
    roles: z.array(SolutionRole).min(1).max(20),
    skills: z.array(SolutionSkill).max(40).default([]),
    /** The routines the install creates. Each one keeps the machinery running: it reads results or learns from them. */
    routines: z.array(SolutionRoutine).max(40).default([]),
    /** The routines the entry suggests. The lead creates the ones the strategy calls for. */
    suggestedRoutines: z.array(SolutionSuggestedRoutine).max(20).default([]),
    documents: z.array(SolutionDocument).max(20).default([]),
    /**
     * The skill that holds what is normal in this kind of work: general advice, the usual numbers and how to find the
     * values that fit this boss. One of `skills`, given to the lead. The first task of the lead lists it first. Null
     * for an entry that has none.
     */
    knowledge: Slug.nullable().default(null),
    startingWork: SolutionStartingWork,
    /** The measures the entry suggests for the north star. Null: it suggests none. No install sets a north star. */
    northStar: SolutionNorthStar.nullable().default(null),
    /** Where the team puts its work for people to read. The plan names each one by its key. */
    deliveries: z.array(SolutionDelivery).max(10).default([]),
    /**
     * PRD 4.12 and 8: the settings where this kind of work differs from the defaults. The install writes them as the
     * function's stored settings. The person can change each one. Null keeps every default.
     */
    pacing: PacingChange.nullable().default(null),
    /** The steps that get a new team from install to its first approved work. Empty: the entry declares none. */
    gettingStarted: z.array(SolutionGettingStartedStep).max(12).default([]),
  })
  .superRefine((solution, ctx) => {
    const at = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", message, path });
    for (const rule of solution.finalEvidence ?? []) {
      if (![solution.tracks, ...solution.produces].some(type => type?.key === rule.typeKey)) at(["finalEvidence", "typeKey"], "Choose a declared work type");
      if (!solution.steps.some(step => step.key === rule.stageKey && step.next.length === 0)) at(["finalEvidence", "stageKey"], "Choose a final stage");
    }
    if (solution.similarWork) {
      const preset = solution.similarWork;
      if (![solution.tracks, ...solution.produces].some(type => type?.key === preset.typeKey)) at(["similarWork", "typeKey"], "Choose a declared work type");
      for (const mapping of preset.terminals) {
        if (!solution.steps.some(step => step.key === mapping.stageKey && step.next.length === 0)) at(["similarWork", "terminals"], "Choose a terminal step");
      }
    }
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
    // The install declares a measure for each REPORTS line. A north star measure is one of them.
    const measureKeys = new Set(solution.reports.map((report, index) => measureKeyOf(report, index)));
    solution.northStar?.measures.forEach((measure, index) => {
      if (!measureKeys.has(measure.key)) at(["northStar", "measures", index, "key"], `No number called ${measure.key}`);
    });
    // The start questions: each has its own key. A question shown by another names an earlier one, and an option of it.
    if (new Set(solution.startingWork.asks.map((ask) => ask.key)).size !== solution.startingWork.asks.length) at(["startingWork", "asks"], "Name each ask once");
    solution.startingWork.asks.forEach((ask, index) => {
      if (ask.shownWhen === null) return;
      const { ask: key, answer } = ask.shownWhen;
      const earlier = solution.startingWork.asks.slice(0, index).find((candidate) => candidate.key === key);
      if (!earlier) at(["startingWork", "asks", index, "shownWhen", "ask"], `No earlier ask called ${key}`);
      else if (answer !== null && !(earlier.field.kind === "choice" && earlier.field.options.some((option) => option.key === answer))) at(["startingWork", "asks", index, "shownWhen", "answer"], `Ask ${key} has no option called ${answer}`);
    });
    solution.routines.forEach((routine, index) => {
      if (!roleKeys.has(routine.ownerRole)) at(["routines", index, "ownerRole"], `No role called ${routine.ownerRole}`);
    });
    if (solution.knowledge !== null) {
      const lead = solution.roles.find((role) => role.lead);
      const held = solution.skills.find((skill) => skill.slug === solution.knowledge);
      if (!held || !lead || !held.roles.includes(lead.key)) at(["knowledge"], `The lead holds no skill called ${solution.knowledge}`);
    }
    const routineKeys = new Set(solution.routines.map((routine) => routine.key));
    solution.suggestedRoutines.forEach((routine, index) => {
      if (!roleKeys.has(routine.ownerRole)) at(["suggestedRoutines", index, "ownerRole"], `No role called ${routine.ownerRole}`);
      if (routineKeys.has(routine.key)) at(["suggestedRoutines", index, "key"], `The install already creates a routine called ${routine.key}`);
      routineKeys.add(routine.key);
    });
    solution.documents.forEach((doc, index) => {
      if (doc.key === PLAN_DOCUMENT.key) at(["documents", index, "key"], "The plan is its own part, not a document");
      for (const role of doc.writtenByRoles) if (!roleKeys.has(role)) at(["documents", index, "writtenByRoles"], `No role called ${role}`);
    });
    // Every role has a job description. The install hires the lead with its own, and a hire by role key starts with the role's.
    solution.roles.forEach((role, index) => {
      if (role.charter.trim() === "") at(["roles", index, "charter"], `The ${role.key} needs a charter`);
      if (!role.lead && role.charter.length > ROLE_CHARTER_MAX_CHARS) at(["roles", index, "charter"], `Keep the charter of the ${role.key} under ${ROLE_CHARTER_MAX_CHARS} characters`);
    });
    // The getting-started path. The install gives the lead only the skills the entry lists for the lead's role, so a
    // step's skill is one of those. A step comes after earlier steps only, and discovery, plan and pilot come once each, in that order.
    const leadKey = solution.roles.find((role) => role.lead)?.key;
    const earlierKeys = new Set<string>();
    let lastKindRank = -1;
    const seenKinds = new Set<string>();
    solution.gettingStarted.forEach((step, index) => {
      if (earlierKeys.has(step.key)) at(["gettingStarted", index, "key"], `Name each getting-started step once: ${step.key}`);
      if (new Set(step.after).size !== step.after.length) at(["gettingStarted", index, "after"], "Name each earlier step once");
      for (const key of step.after) if (!earlierKeys.has(key)) at(["gettingStarted", index, "after"], `No earlier step called ${key}`);
      if (step.checkpoint && new Set(step.checkpoint.shows).size !== step.checkpoint.shows.length) at(["gettingStarted", index, "checkpoint", "shows"], "Name each kind of media once");
      if (step.skill !== undefined) {
        const held = solution.skills.find((skill) => skill.slug === step.skill);
        if (!held || leadKey === undefined || !held.roles.includes(leadKey)) at(["gettingStarted", index, "skill"], `The lead holds no skill called ${step.skill}`);
      }
      if (step.kind !== "step") {
        const rank = GETTING_STARTED_KINDS.indexOf(step.kind);
        if (seenKinds.has(step.kind)) at(["gettingStarted", index, "kind"], `A path has one ${step.kind} step at most`);
        else if (rank < lastKindRank) at(["gettingStarted", index, "kind"], "The discovery step comes before the plan step, and the plan step before the pilot step");
        seenKinds.add(step.kind);
        lastKindRank = Math.max(lastKindRank, rank);
      }
      earlierKeys.add(step.key);
    });
    // The plan is one of the steps. A path without it would never give the lead the plan task.
    if (solution.gettingStarted.length > 0 && !solution.gettingStarted.some((step) => step.kind === "plan")) at(["gettingStarted"], "A getting-started path has a plan step");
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
    introductionTaskId: z.uuid().nullable().optional(),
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
    deliveryKey:z.uuid().optional(),
    /** What this copy of the solution is called. Empty takes the entry's function name. */
    name: z.string().trim().max(120).default(""),
    /** A value per variable the solution declares. A hole nothing fills stays as it was written. */
    variables: z.record(SolutionVariable, z.string().max(500)).default({}),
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
    /** What the boss wants from the team, in the boss's own words. An entry with `startingWork.asksWhatToDo` does not install without it. */
    want: z.string().trim().max(2000).default(""),
    additionalInstructions: z.string().trim().max(2000).optional(),
    /** The start questions the boss answered, by ask key: the link, the links, the key of the option, or the line. A question the boss skipped is left out. */
    answers: z.record(Slug, z.string().trim().min(1).max(1000)).default({}),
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

/**
 * The roles of the team an entry describes, the lead first, then in the order of ROLES. That is the order the lead
 * hires in. The catalog's team size and its role chips read this.
 */
export function teamRolesOf(solution: Solution): SolutionRole[] {
  return [...solution.roles].sort((left, right) => Number(right.lead) - Number(left.lead));
}

/** The number of agents the team would be: each role as many times as it counts. */
export function teamSizeOf(solution: Solution): number {
  return teamRolesOf(solution).reduce((total, role) => total + role.count, 0);
}

/** Every agent of the team, in order, with the model each instance runs. The lead comes first. */
export function hiresOf(solution: Solution, values: Record<string, string>): Hire[] {
  const hires: Hire[] = [];
  for (const role of teamRolesOf(solution)) {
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

/** `{{function_name}}` in a template, replaced by what the company supplied. A hole nothing fills is left alone. */
export function fillVariables(template: string, values: Record<string, string>): string {
  return template.replaceAll(/\{\{([a-z][a-z0-9_]*)\}\}/g, (whole, name: string) => values[name] ?? whole);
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
 * The role in the solution's words, then what it owns. The person reads the same job line in the catalog and in
 * the agent's charter.
 */
export function composeRoleCharter(input: { roleTitle: string; roleCharter: string; job: string }): string {
  return `# ${input.roleTitle}\n\n${input.roleCharter}\n\n## What you own\n${input.job}`;
}
