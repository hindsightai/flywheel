import type { Context, MiddlewareHandler } from "hono";
import type { Database } from "@hindsight-os/db";
import { type Capability, type MemberRole, type TenancySlot, type User, can } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { ForbiddenError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { COMPANY_ITSELF, gateFor } from "./capability-table";
import type { PrincipalResolver } from "./current-actor";
import { requireUser } from "./current-actor";

/**
 * The person-side gate. Every route that changes something calls it.
 *
 * An agent's authority is its own permissions, capped by its key, and `trust.requireClaims` checks it. A person's
 * authority is a role in the organization. The TENANCY slot gives that role; this file turns it into capabilities.
 * The two gates never merge, so a script that acts for a person never gets an agent's trust preset.
 */
export interface CapabilityDeps {
  db: Database;
  principal: PrincipalResolver;
  tenancy: TenancySlot;
}

export interface ActingMember {
  user: User;
  role: MemberRole;
}

/** The person's role in one organization, from the TENANCY slot. Null means the person has no access to it. */
export async function roleIn(deps: Pick<CapabilityDeps, "db" | "tenancy">, user: User, companyId: string): Promise<MemberRole | null> {
  const row = await findCompanyById(deps.db, companyId);
  if (!row) throw new NotFoundError("Organization not found", { companyId });
  return deps.tenancy.role(user, { id: row.id, slug: row.slug, hindsightBankId: row.hindsightBankId });
}

/**
 * Who acts in this organization, and with which role. The open-source TENANCY default says `owner` for the Boss
 * in every organization.
 */
export async function actingMember(deps: CapabilityDeps, c: Context<AppEnv>, companyId: string): Promise<ActingMember> {
  const user = await requireUser(deps.principal, c);
  const role = await roleIn(deps, user, companyId);
  // No role gets the same answer as a role without the capability, so nobody can list the organizations that exist.
  if (!role) throw new ForbiddenError("You do not have access to this organization", { code: "forbidden" });
  return { user, role };
}

/** Throws unless the acting person may do this here. Returns them, so a route needs one call rather than two. */
export async function requireCapability(deps: CapabilityDeps, c: Context<AppEnv>, companyId: string, capability: Capability): Promise<ActingMember> {
  const member = await actingMember(deps, c, companyId);
  if (!can(member.role, capability)) {
    // The web renders the message from the code. The capability goes in `details`.
    throw new ForbiddenError("Your role does not allow this", { code: "missing_capability", capability, role: member.role });
  }
  return member;
}

/**
 * Instance settings, backups and plugins. Open source has one person, and that person runs the instance, so this
 * asks only that the caller is a person and not an agent. The TENANCY slot has no instance-wide role yet.
 */
export async function requireInstanceAdmin(deps: Pick<CapabilityDeps, "principal">, c: Context<AppEnv>): Promise<User> {
  return requireUser(deps.principal, c);
}


/**
 * The gate, applied to every company-scoped request before any route sees it.
 *
 * Reads need `company:read`; writes need whatever `capability-table.ts` says, and a write the table does not
 * name is refused. Refusing is the whole point: a new route that nobody decided the authority for must fail
 * loudly in development rather than quietly let a viewer call it in production.
 *
 * Agents pass straight through. Their authority is their trust preset capped by their key, checked by
 * `trust.requireClaims`, and running them through a person's role table would give a script acting for an
 * agent whatever role its owner happens to have.
 */
export function companyCapabilityGuard(deps: CapabilityDeps & { isRegistered?: (method: string, path: string) => boolean }): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const companyId = c.req.param("companyId");
    // `/api/v1/companies/by-slug/{slug}` matches the same mount, because Hono's `*` matches an empty rest and
    // `by-slug` is a perfectly good path segment. Resolving standing for a company called "by-slug" would be a
    // Postgres uuid error, which is a 500 on a route that works.
    if (!companyId || !UUID.test(companyId)) return next();
    const who = await deps.principal(c);
    if (who.kind !== "user") return next();
    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      await requireCapability(deps, c, companyId, "company:read");
      return next();
    }
    const rest = pathAfterCompany(c.req.path, companyId);
    const gate = gateFor(method, rest);
    if (gate.kind === "ungated") return next();
    if (gate.kind === "unmapped") {
      // A path that is not a route at all is a 404, and saying 403 instead would be both wrong and a
      // disclosure: it would tell an unauthorised caller which paths exist. Only a *registered* route with no
      // declared capability is refused here — that is a mistake in this repository, not in the request.
      if (deps.isRegistered && !deps.isRegistered(method, rest)) return next();
      throw new ForbiddenError(`No capability is declared for ${method} ${rest}; add it to ROUTE_CAPABILITIES`, { code: "missing_capability", capability: "unmapped" });
    }
    await requireCapability(deps, c, companyId, gate.capability);
    return next();
  };
}

/**
 * The route's shape, not the request's values: `/companies/<uuid>/tasks/<uuid>` becomes `tasks/{id}`.
 *
 * Rebuilt from the matched Hono pattern where there is one, and from the concrete path otherwise. The ids are
 * replaced by name rather than by position, because `tool-profiles/{id}/entries/{entryId}` has two and they
 * are not interchangeable.
 */
function pathAfterCompany(path: string, companyId: string): string {
  const marker = `/companies/${companyId}`;
  const index = path.indexOf(marker);
  if (index === -1) return COMPANY_ITSELF;
  const rest = path.slice(index + marker.length).replace(/^\//, "");
  // The company row itself — `PATCH /companies/{id}` and `DELETE /companies/{id}` — reaches this guard too,
  // because the mount's `*` matches an empty rest. It needs a name in the table like everything else.
  return rest === "" ? COMPANY_ITSELF : rest;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * Which company-scoped routes the app actually serves, in the table's own spelling.
 *
 * Hono reports its merged route list as `/api/v1/companies/:companyId/tasks/:id`; the table is written in the
 * OpenAPI document's `tasks/{id}`. Converting one into the other here keeps both files readable in their own
 * idiom and leaves exactly one place that knows they differ.
 */
export function registeredCompanyRoutes(routes: readonly { method: string; path: string }[]): (method: string, path: string) => boolean {
  const prefix = "/api/v1/companies/:companyId";
  const known = new Set<string>();
  for (const route of routes) {
    if (route.method === "ALL" || !route.path.startsWith(prefix)) continue;
    const rest = route.path.slice(prefix.length).replace(/^\//, "");
    if (rest.includes("*")) continue;
    known.add(`${route.method.toUpperCase()} ${rest === "" ? COMPANY_ITSELF : rest.replace(/:([A-Za-z0-9_]+)/g, "{$1}")}`);
  }
  // `/api/v1/companies/:id` is the company row, spelled with a different parameter name by its own module.
  for (const route of routes) {
    if (route.path === "/api/v1/companies/:id") known.add(`${route.method.toUpperCase()} ${COMPANY_ITSELF}`);
  }
  return (method, path) => {
    const key = `${method.toUpperCase()} ${path}`;
    if (known.has(key)) return true;
    // The request carries values where the route carries names, so fall back to a shape comparison.
    const segments = path.split("/");
    for (const candidate of known) {
      const [candidateMethod, candidatePath] = candidate.split(" ", 2) as [string, string];
      if (candidateMethod !== method.toUpperCase()) continue;
      const parts = candidatePath.split("/");
      if (parts.length !== segments.length) continue;
      if (parts.every((part, index) => part.startsWith("{") || part === segments[index])) return true;
    }
    return false;
  };
}
