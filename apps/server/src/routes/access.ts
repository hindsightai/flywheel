import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq, inArray } from "drizzle-orm";
import { companies, companyMembers, instanceUserRoles, joinRequests, newId, users, type Database } from "@hindsight-os/db";
import {
  AcceptInviteRequest,
  AcceptInviteResponse,
  ApproveJoinRequest,
  BoardApiKeyList,
  CliAuthResult,
  CompanyAccessList,
  CreateBoardApiKeyRequest,
  CreateCliAuthChallengeRequest,
  CreateInviteRequest,
  CreateJoinRequest,
  CreatedBoardApiKey,
  CreatedCliAuthChallenge,
  CreatedInvite,
  InstanceAdminList,
  InviteLanding,
  InviteList,
  JoinRequestList,
  MemberList,
  SetCompanyAccessRequest,
  UpdateGrantsRequest,
  UpdateMemberRequest,
  UserDirectory,
  UserProfile,
} from "@hindsight-os/shared";
import { requireCapability, requireInstanceAdmin, type CapabilityDeps } from "../auth/capabilities";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import { sessionCookie, wantsSecureCookie } from "../auth/session-tokens";
import type { AppEnv } from "../env";
import { ConflictError, NotFoundError } from "../errors";
import * as members from "../repos/memberships";
import type { createAuthService } from "../services/auth";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AccessRouteDeps {
  db: Database;
  auth: ReturnType<typeof createAuthService>;
  principal: PrincipalResolver;
}

const tags = ["Access"];
const CompanyUserParam = z.object({ companyId: z.uuid(), userId: z.uuid() });
const TokenParam = z.object({ token: z.string().min(1) });
const InviteIdParam = z.object({ inviteId: z.uuid() });
const CompanyRequestParam = z.object({ companyId: z.uuid(), requestId: z.uuid() });
const UserSlugParam = z.object({ companyId: z.uuid(), userSlug: z.string().min(1) });
const KeyIdParam = z.object({ keyId: z.uuid() });
const UserIdParam = z.object({ userId: z.uuid() });
const UserCodeParam = z.object({ userCode: z.string().min(1) });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });

