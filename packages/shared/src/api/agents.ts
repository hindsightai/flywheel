import { z } from "zod";
import { AgentRole } from "../domain/roles";
import { Id, Slug } from "../domain/slug";
import { ReasonLinkFields } from "./reason-link";
import { TaskInteraction } from "./interactions";
import { AgentApiKeyIssued, AgentHarnessPatch, AgentRuntimeState, HeartbeatPolicy, HeartbeatPolicyPatch } from "./runtime";

/**
 * `draft` stays a Postgres enum value for compatibility; P0's migration cleared every row that had it and nothing
 * writes it, so the API never returns it. `pending_approval` is a hire an agent made, waiting in the operator's inbox:
 * it takes no wakes and appears in no org chart until the operator approves it.
 */
export const AgentStatus = z.enum(["active", "paused", "retired", "pending_approval"]);
export type AgentStatus = z.infer<typeof AgentStatus>;

/**
 * The only status a hire or patch may set; `paused` goes through POST .../pause (so the cancel-and-refuse side effects
 * run), `retired` through POST .../retire, and `pending_approval` is never settable by hand — the server sets it when
 * the hiring actor is an agent, and POST .../approve or .../decline is the only way out of it.
 */
export const SettableAgentStatus = z.enum(["active"]);

/** How the agent runs: an adapter kind from the registry and its config. */
export const AgentHarness = z
  .object({ kind: z.string(), config: z.record(z.string(), z.unknown()) })
  .meta({ id: "AgentHarness" });
export type AgentHarness = z.infer<typeof AgentHarness>;

const AgentName = z.string().trim().min(1).max(120);
const AgentTitle = z.string().trim().min(1).max(120);
/** The longest charter. An agent that writes its own charter gets 400 above it. */
export const CHARTER_MAX_CHARS = 20_000;
const Charter = z.string().max(CHARTER_MAX_CHARS);

/** The key and the title of the agent document that holds the charter and its history. */
export const CHARTER_DOCUMENT = { key: "charter", title: "Charter" } as const;

