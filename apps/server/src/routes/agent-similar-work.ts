import { authorizeMutation } from "../auth/run-authority";
import { producerOf } from "../repos/task-results";

import { roleIn } from "../auth/capabilities";
import type { TenancySlot } from "@hindsightai/shared";
import type { WorkProductService } from "../services/work-products";
import { registerWorkMemoryReceiptRoute } from "./work-memory-receipts";
import type { Context } from "hono";
import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { z } from "zod";
import { and, eq, desc, inArray, isNull, isNotNull } from "drizzle-orm";
import { type Database, type Executor, documents, tasks, teams, workProductMemoryCases as cases } from "@hindsightai/db";
import {
  FindSimilarWorkInput,
  Id,
  WorkMemorySettings,
  WORK_PRODUCT_DELIVERABLE_KEY,
  SubmitWorkMemory,
  WorkMemoryPolicy,
} from "@hindsightai/shared";
import { requireAgentPrincipal, requireRun, requireUser, type AgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import { mailRecipient } from "../repos/mail-recipient";
import type { DocumentService } from "../services/documents";
import { findWorkProduct } from "../repos/work-products";
import { submitWorkMemoryWithin, getWorkMemoryPolicy } from "../services/work-product-memory";
import { accountSource, memoryContext } from "../services/work-product-memory-evidence";
import { authorizedWorkAssignment, type createWorkProductMemorySearch } from "../services/work-product-memory-search";
import type { createWorkMemorySettings } from "../services/work-memory-settings";
import type { TrustService } from "../services/trust";

async function body<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.output<S>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join(". "));
  return parsed.data;
}
function id(value: string | undefined) {
  if (!Id.safeParse(value).success) throw new ValidationError("Invalid identifier.");
  return value!;
}

