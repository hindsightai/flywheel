import { executionForTask } from "../../src/services/assignment-delivery";
import { connectionGrants, deliverableTypes, newId, taskInteractions, pipelineStages, rules, toolApplications, toolConnections, workProducts } from "@hindsightai/db";
import { and, eq, isNull, or } from "drizzle-orm";
import type { Run, RunOutcome, RunUsage, Task, WakeReason, WakeupRequest } from "@hindsightai/shared";
import { RUN_ID_HEADER } from "../../src/auth/current-actor";
import type { TestContext } from "./harness";

export const UNKNOWN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** The revision a test agent read before preparing its next canonical edit. */
export async function deliverableBase(ctx: TestContext, key: Record<string, string>, workProductId?: string) {
  const url = "/api/v1/agents/me/deliverable" + (workProductId ? `?workProductId=${workProductId}` : "");
  const read = await ctx.request("GET", url, undefined, key);
  if (!read.ok) throw new Error(await read.text());
  const { bodyRevisionId } = await read.json() as { bodyRevisionId: string | null };
  return { baseRevisionId: bodyRevisionId, operationId: newId() };
}

/** POST and parse; a non-201 throws so a broken fixture fails at the call site, not three assertions later. */
async function created(ctx: TestContext, path: string, body: unknown) {
  const res = await ctx.request("POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path} failed with ${res.status}: ${await res.text()}`);
  return res.json();
}

/** A company, exactly as the route makes one: no agents, no tasks, one month budget. */
export const createCompany = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) =>
  created(ctx, "/api/v1/companies", body) as Promise<{ id: string; slug: string }>;

export const hireAgent = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/agents`, body);
export const createTask = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/tasks`, body);

/** P2: a team, and the business function one team owns. A function needs a team, so the team comes first. */
export const createTeam = (ctx: TestContext, companyId: string, body: Record<string, unknown> = { name: "Media Network", slug: "media-network" }) =>
  created(ctx, `/api/v1/companies/${companyId}/teams`, body) as Promise<{ id: string; slug: string; agentIds: string[] }>;

export const createBusinessFunction = (ctx: TestContext, companyId: string, body: Record<string, unknown>) =>
  created(ctx, `/api/v1/companies/${companyId}/business-functions`, body) as Promise<{ id: string; slug: string; deliverableTypes: Array<{ id: string; key: string }> }>;

/**
 * A function made by hand gets the standard guardrails and the organization guardrails. A test that writes its own
 * rules and reads one hold at a time deletes them here, so no guardrail holds an act the test does not name.
 */
export async function deleteFunctionAndOrganizationGuardrails(ctx: TestContext, companyId: string, functionId: string): Promise<void> {
  await ctx.db.delete(rules).where(and(eq(rules.companyId, companyId), eq(rules.source, "guardrail"), or(eq(rules.businessFunctionId, functionId), isNull(rules.businessFunctionId))));
}

/** A function made by hand, with no guardrail. See `deleteFunctionAndOrganizationGuardrails`. */
export async function createBusinessFunctionWithNoGuardrails(ctx: TestContext, companyId: string, body: Record<string, unknown>) {
  const made = await createBusinessFunction(ctx, companyId, body);
  await deleteFunctionAndOrganizationGuardrails(ctx, companyId, made.id);
  return made;
}

// ---- Spec 2026-11-03: work products carry the type, the fields and the stage ----

/**
 * Give a type its stages, in order. Each stage leads to the next, and the last stage is terminal. `edges` adds
 * more transitions by stage key, such as a second way forward. Answers the stage ids by key.
 */