const r = {
  listMembers: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/members", tags, summary: "Who is in this company", request: { params: CompanyIdParam }, responses: { 200: json("Members", MemberList), 403: errorResponse("Not yours"), 500: errorResponse("Unexpected failure") } }),
  updateMember: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/members/{userId}", tags, summary: "Change somebody's role", request: { params: CompanyUserParam, ...body(UpdateMemberRequest) }, responses: { 200: json("Members", MemberList), 403: errorResponse("Not allowed"), 404: errorResponse("Not a member"), 409: errorResponse("That would leave no owner"), 500: errorResponse("Unexpected failure") } }),
  updateGrants: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/members/{userId}/grants", tags, summary: "Grant capabilities on top of a role", request: { params: CompanyUserParam, ...body(UpdateGrantsRequest) }, responses: { 200: json("Members", MemberList), 403: errorResponse("Not allowed"), 404: errorResponse("Not a member"), 500: errorResponse("Unexpected failure") } }),
  archiveMember: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/members/{userId}/archive", tags, summary: "Remove somebody from this company", request: { params: CompanyUserParam }, responses: { 204: { description: "Removed" }, 403: errorResponse("Not allowed"), 404: errorResponse("Not a member"), 409: errorResponse("That would leave no owner"), 500: errorResponse("Unexpected failure") } }),
  directory: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/user-directory", tags, summary: "Everyone a mention can name", request: { params: CompanyIdParam }, responses: { 200: json("Directory", UserDirectory), 403: errorResponse("Not yours"), 500: errorResponse("Unexpected failure") } }),
  profile: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/users/{userSlug}/profile", tags, summary: "One person's profile", request: { params: UserSlugParam }, responses: { 200: json("Profile", UserProfile), 403: errorResponse("Not yours"), 404: errorResponse("No such person here"), 500: errorResponse("Unexpected failure") } }),

  createInvite: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/invites", tags, summary: "Invite somebody to this company", request: { params: CompanyIdParam, ...body(CreateInviteRequest) }, responses: { 201: json("Created", CreatedInvite), 403: errorResponse("Not allowed"), 500: errorResponse("Unexpected failure") } }),
  listInvites: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/invites", tags, summary: "Invitations outstanding", request: { params: CompanyIdParam }, responses: { 200: json("Invites", InviteList), 403: errorResponse("Not allowed"), 500: errorResponse("Unexpected failure") } }),
  revokeInvite: createRoute({ method: "post", path: "/api/v1/invites/{inviteId}/revoke", tags, summary: "Withdraw an invitation", request: { params: InviteIdParam }, responses: { 204: { description: "Withdrawn" }, 403: errorResponse("Not allowed"), 404: errorResponse("Not found"), 500: errorResponse("Unexpected failure") } }),
  inviteLanding: createRoute({ method: "get", path: "/api/v1/invites/{token}", tags, summary: "What an invitation link leads to", request: { params: TokenParam }, responses: { 200: json("Landing", InviteLanding), 404: errorResponse("Not found"), 410: errorResponse("No longer valid"), 500: errorResponse("Unexpected failure") } }),
  acceptInvite: createRoute({ method: "post", path: "/api/v1/invites/{token}/accept", tags, summary: "Accept an invitation, and be signed in", request: { params: TokenParam, ...body(AcceptInviteRequest) }, responses: { 200: json("Accepted", AcceptInviteResponse), 400: errorResponse("Needs a name and a password"), 401: errorResponse("Sign in first"), 404: errorResponse("Not found"), 410: errorResponse("No longer valid"), 500: errorResponse("Unexpected failure") } }),

  listJoinRequests: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/join-requests", tags, summary: "People asking to be let in", request: { params: CompanyIdParam }, responses: { 200: json("Requests", JoinRequestList), 403: errorResponse("Not allowed"), 500: errorResponse("Unexpected failure") } }),
  createJoinRequest: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/join-requests", tags, summary: "Ask to be let in", request: { params: CompanyIdParam, ...body(CreateJoinRequest) }, responses: { 204: { description: "Asked" }, 401: errorResponse("Sign in first"), 409: errorResponse("Already asked"), 500: errorResponse("Unexpected failure") } }),
  approveJoinRequest: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/join-requests/{requestId}/approve", tags, summary: "Let somebody in", request: { params: CompanyRequestParam, ...body(ApproveJoinRequest) }, responses: { 204: { description: "Approved" }, 403: errorResponse("Not allowed"), 404: errorResponse("Not found"), 500: errorResponse("Unexpected failure") } }),
  rejectJoinRequest: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/join-requests/{requestId}/reject", tags, summary: "Decline a request", request: { params: CompanyRequestParam }, responses: { 204: { description: "Declined" }, 403: errorResponse("Not allowed"), 404: errorResponse("Not found"), 500: errorResponse("Unexpected failure") } }),

  listKeys: createRoute({ method: "get", path: "/api/v1/board-api-keys", tags, summary: "Your own API keys", responses: { 200: json("Keys", BoardApiKeyList), 401: errorResponse("Sign in first"), 500: errorResponse("Unexpected failure") } }),
  createKey: createRoute({ method: "post", path: "/api/v1/board-api-keys", tags, summary: "Make an API key that acts as you", request: body(CreateBoardApiKeyRequest), responses: { 201: json("Created", CreatedBoardApiKey), 401: errorResponse("Sign in first"), 500: errorResponse("Unexpected failure") } }),
  revokeKey: createRoute({ method: "delete", path: "/api/v1/board-api-keys/{keyId}", tags, summary: "Revoke one of your keys", request: { params: KeyIdParam }, responses: { 204: { description: "Revoked" }, 401: errorResponse("Sign in first"), 404: errorResponse("Not found"), 500: errorResponse("Unexpected failure") } }),

  startCli: createRoute({ method: "post", path: "/api/v1/cli-auth/challenges", tags, summary: "Start a device login from a terminal", request: body(CreateCliAuthChallengeRequest), responses: { 201: json("Started", CreatedCliAuthChallenge), 500: errorResponse("Unexpected failure") } }),
  collectCli: createRoute({ method: "post", path: "/api/v1/cli-auth/collect", tags, summary: "Collect the approved session, once", request: body(z.object({ deviceCode: z.string().min(1) })), responses: { 200: json("Result", CliAuthResult), 500: errorResponse("Unexpected failure") } }),
  approveCli: createRoute({ method: "post", path: "/api/v1/cli-auth/challenges/{userCode}/approve", tags, summary: "Approve a terminal from a browser", request: { params: UserCodeParam }, responses: { 204: { description: "Approved" }, 401: errorResponse("Sign in first"), 404: errorResponse("Not waiting"), 410: errorResponse("Expired"), 500: errorResponse("Unexpected failure") } }),
  cancelCli: createRoute({ method: "post", path: "/api/v1/cli-auth/challenges/{userCode}/cancel", tags, summary: "Refuse a terminal", request: { params: UserCodeParam }, responses: { 204: { description: "Cancelled" }, 401: errorResponse("Sign in first"), 500: errorResponse("Unexpected failure") } }),

  listAdmins: createRoute({ method: "get", path: "/api/v1/admin/users", tags, summary: "Everyone on this instance", responses: { 200: json("Users", InstanceAdminList), 403: errorResponse("Instance administrators only"), 500: errorResponse("Unexpected failure") } }),
  promote: createRoute({ method: "post", path: "/api/v1/admin/users/{userId}/promote", tags, summary: "Make somebody an instance administrator", request: { params: UserIdParam }, responses: { 204: { description: "Promoted" }, 403: errorResponse("Instance administrators only"), 404: errorResponse("No such person"), 500: errorResponse("Unexpected failure") } }),
  demote: createRoute({ method: "post", path: "/api/v1/admin/users/{userId}/demote", tags, summary: "Take instance administration away", request: { params: UserIdParam }, responses: { 204: { description: "Demoted" }, 403: errorResponse("Instance administrators only"), 409: errorResponse("That would leave no administrator"), 500: errorResponse("Unexpected failure") } }),
  companyAccess: createRoute({ method: "get", path: "/api/v1/admin/users/{userId}/company-access", tags, summary: "Which companies somebody can reach", request: { params: UserIdParam }, responses: { 200: json("Access", CompanyAccessList), 403: errorResponse("Instance administrators only"), 500: errorResponse("Unexpected failure") } }),
  setCompanyAccess: createRoute({ method: "put", path: "/api/v1/admin/users/{userId}/company-access", tags, summary: "Set which companies somebody can reach", request: { params: UserIdParam, ...body(SetCompanyAccessRequest) }, responses: { 200: json("Access", CompanyAccessList), 403: errorResponse("Instance administrators only"), 500: errorResponse("Unexpected failure") } }),
};

