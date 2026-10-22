import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  BundleDecideRequest,
  BundleDecideResult,
  DecideRequest,
  Decision,
  DecisionArchiveProposal,
  DecisionArchiveResult,
  DecisionCreate,
  DecisionList,
  DecisionModelAvailability,
  DecisionModelHistory,
  DecisionModelPut,
  DecisionModelSetting,
  DecisionModelTest,
  DecisionQueue,
  DecisionQueueCreate,
  DecisionQueueList,
  DecisionQueuePatch,
  DecisionRetention,
  DecisionRetentionPatch,
  DecisionStats,
  DecisionStatus,
  DecisionTrainingExample,
  DecisionTrainingExampleCreate,
  DecisionTrainingExampleList,
  DecisionTrainingExamplePatch,
  DecisionTrainingPreview,
  TriageDecision,
} from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { DecisionService } from "../services/decisions";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface DecisionRouteDeps {
  decisions: DecisionService;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["Decisions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const conflict = errorResponse("Already answered");
const invalid = errorResponse("Not one of the options");

/**
 * A queue is addressed by its key, not its id.
 *
 * `/decisions/queues/release-readiness` is a URL people paste to each other; the same page at a uuid is one
 * nobody can say out loud. The key is unique per company, which is what makes that address work.
 */
const QueueParam = z.object({ companyId: z.uuid(), key: z.string().min(1).max(60) });
const QueueItemParam = z.object({ companyId: z.uuid(), key: z.string().min(1).max(60), id: z.uuid() });

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/decisions",
    tags,
    summary: "Open decisions, soonest-needed first, with anything this person snoozed held back until it is due",
    request: { params: CompanyIdParam, query: z.object({ status: z.union([DecisionStatus, z.literal("all")]).default("open"), archived: z.enum(["true", "false"]).default("false") }) },
    responses: { 200: json("Decisions", DecisionList), 404: notFound },
  }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions", tags, summary: "Raise a choice that needs one answer from a person", request: { params: CompanyIdParam, ...body(DecisionCreate) }, responses: { 201: json("Raised", Decision), 404: notFound } }),
  stats: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions/stats", tags, summary: "How many are waiting, how many were answered today, and how long the oldest has waited", request: { params: CompanyIdParam }, responses: { 200: json("Stats", DecisionStats), 404: notFound } }),
  bundle: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions/bundle-decide", tags, summary: "One answer for several questions at once; refused unless every one of them offers that option", request: { params: CompanyIdParam, ...body(BundleDecideRequest) }, responses: { 200: json("Answered", BundleDecideResult), 400: invalid, 404: notFound, 409: conflict } }),
  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions/{id}", tags, summary: "One decision", request: { params: CompanyScopedIdParam }, responses: { 200: json("Decision", Decision), 404: notFound } }),
  decide: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions/{id}/decide", tags, summary: "Answer it, and remember how it was answered", request: { params: CompanyScopedIdParam, ...body(DecideRequest) }, responses: { 200: json("Answered", Decision), 400: invalid, 404: notFound, 409: conflict } }),
  dismiss: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions/{id}/dismiss", tags, summary: "Not a decision after all", request: { params: CompanyScopedIdParam }, responses: { 200: json("Dismissed", Decision), 404: notFound } }),
  cancel: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions/{id}/cancel", tags, summary: "The thing it was about went away", request: { params: CompanyScopedIdParam }, responses: { 200: json("Cancelled", Decision), 404: notFound } }),
  archive: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions/{id}/archive", tags, summary: "Out of the list, still on the record", request: { params: CompanyScopedIdParam }, responses: { 200: json("Archived", Decision), 404: notFound } }),
  revive: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/decisions/{id}/archive", tags, summary: "Back into the list", request: { params: CompanyScopedIdParam }, responses: { 200: json("Back", Decision), 404: notFound } }),
  triage: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/decisions/{id}/triage", tags, summary: "Put it off, or leave yourself a note; per person, never the decision's", request: { params: CompanyScopedIdParam, ...body(TriageDecision) }, responses: { 200: json("Triaged", Decision), 404: notFound } }),
  prior: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions/{id}/prior-answer", tags, summary: "The same question, answered before, or nothing", request: { params: CompanyScopedIdParam }, responses: { 200: json("Prior answer", DecisionTrainingExample.nullable()), 404: notFound } }),

  queues: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decision-queues", tags, summary: "Named places decisions go, with how many are open in each", request: { params: CompanyIdParam }, responses: { 200: json("Queues", DecisionQueueList), 404: notFound } }),
  createQueue: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decision-queues", tags, summary: "A new queue, filled at once from what is already open", request: { params: CompanyIdParam, ...body(DecisionQueueCreate) }, responses: { 201: json("Queue", DecisionQueue), 404: notFound, 409: errorResponse("A queue with that key already exists") } }),
  patchQueue: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/decision-queues/{key}", tags, summary: "Rename a queue, reorder it, or change what lands in it", request: { params: QueueParam, ...body(DecisionQueuePatch) }, responses: { 200: json("Queue", DecisionQueue), 404: notFound } }),
  deleteQueue: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/decision-queues/{key}", tags, summary: "Remove a queue; the decisions in it are untouched", request: { params: QueueParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  queueItems: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decision-queues/{key}/items", tags, summary: "What is in a queue", request: { params: QueueParam }, responses: { 200: json("Decisions", DecisionList), 404: notFound } }),
  addItem: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/decision-queues/{key}/items/{id}", tags, summary: "File a decision here by hand; idempotent", request: { params: QueueItemParam }, responses: { 204: { description: "Filed" }, 404: notFound } }),
  removeItem: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/decision-queues/{key}/items/{id}", tags, summary: "Take it out of this queue", request: { params: QueueItemParam }, responses: { 204: { description: "Removed" }, 404: notFound } }),
  reseed: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decision-queues/{key}/reseed", tags, summary: "Run the queue's rule over everything open again; adds, never removes", request: { params: QueueParam }, responses: { 200: json("Queue", DecisionQueue), 404: notFound } }),

  retention: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions-retention", tags, summary: "How long answered decisions keep filling the list", request: { params: CompanyIdParam }, responses: { 200: json("Policy", DecisionRetention), 404: notFound } }),
  patchRetention: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/decisions-retention", tags, summary: "Change the horizon, or let it archive on its own", request: { params: CompanyIdParam, ...body(DecisionRetentionPatch) }, responses: { 200: json("Policy", DecisionRetention), 404: notFound } }),
  proposal: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions-retention/proposal", tags, summary: "What archiving by the policy would do, so a person can agree to it", request: { params: CompanyIdParam }, responses: { 200: json("Proposal", DecisionArchiveProposal), 404: notFound } }),
  applyProposal: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions-retention/archive", tags, summary: "Archive everything past the horizon", request: { params: CompanyIdParam }, responses: { 200: json("Archived", DecisionArchiveResult), 404: notFound } }),

  model: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions-model", tags, summary: "Which harness writes the one-line summary, or nothing, which is the default and works", request: { params: CompanyIdParam }, responses: { 200: json("Setting", DecisionModelSetting), 404: notFound } }),
  putModel: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/decisions-model", tags, summary: "Choose one of the harnesses this instance already has", request: { params: CompanyIdParam, ...body(DecisionModelPut) }, responses: { 200: json("Setting", DecisionModelSetting), 400: errorResponse("This instance has no such harness"), 404: notFound } }),
  modelAvailability: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions-model/availability", tags, summary: "What could be chosen, and which of those are ready", request: { params: CompanyIdParam }, responses: { 200: json("Availability", DecisionModelAvailability), 404: notFound } }),
  testModel: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decisions-model/test", tags, summary: "Whether the chosen harness could summarise anything right now", request: { params: CompanyIdParam }, responses: { 200: json("Test", DecisionModelTest), 404: notFound } }),
  modelHistory: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decisions-model/history", tags, summary: "Every choice, newest first", request: { params: CompanyIdParam }, responses: { 200: json("History", DecisionModelHistory), 404: notFound } }),

  examples: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decision-examples", tags, summary: "How decisions were answered, kept so the same question can be answered the same way", request: { params: CompanyIdParam }, responses: { 200: json("Examples", DecisionTrainingExampleList), 404: notFound } }),
  createExample: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/decision-examples", tags, summary: "Write down an answer by hand, for a question nobody has been asked yet", request: { params: CompanyIdParam, ...body(DecisionTrainingExampleCreate) }, responses: { 201: json("Example", DecisionTrainingExample), 404: notFound } }),
  previewExport: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decision-examples/preview", tags, summary: "The first few lines of the export", request: { params: CompanyIdParam }, responses: { 200: json("Preview", DecisionTrainingPreview), 404: notFound } }),
  exportExamples: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/decision-examples/export.jsonl",
    tags,
    summary: "Every example as JSON Lines, oldest first",
    request: { params: CompanyIdParam },
    responses: { 200: { description: "JSON Lines" }, 404: notFound },
  }),
  getExample: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/decision-examples/{id}", tags, summary: "One example", request: { params: CompanyScopedIdParam }, responses: { 200: json("Example", DecisionTrainingExample), 404: notFound } }),
  patchExample: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/decision-examples/{id}", tags, summary: "Correct what was remembered", request: { params: CompanyScopedIdParam, ...body(DecisionTrainingExamplePatch) }, responses: { 200: json("Example", DecisionTrainingExample), 404: notFound } }),
  deleteExample: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/decision-examples/{id}", tags, summary: "Forget one", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Forgotten" }, 404: notFound } }),
};

