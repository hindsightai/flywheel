import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import {
  ChangePasswordRequest,
  ClaimInstanceRequest,
  SessionResponse,
  SignInRequest,
  SignInResponse,
  UpdateProfileRequest,
  User,
} from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import { clearedSessionCookie, sessionCookie, wantsSecureCookie } from "../auth/session-tokens";
import type { AppEnv } from "../env";
import { instanceIsClaimed } from "../repos/auth-sessions";
import type { createAuthService } from "../services/auth";
import { errorResponse } from "./responses";

export interface AuthRouteDeps {
  db: Database;
  auth: ReturnType<typeof createAuthService>;
  principal: PrincipalResolver;
}

const tags = ["Auth"];

const sessionRoute = createRoute({
  method: "get",
  path: "/api/v1/auth/session",
  tags,
  summary: "Who is signed in, and whether this instance needs a password at all",
  responses: {
    200: { description: "The session", content: { "application/json": { schema: SessionResponse } } },
    500: errorResponse("Unexpected failure"),
  },
});

const signInRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/sign-in",
  tags,
  summary: "Sign in with an email and a password",
  request: { body: { content: { "application/json": { schema: SignInRequest } } } },
  responses: {
    200: { description: "Signed in", content: { "application/json": { schema: SignInResponse } } },
    401: errorResponse("That email and password do not match an account"),
    500: errorResponse("Unexpected failure"),
  },
});

const signOutRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/sign-out",
  tags,
  summary: "End this session",
  responses: { 204: { description: "Signed out" }, 500: errorResponse("Unexpected failure") },
});

const claimRoute = createRoute({
  method: "post",
  path: "/api/v1/bootstrap/claim",
  tags,
  summary: "Claim an unclaimed instance: the first account, and the end of local mode",
  request: { body: { content: { "application/json": { schema: ClaimInstanceRequest } } } },
  responses: {
    201: { description: "Claimed and signed in", content: { "application/json": { schema: SignInResponse } } },
    409: errorResponse("Already claimed"),
    500: errorResponse("Unexpected failure"),
  },
});

const passwordRoute = createRoute({
  method: "post",
  path: "/api/v1/auth/password",
  tags,
  summary: "Change your password, ending every other session",
  request: { body: { content: { "application/json": { schema: ChangePasswordRequest } } } },
  responses: {
    204: { description: "Changed" },
    400: errorResponse("The current password is wrong, or there is none"),
    401: errorResponse("Not signed in"),
    500: errorResponse("Unexpected failure"),
  },
});

const profileRoute = createRoute({
  method: "get",
  path: "/api/v1/me/profile",
  tags,
  summary: "Your own profile",
  responses: {
    200: { description: "Your profile", content: { "application/json": { schema: User } } },
    401: errorResponse("Not signed in"),
    500: errorResponse("Unexpected failure"),
  },
});

const updateProfileRoute = createRoute({
  method: "patch",
  path: "/api/v1/me/profile",
  tags,
  summary: "Change your name, handle, title, bio or timezone",
  request: { body: { content: { "application/json": { schema: UpdateProfileRequest } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: User } } },
    401: errorResponse("Not signed in"),
    409: errorResponse("That handle is already taken"),
    500: errorResponse("Unexpected failure"),
  },
});

export function authRoutes(deps: AuthRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const secure = (c: { req: { url: string } }) => wantsSecureCookie(c.req.url);
  const agent = (c: { req: { header: (name: string) => string | undefined } }) => c.req.header("user-agent") ?? null;
  /**
   * The caller's address, for a device listing. Read from the forwarded header when there is one, because the
   * socket address behind a proxy is the proxy. It is a label in a listing and authorizes nothing, which is
   * why trusting a spoofable header here is acceptable and would not be anywhere else.
   */
  const ip = (c: { req: { header: (name: string) => string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  app.openapi(sessionRoute, async (c) => {
    const claimed = await instanceIsClaimed(deps.db);
    // A signed-out caller on a claimed instance is not an error here: "who am I" is the question a page asks
    // before it knows, so this answers null rather than 401.
    let user = null;
    try {
      user = await requireUser(deps.principal, c);
    } catch {
      user = null;
    }
    return c.json({ user, claimed, localMode: !claimed }, 200);
  });

  app.openapi(signInRoute, async (c) => {
    const { user, token } = await deps.auth.signIn(c.req.valid("json"), agent(c), ip(c));
    c.header("set-cookie", sessionCookie(token, { secure: secure(c) }));
    return c.json({ user }, 200);
  });

  app.openapi(signOutRoute, async (c) => {
    // Resolving the principal is what puts the session id on the context; a signed-out caller is a no-op.
    try {
      await requireUser(deps.principal, c);
    } catch {
      // Already signed out. Still clear the cookie, so a stale one does not linger in the browser.
    }
    await deps.auth.signOut(c.get("sessionId"));
    c.header("set-cookie", clearedSessionCookie({ secure: secure(c) }));
    return c.body(null, 204);
  });

  app.openapi(claimRoute, async (c) => {
    const { user, token } = await deps.auth.claimInstance(c.req.valid("json"), agent(c), ip(c));
    c.header("set-cookie", sessionCookie(token, { secure: secure(c) }));
    return c.json({ user }, 201);
  });

  app.openapi(passwordRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    await deps.auth.changePassword(user, c.req.valid("json"), c.get("sessionId"));
    return c.body(null, 204);
  });

  app.openapi(profileRoute, async (c) => c.json(await requireUser(deps.principal, c), 200));

  app.openapi(updateProfileRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.auth.updateProfile(user, c.req.valid("json")), 200);
  });

  return app;
}