export function similarWorkRoutes(
  db: Database,
  principal: PrincipalResolver,
  trust: TrustService,
  documentService: DocumentService,
  search: ReturnType<typeof createWorkProductMemorySearch>,
  settings: ReturnType<typeof createWorkMemorySettings>,
  tenancy: TenancySlot,
  workProducts: Pick<WorkProductService, "recordReceipt">,
) {
  const app = new OpenAPIHono<AppEnv>();
  registerWorkMemoryReceiptRoute(app, db, principal, workProducts);
  const base = "/api/v1/agents/me/similar-work";
  async function agent(c: Context<AppEnv>) {
    const p = requireRun(await requireAgentPrincipal(principal, c));
    // Team-wide memory can contain evidence originating outside the current task.
    await trust.assertInsideBoundary(p, {});
    if (await trust.sourceTrustFor(db, p.companyId, p.agentId, p.runId))
      throw new ForbiddenError("Reviewed assignments cannot access team-wide work memory.");
    return p;
  }
  async function writable(tx: Executor, p: AgentPrincipal & { runId: string }, workProductId: string) {
    const scope = await authorizedWorkAssignment(tx, p);
    const work = await findWorkProduct(tx, p.companyId, workProductId);
    const owns = scope.currentWorkProductId ? scope.currentWorkProductId === workProductId :
      scope.lead || (work?.createdByTaskId === scope.task.id && (await producerOf(tx, p.companyId, work.id))?.mode === "assignment");
    if (!work || scope.functionId !== work.businessFunctionId || !owns)
      throw new ForbiddenError("This work product is outside your assignment.");
    return { scope, work };
  }
  app.post(base, async (c) => c.json(await search.find(await agent(c), await body(c, FindSimilarWorkInput))));
  app.get(base + "/:workId", async (c) => c.json(await search.open(await agent(c), id(c.req.param("workId")))));
  app.get(base + "/:workId/context", async (c) => {
    const p = await agent(c);
    const workId = id(c.req.param("workId"));
    const { scope, work } = await writable(db, p, workId);
    const { policy } = await getWorkMemoryPolicy(db, p.companyId, work.typeId);
    const [current] = await db
      .select({ revision: cases.desiredRevision, status: cases.status })
      .from(cases)
      .innerJoin(teams, and(eq(teams.id, cases.teamId), eq(teams.hindsightBankId, cases.bankId)))
      .where(and(eq(cases.companyId, p.companyId), eq(cases.teamId, scope.teamId), eq(cases.workProductId, workId)))
      .orderBy(desc(cases.desiredRevision))
      .limit(1);
    const sources = await db
      .select({ key: documents.key, revisionId: documents.currentRevisionId })
      .from(documents)
      .where(
        and(
          eq(documents.companyId, p.companyId),
          eq(documents.ownerKind, "work_product"),
          eq(documents.ownerId, workId),
          isNull(documents.sourceTrust),
          isNotNull(documents.currentRevisionId),
          inArray(documents.key, [WORK_PRODUCT_DELIVERABLE_KEY, "team-case-summary"]),
        ),
      );
    const context = await memoryContext(db, workId);
    const visibleSources = context
      ? (
          await Promise.all(
            sources.map(async (source) => (source.revisionId && (await accountSource(db, context, source.revisionId)) ? source : null)),
          )
        ).filter((source) => source !== null)
      : [];
    return c.json({ policy, revision: current?.revision ?? 0, status: current?.status ?? "new", sources: visibleSources });
  });
  app.post(base + "/:workId/source", async (c) => {
    const p = await agent(c);
    const workId = id(c.req.param("workId"));
    const input = await body(c, z.strictObject({ text: z.string().trim().min(1).max(4000), expectedRevisionId: Id.nullable() }));
    return c.json(
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, p, { companyId: p.companyId, productIds: [workId] });
        const { scope, work } = await writable(tx, p, workId);
        const { policy } = await getWorkMemoryPolicy(tx, p.companyId, work.typeId);
        if (policy.mode === "disabled") throw new ConflictError("Past work memory is off for this type.");
        const [publicTask] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.id, scope.task.id), isNull(tasks.conversationAgentId), isNull(mailRecipient)));
        if (!publicTask) throw new ForbiddenError("A private assignment cannot write a team case summary.");
        const [existing] = await tx
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.companyId, p.companyId),
              eq(documents.ownerId, workId),
              eq(documents.ownerKind, "work_product"),
              eq(documents.key, "team-case-summary"),
            ),
          );
        const context = existing?.currentRevisionId ? await memoryContext(tx, workId) : null;
        if (
          existing?.sourceTrust ||
          (existing?.currentRevisionId && (!context || !(await accountSource(tx, context, existing.currentRevisionId))))
        )
          throw new ForbiddenError("The case source is restricted.");
        if ((existing?.currentRevisionId ?? null) !== input.expectedRevisionId)
          throw new ConflictError("The source changed. Read the current revision first.");
        const result = await documentService.upsertWithin(
          tx,
          p.companyId,
          { ownerKind: "work_product", ownerId: workId, key: "team-case-summary", title: "Team case summary", body: input.text },
          { kind: "agent", id: p.agentId, runId: p.runId },
          { taskId: scope.task.id },
        );
        return { documentId: result.row.id, revisionId: result.row.currentRevisionId };
      }),
    );
  });
  app.post(base + "/:workId/summary", async (c) => {
    const p = await agent(c);
    const workProductId = id(c.req.param("workId"));
    const input = await body(c, SubmitWorkMemory);
    return c.json(
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, p, { companyId: p.companyId, productIds: [workProductId] });
        const { scope } = await writable(tx, p, workProductId);
        return submitWorkMemoryWithin(tx, { companyId: p.companyId, workProductId, actorId: p.agentId, isLead: scope.lead }, input);
      }),
    );
  });
  const config = "/api/v1/companies/{companyId}/business-functions/{id}/work-memory/{typeId}";
  const params = z.object({ companyId: Id, id: Id, typeId: Id });
  const responses = {
    200: { description: "Capture settings for this installed work type", content: { "application/json": { schema: WorkMemorySettings } } },
  };
  app.openapi(createRoute({ method: "get", path: config, tags: ["Business functions"], request: { params }, responses }), async (c) => {
    await requireUser(principal, c);
    const { companyId, id: functionId, typeId } = c.req.valid("param");
    return c.json(await settings.read(companyId, functionId, typeId), 200);
  });
  app.openapi(
    createRoute({
      method: "put",
      path: config,
      tags: ["Business functions"],
      request: { params, body: { required: true, content: { "application/json": { schema: WorkMemoryPolicy } } } },
      responses,
    }),
    async (c) => {
      await requireUser(principal, c);
      const { companyId, id: functionId, typeId } = c.req.valid("param");
      return c.json(await settings.write(companyId, functionId, typeId, c.req.valid("json")), 200);
    },
  );
  app.openapi(createRoute({
    method: "post", path: `${config}/reconnect` as const, tags: ["Business functions"], request: { params,
      body: { required: true, content: { "application/json": { schema: z.object({
        mode: z.enum(["same_bank", "replacement"]), confirmation: z.string().regex(/^[a-f0-9]{64}$/),
      }) } } } }, responses,
  }), async c => {
    const user = await requireUser(principal, c);
    const { companyId, id: functionId, typeId } = c.req.valid("param");
    if (await roleIn({ db, tenancy }, user, companyId) !== "owner")
      throw new ForbiddenError("The organization owner confirms a team memory destination.");
    return c.json(await settings.reconnect(companyId, functionId, typeId, c.req.valid("json")), 200);
  });
  return app;
}
