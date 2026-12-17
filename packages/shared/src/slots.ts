import { z } from "zod";
import type { MemberRole } from "./domain/roles";
import type { User } from "./api/users";

/**
 * The slots. Each one is a place where a deployment replaces part of the server.
 *
 * The server loads a slot from `FLYWHEEL_<SLOT>_EXTENSION=<module specifier>#<export>`. Every other `FLYWHEEL_<SLOT>_*`
 * variable reaches the export as config: the prefix is removed and the key is lowercased. With no variable set,
 * the server uses the open-source default. Open-source Hindsight does the same in `extensions/loader.py`.
 *
 * An export is one of these:
 * - an object that has the slot's methods;
 * - a class, which the server constructs with a `SlotContext`;
 * - a function, which the server calls with a `SlotContext`. It returns the object, or a promise of it.
 */
export const SLOT_NAMES = ["IDENTITY", "TENANCY", "USAGE", "MEMORY", "HTTP"] as const;
export type SlotName = (typeof SLOT_NAMES)[number];

/** What the server gives an export when it builds it. */
export interface SlotContext {
  /** Every `FLYWHEEL_<SLOT>_*` variable except `FLYWHEEL_<SLOT>_EXTENSION`, with the prefix removed and the key lowercased. */
  config: Readonly<Record<string, string>>;
  /** The server's `Database` from `@hindsightai/db`. A slot that keeps rows of its own uses it. */
  db: unknown;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void; error(message: string, data?: Record<string, unknown>): void };
}

/** The screens a slot gives the web. The web shows a screen only when one slot says true for it. */
export interface SlotProvides {
  signIn: boolean;
  organizationSwitch: boolean;
  members: boolean;
  billing: boolean;
}

/** Every slot may say which screens it gives. A slot that says nothing gives none. */
export interface ProvidingSlot {
  provides?: Partial<SlotProvides> | undefined;
}

/**
 * The Fetch API `Request`, as far as a slot reads it. The server passes the real `Request`. This package is read
 * by the web and by the server, so it names only the fields it needs.
 */
export interface SlotRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: { get(name: string): string | null };
}

/** The Fetch API `Response`, as far as this package names it. The server accepts only a real `Response`. */
export interface SlotResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
}

/** An organization as the slots see it. */
export interface SlotOrganization {
  id: string;
  slug: string;
  /** The bank id stored on the row. An organization made after the team banks keeps none, so it is null. */
  hindsightBankId: string | null;
}

/** A team as the MEMORY slot sees it. Each team has its own bank. */
export interface SlotTeam {
  id: string;
  slug: string;
  /** The bank id stored on the team's row. Null on a team that has no bank yet. */
  hindsightBankId: string | null;
}

/**
 * IDENTITY answers: who is calling?
 *
 * It checks the caller's proof and returns the person. Null means the caller is nobody, and the server answers 401.
 * The open-source default checks nothing and returns the Boss.
 */
export interface IdentitySlot extends ProvidingSlot {
  identify(request: SlotRequest): Promise<User | null>;
}

/**
 * TENANCY answers: which organizations may this person see, with which role, and may the person create one?
 *
 * The open-source default: every organization, as owner. Create is open.
 */
export interface TenancySlot extends ProvidingSlot {
  /** The organizations of `every` that the person may see. */
  organizations(person: User, every: readonly SlotOrganization[]): Promise<readonly SlotOrganization[]>;
  /** The person's role in one organization. Null means the person has no access to it. */
  role(person: User, organization: SlotOrganization): Promise<MemberRole | null>;
  mayCreate(person: User): Promise<boolean>;
}

/** One run, as the usage check sees it before the run starts. */
export interface UsageRunStart {
  organizationId: string;
  agentId: string;
  taskId: string | null;
  /** Why the agent woke: `assigned`, `commented`, `timer` and the rest. */
  reason: string;
}

/** The usage check's answer. A refusal carries the HTTP status and the sentence that the person reads. */
export type UsageVerdict = { allow: true } | { allow: false; status: number; message: string };