export async function stagesForType(
  ctx: TestContext,
  companyId: string,
  typeId: string,
  stages: Array<{ key: string; name?: string; ownerAgentId?: string | null; description?: string }>,
  edges: Array<[string, string]> = [],
): Promise<Map<string, string>> {
  const pipeline = await ctx.services.pipelines.createPipeline(
    companyId,
    {
      key: `stages-${typeId.slice(-8)}`,
      name: "Stages",
      description: "",
      intakeForm: [],
      stages: stages.map((stage, index) => ({ key: stage.key, name: stage.name ?? stage.key, description: stage.description ?? "", ownerAgentId: stage.ownerAgentId ?? null, isTerminal: index === stages.length - 1, slaMinutes: null, position: index })),
    },
    { kind: "user", id: ctx.operator.id },
  );
  const ids = new Map(pipeline.stages.map((stage) => [stage.key, stage.id]));
  const pairs: Array<[string, string]> = [...stages.slice(0, -1).map((stage, index): [string, string] => [stage.key, stages[index + 1]!.key]), ...edges];
  await ctx.services.pipelines.putTransitions(companyId, pipeline.id, pairs.map(([from, to]) => ({ fromStageId: ids.get(from)!, toStageId: ids.get(to)! })));
  await ctx.db.update(deliverableTypes).set({ pipelineId: pipeline.id }).where(eq(deliverableTypes.id, typeId));
  return ids;
}

/** The task of the first stage, as a person or an agent writes it with a new work product. */
export const FIRST_TASK = { title: "Start the work", description: "Read the brief first." } as const;

/** `FIRST_TASK` when the first stage of the type has an owner, else null: a new work product of such a type takes no task. */
export async function firstTaskOf(ctx: TestContext, typeId: string): Promise<typeof FIRST_TASK | null> {
  const [first] = await ctx.db
    .select({ ownerAgentId: pipelineStages.ownerAgentId })
    .from(deliverableTypes)
    .innerJoin(pipelineStages, eq(pipelineStages.pipelineId, deliverableTypes.pipelineId))
    .where(eq(deliverableTypes.id, typeId))
    .orderBy(pipelineStages.position, pipelineStages.key)
    .limit(1);
  return first?.ownerAgentId ? FIRST_TASK : null;
}

/**
 * A work product a person made, in the first stage of its type. Answers it and the task of its first stage.
 *
 * `task` adds a task of the work product through the route, with that body. A type with no stages opens no task,
 * so a test that needs one passes it. The answer's `task` is then that task.
 */
export async function aWorkProduct(ctx: TestContext, companyId: string, input: { functionId: string; typeId: string; title: string; fields?: Record<string, unknown>; task?: Record<string, unknown> }) {
  const firstTask = await firstTaskOf(ctx, input.typeId);
  const outcome = await ctx.db.transaction((tx) =>
    ctx.services.workProducts.createWithin(tx, { companyId, functionId: input.functionId, typeId: input.typeId, title: input.title, fields: input.fields ?? {}, source: "person", by: { kind: "user", id: ctx.operator.id }, task: firstTask, scheduled: null }),
  );
  if (!input.task) return { workProduct: outcome.workProduct, task: outcome.openedTask };
  const task = (await createTask(ctx, companyId, { title: input.title, ...input.task, workProductId: outcome.workProduct.id })) as Task;
  return { workProduct: outcome.workProduct, task };
}

/**
 * The task of a later stage of a work product, as the agent that finishes the stage before writes it with
 * `create_task` and `stageKey`. It waits in backlog until the work product enters that stage, and nobody is woken.
 */
export async function aWrittenTask(ctx: TestContext, companyId: string, workProductId: string, stageKey: string, text: { title: string; description: string } = { title: `Do ${stageKey}`, description: "Read the work product first." }) {
  const [found] = await ctx.db
    .select({ functionId: workProducts.businessFunctionId, stageId: pipelineStages.id, ownerAgentId: pipelineStages.ownerAgentId })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .innerJoin(pipelineStages, and(eq(pipelineStages.pipelineId, deliverableTypes.pipelineId), eq(pipelineStages.key, stageKey)))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
  if (!found?.ownerAgentId) throw new Error(`the work product has no stage ${stageKey} with an owner`);
  return ctx.db.transaction((tx) =>
    ctx.services.tasks.createWithin(
      tx,
      companyId,
      { ...text, status: "backlog", priority: 0, assignee: { kind: "agent", id: found.ownerAgentId! }, parentTaskId: null, dueDate: null, businessFunctionId: found.functionId },
      { kind: "user", id: ctx.operator.id },
      { workProduct: { id: workProductId, stageId: found.stageId }, silentAssign: true, waitsForStage: true },
    ),
  );
}