export function accessRoutes(deps: AccessRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const caps: CapabilityDeps = { db: deps.db, principal: deps.principal };
  const { db, auth } = deps;

  const listing = (companyId: string) => members.listMembers(db, companyId);

  app.openapi(r.listMembers, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:read");
    return c.json({ items: await listing(companyId) }, 200);
  });

  /**
   * Demoting the last owner is refused, and that is the only rule here that is not a capability check.
   *
   * A company with no owner cannot be administered by anybody, including an instance administrator acting
   * through the product's own surfaces, so the state is unrecoverable from inside the product. Refusing is
   * cheaper than a recovery path nobody will test.
   */
  app.openapi(r.updateMember, async (c) => {
    const { companyId, userId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:manage");
    const standing = await members.findStanding(db, companyId, userId);
    if (!standing) throw new NotFoundError("That person is not a member of this company");
    if (standing.role === "owner" && c.req.valid("json").role !== "owner" && (await members.countOwners(db, companyId)) === 1) {
      throw new ConflictError("This is the only owner; make somebody else an owner first", { code: "last_owner" });
    }
    await members.setRole(db, companyId, userId, c.req.valid("json").role);
    return c.json({ items: await listing(companyId) }, 200);
  });

  app.openapi(r.updateGrants, async (c) => {
    const { companyId, userId } = c.req.valid("param");
    const actor = await requireCapability(caps, c, companyId, "grants:manage");
    if (!(await members.findStanding(db, companyId, userId))) throw new NotFoundError("That person is not a member of this company");
    await members.replaceGrants(db, companyId, userId, c.req.valid("json").grants, actor.user.id, newId);
    return c.json({ items: await listing(companyId) }, 200);
  });

  app.openapi(r.archiveMember, async (c) => {
    const { companyId, userId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:manage");
    const standing = await members.findStanding(db, companyId, userId);
    if (!standing) throw new NotFoundError("That person is not a member of this company");
    if (standing.role === "owner" && (await members.countOwners(db, companyId)) === 1) {
      throw new ConflictError("This is the only owner; make somebody else an owner first", { code: "last_owner" });
    }
    await db.delete(companyMembers).where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)));
    return c.body(null, 204);
  });

  app.openapi(r.directory, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:read");
    const rows = await listing(companyId);
    return c.json({ items: rows.filter((row) => !row.archivedAt).map(({ userId, slug, displayName, avatarSeed, title, role }) => ({ userId, slug, displayName, avatarSeed, title, role })) }, 200);
  });

  app.openapi(r.profile, async (c) => {
    const { companyId, userSlug } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:read");
    const rows = await listing(companyId);
    const match = rows.find((row) => row.slug === userSlug);
    if (!match) throw new NotFoundError("Nobody here has that handle");
    const [row] = await db.select().from(users).where(eq(users.id, match.userId)).limit(1);
    if (!row) throw new NotFoundError("Nobody here has that handle");
    // No email: a handle is public inside a company, an address is not.
    return c.json({ slug: row.slug, displayName: row.displayName, avatarSeed: row.avatarSeed, title: row.title, bio: row.bio, timezone: row.timezone, memberSince: match.createdAt }, 200);
  });

  app.openapi(r.createInvite, async (c) => {
    const { companyId } = c.req.valid("param");
    const actor = await requireCapability(caps, c, companyId, "members:invite");
    return c.json(await auth.createInvite(companyId, c.req.valid("json"), actor.user.id), 201);
  });

  app.openapi(r.listInvites, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:invite");
    // The token is not on `Invite` at all, so a listing cannot leak one however it is rendered.
    return c.json({ items: await auth.listInvites(companyId) }, 200);
  });

  app.openapi(r.revokeInvite, async (c) => {
    const { inviteId } = c.req.valid("param");
    const invite = await auth.findInvite(inviteId);
    if (!invite) throw new NotFoundError("Invite not found");
    await requireCapability(caps, c, invite.companyId ?? "", "members:invite");
    await auth.revokeInvite(inviteId);
    return c.body(null, 204);
  });

  // Unauthenticated on purpose: the token is the credential, and the holder has no account yet.
  app.openapi(r.inviteLanding, async (c) => c.json(await auth.inviteLanding(c.req.valid("param").token), 200));

  app.openapi(r.acceptInvite, async (c) => {
    let actor = null;
    try {
      actor = await requireUser(deps.principal, c);
    } catch {
      actor = null;
    }
    const agent = c.req.header("user-agent") ?? null;
    const { result, token } = await auth.acceptInvite(c.req.valid("param").token, c.req.valid("json"), actor, agent, null);
    // Accepting signs them in, which is the step this removes: no login screen for credentials made a second ago.
    if (token) c.header("set-cookie", sessionCookie(token, { secure: wantsSecureCookie(c.req.url) }));
    return c.json(result, 200);
  });

  app.openapi(r.listJoinRequests, async (c) => {
    const { companyId } = c.req.valid("param");
    await requireCapability(caps, c, companyId, "members:manage");
    const rows = await db
      .select({ request: joinRequests, user: users })
      .from(joinRequests)
      .innerJoin(users, eq(users.id, joinRequests.requestedByUserId))
      .where(eq(joinRequests.companyId, companyId));
    return c.json(
      {
        items: rows.map(({ request, user }) => ({
          id: request.id,
          companyId: request.companyId,
          kind: request.kind,
          requestedBy: { userId: user.id, displayName: user.displayName, email: user.email, avatarSeed: user.avatarSeed },
          note: request.note,
          status: request.status,
          decidedAt: request.decidedAt?.toISOString() ?? null,
          decidedByUserId: request.decidedByUserId,
          createdAt: request.createdAt.toISOString(),
        })),
      },
      200,
    );
  });

  app.openapi(r.createJoinRequest, async (c) => {
    const user = await requireUser(deps.principal, c);
    const { companyId } = c.req.valid("param");
    const input = c.req.valid("json");
    await auth.requestToJoin(companyId, user.id, input.kind, input.note);
    return c.body(null, 204);
  });

  app.openapi(r.approveJoinRequest, async (c) => {
    const { companyId, requestId } = c.req.valid("param");
    const actor = await requireCapability(caps, c, companyId, "members:manage");
    await auth.decideJoinRequest(companyId, requestId, "approved", c.req.valid("json").role, actor.user.id);
    return c.body(null, 204);
  });

  app.openapi(r.rejectJoinRequest, async (c) => {
    const { companyId, requestId } = c.req.valid("param");
    const actor = await requireCapability(caps, c, companyId, "members:manage");
    await auth.decideJoinRequest(companyId, requestId, "rejected", "member", actor.user.id);
    return c.body(null, 204);
  });

  app.openapi(r.listKeys, async (c) => c.json({ items: await auth.listBoardKeys((await requireUser(deps.principal, c)).id) }, 200));

  app.openapi(r.createKey, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await auth.createBoardKey(user.id, c.req.valid("json")), 201);
  });

  app.openapi(r.revokeKey, async (c) => {
    const user = await requireUser(deps.principal, c);
    await auth.revokeBoardKey(user.id, c.req.valid("param").keyId);
    return c.body(null, 204);
  });

  app.openapi(r.startCli, async (c) => {
    const started = await auth.startCliAuth(c.req.valid("json").label);
    return c.json(
      {
        challenge: { id: started.id, userCode: started.userCode, verificationUrl: `${c.req.url.replace(/\/api\/v1\/.*$/, "")}/cli-auth`, expiresAt: started.expiresAt.toISOString(), status: "pending" as const },
        deviceCode: started.deviceCode,
      },
      201,
    );
  });

  app.openapi(r.collectCli, async (c) => c.json(await auth.collectCliAuth(c.req.valid("json").deviceCode), 200));

  app.openapi(r.approveCli, async (c) => {
    const user = await requireUser(deps.principal, c);
    await auth.approveCliAuth(c.req.valid("param").userCode, user.id);
    return c.body(null, 204);
  });

  app.openapi(r.cancelCli, async (c) => {
    await requireUser(deps.principal, c);
    await auth.cancelCliAuth(c.req.valid("param").userCode);
    return c.body(null, 204);
  });

  app.openapi(r.listAdmins, async (c) => {
    await requireInstanceAdmin(caps, c);
    const rows = await db.select().from(users);
    const admins = new Set((await db.select({ userId: instanceUserRoles.userId }).from(instanceUserRoles).where(eq(instanceUserRoles.role, "instance_admin"))).map((row) => row.userId));
    return c.json(
      { items: rows.map((row) => ({ userId: row.id, slug: row.slug, displayName: row.displayName, email: row.email, isInstanceAdmin: admins.has(row.id), createdAt: row.createdAt.toISOString() })) },
      200,
    );
  });

  app.openapi(r.promote, async (c) => {
    await requireInstanceAdmin(caps, c);
    const actor = await requireUser(deps.principal, c);
    const { userId } = c.req.valid("param");
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (!exists) throw new NotFoundError("No such person");
    await db.insert(instanceUserRoles).values({ userId, role: "instance_admin", grantedByUserId: actor.id }).onConflictDoNothing();
    return c.body(null, 204);
  });

  app.openapi(r.demote, async (c) => {
    await requireInstanceAdmin(caps, c);
    const { userId } = c.req.valid("param");
    const all = await db.select({ userId: instanceUserRoles.userId }).from(instanceUserRoles).where(eq(instanceUserRoles.role, "instance_admin"));
    // Same reasoning as the last owner of a company: an instance with no administrator cannot be administered.
    if (all.length <= 1 && all.some((row) => row.userId === userId)) throw new ConflictError("This is the only instance administrator", { code: "last_owner" });
    await db.delete(instanceUserRoles).where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")));
    return c.body(null, 204);
  });

  const accessFor = async (userId: string) => {
    const all = await db.select().from(companies);
    const mine = await db.select({ companyId: companyMembers.companyId, role: companyMembers.role }).from(companyMembers).where(eq(companyMembers.userId, userId));
    const byId = new Map(mine.map((row) => [row.companyId, row.role]));
    return all.map((company) => ({ companyId: company.id, companySlug: company.slug, companyName: company.name, role: byId.get(company.id) ?? null }));
  };

  app.openapi(r.companyAccess, async (c) => {
    await requireInstanceAdmin(caps, c);
    return c.json({ items: await accessFor(c.req.valid("param").userId) }, 200);
  });

  app.openapi(r.setCompanyAccess, async (c) => {
    await requireInstanceAdmin(caps, c);
    const { userId } = c.req.valid("param");
    const { entries } = c.req.valid("json");
    await db.transaction(async (tx) => {
      const removing = entries.filter((entry) => entry.role === null).map((entry) => entry.companyId);
      if (removing.length > 0) await tx.delete(companyMembers).where(and(eq(companyMembers.userId, userId), inArray(companyMembers.companyId, removing)));
      for (const entry of entries) {
        if (entry.role === null) continue;
        await tx.insert(companyMembers).values({ companyId: entry.companyId, userId, role: entry.role }).onConflictDoUpdate({ target: [companyMembers.companyId, companyMembers.userId], set: { role: entry.role } });
      }
    });
    return c.json({ items: await accessFor(userId) }, 200);
  });

  return app;
}
