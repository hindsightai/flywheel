import { z } from "zod";
import { Actor } from "./actors";
import { Id, Slug } from "../domain/slug";

export const SKILL_ORIGINS = ["authored", "catalog", "source"] as const;
export const SkillOrigin = z.enum(SKILL_ORIGINS);
export type SkillOrigin = z.infer<typeof SkillOrigin>;

export const SKILL_TEST_STATUSES = ["queued", "running", "passed", "failed", "cancelled"] as const;
export const SkillTestStatus = z.enum(SKILL_TEST_STATUSES);
export type SkillTestStatus = z.infer<typeof SkillTestStatus>;

/** One file of a skill. `SKILL.md` is always one of them, and its body is what reaches the prompt. */
export const SkillFile = z.object({ path: z.string().min(1).max(200), body: z.string().max(200_000) }).meta({ id: "SkillFile" });
export type SkillFile = z.infer<typeof SkillFile>;

export const SkillVersionSummary = z
  .object({ versionNumber: z.number().int().positive(), declaredVersion: z.string().nullable(), acceptedCatalog: z.object({ version: z.string().nullable(), digest: z.string() }).optional(), summary: z.string().nullable(), author: Actor.nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "SkillVersionSummary" });
export type SkillVersionSummary = z.infer<typeof SkillVersionSummary>;

/**
 * A skill as the card shows it.
 *
 * `agentCount` is the "Enabled for 25 agents" line, and it is the number that matters: a skill nobody has
 * is a document, and the card has to say which.
 */
