import { z } from "zod";
import { Id, Slug } from "../domain/slug";

export const AgentStatus = z.enum(["draft", "active", "paused", "retired"]);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** Statuses an operator may set directly; `retired` only through POST .../retire. */
export const SettableAgentStatus = z.enum(["draft", "active", "paused"]);

/** Reserved for sub-project C; no route writes it in the foundation. */
export const AgentHarness = z
  .object({ kind: z.string(), config: z.record(z.string(), z.unknown()) })
  .meta({ id: "AgentHarness" });
export type AgentHarness = z.infer<typeof AgentHarness>;

const AgentName = z.string().trim().min(1).max(120);
const AgentTitle = z.string().trim().min(1).max(120);
const Charter = z.string().max(20000);

export const Agent = z
  .object({
    id: Id,
    companyId: Id,
    slug: Slug,
    name: AgentName,
    title: AgentTitle,
    charter: Charter,
    status: AgentStatus,
    reportsToAgentId: Id.nullable(),
    harness: AgentHarness.nullable(),
    avatarSeed: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Agent" });
export type Agent = z.infer<typeof Agent>;

export const AgentHire = z
  .object({
    name: AgentName,
    /** Derived from the name with `slugify` when omitted. */
    slug: Slug.optional(),
    title: AgentTitle,
    charter: Charter.default(""),
    status: SettableAgentStatus.default("active"),
    reportsToAgentId: Id.nullable().default(null),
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
