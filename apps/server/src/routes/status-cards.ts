import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  StatusCard,
  StatusCardCreate,
  StatusCardList,
  StatusCardPatch,
  StatusCardRefresh,
  SummaryScopeKind,
  SummarySlot,
  SummarySlotRevisionList,
  WriteSummarySlot,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { StatusCardService } from "../services/status-cards";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface StatusCardRouteDeps {
  statusCards: StatusCardService;
  currentActor: CurrentActorResolver;
}

const tags = ["Status"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");

/**
 * A slot is addressed by its scope and its key, both in the path.
 *
 * `scopeId` is a path segment rather than a query parameter, including for the company scope where it is
 * the word `company` repeated — a slot's address is a thing people link to, and an address with an optional
 * part has two spellings for one resource.
 */
const SlotParam = z.object({ companyId: z.uuid(), scopeKind: SummaryScopeKind, scopeId: z.string().min(1), slotKey: z.string().min(1).max(60) });

const r = {
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/status-cards", tags, summary: "The organization's status cards", request: { params: CompanyIdParam, query: z.object({ archived: z.enum(["true", "false"]).default("false") }) }, responses: { 200: json("Cards", StatusCardList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/status-cards", tags, summary: "Watch some work", request: { params: CompanyIdParam, ...body(StatusCardCreate) }, responses: { 201: json("Card", StatusCard), 404: notFound } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/status-cards/{id}", tags, summary: "One card, with what changed", request: { params: CompanyScopedIdParam }, responses: { 200: json("Card", StatusCard), 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/status-cards/{id}", tags, summary: "Change what a card watches or says", request: { params: CompanyScopedIdParam, ...body(StatusCardPatch) }, responses: { 200: json("Card", StatusCard), 404: notFound } }),
  archive: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/status-cards/{id}", tags, summary: "Stop watching", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Archived" }, 404: notFound } }),
  refresh: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/status-cards/{id}/refresh", tags, summary: "Look again and record what moved", request: { params: CompanyScopedIdParam }, responses: { 200: json("Refreshed", StatusCardRefresh), 404: notFound } }),
  summary: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/status-cards/{id}/summary", tags, summary: "Write the card's prose", request: { params: CompanyScopedIdParam, ...body(WriteSummarySlot) }, responses: { 200: json("Card", StatusCard), 404: notFound } }),

  slot: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/summaries/{scopeKind}/{scopeId}/{slotKey}", tags, summary: "A written summary, or an empty one", request: { params: SlotParam }, responses: { 200: json("Slot", SummarySlot), 404: notFound } }),
  writeSlot: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/summaries/{scopeKind}/{scopeId}/{slotKey}", tags, summary: "Write a summary, keeping the last as a revision", request: { params: SlotParam, ...body(WriteSummarySlot) }, responses: { 200: json("Slot", SummarySlot), 404: notFound } }),
  slotRevisions: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/summaries/{scopeKind}/{scopeId}/{slotKey}/revisions", tags, summary: "Every version, newest first", request: { params: SlotParam }, responses: { 200: json("Revisions", SummarySlotRevisionList), 404: notFound } }),
};

/** The company scope has no id of its own; the segment carries the word and resolves to null. */
const scopeIdOf = (scopeKind: string, scopeId: string): string | null => (scopeKind === "company" ? null : scopeId);

export function statusCardRoutes(deps: StatusCardRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { statusCards } = deps;

  app.openapi(r.list, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await statusCards.list(companyId, c.req.valid("query").archived === "true") }, 200);
  });

  app.openapi(r.create, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await statusCards.create(companyId, c.req.valid("json"), await deps.currentActor(c)), 201);
  });

  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await statusCards.get(companyId, id), 200);
  });

  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await statusCards.patch(companyId, id, c.req.valid("json")), 200);
  });

  app.openapi(r.archive, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await statusCards.archive(companyId, id);
    return c.body(null, 204);
  });

  app.openapi(r.refresh, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { changed } = await statusCards.refresh(companyId, id);
    return c.json({ card: await statusCards.get(companyId, id), changed }, 200);
  });

  app.openapi(r.summary, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await statusCards.writeSummary(companyId, id, c.req.valid("json").body), 200);
  });

  app.openapi(r.slot, async (c) => {
    const { companyId, scopeKind, scopeId, slotKey } = c.req.valid("param");
    return c.json(await statusCards.slot(companyId, scopeKind, scopeIdOf(scopeKind, scopeId), slotKey), 200);
  });

  app.openapi(r.writeSlot, async (c) => {
    const { companyId, scopeKind, scopeId, slotKey } = c.req.valid("param");
    return c.json(await statusCards.writeSlot(companyId, scopeKind, scopeIdOf(scopeKind, scopeId), slotKey, c.req.valid("json").body), 200);
  });

  app.openapi(r.slotRevisions, async (c) => {
    const { companyId, scopeKind, scopeId, slotKey } = c.req.valid("param");
    return c.json({ items: await statusCards.slotRevisions(companyId, scopeKind, scopeIdOf(scopeKind, scopeId), slotKey) }, 200);
  });

  return app;
}
