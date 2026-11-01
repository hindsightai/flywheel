import { z } from "zod";
import type { MemberRole } from "./roles";

/**
 * What a *person* may do, as a closed list.
 *
 * `CLAIMS` in `claims.ts` is the sibling of this and answers the other question: what an *agent* may do. The two
 * namespaces are deliberately separate and deliberately shaped alike. Keeping them separate is the point —
 * `docs/superpowers/archive/research/2026-10-21-who-may-do-what.md` records that an agent's fences were built and the
 * person-side gate in front of them was not, so an attacker with any access to the product did not have to
 * defeat the trust model: they could edit it. Every capability below is one of those gates.
 *
 * A capability names a *decision*, not a route. `agents:configure` covers the permissions select, the web-access
 * switch, the harness, and the tool bindings, because those are one decision — "change what this agent may do" —
 * and splitting them into four would let a role be granted three of them and still be able to do the fourth by
 * another path.
 */
export const CAPABILITIES = [
  // Reading. Separate from acting, because `viewer` exists.
  "company:read",
  // Running the work: the everyday operator acts.
  "tasks:write",
  "decisions:answer",
  "approvals:decide",
  "agents:run",
  "runs:control",
  "routines:run",
  "skills:write",
  // Changing what the company is.
  "company:configure",
  "projects:write",
  "agents:hire",
  "agents:configure",
  "agents:charter",
  // Changing what anything is allowed to do. The sharp ones.
  "secrets:write",
  "tools:configure",
  "connections:configure",
  "budgets:configure",
  "policies:configure",
  "plugins:configure",
  // Who is in the organization. The TENANCY slot says who; this only reads the list.
  "members:read",
  // Break glass, and portability.
  "company:pause",
  "company:export",
  "company:import",
  "company:delete",
] as const;
export type Capability = (typeof CAPABILITIES)[number];
const CAPABILITY_SET: ReadonlySet<string> = new Set(CAPABILITIES);
export const isCapability = (value: string): value is Capability => CAPABILITY_SET.has(value);
export const Capability = z.enum(CAPABILITIES);

/**
 * Everything a role carries, stated in full rather than by inheritance.
 *
 * Written out per role on purpose. A chain of `[...OPERATOR, "secrets:write"]` reads as less code and makes the
 * one question anybody ever asks of this table — *can a viewer do X?* — require following a chain to answer. It
 * also makes a mistake invisible: adding one capability to the bottom of a chain silently grants it to four
 * roles. The equality test below is written against this literal, so a change has to be deliberate.
 *
 * - `owner` — everything, including deleting the company and handing ownership on.
 * - `admin` — everything an owner can do except destroy or give away the company.
 * - `operator` — runs the work: answers decisions, approves, drives agents and runs, writes tasks and
 *   skills. Cannot change what an agent is *allowed* to do, cannot touch secrets, policies, budgets or members.
 *   This is the role most people in a company should have, and the whole reason three roles were not enough.
 * - `member` — contributes: tasks, projects, skills. Does not decide and does not approve.
 * - `viewer` — reads. Changes nothing, anywhere.
 */
const caps = (...items: Capability[]): readonly Capability[] => Object.freeze(items);

export const ROLE_CAPABILITIES: Readonly<Record<MemberRole, readonly Capability[]>> = Object.freeze({
  owner: caps(...CAPABILITIES),
  admin: caps(
    "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
    "routines:run", "skills:write", "company:configure", "projects:write",
    "agents:hire", "agents:configure", "agents:charter", "secrets:write", "tools:configure",
    "connections:configure", "budgets:configure", "policies:configure", "plugins:configure", "members:read",
    "company:pause", "company:export", "company:import",
  ),
  operator: caps(
    "company:read", "tasks:write", "decisions:answer", "approvals:decide", "agents:run", "runs:control",
    "routines:run", "skills:write", "projects:write", "members:read",
    "company:pause",
  ),
  member: caps("company:read", "tasks:write", "skills:write", "projects:write", "members:read"),
  viewer: caps("company:read", "members:read"),
});

/** What a person with this role may do. The TENANCY slot gives the role. */
export function capabilitiesFor(role: MemberRole): ReadonlySet<Capability> {
  return new Set<Capability>(ROLE_CAPABILITIES[role]);
}

export function can(role: MemberRole, capability: Capability): boolean {
  return capabilitiesFor(role).has(capability);
}
