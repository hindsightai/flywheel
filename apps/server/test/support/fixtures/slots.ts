/**
 * Test slot modules. The slot tests name these exports in `FLYWHEEL_<SLOT>_EXTENSION`, as a deployment names its own.
 */
import { eq } from "drizzle-orm";
import { users, type Database } from "@hindsightai/db";
import type { IdentitySlot, MemorySlot, SlotContext, UsageRunEnd, UsageRunStart, UsageSlot } from "@hindsightai/shared";
import { toUser } from "../../../src/repos/users";

/** IDENTITY as a function: every request runs as the person whose email `FLYWHEEL_IDENTITY_EMAIL` gives. */
export function secondPerson(context: SlotContext): IdentitySlot {
  const db = context.db as Database;
  return {
    provides: { signIn: true },
    async identify() {
      const email = context.config.email;
      if (!email) return null;
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      return row ? toUser(row) : null;
    },
  };
}

/** An export that is not a slot: it has no `identify`. */
export const notASlot = { greet: () => "hello" };

/** What the usage test module saw. On `globalThis`, so that the test reads the same list that the server writes. */
export interface UsageCalls {
  before: UsageRunStart[];
  after: UsageRunEnd[];
}
export function usageCalls(): UsageCalls {
  const store = globalThis as { __hosUsageCalls?: UsageCalls };
  store.__hosUsageCalls ??= { before: [], after: [] };
  return store.__hosUsageCalls;
}

/** USAGE as a class: it refuses every run while `FLYWHEEL_USAGE_REFUSE` is `1`, with `FLYWHEEL_USAGE_STATUS` and `FLYWHEEL_USAGE_MESSAGE`. */
export class RefusingUsage implements UsageSlot {
  constructor(private readonly context: SlotContext) {}
  provides = { billing: true };
  async beforeRun(run: UsageRunStart) {
    usageCalls().before.push(run);
    if (this.context.config.refuse !== "1") return { allow: true as const };
    return { allow: false as const, status: Number(this.context.config.status ?? "402"), message: this.context.config.message ?? "No credits." };
  }
  async afterRun(run: UsageRunEnd) {
    usageCalls().after.push(run);
  }
}

/** MEMORY as an object: the bank id is `FLYWHEEL_MEMORY_PREFIX`, the organization slug and the team slug, on the configured server. */
export function prefixedBanks(context: SlotContext): MemorySlot {
  return {
    async forOrganization(organization, team) {
      return { url: context.config.url ?? "http://hs.test", apiKey: undefined, bankId: `${context.config.prefix ?? "x-"}${organization.slug}-${team.slug}` };
    },
  };
}
