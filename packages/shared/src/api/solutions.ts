import { z } from "zod";
import { AgentRole, HOW_YOU_WORK } from "../domain/roles";
import { Slug, slugify } from "../domain/slug";
import { ClockTime, CommitmentUpsert, DeliverableField, FunctionTraits, NO_TRAITS, type TraitName } from "./business-functions";
import { CaseAsk } from "./cases";

/**
 * A solution: one business process, declared, before anybody picks it.
 *
 * Thirteen parts. A person picks one entry and a team starts running it. Everything the team needs is in the
 * entry, so the person answers two questions and connects the tools instead of designing a team.
 *
 * A solution is TypeScript and not a row. A person writes solutions by hand, authoring is later work, and
 * instantiation reads the constant. The parts the database has no table for yet are declared here anyway:
 * `reports` and `stopsAt` are read by P3 and P5, and the shape is the spec's.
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
 */
export const SOLUTION_CATEGORIES = ["marketing", "support", "finance", "people", "sales", "research"] as const;
export const SolutionCategory = z.enum(SOLUTION_CATEGORIES);
export type SolutionCategory = z.infer<typeof SolutionCategory>;

export const SolutionIdentity = z
  .object({
    name: z.string().min(1).max(120),
    /** What the solution does, in one sentence. */
    oneLine: z.string().min(1).max(300),
    /** Who it is for. */
    forWho: z.string().min(1).max(300),
    category: SolutionCategory,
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
    fields: z.array(DeliverableField).max(60).default([]),
    /** The act that finishes one, such as `publish`. Null for a type nothing completes. */
    completedBy: z.string().max(60).nullable().default(null),
    /** This type's own size limit, in bytes. Null leaves the deliverable ceiling in place. */
    maxBytes: z.number().int().positive().nullable().default(null),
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
  })
  .meta({ id: "SolutionStep" });
export type SolutionStep = z.infer<typeof SolutionStep>;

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
    /** The time of day it is read. Null for a number counted from our own rows. */
    readAt: ClockTime.nullable().default(null),
    /** What it is measured in. The tile formats on this, so a percent never renders as a count. */
    unit: MeasureUnit.default("count"),
  })
  .refine((report) => report.source !== "browser" || report.origin !== null, {
    message: "A number read in the browser names the page it is read on",
    path: ["origin"],
  })
  .meta({ id: "SolutionReport" });
export type SolutionReport = z.infer<typeof SolutionReport>;

// ---- STOPS AT ----

/** How often an act waits for a person. The solution says where it starts; the person moves it. */
export const STOP_SETTINGS = ["every_one", "a_sample", "never"] as const;
export const StopSetting = z.enum(STOP_SETTINGS);
export type StopSetting = z.infer<typeof StopSetting>;

export const SolutionStop = z
  .object({
    key: Slug,
    /** The act that waits, such as `publish to YouTube`. */
    act: z.string().min(1).max(200),
    startsAt: StopSetting,
    /** Where the setting may move, in order. Empty means it never loosens. */
    canLoosenTo: z.array(StopSetting).max(2).default([]),
  })
  .meta({ id: "SolutionStop" });
export type SolutionStop = z.infer<typeof SolutionStop>;

// ---- ROLES ----

/** How hard the model thinks. The `claude_local` harness takes these names. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export const Effort = z.enum(EFFORT_LEVELS);
export type Effort = z.infer<typeof Effort>;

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
    /** The name template. `{{function_name}} Producer` becomes `Generated Genius AI Producer`. */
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
    /** What the role owns, in one line. */
    job: z.string().min(1).max(500),
    /** The instructions template. A company adds its own overrides on top, and the override wins. */
    charter: z.string().min(1).max(20_000),
    /** The tools this role may not call. */
    toolsDenied: z.array(z.string().min(1).max(60)).max(40).default([]),
  })
  .refine((role) => role.models.length === role.count, { message: "Give one model per instance", path: ["models"] })
  .meta({ id: "SolutionRole" });
export type SolutionRole = z.infer<typeof SolutionRole>;