/**
 * The task of the 1 next stage of a work product, written before a done or a move forward. It writes nothing when
 * the stage has no 1 next stage, when that stage has no owner, or when its task is written.
 */
export async function aWrittenNextTask(ctx: TestContext, companyId: string, workProductId: string, text?: { title: string; description: string }) {
  const detail = await ctx.services.workProducts.get(companyId, workProductId);
  const at = detail.stages.findIndex((stage) => stage.id === detail.stage?.id);
  const targets = new Set(detail.transitions.filter((edge) => edge.fromStageId === detail.stage?.id).map((edge) => edge.toStageId));
  const forward = detail.stages.filter((stage, index) => index > at && targets.has(stage.id));
  const next = forward.length === 1 ? forward[0]! : null;
  if (!next?.ownerAgentId) return null;
  if (detail.tasks.items.some((task) => task.stageId === next.id && task.status === "backlog")) return null;
  return aWrittenTask(ctx, companyId, workProductId, next.key, text);
}

/** An agent writes the task of the next stage through its own door, as `create_task` with `stageKey` does. */
export async function writeNextTask(ctx: TestContext, key: Record<string, string>, workProductId: string, stageKey: string, text: { title: string; description: string } = { title: `Do ${stageKey}`, description: "Read the work product first." }): Promise<Task> {
  const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { ...text, workProductId, stageKey }, key);
  if (res.status !== 201) throw new Error(`the task of ${stageKey} was refused with ${res.status}: ${await res.text()}`);
  return (await res.json()) as Task;
}

// ---- P3: the agent door, the run binding, and the run lifecycle a governance test needs without a tick ----

/** The agent door: a standing key, no run. The governance routes (approvals, hires, interactions) take exactly this. */
export const asAgent = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** An in-run action: the key plus the run binding P2's `requireRun` insists on. */
export const boundAgent = (token: string, runId: string): Record<string, string> => ({ authorization: `Bearer ${token}`, [RUN_ID_HEADER]: runId });

/** A running run for the agent, without a tick: the route-level tests need the binding, not the scheduler. */
export async function startRun(ctx: TestContext, companyId: string, agentId: string, taskId: string | null, invocationSource: WakeReason = "manual"): Promise<Run> {
  const created = await ctx.runtime.runs.create(null, { companyId, agentId, taskId, wakeId: null, invocationSource, harness: "fake" });
  const run = await ctx.runtime.runs.start(created.id);
  if (taskId) await executionForTask(ctx.db, companyId, taskId, undefined, run.id);
  return run;
}

