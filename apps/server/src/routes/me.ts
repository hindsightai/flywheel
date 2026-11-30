import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { MeResponse, UpdateProfileRequest, User, UserDirectory, UserProfile, type TenancySlot } from "@hindsight-os/shared";
import { requireCapability } from "../auth/capabilities";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import { findCompanyById, listCompanies } from "../repos/companies";
import { findUserBySlug, listActiveUsers, updateProfile } from "../repos/users";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface MeDeps {
  db: Database;
  /** The person's own view: an agent key is refused with 401. */
  principal: PrincipalResolver;
  /** Which organizations the person sees, and the person's role in each. */
  tenancy: TenancySlot;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const UserSlugParam = z.object({ companyId: z.uuid(), userSlug: z.string().min(1) });

const r = {
  me: createRoute({
    method: "get",
    path: "/api/v1/me",
    tags: ["Me"],
    summary: "The current person, and the organizations the TENANCY slot lets them see",
    responses: { 200: json("Current user", MeResponse), 401: errorResponse("Agent keys cannot read this"), 500: errorResponse("Unexpected failure") },
  }),
  profile: createRoute({
    method: "get",
    path: "/api/v1/me/profile",
    tags: ["Me"],
    summary: "Your own profile",
    responses: { 200: json("Your profile", User), 401: errorResponse("Agent keys cannot read this"), 500: errorResponse("Unexpected failure") },
  }),
  updateProfile: createRoute({
    method: "patch",
    path: "/api/v1/me/profile",
    tags: ["Me"],
    summary: "Change your name, handle, title, bio or timezone. Every screen reads the new name.",
    request: { body: { content: { "application/json": { schema: UpdateProfileRequest } } } },
    responses: { 200: json("Updated", User), 401: errorResponse("Agent keys cannot change this"), 409: errorResponse("That handle is already taken"), 500: errorResponse("Unexpected failure") },
  }),
  directory: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/user-directory",
    tags: ["Me"],
    summary: "Everyone a mention can name",
    request: { params: CompanyIdParam },
    responses: { 200: json("Directory", UserDirectory), 403: errorResponse("Not yours"), 500: errorResponse("Unexpected failure") },
  }),
  userProfile: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/users/{userSlug}/profile",
    tags: ["Me"],
    summary: "One person's profile",
    request: { params: UserSlugParam },
    responses: { 200: json("Profile", UserProfile), 403: errorResponse("Not yours"), 404: errorResponse("No such person here"), 500: errorResponse("Unexpected failure") },
  }),
};

export function meRoutes(deps: MeDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const caps = { db: deps.db, principal: deps.principal, tenancy: deps.tenancy };

  app.openapi(r.me, async (c) => {
    const user = await requireUser(deps.principal, c);
    const every = (await listCompanies(deps.db)).map((row) => ({ id: row.id, slug: row.slug, hindsightBankId: row.hindsightBankId, name: row.name }));
    const visible = await deps.tenancy.organizations(user, every);
    const memberships = [];
    for (const organization of visible) {
      const role = await deps.tenancy.role(user, organization);
      const row = every.find((entry) => entry.id === organization.id);
      if (role && row) memberships.push({ companyId: row.id, companySlug: row.slug, companyName: row.name, role });
    }
    return c.json({ user, memberships }, 200);
  });

  app.openapi(r.profile, async (c) => c.json(await requireUser(deps.principal, c), 200));

  app.openapi(r.updateProfile, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await updateProfile(deps.db, user, c.req.valid("json")), 200);
  });

  app.openapi(r.directory, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:read");
    return c.json({ items: await directoryOf(deps, companyId) }, 200);
  });

  app.openapi(r.userProfile, async (c) => {
    const { companyId, userSlug } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:read");
    const row = await findUserBySlug(deps.db, userSlug);
    const listed = row ? (await directoryOf(deps, companyId)).some((entry) => entry.userId === row.id) : false;
    if (!row || !listed) throw new NotFoundError("Nobody here has that handle");
    // No email: a handle is public inside an organization, an address is not.
    return c.json({ slug: row.slug, displayName: row.displayName, avatarSeed: row.avatarSeed, title: row.title, bio: row.bio, timezone: row.timezone, memberSince: row.createdAt }, 200);
  });

  return app;
}

/** Every person with a role in this organization. The TENANCY slot gives each role. */
async function directoryOf(deps: Pick<MeDeps, "db" | "tenancy">, companyId: string) {
  const company = await findCompanyById(deps.db, companyId);
  if (!company) throw new NotFoundError("Organization not found", { companyId });
  const organization = { id: company.id, slug: company.slug, hindsightBankId: company.hindsightBankId };
  const items = [];
  for (const person of await listActiveUsers(deps.db)) {
    const role = await deps.tenancy.role(person, organization);
    if (role) items.push({ userId: person.id, slug: person.slug, displayName: person.displayName, avatarSeed: person.avatarSeed, title: person.title, role });
  }
  return items;
}
