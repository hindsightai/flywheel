import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  Announcement,
  AnnouncementList,
  Attention,
  InboxAgentPolicy,
  ResourceKind,
  ResourceMemberships,
  SetResourceMembership,
  SidebarBadges,
  UpdateInboxAgentPolicy,
} from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AttentionService } from "../services/attention";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AttentionRouteDeps {
  attention: AttentionService;
  principal: PrincipalResolver;
}

const tags = ["Attention"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const notFound = errorResponse("Company not found");

const ResourceParam = z.object({ companyId: z.uuid(), resourceKind: ResourceKind, resourceId: z.uuid() });
const AnnouncementParam = z.object({ id: z.uuid() });

const r = {
  badges: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/sidebar-badges", tags, summary: "Every count the sidebar shows, in one request", request: { params: CompanyIdParam }, responses: { 200: json("Badges", SidebarBadges), 404: notFound } }),
  attention: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/attention", tags, summary: "One feed of everything wanting this person, longest-waiting first", request: { params: CompanyIdParam }, responses: { 200: json("Attention", Attention), 404: notFound } }),
  policy: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/users/me/inbox-agent-policy", tags, summary: "Which agents may put something in your inbox", request: { params: CompanyIdParam }, responses: { 200: json("Policy", InboxAgentPolicy), 404: notFound } }),
  setPolicy: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/users/me/inbox-agent-policy", tags, summary: "Change which agents may put something in your inbox", request: { params: CompanyIdParam, body: { content: { "application/json": { schema: UpdateInboxAgentPolicy } } } }, responses: { 200: json("Policy", InboxAgentPolicy), 404: notFound } }),
  announcements: createRoute({ method: "get", path: "/api/v1/announcements/current", tags, summary: "Anything the instance wants to tell you that you have not dismissed", responses: { 200: json("Announcements", AnnouncementList), 401: errorResponse("Sign in first") } }),
  dismissAnnouncement: createRoute({ method: "post", path: "/api/v1/announcements/{id}/dismiss", tags, summary: "Dismiss an announcement for yourself", request: { params: AnnouncementParam }, responses: { 204: { description: "Dismissed" }, 404: errorResponse("Announcement not found") } }),
  memberships: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/resource-memberships/me", tags, summary: "What you are following", request: { params: CompanyIdParam }, responses: { 200: json("Memberships", ResourceMemberships), 404: notFound } }),
  setMembership: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/resource-memberships/me/{resourceKind}/{resourceId}", tags, summary: "Follow or stop following one thing", request: { params: ResourceParam, body: { content: { "application/json": { schema: SetResourceMembership } } } }, responses: { 200: json("Memberships", ResourceMemberships), 404: notFound } }),
};

export function attentionRoutes(deps: AttentionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const me = (c: Parameters<Parameters<typeof app.openapi>[1]>[0]) => requireUser(deps.principal, c as never);

  app.openapi(r.badges, async (c) => c.json(await deps.attention.badges(c.req.valid("param").companyId, (await me(c)).id), 200));
  app.openapi(r.attention, async (c) => c.json(await deps.attention.attention(c.req.valid("param").companyId, (await me(c)).id), 200));
  app.openapi(r.policy, async (c) => c.json(await deps.attention.policy(c.req.valid("param").companyId, (await me(c)).id), 200));
  app.openapi(r.setPolicy, async (c) => c.json(await deps.attention.setPolicy(c.req.valid("param").companyId, (await me(c)).id, c.req.valid("json")), 200));
  app.openapi(r.announcements, async (c) => c.json({ items: await deps.attention.currentAnnouncements((await me(c)).id) }, 200));
  app.openapi(r.dismissAnnouncement, async (c) => {
    await deps.attention.dismissAnnouncement(c.req.valid("param").id, (await me(c)).id);
    return c.body(null, 204);
  });
  app.openapi(r.memberships, async (c) => c.json(await deps.attention.memberships(c.req.valid("param").companyId, (await me(c)).id), 200));
  app.openapi(r.setMembership, async (c) => {
    const { companyId, resourceKind, resourceId } = c.req.valid("param");
    return c.json(await deps.attention.follow(companyId, (await me(c)).id, resourceKind, resourceId, c.req.valid("json").following), 200);
  });

  // Registered so the schema is a named component even though no route returns one on its own.
  void Announcement;
  return app;
}