/** Direct service tests use the same live run and issued key as an authenticated route. */
export async function startPrincipal(ctx: TestContext, companyId: string, agentId: string, taskId: string) {
  const run = await startRun(ctx, companyId, agentId, taskId);
  const key = await ctx.services.keys.issueForAgent(companyId, agentId, `run ${run.id}`, "run");
  return { kind: "agent" as const, companyId, agentId, taskId, runId: run.id, keyId: key.id, claims: ["*"] };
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

// ---- P5a: a connection to bind a credential to, and the binding itself ----

export interface AConnectionOptions {
  applicationKey?: string;
  applicationType?: "mcp_stdio" | "mcp_http" | "rest_api";
  connectionName?: string;
  transport?: "mcp_http" | "local_stdio" | "rest_api";
  credentialKeys?: string[];
  stdioTemplateKey?: string | null;
  /** Write a grant as well, so a later task's agent-door test can call through it. */
  grantTo?: "organization" | "agent" | null;
  /** Also create a task assigned to the agent (Task 9's executor-env test needs a run to start). */
  withTask?: boolean;
  /**
   * Use this company instead of making one. The only way a fixture that needs rows in place *before* the
   * connection exists — a stdio command template, say — can share a company with one that makes its own.
   */
  companyId?: string;
}

/**
 * A company, one application, one enabled connection, two agents, and optionally a grant and an assigned task.
 * Rows are inserted straight into the database, and they stay that way now that Task 6 has shipped the create
 * routes: `POST /tool-connections` deliberately answers a **draft, disabled** connection, which is exactly what
 * Task 6's own route tests assert and the opposite of what every caller of this fixture wants. Going through the
 * route would mean a create plus a patch to undo the draft, on every test, to exercise validation that the route
 * tests already cover. The two inserts say what the fixture means.
 */
export async function aConnection(ctx: TestContext, over: AConnectionOptions = {}) {
  const company = over.companyId
    ? ((await (await ctx.request("GET", `/api/v1/companies/${over.companyId}`)).json()) as { id: string; slug: string })
    : ((await createCompany(ctx)) as { id: string; slug: string });
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "CTO" })) as { id: string; name: string; apiKey: { token: string } };
  const otherAgent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; name: string; apiKey: { token: string } };
  const applicationKey = over.applicationKey ?? "notion";
  const application = {
    id: newId(),
    companyId: company.id,
    key: applicationKey,
    name: applicationKey === "notion" ? "Notion" : applicationKey,
    description: "",
    type: over.applicationType ?? "mcp_http",
    status: "active" as const,
  };
  await ctx.db.insert(toolApplications).values(application);
  const connection = {
    id: newId(),
    companyId: company.id,
    applicationId: application.id,
    name: over.connectionName ?? "Notion (team)",
    description: "",
    transport: over.transport ?? "mcp_http",
    authKind: "api_key" as const,
    credentialPolicy: "shared" as const,
    status: "active" as const,
    enabled: true,
    config: { url: "https://mcp.example.com" },
    credentialKeys: over.credentialKeys ?? [],
    stdioTemplateKey: over.stdioTemplateKey ?? null,
    health: "unchecked" as const,
  };
  await ctx.db.insert(toolConnections).values(connection);
  if (over.grantTo) {
    await ctx.db.insert(connectionGrants).values({
      id: newId(),
      companyId: company.id,
      connectionId: connection.id,
      kind: over.grantTo,
      agentId: over.grantTo === "agent" ? agent.id : null,
      status: "active",
    });
  }
  let task: { id: string } | undefined;
  if (over.withTask) {
    task = (await createTask(ctx, company.id, { title: "Research the workspace", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  }
  return { company, application, connection, agent, otherAgent, task };
}

/** One secret binding, through the route Task 4 adds, so the fixture exercises the validation too. */
export async function bind(ctx: TestContext, companyId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/secret-bindings`, input);
  if (res.status !== 201) throw new Error(`bind: expected 201, got ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string };
}

// ---- P5a Task 7: a connection whose catalog is real, and a profile over it ----

/** One catalog entry as every read of it answers, narrowed to what a profile or a policy test needs. */
export interface ACatalogEntry {
  id: string;
  toolName: string;
  name: string;
  riskLevel: string;
  versionHash: string;
}

/**
 * A connection whose catalog has been refreshed from the fake, so `entries` is keyed by the upstream tool name and
 * every row has a real `versionHash` the trust-rule tests can pin. Built on `aConnection` (Task 4) and the catalog
 * refresh route (Task 6), so it exercises the same path production does rather than inserting catalog rows.
 */
export async function aCatalog(ctx: TestContext, toolNames: string[], over: AConnectionOptions = {}) {
  const base = await aConnection(ctx, { applicationKey: "notion", withTask: true, ...over });
  ctx.fakeMcp.serve(
    base.connection.id,
    toolNames.map((name) => ({ name, description: "", inputSchema: { type: "object" } })),
  );
  const refreshed = await ctx.request("POST", `/api/v1/companies/${base.company.id}/tool-connections/${base.connection.id}/catalog/refresh`, {});
  if (refreshed.status !== 200) throw new Error(`aCatalog: refresh answered ${refreshed.status}: ${await refreshed.text()}`);
  const list = (await (await ctx.request("GET", `/api/v1/companies/${base.company.id}/tool-connections/${base.connection.id}/catalog`)).json()) as { items: ACatalogEntry[] };
  const entries: Record<string, ACatalogEntry> = Object.fromEntries(list.items.map((e) => [e.toolName, e]));
  for (const name of toolNames) if (!entries[name]) throw new Error(`aCatalog: the refresh did not produce ${name}`);
  return { ...base, entries };
}

/** A profile, optionally bound. `bindTo` is "company" or an agent id; the default is unbound. */
export async function aProfile(
  ctx: TestContext,
  companyId: string,
  body: { key: string; name: string; description?: string; defaultAction?: "allow" | "deny" },
  opts: { bindTo?: "company" | string } = {},
): Promise<{ id: string; key: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-profiles`, body);
  if (res.status !== 201) throw new Error(`aProfile: expected 201, got ${res.status}: ${await res.text()}`);
  const profile = (await res.json()) as { id: string; key: string };
  if (opts.bindTo) {
    const binding = opts.bindTo === "company" ? { targetType: "company", targetId: null } : { targetType: "agent", targetId: opts.bindTo };
    const bound = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-profiles/${profile.id}/bindings`, binding);
    if (bound.status !== 201) throw new Error(`aProfile: binding answered ${bound.status}: ${await bound.text()}`);
  }
  return profile;
}

