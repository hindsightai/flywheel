import type { InstanceInfo } from "@hindsight-os/shared";
import { api } from "@/test/fixtures";

/** The answer of `GET /api/v1/instance`. A released version with no update and no news, unless a test says more. */
export function instanceInfo(overrides: Partial<InstanceInfo> = {}): InstanceInfo {
  return {
    provides: { signIn: false, organizationSwitch: false, members: false, billing: false },
    version: "0.2.1",
    update: null,
    updated: null,
    releaseCheck: { checkedAt: "2026-11-12T10:00:00.000Z", failedAt: null, problem: null },
    ...overrides,
  };
}

export const instanceRoute = (overrides: Partial<InstanceInfo> = {}) => ({ path: api("/instance"), body: instanceInfo(overrides) });

export const anUpdate = { available: "0.3.0", notes: ["Agents retry a failed run once.", "The Home page loads faster."], checkedAt: "2026-11-12T10:00:00.000Z" };
