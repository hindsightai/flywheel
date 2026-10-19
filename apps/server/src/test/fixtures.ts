import type { Run, RunOutcome, RunUsage, WakeReason, WakeupRequest } from "@hindsight-os/shared";
import { RUN_ID_HEADER } from "../auth/current-actor";
import type { TestContext } from "./harness";

export const UNKNOWN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** POST and parse; a non-201 throws so a broken fixture fails at the call site, not three assertions later. */
async function created(ctx: TestContext, path: string, body: unknown) {
  const res = await ctx.request("POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path} failed with ${res.status}: ${await res.text()}`);
  return res.json();
}

export const createCompany = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) => created(ctx, "/api/v1/companies", body);
export const hireAgent = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/agents`, body);
export const createGoal = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/goals`, body);
export const createProject = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/projects`, body);
export const createTask = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/tasks`, body);

// ---- P3: the agent door, the run binding, and the run lifecycle a governance test needs without a tick ----

/** The agent door: a standing key, no run. The governance routes (approvals, hires, interactions) take exactly this. */
export const asAgent = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** An in-run action: the key plus the run binding P2's `requireRun` insists on. */
export const boundAgent = (token: string, runId: string): Record<string, string> => ({ authorization: `Bearer ${token}`, [RUN_ID_HEADER]: runId });

/** A running run for the agent, without a tick: the route-level tests need the binding, not the scheduler. */
export async function startRun(ctx: TestContext, companyId: string, agentId: string, taskId: string | null, invocationSource: WakeReason = "manual"): Promise<Run> {
  const created = await ctx.runtime.runs.create(null, { companyId, agentId, taskId, wakeId: null, invocationSource, harness: "fake" });
  return ctx.runtime.runs.start(created.id);
}

/** Finish a run the way the executor would, so the cost and budget listeners fire. Usage defaults to one priced Opus 5 turn. */
export async function finishRun(
  ctx: TestContext,
  runId: string,
  overrides: Partial<{ status: "completed" | "failed"; usage: RunUsage | null; costCents: number | null; outcome: RunOutcome | null }> = {},
): Promise<Run> {
  // Exactly the `RunUsage` shape in packages/shared: provider, model, inputTokens, outputTokens, cachedInputTokens,
  // cacheWriteTokens. There is no `turns` field — the literal is annotated, so an extra key is an excess-property error.
  const usage: RunUsage = { provider: "anthropic", model: "claude-opus-5", inputTokens: 1_000_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  return ctx.runtime.runs.finish(runId, {
    status: overrides.status ?? "completed",
    exitCode: 0,
    signal: null,
    usage: overrides.usage === undefined ? usage : overrides.usage,
    costCents: overrides.costCents ?? null,
    summary: null,
    outcome: overrides.outcome === undefined ? "advanced" : overrides.outcome,
    effects: null,
    failureCode: null,
    failureMessage: null,
    result: {},
  });
}

/** Every wake row for the agent, newest first, so a test can assert the reason and detail of a wake the server enqueued. */
export async function wakesFor(ctx: TestContext, companyId: string, agentId: string): Promise<WakeupRequest[]> {
  return (await ctx.runtime.wakes.list(companyId, agentId)).items;
}
