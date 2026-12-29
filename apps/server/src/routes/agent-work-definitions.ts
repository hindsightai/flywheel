import { authorizeMutation } from "../auth/run-authority";
import type { WorkProductService } from "../services/work-products";
import { ForbiddenError } from "../errors";
import { changeWorkDefinition } from "../services/work-definitions";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@hindsightai/db";
import { ChangeWorkDefinition, ConfigureEvidence, Id, ReconcilePublication, WorkProductDetail, RecordWorkEvidence } from "@hindsightai/shared";
import { createActorResolver, requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TaskService } from "../services/tasks";
import type { TrustService } from "../services/trust";
import { installEvidencePolicy, recordWorkProductEvidence } from "../services/work-evidence";
import { requireLeadWhenAgent } from "../services/team-lead";
import { CompanyScopedIdParam, IdParam } from "./params";
import { errorResponse } from "./responses";

export function agentWorkDefinitionRoutes(deps: { db: Database; workProducts: WorkProductService; principal: PrincipalResolver; tasks: TaskService; trust: TrustService }) {
  const actorOf = createActorResolver(deps.principal);
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(createRoute({
    method: "post", path: "/api/v1/agents/me/work-products/{id}/reconcile-publication",
    tags: ["Agent (work products)"], summary: "Reconcile a release using production evidence or an owner report",
    request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ReconcilePublication } } } },
    responses: {
      200: { description: "Reconciled work product", content: { "application/json": { schema: WorkProductDetail } } },
      403: errorResponse("Owner report or lead assignment unavailable"), 409: errorResponse("Revision or policy mismatch"),
    },
  }), async c => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    if (!p.taskId) throw new ForbiddenError("Reconcile publication from an active task.");
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.workProducts.publication.reconcilePublication(p.companyId, c.req.valid("param").id, c.req.valid("json"),
      { agentId: p.agentId, runId: p.runId, taskId: p.taskId }), 200);
  });
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/agents/me/work-products/{id}/evidence",
      tags: ["Agent (work products)"],
      summary: "Record structured evidence for the final stage",
      request: { params: IdParam, body: { required: true, content: { "application/json": { schema: RecordWorkEvidence } } } },
      responses: {
        200: {
          description: "Observation recorded",
          content: {
            "application/json": {
              schema: z.object({
                workProductId: Id,
                observationId: Id,
                target: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
                taskId: Id,
                completed: z.boolean(),
              }),
            },
          },
        },
        403: errorResponse("Unauthorized reporter"),
        409: errorResponse("Observation conflicts with the current target"),
      },
    }),
    async (c) => {
      const p = requireRun(await requireAgentPrincipal(deps.principal, c));
      return c.json(await recordWorkProductEvidence(deps, p, c.req.valid("param").id, c.req.valid("json")), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/companies/{companyId}/business-functions/{id}/evidence-policies",
      tags: ["Business functions"],
      summary: "Configure the evidence accepted by a final stage",
      request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ConfigureEvidence } } } },
      responses: {
        200: {
          description: "Effective evidence policy",
          content: { "application/json": { schema: z.object({ policyId: Id, version: z.number() }) } },
        },
        403: errorResponse("Only the lead can configure this function"),
        409: errorResponse("Definition changed"),
      },
    }),
    async (c) => {
      const actor = await actorOf(c);
      const { companyId } = c.req.valid("param");
      const businessFunctionId = c.req.valid("param").id;
      const input = c.req.valid("json");
      return c.json(
        await deps.db.transaction(async (tx) => {
          await authorizeMutation(tx, actor, { companyId, functionIds: [businessFunctionId], standing: true });
          await requireLeadWhenAgent(tx, companyId, businessFunctionId, actor, input.reason);
          return installEvidencePolicy(tx, {
            ...input,
            companyId: companyId,
            businessFunctionId,
            actorId: actor.id,
            actorKind: actor.kind,
          });
        }),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/companies/{companyId}/business-functions/{id}/work-definitions",
      tags: ["Business functions"],
      summary: "Read, preview, apply or migrate work type definitions",
      request: {
        params: CompanyScopedIdParam,
        body: { required: true, content: { "application/json": { schema: ChangeWorkDefinition } } },
      },
      responses: {
        200: {
          description: "Work definition or the effect of changing it",
          content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
        },
        409: errorResponse("Version conflict"),
      },
    }),
    async (c) => {
      const actor = await actorOf(c);
      const { companyId } = c.req.valid("param");
      return c.json(
        await deps.db.transaction(async tx => {
          const input = c.req.valid("json");
          const functionId = c.req.valid("param").id;
          if (input.action !== "read" && input.action !== "preview")
            await authorizeMutation(tx, actor, { companyId, functionIds: [functionId], standing: true });
          return changeWorkDefinition(tx, companyId, functionId, actor, input);
        }),
        200,
      );
    },
  );
  return app;
}