export const Agent = z
  .object({
    id: Id,
    companyId: Id,
    slug: Slug,
    name: AgentName,
    role: AgentRole,
    title: AgentTitle,
    charter: Charter,
    status: AgentStatus,
    /** Why it is paused: the operator's hand, or a budget that ran out. Null whenever the status is not `paused`. */
    pauseReason: z.enum(["manual", "budget", "supervisor"]).nullable(),
    reportsToAgentId: Id.nullable(),
    /** The agent that hired this one, when an agent did; null for every hire the operator made. */
    hiredByAgentId: Id.nullable(),
    /**
     * P10c R20, R24: a temp — hired for one project, and retired when that project is completed or cancelled. Null
     * for everyone permanent, which is every agent hired before this phase.
     */
    hiredForProjectId: Id.nullable(),
    harness: AgentHarness.nullable(),
    /**
     * Derived from the harness, never stored: what this agent can actually do.
     *
     * `claude_local` and `codex_local` are names, and neither says that one of them has no shell. The Chief gave
     * a download-and-checksum task to an agent on Claude with `codeAccess` off. That agent can read the web and
     * call its tools and nothing else. It spent a run finding out, then stopped. Two organizations hit the same
     * wall the same way. With `codeAccess` on, Claude has a shell.
     */
    abilities: z.object({ runsCommands: z.boolean(), readsWeb: z.boolean(), fetchesFiles: z.boolean() }),
    /**
     * The task this agent is holding right now, or null when it is holding none.
     *
     * The people page listed name, role, harness and idle time. It could not say who was on what, which is the
     * one question a list of the team exists to answer, so the Boss had to open tasks one at a time to find out.
     */
    working: z.object({ taskId: Id, identifier: z.string(), title: z.string() }).nullable(),
    /** P4a: where this agent's runs happen. Null means the company's default environment, which is `Local`. */
    environmentId: z.uuid().nullable(),
    heartbeat: HeartbeatPolicy,
    runtime: AgentRuntimeState,
    avatarSeed: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Agent" });
export type Agent = z.infer<typeof Agent>;

/** The 201 of a hire: the agent plus its standing API key, whose plaintext is shown this once and never again. */
export const AgentHired = Agent.extend({ apiKey: AgentApiKeyIssued }).meta({ id: "AgentHired" });
export type AgentHired = z.infer<typeof AgentHired>;

/** Roadmap P0: a hire is a role. Everything else is optional and the server fills it from the role (see `domain/roles.ts`). */
export const AgentHire = z
  .object({
    role: AgentRole.default("general"),
    /** Defaults to `AGENT_ROLE_NAMES[role]`; numbered " 2", " 3", … when the company already has that name. */
    name: AgentName.optional(),
    /** Derived from the name with `slugify` when omitted. */
    slug: Slug.optional(),
    /** Defaults to `AGENT_ROLE_TITLES[role]`. */
    title: AgentTitle.optional(),
    /** Defaults to `AGENT_ROLE_CHARTERS[role]`. */
    charter: Charter.optional(),
    status: SettableAgentStatus.default("active"),
    /** Omitted: reports to the company's CEO when one exists. `null`: reports to nobody. */
    reportsToAgentId: Id.nullable().optional(),
    /** Omitted: the registry's recommended harness. */
    harness: AgentHarnessPatch.optional(),
    /**
     * P4a: where this agent's runs happen. Optional with **no default**, so an absent key stays absent from the
     * parse output and `AgentHire.parse({})` is unchanged. Null (or absent) means the company's default
     * environment, which for every company that exists is the `Local` row created with it.
     */
    environmentId: Id.nullable().optional(),
    /**
     * P10c R20: the project this hire is a temp for. Optional with **no default**, so an absent key stays absent
     * from the parse output and `AgentHire.parse({})` is unchanged; absent or null means the hire is permanent.
     */
    hiredForProjectId: Id.nullable().optional(),
  })
  .meta({ id: "AgentHire" });
export type AgentHire = z.infer<typeof AgentHire>;
export type AgentHireInput = z.input<typeof AgentHire>;

export const AgentPatch = z
  .object({
    name: AgentName.optional(),
    title: AgentTitle.optional(),
    charter: Charter.optional(),
    status: SettableAgentStatus.optional(),
    reportsToAgentId: Id.nullable().optional(),
    heartbeat: HeartbeatPolicyPatch.optional(),
    harness: AgentHarnessPatch.optional(),
    /** P4a: where this agent's runs happen; null puts it back in the company default. No default here either. */
    environmentId: Id.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "AgentPatch" });
export type AgentPatch = z.infer<typeof AgentPatch>;

export const AgentList = z.object({ items: z.array(Agent) }).meta({ id: "AgentList" });
export type AgentList = z.infer<typeof AgentList>;

export const OrgChartNode = z
  .object({
    id: Id,
    slug: Slug,
    name: AgentName,
    title: AgentTitle,
    status: AgentStatus,
    get reports(): z.ZodArray<typeof OrgChartNode> {
      return z.array(OrgChartNode);
    },
  })
  .meta({ id: "OrgChartNode" });
export type OrgChartNode = z.infer<typeof OrgChartNode>;

export const OrgChart = z.object({ roots: z.array(OrgChartNode) }).meta({ id: "OrgChart" });
export type OrgChart = z.infer<typeof OrgChart>;

/** §7a: read scope, permitted write targets (the same set), and the default write target `agent:<slug>`. */
export const AgentScope = z
  .object({ readTags: z.array(z.string()), writeTargets: z.array(z.string()), defaultWriteTag: z.string() })
  .meta({ id: "AgentScope" });
export type AgentScope = z.infer<typeof AgentScope>;

export const AgentMemory = z
  .object({
    bankId: z.string(),
    hindsightUrl: z.url().optional(),
    scope: AgentScope,
    documents: z.number().int().nonnegative(),
  })
  .meta({ id: "AgentMemory" });
export type AgentMemory = z.infer<typeof AgentMemory>;

/** The agent door's hire (`POST /api/v1/agents/me/hires`): a role, an optional name, why, and the task the hire is for. */
/** The longest charter a lead may write for a hire. */
export const HIRE_CHARTER_MAX_CHARS = 2000;

export const AgentHireByAgent = z
  .object({
    role: AgentRole.default("general"),
    name: AgentName.optional(),
    rationale: z.string().trim().max(2000).default(""),
    /**
     * Part 9, Task 9.3: the charter the lead writes for this job. The role's fixed charter is the fallback when
     * it is left out. The shared working rules are added to it on every run.
     */
    charter: z.string().trim().min(1).max(HIRE_CHARTER_MAX_CHARS).optional(),
    /**
     * Part 9, Task 9.4: the key of a role the draft plan suggests, such as `watcher`. The hire takes that role's
     * hire preset, model, effort, skills, stages and routines from the catalog entry. Left out for any other hire.
     */
    roleKey: Slug.optional(),
    taskId: Id.nullable().default(null),
    /** P10c R20: an agent that needs a pair of hands for one project hires a temp, which goes when the project closes. */
    hiredForProjectId: Id.nullable().default(null),
    /** PRD 4.11: the hypothesis, goal or test the hire names as its reason. */
    ...ReasonLinkFields,
  })
  .meta({ id: "AgentHireByAgent" });
export type AgentHireByAgent = z.infer<typeof AgentHireByAgent>;
export type AgentHireByAgentInput = z.input<typeof AgentHireByAgent>;

/**
 * The 201 of an agent's hire: the agent (no key: the requester never sees another agent's key), and the request
 * that holds it.
 *
 * Task 3.16: an agent may hire unless a rule holds the hire. With no such rule the agent is active and `request`
 * is null. With one, the agent waits and `request` is the `approve` request on the hire's own task.
 */
/** `message` tells the hiring agent what to do while a rule holds the hire. Null when the hire started at once. */
export const AgentHireRequested = z.object({ agent: Agent, request: z.lazy(() => TaskInteraction).nullable(), message: z.string().nullable().default(null) }).meta({ id: "AgentHireRequested" });
export type AgentHireRequested = z.infer<typeof AgentHireRequested>;