export function decisionRoutes(deps: DecisionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { decisions } = deps;
  const userId = async (c: Parameters<PrincipalResolver>[0]) => (await requireUser(deps.principal, c)).id;

  app.openapi(r.list, async (c) => {
    const { companyId } = c.req.valid("param");
    const { status, archived } = c.req.valid("query");
    return c.json({ items: await decisions.list(companyId, await userId(c), { status, includeArchived: archived === "true" }) }, 200);
  });
  app.openapi(r.create, async (c) => c.json(await decisions.create(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(r.stats, async (c) => c.json(await decisions.stats(c.req.valid("param").companyId), 200));
  app.openapi(r.bundle, async (c) => c.json({ decided: await decisions.bundleDecide(c.req.valid("param").companyId, c.req.valid("json"), await userId(c)) }, 200));
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.get(companyId, id, await userId(c)), 200);
  });
  app.openapi(r.decide, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.decide(companyId, id, c.req.valid("json"), await userId(c)), 200);
  });
  app.openapi(r.dismiss, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.close(companyId, id, "dismissed"), 200);
  });
  app.openapi(r.cancel, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.close(companyId, id, "cancelled"), 200);
  });
  app.openapi(r.archive, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.archive(companyId, id, true), 200);
  });
  app.openapi(r.revive, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.archive(companyId, id, false), 200);
  });
  app.openapi(r.triage, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.triage(companyId, id, await userId(c), c.req.valid("json")), 200);
  });
  app.openapi(r.prior, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const decision = await decisions.get(companyId, id, await userId(c));
    return c.json(await decisions.priorAnswer(companyId, decision.title), 200);
  });

  app.openapi(r.queues, async (c) => c.json({ items: await decisions.queues(c.req.valid("param").companyId) }, 200));
  app.openapi(r.createQueue, async (c) => c.json(await decisions.createQueue(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.patchQueue, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json(await decisions.patchQueue(companyId, key, c.req.valid("json")), 200);
  });
  app.openapi(r.deleteQueue, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await decisions.deleteQueue(companyId, key);
    return c.body(null, 204);
  });
  app.openapi(r.queueItems, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json({ items: await decisions.queueItems(companyId, key, await userId(c)) }, 200);
  });
  app.openapi(r.addItem, async (c) => {
    const { companyId, key, id } = c.req.valid("param");
    await decisions.addToQueue(companyId, key, id);
    return c.body(null, 204);
  });
  app.openapi(r.removeItem, async (c) => {
    const { companyId, key, id } = c.req.valid("param");
    await decisions.removeFromQueue(companyId, key, id);
    return c.body(null, 204);
  });
  app.openapi(r.reseed, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json(await decisions.reseedQueue(companyId, key), 200);
  });

  app.openapi(r.retention, async (c) => c.json(await decisions.retention(c.req.valid("param").companyId), 200));
  app.openapi(r.patchRetention, async (c) => c.json(await decisions.patchRetention(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(r.proposal, async (c) => c.json(await decisions.archiveProposal(c.req.valid("param").companyId), 200));
  app.openapi(r.applyProposal, async (c) => c.json({ archived: await decisions.archivePastHorizon(c.req.valid("param").companyId) }, 200));

  app.openapi(r.model, async (c) => c.json({ current: await decisions.model(c.req.valid("param").companyId) }, 200));
  app.openapi(r.putModel, async (c) => c.json({ current: await decisions.putModel(c.req.valid("param").companyId, c.req.valid("json"), await userId(c)) }, 200));
  app.openapi(r.modelAvailability, async (c) => c.json(await decisions.modelAvailability(), 200));
  app.openapi(r.testModel, async (c) => c.json(await decisions.testModel(c.req.valid("param").companyId), 200));
  app.openapi(r.modelHistory, async (c) => c.json({ items: await decisions.modelHistory(c.req.valid("param").companyId) }, 200));

  app.openapi(r.examples, async (c) => c.json({ items: await decisions.trainingExamples(c.req.valid("param").companyId) }, 200));
  app.openapi(r.createExample, async (c) => c.json(await decisions.createTrainingExample(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.previewExport, async (c) => c.json(await decisions.previewExport(c.req.valid("param").companyId), 200));
  app.openapi(r.exportExamples, async (c) => {
    const body = await decisions.exportJsonl(c.req.valid("param").companyId);
    // Named, and a download: a browser that rendered this inline would show one long line of JSON.
    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("content-disposition", 'attachment; filename="decision-examples.jsonl"');
    return c.body(body, 200);
  });
  app.openapi(r.getExample, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.getTrainingExample(companyId, id), 200);
  });
  app.openapi(r.patchExample, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await decisions.patchTrainingExample(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(r.deleteExample, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await decisions.deleteTrainingExample(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