// ---- P5a Task 8: one rule in the ordered rulebook ----

/**
 * One policy, through its own route, so the create-time validation (a rate limit needs a config, a trust rule
 * cannot be made by hand) is exercised by every test that uses this. Returns the created row, because the
 * decision assertions name `policyIds`.
 */
export async function aPolicy(ctx: TestContext, companyId: string, body: Record<string, unknown>): Promise<{ id: string; name: string; priority: number; policyType: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-policies`, body);
  if (res.status !== 201) throw new Error(`aPolicy: expected 201, got ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string; name: string; priority: number; policyType: string };
}

// ---- P5a Task 9: everything the agent door needs, in one call ----

export interface AGrantedCatalogOptions extends AConnectionOptions {
  /** The upstream tool name an unbound default-deny profile includes. Omit for no include at all. */
  include?: string;
  /** "allow" makes the bound profile permit everything it does not exclude; the default is "deny". */
  defaultAction?: "allow" | "deny";
  /** Start a run and return a run-bound key. `false` returns a standing key with no run header. */
  withRun?: boolean;
  /** Claims to take away, for the "needs tools:read" test. */
  revokeClaims?: string[];
}

/**
 * Everything the agent door needs in one call: a refreshed catalog, an organization grant, a profile bound to the
 * agent, the two tool claims, and (by default) a running run with a bound key.
 *
 * The claims are the part that is easy to get wrong. `effectiveClaims` is preset ∪ extras ∖ revocations and
 * `PRESET_CLAIMS.low_trust_review` is `[]`, so a reviewed agent has no `tools:use` unless something grants it — and
 * then `trust.requireClaims` answers `403 missing_claim` before `decideToolAccess` is ever called, no invocation row
 * is written, and a test that meant to exercise the `allowedToolClasses` fence fails for the wrong reason. So both
 * claims are granted as extras on every agent this makes, reviewed or not, and `opts.revokeClaims` takes one away.
 */
export async function aGrantedCatalog(ctx: TestContext, toolNames: string[], opts: AGrantedCatalogOptions = {}) {
  const base = await aCatalog(ctx, toolNames, { ...opts, grantTo: "organization", withTask: true });
  const { company, agent, task } = base;

  const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:read", "tools:use"],
    ...(opts.revokeClaims ? { revokedClaims: opts.revokeClaims } : {}),
  });
  if (trust.status !== 200) throw new Error(`aGrantedCatalog: trust patch answered ${trust.status}: ${await trust.text()}`);

  const profile = await aProfile(ctx, company.id, { key: "bound", name: "Bound", defaultAction: opts.defaultAction ?? "deny" }, { bindTo: agent.id });
  if (opts.include) {
    const entry = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: opts.include } });
    if (entry.status !== 201) throw new Error(`aGrantedCatalog: profile entry answered ${entry.status}: ${await entry.text()}`);
  }

  // withRun defaults to true: `POST …/tools/{name}/call` goes through `requireRun`.
  const wantsRun = opts.withRun !== false;
  const run = wantsRun ? await startRun(ctx, company.id, agent.id, task!.id) : null;
  const key = run ? boundAgent(agent.apiKey.token, run.id) : asAgent(agent.apiKey.token);
  return { ...base, profile, run, key };
}

// ---- P5b Task 4: the outbound door, and a token that opens it ----