// ---- SKILLS ----

/** One skill, and which roles get it. Skills are not uniform: two of the six roles never judge a video. */
export const SolutionSkill = z
  .object({ slug: Slug, roles: z.array(Slug).min(1).max(20) })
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
    timezone: z.string().min(1).max(64).default("UTC"),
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

// ---- STARTING WORK ----

/** A question only a person can answer. It becomes a work item owed to a person. */
export const SolutionAsk = z
  .object({
    key: Slug,
    title: z.string().min(1).max(200),
    detail: z.string().max(5000).default(""),
    /** The verb and what it carries. */
    ask: CaseAsk,
    /** True when the function can do nothing until this is answered. */
    blocks: z.boolean().default(false),
  })
  .meta({ id: "SolutionAsk" });
export type SolutionAsk = z.infer<typeof SolutionAsk>;

/** A tool the function needs. It becomes a work item owed to a person: somebody signs in once. */
export const SolutionConnection = z
  .object({
    key: Slug,
    /** The provider, as the connector catalogue names it. */
    provider: z.string().min(1).max(120),
    label: z.string().min(1).max(120),
    required: z.boolean().default(true),
    /** What the function needs it for. */
    purpose: z.string().min(1).max(500),
    /** Where the person signs in. Empty when the solution names no page. */
    signInUrl: z.string().max(500).default(""),
  })
  .meta({ id: "SolutionConnection" });
export type SolutionConnection = z.infer<typeof SolutionConnection>;

/** Work that starts with no answer. It becomes a work item nobody owes a person. May be empty. */
export const SolutionBegin = z
  .object({
    key: Slug,
    title: z.string().min(1).max(200),
    ownerRole: Slug,
    instruction: z.string().min(1).max(5000),
  })
  .meta({ id: "SolutionBegin" });
export type SolutionBegin = z.infer<typeof SolutionBegin>;

export const SolutionStartingWork = z
  .object({
    asks: z.array(SolutionAsk).max(20).default([]),
    connections: z.array(SolutionConnection).max(20).default([]),
    begins: z.array(SolutionBegin).max(20).default([]),
  })
  .meta({ id: "SolutionStartingWork" });
export type SolutionStartingWork = z.infer<typeof SolutionStartingWork>;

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
    /** The thing the function follows from start to finish. There is always one. */
    tracks: SolutionType,
    /** What leaves the company. Zero or more. An SRE solution produces nothing. */
    produces: z.array(SolutionType).max(10).default([]),
    behavesLike: PresetName,
    steps: z.array(SolutionStep).min(1).max(40),
    /** The timing promise and the work in progress cap. Null for a solution that promises nothing. */
    promises: CommitmentUpsert.nullable().default(null),
    reports: z.array(SolutionReport).max(20).default([]),
    stopsAt: z.array(SolutionStop).max(20).default([]),
    roles: z.array(SolutionRole).min(1).max(20),
    skills: z.array(SolutionSkill).max(40).default([]),
    routines: z.array(SolutionRoutine).max(40).default([]),
    documents: z.array(SolutionDocument).max(20).default([]),
    startingWork: SolutionStartingWork,
  })
  .superRefine((solution, ctx) => {
    const at = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", message, path });
    const roleKeys = new Set(solution.roles.map((role) => role.key));
    if (roleKeys.size !== solution.roles.length) at(["roles"], "Name each role once");
    if (solution.roles.filter((role) => role.lead).length !== 1) at(["roles"], "Exactly one role leads");
    const stepKeys = new Set(solution.steps.map((step) => step.key));
    if (stepKeys.size !== solution.steps.length) at(["steps"], "Name each step once");
    solution.steps.forEach((step, index) => {
      if (!roleKeys.has(step.ownerRole)) at(["steps", index, "ownerRole"], `No role called ${step.ownerRole}`);
      for (const next of step.next) if (!stepKeys.has(next)) at(["steps", index, "next"], `No step called ${next}`);
    });
    solution.skills.forEach((skill, index) => {
      for (const role of skill.roles) if (!roleKeys.has(role)) at(["skills", index, "roles"], `No role called ${role}`);
    });
    // A REPORTS line's key is the slug of its name, which is what a routine's `reads` names.
    const reportKeys = new Set(solution.reports.map((report) => slugify(report.name)));
    solution.routines.forEach((routine, index) => {
      if (!roleKeys.has(routine.ownerRole)) at(["routines", index, "ownerRole"], `No role called ${routine.ownerRole}`);
      for (const key of routine.reads) if (!reportKeys.has(key)) at(["routines", index, "reads"], `No number called ${key}`);
    });
    solution.documents.forEach((doc, index) => {
      for (const role of doc.writtenByRoles) if (!roleKeys.has(role)) at(["documents", index, "writtenByRoles"], `No role called ${role}`);
    });
    solution.startingWork.begins.forEach((begin, index) => {
      if (!roleKeys.has(begin.ownerRole)) at(["startingWork", "begins", index, "ownerRole"], `No role called ${begin.ownerRole}`);
    });
  })
  .meta({ id: "Solution" });