/** One run, as the usage check sees it after the run ends. */
export interface UsageRunEnd {
  runId: string;
  organizationId: string;
  agentId: string;
  taskId: string | null;
  status: string;
  /** What the ledger in `cost_events` booked for the run, in cents. Null when the run reported no usage. */
  billedCents: number | null;
  inputTokens: number;
  outputTokens: number;
  model: string | null;
}

/**
 * USAGE answers: may this run start, and what did it cost?
 *
 * The open-source default always allows. Costs stay in `cost_events`, as before the slots.
 */
export interface UsageSlot extends ProvidingSlot {
  beforeRun(run: UsageRunStart): Promise<UsageVerdict>;
  afterRun(run: UsageRunEnd): Promise<void>;
}

/** Where one team's memory lives. */
export interface MemoryTarget {
  url: string;
  apiKey: string | undefined;
  bankId: string;
}

/**
 * MEMORY answers: which Hindsight server, key and bank does this team of this organization use?
 *
 * The open-source default: the configured server and key, and one bank for each team, `flywheel-<org>-<team>-<team fingerprint>`.
 */
export interface MemorySlot extends ProvidingSlot {
  forOrganization(organization: SlotOrganization, team: SlotTeam): Promise<MemoryTarget>;
}

/**
 * HTTP answers: which extra routes does this deployment serve?
 *
 * The server sends every request under `/api/v1/ext/` to `handle`, with its full path. Null means no route, and
 * the server answers 404. The open-source default has no routes.
 */
export interface HttpSlot extends ProvidingSlot {
  handle(request: SlotRequest): Promise<SlotResponse | null>;
}

export interface Slots {
  IDENTITY: IdentitySlot;
  TENANCY: TenancySlot;
  USAGE: UsageSlot;
  MEMORY: MemorySlot;
  HTTP: HttpSlot;
}

/** The methods that the loader checks on an export. */
export const SLOT_METHODS: { readonly [K in SlotName]: readonly (keyof Slots[K] & string)[] } = {
  IDENTITY: ["identify"],
  TENANCY: ["organizations", "role", "mayCreate"],
  USAGE: ["beforeRun", "afterRun"],
  MEMORY: ["forOrganization"],
  HTTP: ["handle"],
};

/** The methods of the slot that `value` does not have. An empty list means `value` is that slot. */
export function missingSlotMethods(slot: SlotName, value: unknown): string[] {
  const methods: readonly string[] = SLOT_METHODS[slot];
  if (typeof value !== "object" || value === null) return [...methods];
  return methods.filter((method) => typeof (value as Record<string, unknown>)[method] !== "function");
}

/** `GET /api/v1/instance`: what the slots give the web. */
export const InstanceInfo = z
  .object({
    provides: z.object({ signIn: z.boolean(), organizationSwitch: z.boolean(), members: z.boolean(), billing: z.boolean() }),
    /** The version of the package that runs, or `development` for a server started from a checkout. */
    version: z.string(),
    /** A newer version that the CLI's daily check found, with its release notes. Null when there is none. */
    update: z.object({ available: z.string(), notes: z.array(z.string()), checkedAt: z.string() }).nullable(),
    /** The version that started since the person last closed the news, with its notes. Null when there is none. */
    updated: z.object({ version: z.string(), notes: z.array(z.string()) }).nullable(),
    /** When the daily check last answered, and when it last failed. Null when no check ran on this instance. */
    releaseCheck: z
      .object({
        checkedAt: z.string().nullable(),
        failedAt: z.string().nullable(),
        /**
         * Why the last check gave no version. `no-access`: the registry refused this machine's token, or it has none.
         * `no-version`: the release channel has no version. `failed`: npm gave an error or no answer.
         */
        problem: z.enum(["no-access", "no-version", "failed"]).nullable(),
      })
      .nullable(),
  })
  .meta({ id: "InstanceInfo" });
export type InstanceInfo = z.infer<typeof InstanceInfo>;
