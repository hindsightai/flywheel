import type { Context } from "hono";
import type { Database } from "@hindsight-os/db";
import { type Capability, type MemberRole, type User, can } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import { instanceIsClaimed, isInstanceAdmin } from "../repos/auth-sessions";
import { findStanding } from "../repos/memberships";
import type { PrincipalResolver } from "./current-actor";
import { requireUser } from "./current-actor";

/**
 * The person-side gate. One function, called by every route that does something rather than read something.
 *
 * This is the layer `docs/superpowers/research/2026-10-21-who-may-do-what.md` names as missing: agents have
 * trust presets, claims, profiles, policies and budgets, and people had a `member_role` column that nothing
 * read. The three sharpest scenarios in that document — who may change what an agent is allowed to do, who may
 * edit a charter, who may stop everything — are all one question, and this is where it is asked.
 *
 * It is not the same gate as an agent's. An agent's authority is checked by `trust.requireClaims` against its
 * own permissions capped by its key. A person's is checked here against their role plus their personal grants.
 * Nothing merges the two, because merging them is how a script acting for a person would inherit an agent's
 * trust preset instead of its owner's role.
 */
export interface CapabilityDeps {
  db: Database;
  principal: PrincipalResolver;
}

export interface ActingMember {
  user: User;
  role: MemberRole;
  grants: string[];
}

/**
 * Who is acting, in this company, with what standing.
 *
 * Local mode is the exception written into the product rather than bolted on: while nobody has claimed the
 * instance there is exactly one person, they are the only person, and treating them as an owner of everything
 * is the whole design of the one-command install. The moment somebody sets a password this stops: the acting
 * user is whoever the session says, and their standing is their membership row or nothing.
 */
export async function actingMember(deps: CapabilityDeps, c: Context<AppEnv>, companyId: string): Promise<ActingMember> {
  const user = await requireUser(deps.principal, c);
  if (!(await instanceIsClaimed(deps.db))) return { user, role: "owner", grants: [] };
  const standing = await findStanding(deps.db, companyId, user.id);
  // Not a member: refused with the same shape as a member who lacks the capability. A different answer here
  // would let anyone with an account enumerate which companies exist on the instance.
  if (!standing) throw new ForbiddenError("You do not have access to this company", { code: "forbidden" });
  return { user, role: standing.role, grants: standing.grants };
}

/** Throws unless the acting person may do this here. Returns them, so a route needs one call rather than two. */
export async function requireCapability(deps: CapabilityDeps, c: Context<AppEnv>, companyId: string, capability: Capability): Promise<ActingMember> {
  const member = await actingMember(deps, c, companyId);
  if (!can(member.role, capability, member.grants)) {
    // The capability is named in `details` and not in the message: the message is rendered by the web from a
    // code, and a sentence composed here would be operator-facing copy written by the server.
    throw new ForbiddenError("Your role does not allow this", { code: "missing_capability", capability, role: member.role });
  }
  return member;
}

/**
 * Instance-wide authority, which is not a company role and is never implied by one.
 *
 * An owner of a company is not thereby allowed to read another company's settings or take a database backup.
 * Somebody who needs both has both, recorded in two places, which is what makes either revocable alone.
 */
export async function requireInstanceAdmin(deps: CapabilityDeps, c: Context<AppEnv>): Promise<User> {
  const user = await requireUser(deps.principal, c);
  if (!(await instanceIsClaimed(deps.db))) return user;
  if (!(await isInstanceAdmin(deps.db, user.id))) throw new ForbiddenError("This is an instance administrator action", { code: "missing_capability", capability: "instance:configure" });
  return user;
}