export interface AGatewayResult {
  gateway: { id: string; publicId: string; name: string; agentId: string; url: string };
  /** The plaintext, which exists only in the create response and only this once. */
  token: string;
  tokenId: string;
  /** What an outside assistant sends: the URL path and the bearer header, nothing else. */
  path: string;
  headers: Record<string, string>;
}

/**
 * A gateway onto one agent, plus one token, both through their own routes — so every test that uses this also
 * exercises the create validation and proves the plaintext is answered exactly once.
 */
export async function aGateway(ctx: TestContext, companyId: string, agentId: string, over: { name?: string; expiresInDays?: number } = {}): Promise<AGatewayResult> {
  const name = over.name ?? "Chris's laptop";
  const created = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-gateways`, { name, agentId });
  if (created.status !== 201) throw new Error(`aGateway: create answered ${created.status}: ${await created.text()}`);
  const gateway = (await created.json()) as AGatewayResult["gateway"];
  const issued = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-gateways/${gateway.id}/tokens`, {
    name: "desktop",
    ...(over.expiresInDays === undefined ? {} : { expiresInDays: over.expiresInDays }),
  });
  if (issued.status !== 201) throw new Error(`aGateway: token answered ${issued.status}: ${await issued.text()}`);
  const token = (await issued.json()) as { id: string; token: string };
  return {
    gateway,
    token: token.token,
    tokenId: token.id,
    path: `/mcp/gateways/${gateway.publicId}`,
    headers: { authorization: `Bearer ${token.token}` },
  };
}

/** One JSON-RPC request at a gateway, as an outside assistant makes it. */
export async function rpc(ctx: TestContext, gw: { path: string; headers: Record<string, string> }, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return ctx.request("POST", gw.path, { jsonrpc: "2.0", id: 1, method, params }, { ...gw.headers, ...headers });
}

/** The `result` of a JSON-RPC answer that must have succeeded; throws loudly on an `error` so the failure is legible. */
export async function rpcResult(res: Response): Promise<Record<string, unknown>> {
  const body = (await res.json()) as { result?: Record<string, unknown>; error?: unknown };
  if (body.error) throw new Error(`rpcResult: the gateway answered an error: ${JSON.stringify(body.error)}`);
  if (!body.result) throw new Error("rpcResult: no result and no error");
  return body.result;
}

// ---- P5a Task 5: a run-bound agent key, which is four lines nobody should retype ----

export interface AnAgentOnATaskOptions {
  /** Applied first, in one `PATCH …/trust`: `{ revoked: ["tools:request"] }` is `revokedClaims: ["tools:request"]`. */
  claims?: { extra?: string[]; revoked?: string[] } | undefined;
}

/**
 * A company, an agent that may ask for a credential, a task assigned to it, and a started run bound to
 * the key. `tools:request` is granted per agent (Task 1 keeps it out of every preset), so it is an explicit extra
 * claim here and `opts.claims.revoked` takes it away again.
 */