export const Skill = z
  .object({
    id: Id,
    /** The team that owns the skill. Null is an organization skill. */
    teamId: Id.nullable(),
    slug: Slug,
    name: z.string(),
    description: z.string(),
    origin: SkillOrigin,
    originRef: z.string().nullable(),
    sourceId: Id.nullable(),
    tags: z.array(z.string()),
    license: z.string().nullable(),
    enabled: z.boolean(),
    currentVersion: z.number().int().positive(),
    declaredVersion: z.string().nullable(),
    agentCount: z.number().int().nonnegative(),
    /** The agents that have the skill. */
    agentIds: z.array(Id),
    /** The current version: who wrote it, when, and the reason they gave. */
    lastChange: z.object({ author: Actor.nullable(), summary: z.string().nullable(), at: z.iso.datetime() }).nullable(),
    starCount: z.number().int().nonnegative(),
    /** Whether the reader has starred it. */
    starred: z.boolean(),
    /** The catalog has a newer version than the one installed. Only for `catalog` and `source` skills. */
    updateAvailable: z.boolean(),
    /**
     * A person or an agent wrote a version after the last install or update. Only for `catalog` and `source`
     * skills. "Update all unedited" leaves an edited skill alone.
     */
    edited: z.boolean(),
    /** True for the organization's copy of a built-in skill. Every agent reads it, and nobody deletes it or turns it off. */
    builtIn: z.boolean(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Skill" });
export type Skill = z.infer<typeof Skill>;

export const SkillList = z.object({ items: z.array(Skill) }).meta({ id: "SkillList" });
export type SkillList = z.infer<typeof SkillList>;

/**
 * What "update all unedited" did: the skills it updated, the skills with an update that it left alone because
 * somebody changed them, and the skills whose update failed, each with the reason.
 */
export const SkillUpdateUnedited = z
  .object({ updated: z.array(Skill), skipped: z.array(Skill), failed: z.array(z.object({ skill: Skill, reason: z.string() })) })
  .meta({ id: "SkillUpdateUnedited" });
export type SkillUpdateUnedited = z.infer<typeof SkillUpdateUnedited>;

/** The skill with its current files, which is what the studio edits. */
const CatalogSnapshot = z.object({ version: z.string().nullable(), digest: z.string(), files: z.array(SkillFile) });
export const SkillCatalogReview = z.object({ taskId: Id, base: CatalogSnapshot.nullable(), incoming: CatalogSnapshot });
export const CatalogReviewFile = z.object({ source: z.enum(["base", "incoming"]), digest: z.string(), file: SkillFile, paths: z.array(z.string()) });
export const SkillDetail = Skill.extend({ files: z.array(SkillFile), agentIds: z.array(Id), versions: z.array(SkillVersionSummary), catalogReview: SkillCatalogReview.optional() }).meta({ id: "SkillDetail" });
export type SkillDetail = z.infer<typeof SkillDetail>;

/**
 * Writing a skill: its files, one of which must be `SKILL.md`.
 *
 * The name and description come from the frontmatter, not from fields beside it: a skill with two sources of
 * truth for its name is a skill whose card and whose prompt can disagree.
 */
export const SkillWrite = z.object({ files: z.array(SkillFile).min(1).max(100), summary: z.string().max(500).optional(), resolveCatalogReview: z.object({ taskId: Id, currentVersion: z.number().int().positive() }).optional() }).meta({ id: "SkillWrite" });
export type SkillWrite = z.infer<typeof SkillWrite>;

export const SkillPatch = z.object({ enabled: z.boolean().optional() }).meta({ id: "SkillPatch" });
export type SkillPatch = z.infer<typeof SkillPatch>;

export const SkillRename = z.object({ slug: Slug }).meta({ id: "SkillRename" });
export type SkillRename = z.infer<typeof SkillRename>;

export const SkillAgentsPut = z.object({ agentIds: z.array(Id).max(500) }).meta({ id: "SkillAgentsPut" });

/**
 * The skills of one agent, from the agent's side. `items` are the skills given to it. `required` are the skills it
 * reads too, because a skill it was given needs them: every run reads them, so the page names them.
 */
export const AgentSkillList = z
  .object({
    items: z.array(Skill),
    required: z.array(z.object({ skill: Skill, requiredBy: z.array(Slug) })),
    /** The skills that every agent reads and that this agent does not hold: the built-in skills, and the organization skills that always print. */
    everyAgent: z.array(Skill),
  })
  .meta({ id: "AgentSkillList" });
export type AgentSkillList = z.infer<typeof AgentSkillList>;
export type SkillAgentsPut = z.infer<typeof SkillAgentsPut>;

export const SkillComment = z.object({ id: Id, body: z.string(), author: Actor.nullable(), createdAt: z.iso.datetime() }).meta({ id: "SkillComment" });
export type SkillComment = z.infer<typeof SkillComment>;
export const SkillCommentList = z.object({ items: z.array(SkillComment) }).meta({ id: "SkillCommentList" });
export const SkillCommentCreate = z.object({ body: z.string().min(1).max(10_000) }).meta({ id: "SkillCommentCreate" });
export type SkillCommentCreate = z.infer<typeof SkillCommentCreate>;

/** A skill the product ships, or one a source offers, as the Discover tab shows it. */
export const CatalogEntry = z
  .object({
    slug: Slug,
    name: z.string(),
    description: z.string(),
    declaredVersion: z.string().nullable(),
    tags: z.array(z.string()),
    requires: z.array(z.string()),
    /** Installed already, and whether what is installed is behind. */
    installed: z.boolean(),
    updateAvailable: z.boolean(),
    /** Which source offers it; null for the shipped catalog. */
    sourceId: Id.nullable(),
    sourceName: z.string().nullable(),
  })
  .meta({ id: "CatalogEntry" });
export type CatalogEntry = z.infer<typeof CatalogEntry>;
export const CatalogList = z.object({ items: z.array(CatalogEntry) }).meta({ id: "CatalogList" });
export type CatalogList = z.infer<typeof CatalogList>;

/** The files of a catalog entry, to read before installing. */
export const CatalogPreview = z.object({ entry: CatalogEntry, files: z.array(SkillFile) }).meta({ id: "CatalogPreview" });
export type CatalogPreview = z.infer<typeof CatalogPreview>;

export const CatalogInstall = z.object({ slug: Slug, sourceId: Id.nullable().default(null), agentIds: z.array(Id).max(500).default([]) }).meta({ id: "CatalogInstall" });
export type CatalogInstall = z.infer<typeof CatalogInstall>;

/**
 * A git repository skills are pulled from.
 *
 * The credential is named by vault key and never returned: the row says which key `git` reads, and the key
 * lives in the company's vault like every other secret.
 */
export const SkillSource = z
  .object({
    id: Id,
    name: z.string(),
    remoteUrl: z.string(),
    branch: z.string(),
    subpath: z.string(),
    credentialKey: z.string().nullable(),
    lastRefreshedAt: z.iso.datetime().nullable(),
    lastCommit: z.string().nullable(),
    lastError: z.string().nullable(),
    /** How many skills the last refresh found. */
    skillCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "SkillSource" });
export type SkillSource = z.infer<typeof SkillSource>;
export const SkillSourceList = z.object({ items: z.array(SkillSource) }).meta({ id: "SkillSourceList" });

/** `https://` or `ssh://`/`git@` only: a `file:` or `ext::` remote is a way to read this machine. */
export const SkillSourceCreate = z
  .object({
    name: z.string().min(1).max(120),
    remoteUrl: z.string().min(1).max(500),
    branch: z.string().min(1).max(100).default("main"),
    subpath: z.string().max(200).default(""),
    credentialKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable().default(null),
  })
  .meta({ id: "SkillSourceCreate" });
export type SkillSourceCreate = z.infer<typeof SkillSourceCreate>;

export const SkillSourcePatch = z
  .object({ name: z.string().min(1).max(120).optional(), branch: z.string().min(1).max(100).optional(), subpath: z.string().max(200).optional(), credentialKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable().optional() })
  .meta({ id: "SkillSourcePatch" });
export type SkillSourcePatch = z.infer<typeof SkillSourcePatch>;

export const SkillSourceBranches = z.object({ items: z.array(z.string()) }).meta({ id: "SkillSourceBranches" });

export const SkillTestInput = z
  .object({ id: Id, name: z.string(), prompt: z.string(), expects: z.array(z.string()), createdAt: z.iso.datetime() })
  .meta({ id: "SkillTestInput" });
export type SkillTestInput = z.infer<typeof SkillTestInput>;
export const SkillTestInputList = z.object({ items: z.array(SkillTestInput) }).meta({ id: "SkillTestInputList" });
export const SkillTestInputWrite = z
  .object({ name: z.string().min(1).max(120), prompt: z.string().min(1).max(20_000), expects: z.array(z.string().min(1).max(500)).max(20).default([]) })
  .meta({ id: "SkillTestInputWrite" });
export type SkillTestInputWrite = z.infer<typeof SkillTestInputWrite>;

export const SkillTestRun = z
  .object({
    id: Id,
    skillId: Id,
    versionNumber: z.number().int().positive().nullable(),
    inputId: Id.nullable(),
    inputName: z.string().nullable(),
    agentId: Id.nullable(),
    status: SkillTestStatus,
    runId: Id.nullable(),
    output: z.string().nullable(),
    checks: z.array(z.object({ expected: z.string(), found: z.boolean() })),
    error: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "SkillTestRun" });
export type SkillTestRun = z.infer<typeof SkillTestRun>;
export const SkillTestRunList = z.object({ items: z.array(SkillTestRun) }).meta({ id: "SkillTestRunList" });
export const SkillTestRunCreate = z.object({ inputId: Id, agentId: Id }).meta({ id: "SkillTestRunCreate" });
export type SkillTestRunCreate = z.infer<typeof SkillTestRunCreate>;

/**
 * Which skills an agent may be given.
 *
 * Empty allows everything, which is the default. The policy exists for the company that wants "only what
 * we wrote ourselves"; it must not be a step for the one that does not.
 */
export const SkillPolicy = z.object({ allowedOrigins: z.array(SkillOrigin), allowedSlugs: z.array(Slug).nullable(), updatedAt: z.iso.datetime().nullable() }).meta({ id: "SkillPolicy" });
export type SkillPolicy = z.infer<typeof SkillPolicy>;
export const SkillPolicyPut = z.object({ allowedOrigins: z.array(SkillOrigin).min(1).default([...SKILL_ORIGINS]), allowedSlugs: z.array(Slug).max(500).nullable().default(null) }).meta({ id: "SkillPolicyPut" });
export type SkillPolicyPut = z.infer<typeof SkillPolicyPut>;
export const SkillPolicyEvaluation = z.object({ allowed: z.boolean(), reason: z.string().nullable() }).meta({ id: "SkillPolicyEvaluation" });
export type SkillPolicyEvaluation = z.infer<typeof SkillPolicyEvaluation>;

/** Who has a skill: the number on the card, and the ids behind it. */
export const SkillAudit = z
  .object({ items: z.array(z.object({ skillId: Id, slug: Slug, agentIds: z.array(Id) })) })
  .meta({ id: "SkillAudit" });
export type SkillAudit = z.infer<typeof SkillAudit>;
