import { z } from "zod";
import { Id, Slug, TaskKey } from "../domain/slug";
import { OrganizationPacing, OrganizationPacingChange } from "./pacing";

const DispositionLevel = z.number().int().min(1).max(5);

/** Hindsight bank traits (§7): mapped to disposition_skepticism / _literalism / _empathy on the company bank. */
export const Disposition = z
  .object({ skepticism: DispositionLevel, literalism: DispositionLevel, empathy: DispositionLevel })
  .meta({ id: "Disposition" });
export type Disposition = z.infer<typeof Disposition>;

export const DEFAULT_DISPOSITION: Readonly<Disposition> = Object.freeze({ skepticism: 3, literalism: 3, empathy: 3 });

/** The open-source build's cap on self-hosted browsers a company may have open at once; the cloud sets it per plan. */
export const DEFAULT_BROWSER_MAX_OPEN = 2;
/** The most the cap can be set to, here and in the settings page's field, so the field refuses what the server would. */
export const MAX_BROWSER_MAX_OPEN = 50;
/** The most a self-hosted browser minute can be priced at: a hundred dollars, which is a typo and not a plan. */
export const MAX_BROWSER_PRICE_PER_MINUTE_CENTS = 10_000;

/**
 * Where a self-hosted browser's traffic leaves (D6): nowhere in particular, or through the company's proxy. The
 * proxy's address is in the vault under `BROWSER_EGRESS_PROXY` and is never in the settings JSON, because the
 * settings are answered to every reader of the company and the address carries credentials.
 */
export const CompanyBrowserEgress = z.discriminatedUnion("kind", [z.object({ kind: z.literal("none") }), z.object({ kind: z.literal("proxy") })]).meta({ id: "CompanyBrowserEgress" });
export type CompanyBrowserEgress = z.infer<typeof CompanyBrowserEgress>;

/**
 * P4b browsers (D5, D6, D7): how many self-hosted browsers a company may have open at once (`0` means none at
 * all, not unlimited), what a minute of one costs on the ledger (zero books nothing, which is the open-source
 * build's default), and where their traffic leaves. Every field has a default and so does the object, so a
 * settings JSON written before any of this existed parses to the same thing a new one does.
 */
export const CompanyBrowserSettings = z
  .object({
    maxOpen: z.number().int().min(0).max(MAX_BROWSER_MAX_OPEN).default(DEFAULT_BROWSER_MAX_OPEN),
    pricePerMinuteCents: z.number().int().min(0).max(MAX_BROWSER_PRICE_PER_MINUTE_CENTS).default(0),
    egress: CompanyBrowserEgress.default(() => ({ kind: "none" as const })),
  })
  .default(() => ({ maxOpen: DEFAULT_BROWSER_MAX_OPEN, pricePerMinuteCents: 0, egress: { kind: "none" as const } }));
export type CompanyBrowserSettings = z.infer<typeof CompanyBrowserSettings>;

export const CompanySettings = z
  .object({
    disposition: Disposition,
    browsers: CompanyBrowserSettings,
    /**
     * Plan 2026-11-22, Task C3: true lets an approval or a second send-back open a look-back task for each agent. A
     * look-back starts a paid run, so an absent value is off. The agent records its items with record_reflection
     * (Task F1). No screen sets it yet.
     */
    lookBacks: z.boolean().optional(),
    /**
     * Plan 2026-11-22, Part D: true lets new lesson inputs start a refresh of a skill's lessons. A refresh calls
     * Hindsight reflect, can open a card for the person, and can comment on the lead's plan task when it goes back. So
     * an absent value is off. No screen sets it yet.
     */
    lessonRefresh: z.boolean().optional(),
  })
  .meta({ id: "CompanySettings" });
export type CompanySettings = z.infer<typeof CompanySettings>;
/** What a caller may send: `browsers` and everything in it is optional, because the defaults fill it. */
export type CompanySettingsInput = z.input<typeof CompanySettings>;

const CompanyName = z.string().trim().min(1).max(120);
const Description = z.string().max(2000);
const Mission = z.string().max(20000);

export const Company = z
  .object({
    id: Id,
    slug: Slug,
    name: CompanyName,
    description: Description,
    mission: Mission,
    settings: CompanySettings,
    /** The settings in effect for a rule with no function: the organization's stored values over the defaults. */
    pacing: OrganizationPacing,
    /** P3: why the company is paused — the operator's hand, or a budget that ran out. Null when it is not paused. */
    pauseReason: z.enum(["manual", "budget", "supervisor"]).nullable(),
    taskKey: TaskKey,
    nextTaskNumber: z.number().int().min(1),
    hindsightBankId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Company" });
export type Company = z.infer<typeof Company>;

export const CompanyCreate = z
  .object({
    name: CompanyName,
    slug: Slug,
    description: Description.default(""),
    mission: Mission.default(""),
    /** Derived from the slug by the server when omitted (spec §5); the form shows the derived value and lets the operator override it. */
    taskKey: TaskKey.optional(),
    settings: CompanySettings.default(() => ({ disposition: { ...DEFAULT_DISPOSITION }, browsers: { maxOpen: DEFAULT_BROWSER_MAX_OPEN, pricePerMinuteCents: 0, egress: { kind: "none" as const } } })),
  })
  .meta({ id: "CompanyCreate" });
export type CompanyCreate = z.infer<typeof CompanyCreate>;
export type CompanyCreateInput = z.input<typeof CompanyCreate>;

/** slug and taskKey are immutable after creation; `.strict()` turns an attempt into a 400. */
export const CompanyPatch = z
  .object({
    name: CompanyName.optional(),
    description: Description.optional(),
    mission: Mission.optional(),
    settings: CompanySettings.optional(),
    /** The settings for a rule with no function. Each one is written over the stored values. */
    pacing: OrganizationPacingChange.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "CompanyPatch" });
export type CompanyPatch = z.infer<typeof CompanyPatch>;

export const CompanyList = z.object({ items: z.array(Company) }).meta({ id: "CompanyList" });
export type CompanyList = z.infer<typeof CompanyList>;

/** §7 `GET .../memory`: bank stats plus mental-model count, with the control-plane link when HOS_HINDSIGHT_UI_URL is set. */
export const CompanyMemory = z
  .object({
    /** Part A: one bank for each team. The counts are the sums over these banks. */
    bankIds: z.array(z.string()),
    memories: z.number().int().nonnegative(),
    documents: z.number().int().nonnegative(),
    observations: z.number().int().nonnegative(),
    mentalModels: z.number().int().nonnegative(),
    lastMemoryWriteAt: z.iso.datetime().nullable(),
    lastConsolidatedAt: z.iso.datetime().nullable(),
    pendingOperations: z.number().int().nonnegative(),
    failedOperations: z.number().int().nonnegative(),
    hindsightUrl: z.url().optional(),
  })
  .meta({ id: "CompanyMemory" });
export type CompanyMemory = z.infer<typeof CompanyMemory>;