export type Solution = z.infer<typeof Solution>;
/** What a catalog entry is written as: every part with a default may be left out. */
export type SolutionInput = z.input<typeof Solution>;

/** The solutions a person can pick, and the one entry in the catalog. */
export const SolutionSummary = z
  .object({ key: Slug, name: z.string(), oneLine: z.string(), category: SolutionCategory, behavesLike: PresetName, roleCount: z.number().int().positive(), routineCount: z.number().int().nonnegative() })
  .meta({ id: "SolutionSummary" });
export type SolutionSummary = z.infer<typeof SolutionSummary>;

export const SolutionSummaryList = z.object({ items: z.array(SolutionSummary) }).meta({ id: "SolutionSummaryList" });
export type SolutionSummaryList = z.infer<typeof SolutionSummaryList>;

/** What picking a solution made. Enough for a screen to go straight to the function it just created. */
export const SolutionInstantiated = z
  .object({
    teamId: z.uuid(),
    businessFunctionId: z.uuid(),
    pipelineId: z.uuid(),
    agentIds: z.array(z.uuid()),
    /** One per SKILLS line, installed and given to every instance of every role that line names. */
    skillIds: z.array(z.uuid()),
    routineIds: z.array(z.uuid()),
    documentIds: z.array(z.uuid()),
    /** Every work item, including the ones that ask nobody. */
    caseIds: z.array(z.uuid()),
    /** One per REPORTS line, and the KPI that reads each one. Neither has a fact yet. */
    measureIds: z.array(z.uuid()),
    kpiIds: z.array(z.uuid()),
    /** One per STOPS AT line: the acts this function waits on a person for. */
    stopIds: z.array(z.uuid()),
  })
  .meta({ id: "SolutionInstantiated" });
export type SolutionInstantiated = z.infer<typeof SolutionInstantiated>;

/** What the person called the function, and the holes they filled. The name is the only one P2 asks for. */
export const SolutionInstantiate = z
  .object({
    /** What this copy of the solution is called. Empty takes the solution's own name. */
    name: z.string().trim().max(120).default(""),
    /** A value per variable the solution declares. A hole nothing fills stays as it was written. */
    variables: z.record(SolutionVariable, z.string().max(500)).default({}),
  })
  .meta({ id: "SolutionInstantiate" });
export type SolutionInstantiate = z.infer<typeof SolutionInstantiate>;
export type SolutionInstantiateInput = z.input<typeof SolutionInstantiate>;

/** `{{function_name}}` in a template, replaced by what the company supplied. A hole nothing fills is left alone. */
export function fillVariables(template: string, values: Record<string, string>): string {
  return template.replaceAll(/\{\{([a-z][a-z0-9_]*)\}\}/g, (whole, name: string) => values[name] ?? whole);
}

/** The name of one instance of a role. A role of one keeps its name; a role of two is numbered. */
export function instanceName(role: Pick<SolutionRole, "count">, name: string, index: number): string {
  return role.count === 1 ? name : `${name} ${index + 1}`;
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
