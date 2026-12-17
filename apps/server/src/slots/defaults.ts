import { createHash } from "node:crypto";
import type { HttpSlot, IdentitySlot, MemorySlot, Slots, TenancySlot, UsageSlot, User } from "@hindsightai/shared";

export interface DefaultSlotOptions {
  hindsightUrl: string;
  hindsightApiKey: string | undefined;
  /** The person every request runs as. The server gives it the seeded operator, the Boss. */
  operator: () => Promise<User>;
}

/** IDENTITY in open source: it checks nothing and returns the Boss. */
export function defaultIdentity(operator: () => Promise<User>): IdentitySlot {
  return { identify: () => operator() };
}

/** TENANCY in open source: every organization, as owner. Create is open. */
export const defaultTenancy: TenancySlot = {
  organizations: async (_person, every) => every,
  role: async () => "owner",
  mayCreate: async () => true,
};

/** USAGE in open source: every run may start. Costs stay in `cost_events`, so the end of a run adds nothing. */
export const defaultUsage: UsageSlot = {
  beforeRun: async () => ({ allow: true }),
  afterRun: async () => undefined,
};

/** Keep both names visible in the picker. Hash the whole UUID because UUIDv7 starts with a timestamp. */
export function defaultBankId(orgSlug: string, teamSlug: string, teamId: string): string {
  const suffix = createHash("sha256").update(teamId).digest("base64url").slice(0, 8);
  const org = orgSlug.slice(0, 18).replace(/-+$/, "");
  const team = teamSlug.slice(0, 22).replace(/-+$/, "");
  return `flywheel-${org}-${team}-${suffix}`;
}

/** MEMORY in open source: the configured Hindsight server and key, and the team's own bank. */
export function defaultMemory(url: string, apiKey: string | undefined): MemorySlot {
  return { forOrganization: async (organization, team) => ({ url, apiKey, bankId: team.hindsightBankId ?? defaultBankId(organization.slug, team.slug, team.id) }) };
}

/** HTTP in open source: no routes. */
export const defaultHttp: HttpSlot = { handle: async () => null };

export function defaultSlots(options: DefaultSlotOptions): Slots {
  return {
    IDENTITY: defaultIdentity(options.operator),
    // A copy, so a test that replaces a method on one server's slot leaves every other server's slot alone.
    TENANCY: { ...defaultTenancy },
    USAGE: { ...defaultUsage },
    MEMORY: defaultMemory(options.hindsightUrl, options.hindsightApiKey),
    HTTP: defaultHttp,
  };
}
