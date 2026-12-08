import { Hono } from "hono";
import { FeedbackCitationQuery, Id, RecordFeedbackDecision, ReflectOnLookbacksInput } from "@hindsight-os/shared";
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
  app.get(base, async (c) => {
    const p = await lead(c);
    const { sourceId, effectId, effectKind, cursor } = c.req.query();
    if ([sourceId, effectId, effectKind, cursor].every(value => value === undefined)) return c.json(await store.context(p));
    const selection = FeedbackCitationQuery.safeParse({ sourceId, effect: { id: effectId, kind: effectKind }, cursor });
    if (!selection.success) throw new ValidationError("Select a feedback source and a saved change from this assignment.");
    return c.json(await store.context(p, selection.data));
  });
  app.post(base, async (c) => {
    const p = await lead(c);
    const input = RecordFeedbackDecision.safeParse(await c.req.json());
    if (!input.success) {
      const issue = input.error.issues[0]!;
      const index = issue.path[0] === "changes" && typeof issue.path[1] === "number" ? issue.path[1] + 1 : null;
      throw new ValidationError(index ? `Change ${index}: invalid ${issue.path.slice(2).join(".") || "entry"}.` : "Invalid feedback decision.", { fields: input.error.issues.map(i => ({ path: i.path, message: i.message })) });
    }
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
