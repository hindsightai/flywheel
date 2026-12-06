import { Hono } from "hono";
import { Id, RecordFeedbackDecision, ReflectOnLookbacksInput } from "@hindsight-os/shared";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { createFeedbackDecisionStore } from "../services/feedback-decisions";
import type { TrustService } from "../services/trust";
import { ValidationError } from "../errors";

export function feedbackDecisionRoutes(
  principal: PrincipalResolver,
  trust: TrustService,
  store: ReturnType<typeof createFeedbackDecisionStore>,
) {
  const app = new Hono<AppEnv>();
  const base = "/api/v1/agents/me/feedback-decisions";
  const lead = async (c: Parameters<typeof requireAgentPrincipal>[1]) => {
    const p = requireRun(await requireAgentPrincipal(principal, c));
    await trust.assertInsideBoundary(p, { taskId: p.taskId });
    return p;
  };
  app.get(base, async (c) => c.json(await store.context(await lead(c))));
  app.post(base, async (c) => {
    const p = await lead(c);
    const input = RecordFeedbackDecision.safeParse(await c.req.json());
    if (!input.success) throw new ValidationError("Invalid feedback decision.");
    return c.json(await store.record(p, input.data));
  });
  app.post(base + "/reflect", async (c) => {
    const p = await lead(c);
    const input = ReflectOnLookbacksInput.safeParse(await c.req.json());
    if (!input.success) throw new ValidationError("Give a question and installed stage IDs.");
    return c.json(await store.reflect(p, input.data));
  });
  app.get(base + "/:id/:revision", async (c) => {
    const p = await lead(c);
    const id = Id.safeParse(c.req.param("id"));
    const revision = z.coerce.number().int().positive().safeParse(c.req.param("revision"));
    if (!id.success || !revision.success) throw new ValidationError("Invalid decision revision.");
    const entry = c.req.query("entryId");
    if (entry && !Id.safeParse(entry).success) throw new ValidationError("Invalid change entry.");
    return c.json(entry ? await store.evidence(p, id.data, revision.data, entry) : await store.source(p, id.data, revision.data));
  });
  return app;
}