export async function anAgentOnATask(ctx: TestContext, opts: AnAgentOnATaskOptions = {}) {
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  const agent = (await hireAgent(ctx, company.id, { role: "designer", name: "Designer" })) as { id: string; name: string; apiKey: { token: string } };
  // `secrets:metadata:read` rides along because an agent that may ask for a credential has to be able to see which
  // ones already exist — otherwise asking is the probe. It is granted to nobody by default; this is one agent.
  const extraClaims = ["tools:read", "tools:use", "tools:request", "secrets:metadata:read", ...(opts.claims?.extra ?? [])].filter((claim) => !(opts.claims?.revoked ?? []).includes(claim));
  const patch = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims,
    ...(opts.claims?.revoked ? { revokedClaims: opts.claims.revoked } : {}),
  });
  if (patch.status !== 200) throw new Error(`anAgentOnATask: trust patch failed with ${patch.status}: ${await patch.text()}`);
  const task = (await createTask(ctx, company.id, { title: "Draw the mock-up", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, company.id, agent.id, task.id);
  return { company, agent, task, run, key: boundAgent(agent.apiKey.token, run.id) };
}

/** `aConnection` with a task, plus the same started run and bound key, for a `binding` proposal that names a connection. */
export async function aConnectionAndAgent(ctx: TestContext) {
  const base = await aConnection(ctx, { withTask: true });
  const extraClaims = ["tools:read", "tools:use", "tools:request", "secrets:metadata:read"];
  const patch = await ctx.request("PATCH", `/api/v1/companies/${base.company.id}/agents/${base.agent.id}/trust`, { extraClaims });
  if (patch.status !== 200) throw new Error(`aConnectionAndAgent: trust patch failed with ${patch.status}: ${await patch.text()}`);
  const run = await startRun(ctx, base.company.id, base.agent.id, base.task!.id);
  return { company: base.company, application: base.application, connection: base.connection, agent: base.agent, task: base.task!, run, key: boundAgent(base.agent.apiKey.token, run.id) };
}

// ---- P5a Task 10: the one open question, and the one call, read back through their own routes ----

/** What a pending action request looks like to the operator; narrowed to the fields the tests below name. */
export interface AnActionRequest {
  id: string;
  invocationId: string;
  argumentsPreview: Array<{ key: string; value: string }>;
  status: string;
  /** The `approve` request the held call waits on. */
  requestId: string | null;
}

/**
 * The company's single open action request, read through its own route; throws if there is not exactly one. The
 * loud failure is the point: a test that meant to approve "the" request and silently approved the first of two
 * would pass for the wrong reason.
 */
export async function onlyActionRequest(ctx: TestContext, companyId: string): Promise<AnActionRequest> {
  const body = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-action-requests?status=pending`)).json()) as { items: AnActionRequest[] };
  if (body.items.length !== 1) throw new Error(`onlyActionRequest: expected 1 pending request, found ${body.items.length}`);
  return body.items[0]!;
}

/** The company's single invocation, same contract. */
export async function onlyInvocation(ctx: TestContext, companyId: string): Promise<Record<string, unknown>> {
  const body = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-invocations`)).json()) as { items: Record<string, unknown>[] };
  if (body.items.length !== 1) throw new Error(`onlyInvocation: expected 1 invocation, found ${body.items.length}`);
  return body.items[0]!;
}

// ---- P5a Task 11: a connection that is a local child process ----

/**
 * A granted, refreshed `local_stdio` connection whose template is real, so a call reaches the runtime slot path.
 * Order matters and is the whole reason this is a fixture: the check constraint
 * `tool_connections_stdio_needs_template` refuses a local connection with no template, and the template route
 * refuses `envKeys` naming a secret the company has not got. So: the company, then its secrets, then the
 * template, then the catalog over that same company.
 *
 * The last two lines are the other reason. `aCatalog` refreshes the catalog, and a refresh of a local connection
 * has to start the child to ask it what it can do — so by the time this returns, one child is already running and
 * `ctx.fakeMcp.opened` already has an entry. Every test below counts the children *its own calls* start, so the
 * fixture stops the slot it opened and forgets the record of it.
 */
export async function aStdioConnection(ctx: TestContext, toolNames: string[], over: { credentialKeys?: string[] } = {}) {
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  for (const key of over.credentialKeys ?? []) await ctx.services.secrets.put(company.id, key, `${key.toLowerCase()}-value`);
  const template = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-stdio-templates`, {
    key: "files",
    name: "Local files",
    command: "npx",
    args: ["-y", "@example/files-mcp"],
    envKeys: over.credentialKeys ?? [],
  });
  if (template.status !== 201) throw new Error(`aStdioConnection: template answered ${template.status}: ${await template.text()}`);
  const built = await aGrantedCatalog(ctx, toolNames, {
    companyId: company.id,
    applicationKey: "files",
    applicationType: "mcp_stdio",
    connectionName: "Local files",
    transport: "local_stdio",
    stdioTemplateKey: "files",
    credentialKeys: over.credentialKeys ?? [],
    include: toolNames[0]!,
    withRun: true,
  });
  await ctx.services.toolRuntime.stopAll(company.id);
  ctx.fakeMcp.opened.length = 0;
  return built;
}

// ---- P4a Task 3: the places work runs ----

/** An environment of whatever driver the test needs; defaults to an ssh one, because `local` already exists. */
export async function anEnvironment(ctx: TestContext, companyId: string, over: Record<string, unknown> = {}) {
  return (await created(ctx, `/api/v1/companies/${companyId}/environments`, {
    name: "Build box",
    driver: "ssh",
    config: { host: "build.internal", user: "flywheel", privateKey: { secretKey: "BUILD_BOX_KEY" } },
    ...over,
  })) as { id: string; name: string; driver: string; provider: string | null; isDefault: boolean };
}

/**
 * The `Local` row company creation made. Every company has exactly one and it is the default, so a test that needs
 * "where a run goes when nobody chose" asks for this rather than making another one — `environments_company_local_uq`
 * would refuse a second anyway.
 */
export async function theLocalEnvironment(ctx: TestContext, companyId: string) {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/environments`);
  const body = (await res.json()) as { items: Array<{ id: string; driver: string; isDefault: boolean; name: string }> };
  const local = body.items.find((e) => e.driver === "local");
  if (!local) throw new Error("theLocalEnvironment: the company has no local environment; ensureLocalEnvironment did not run");
  return local;
}

// ---- P4a Task 6: a place the fake provider opens ----

/** A sandbox environment on the fake provider, with its one credential already in the vault. */
export async function aSandboxEnvironment(ctx: TestContext, companyId: string, over: Record<string, unknown> = {}) {
  await ctx.services.secrets.put(companyId, "FAKE_TOKEN", "fake-token-value");
  return (await created(ctx, `/api/v1/companies/${companyId}/environments`, {
    name: "Cloud",
    driver: "sandbox",
    provider: "fake",
    config: { token: { secretKey: "FAKE_TOKEN" } },
    ...over,
  })) as { id: string; name: string; provider: string };
}

// ---- P4a Task 10: an agent with a place to work, and the run a tick just made ----

/** An agent on the fake harness, pointed at an environment, ready to be woken by a tick. */
export async function anAgentInEnvironment(ctx: TestContext, companyId: string, environmentId: string | null) {
  return (await hireAgent(ctx, companyId, { role: "engineer", name: "Runner", ...(environmentId ? { environmentId } : {}) })) as { id: string; name: string };
}

/**
 * The most recent run in a company, however it was started. Every lease test drives the runtime with
 * `tick()`/`drain()` rather than `startRun`, so there is no id to hold on to and the run has to be read back.
 * `GET /api/v1/companies/{companyId}/runs` is already "Runs, newest first" and `RunListQuery.limit` is a coerced
 * integer, so one query is the whole helper. It throws rather than returning undefined: a test asserting on
 * `run.status` of `undefined` fails three lines later with a message about a property of undefined, which is the
 * wrong message. `Run` is the shared API shape, so `failureCode` is `FailureCode | null` and `status` is
 * `RunStatus` — both of which the assertions rely on.
 */
export async function lastRun(ctx: TestContext, companyId: string): Promise<Run> {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/runs?limit=1`);
  if (res.status !== 200) throw new Error(`lastRun: GET /runs answered ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { items: Run[]; nextCursor: string | null };
  const run = body.items[0];
  if (!run) throw new Error(`lastRun: company ${companyId} has no runs; did the tick drain?`);
  return run;
}

/**
 * A skill as an agent reads it before it writes a new version: `get_skill` with no path for `SKILL.md`, then
 * `get_skill` with the path of each other file. `files` is what the agent sends to `write_skill`.
 */
export async function skillAsAnAgentReadsIt(ctx: TestContext, companyId: string, agentId: string, slug: string) {
  const read = await ctx.services.skills.readForAgent(companyId, agentId, slug);
  const others = await Promise.all(read.otherFiles.map(async ({ path }) => (await ctx.services.skills.readFileForAgent(companyId, agentId, slug, path)).file));
  return { id: read.id, currentVersion: read.currentVersion, files: [read.file, ...others] };
}

export const writeTestDeliverable = (ctx: TestContext, companyId: string, workProductId: string) =>
  ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: workProductId, key: "deliverable", title: "Final version", body: "Finished copy." }, { kind: "user", id: ctx.operator.id });

export async function shownRevision(ctx: TestContext, id: string) {
  const [request] = await ctx.db.select({ payload: taskInteractions.payload }).from(taskInteractions).where(eq(taskInteractions.id, id));
  return typeof request?.payload.revisionId === "string" ? { shownRevision: request.payload.revisionId } : {};
}
