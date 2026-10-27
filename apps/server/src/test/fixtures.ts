import { eq } from "drizzle-orm";
import { agents, budgetPolicies, chiefOrientations, companies, companyOnboarding, connectionGrants, newId, routines, skills, tasks, toolApplications, toolConnections } from "@hindsight-os/db";
import {
  TEAM_TEMPLATES,
  type Agent,
  type AgentApiKeyIssued,
  type Approval,
  type DecompositionStarted,
  type Finding,
  type FindingCreate,
  type GoalDetail,
  type GoalTreeNode,
  type KeyResult,
  type OkrTreeDraftInput,
  type OrgProposalHireInput,
  type OrientationShape,
  type Project,
  type Run,
  type RunOutcome,
  type RunUsage,
  type ShapeChoice,
  type Task,
  type WakeReason,
  type WakeupRequest,
  type WorkstreamInput,
} from "@hindsight-os/shared";
import { RUN_ID_HEADER } from "../auth/current-actor";
import type { TestContext } from "./harness";

export const UNKNOWN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** POST and parse; a non-201 throws so a broken fixture fails at the call site, not three assertions later. */
async function created(ctx: TestContext, path: string, body: unknown) {
  const res = await ctx.request("POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path} failed with ${res.status}: ${await res.text()}`);
  return res.json();
}

/** The route, exactly as the Boss meets it: the company comes with its Chief of Staff, her conversation and a budget. */
export const createCompanyWithChief = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) => created(ctx, "/api/v1/companies", body);

/**
 * A company with nothing in it, which is what almost every suite below means by "a company".
 *
 * Creating a company hires its Chief of Staff, opens her conversation and writes the month budget, because a
 * company without her opens on a redirect and can never be given an objective. That is right for the product and
 * wrong for a unit test of tasks, budgets or channels, which counts rows and reads identifiers. So this strips
 * what the create just made. Use `createCompanyWithChief` to test the company as it really arrives.
 */
export const createCompany = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) => createCompanyWithoutChief(ctx, body);

/**
 * A company with no Chief of Staff, which the product no longer lets anybody make.
 *
 * Creating a company hires her, because a company without her opens on a redirect and can never be given an
 * objective. A handful of unit tests drive the orientation state machine themselves and need the state before she
 * exists, so this removes what the create just made. Use it only for those; anything testing the product as the
 * Boss meets it should use `createCompany`.
 */
export async function createCompanyWithoutChief(ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }): Promise<{ id: string; slug: string }> {
  const company = (await createCompanyWithChief(ctx, body)) as { id: string; slug: string };
  const record = await ctx.services.orientation.find(company.id);
  if (record) {
    await ctx.db.delete(chiefOrientations).where(eq(chiefOrientations.companyId, company.id));
    await ctx.db.delete(companyOnboarding).where(eq(companyOnboarding.companyId, company.id));
    await ctx.db.delete(tasks).where(eq(tasks.id, record.conversationTaskId));
    await ctx.db.delete(agents).where(eq(agents.id, record.chiefAgentId));
    // Her conversation took the first identifier, and the counter never goes back on its own, by design. Here it
    // does, so a company this fixture hands over is empty in the way these tests mean: the next task is -1.
    await ctx.db.update(companies).set({ nextTaskNumber: 1 }).where(eq(companies.id, company.id));
    // The month budget is written with her, for the same reason: nothing should be able to run up a bill before
    // the Boss has seen anything. A suite that counts budget policies means a company with none.
    await ctx.db.delete(budgetPolicies).where(eq(budgetPolicies.companyId, company.id));
    await ctx.db.delete(routines).where(eq(routines.companyId, company.id));
    // The doctrine she is hired with. A suite that counts a company's skills means a company with none.
    await ctx.db.delete(skills).where(eq(skills.companyId, company.id));
  }
  return company;
}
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
  /** Also create a project and a task assigned to the agent (Task 9's executor-env test needs a run to start). */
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
  let project: { id: string } | undefined;
  let task: { id: string } | undefined;
  if (over.withTask) {
    project = (await createProject(ctx, company.id, { key: "PLAT", name: "Platform" })) as { id: string };
    task = (await createTask(ctx, company.id, { title: "Research the workspace", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  }
  return { company, application, connection, agent, otherAgent, project, task };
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
 * A company, an agent that may ask for a credential, a project, a task assigned to it, and a started run bound to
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
  const project = (await createProject(ctx, company.id, { key: "BRAND", name: "Brand" })) as { id: string };
  const task = (await createTask(ctx, company.id, { title: "Draw the mock-up", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, company.id, agent.id, task.id);
  return { company, agent, project, task, run, key: boundAgent(agent.apiKey.token, run.id) };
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
  approvalId: string | null;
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
    config: { host: "build.internal", user: "hos", privateKey: { secretKey: "BUILD_BOX_KEY" } },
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

// ---- P10a Task 7: a company with its Chief of Staff, and her desk tools' three calls ----

export interface AChiefCompany {
  company: { id: string; slug: string };
  /** The Chief as the onboarding 201 returned her, standing key included. */
  chief: Agent & { apiKey: AgentApiKeyIssued };
  /** `chief.apiKey.token`, for `asAgent(token)`. */
  token: string;
  conversationTaskId: string;
}

/**
 * The video objective the orientation's starter offers, with the three key results the Chief would draft under it.
 *
 * P10b: every one of them says what it is for and what it rests on, because `KeyResultCreate` requires both (D3).
 * The Boss's word is the basis here, which is what it really is at the orientation: she said a thousand by April.
 * The constant stays so a test can spread one or more of these onto a leaf of its own tree.
 */
export const VIDEO_OBJECTIVE = "Become the channel runners come back to";
export const VIDEO_KEY_RESULTS = [
  { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "You said a thousand by April" } },
  { metric: "Videos published", unit: "count", target: 12, dueDate: "2027-01-15", kind: "leading", basis: { kind: "boss", note: "One a week is what you said you could film" } },
  { metric: "Watch time", unit: "count", target: 500, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "You want the videos watched, not clicked" } },
] as const;

/**
 * P10b: the two facts the tree's numbers rest on, as the Chief would have recorded them during her research — a
 * platform's own requirement and a partner's terms, each with the page it was read from. A basis of `finding` has
 * to name a row, so a fixture that posts a real tree has to establish them first.
 */
export const VIDEO_FINDINGS: FindingCreate[] = [
  {
    statement: "The YouTube Partner Programme needs a thousand subscribers and four thousand public watch hours in the last twelve months",
    appliesTo: "YouTube monetisation",
    confidence: 5,
    sourceUrl: "https://support.google.com/youtube/answer/72851",
    retrievedAt: "2026-10-01T09:00:00.000Z",
  },
  {
    statement: "The gear affiliate programme pays eight percent on anything sold through a creator's link, with a ninety-day cookie",
    appliesTo: "Gear affiliate income",
    confidence: 4,
    sourceUrl: "https://example.com/affiliate/terms",
    retrievedAt: "2026-10-02T09:00:00.000Z",
  },
];

/**
 * The objective tree the Chief drafts for the video objective: the Boss's words with what she did with them, two
 * sub-objectives that are the road to it — the gate the platform sets and the habit the channel needs — and the
 * numbers on both, each saying what it is for and which of the two facts it rests on.
 */
export function videoTree(findingIds: readonly string[]): OkrTreeDraftInput {
  const [partnerProgramme, affiliate] = findingIds;
  if (!partnerProgramme || !affiliate) throw new Error("videoTree: pass the ids of both VIDEO_FINDINGS");
  return {
    objective: {
      title: VIDEO_OBJECTIVE,
      decision: "clarified",
      decisionNote: "You said a channel runners come back to; I read that as subscribers who watch more than one video.",
    },
    children: [
      {
        title: "Earn a place in the Partner Programme",
        why: "The channel cannot pay for itself until the platform lets it",
        keyResults: [
          { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "gate", basis: { kind: "finding", id: partnerProgramme, note: "The Partner Programme asks for a thousand" } },
          { metric: "Watch hours", unit: "count", target: 4000, dueDate: "2027-04-01", kind: "gate", basis: { kind: "finding", id: partnerProgramme, note: "And four thousand public watch hours in a year" } },
        ],
      },
      {
        title: "Publish every week without fail",
        why: "A channel nobody can predict is a channel nobody comes back to",
        keyResults: [
          { metric: "Videos published", unit: "count", target: 12, dueDate: "2027-01-15", kind: "leading", basis: { kind: "boss", note: "One a week is what you said you could film" } },
          { metric: "Gear revenue", unit: "usd", target: 500, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "finding", id: affiliate, note: "Eight percent of the gear sold through the link" } },
        ],
      },
    ],
    research: { findingIds: [partnerProgramme, affiliate] },
  };
}

/** The two `VIDEO_FINDINGS` on the company's record, established by the Chief, as her research would have left them. */
export async function recordVideoFindings(ctx: TestContext, companyId: string, chiefId: string): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const input of VIDEO_FINDINGS) out.push(await ctx.services.evidence.recordFinding(companyId, input, { actor: { kind: "agent", id: chiefId } }));
  return out;
}

/** Every node of an objective tree, parents before children — the shape of the board, flattened. */
export function flattenTree(root: GoalTreeNode): GoalTreeNode[] {
  return [root, ...root.children.flatMap(flattenTree)];
}

/** Every key result on an objective tree, as the operator's per-goal read answers them, in tree order. */
export async function treeKeyResults(ctx: TestContext, companyId: string, root: GoalTreeNode): Promise<KeyResult[]> {
  const out: KeyResult[] = [];
  for (const node of flattenTree(root)) {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${node.id}/key-results`);
    if (res.status !== 200) throw new Error(`treeKeyResults: ${node.slug} answered ${res.status}: ${await res.text()}`);
    out.push(...((await res.json()) as { items: KeyResult[] }).items);
  }
  return out;
}

/**
 * A company that finished onboarding on the fake harness: its Chief of Staff, her standing key, and the conversation
 * she is waiting in. The orientation is at `objective`; nothing has been drafted or proposed.
 */
export async function aChiefCompany(ctx: TestContext, companyBody: Record<string, unknown> = { name: "Acme Video", slug: "acme-video" }): Promise<AChiefCompany> {
  // Creating the company hires her. Finish only settles the harness, so the fixture asks for the fake one and
  // then mints a key, because the key is handed over once at the hire and the 200 does not carry it.
  const company = (await createCompanyWithChief(ctx, companyBody)) as { id: string; slug: string };
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/onboarding`, { harness: { kind: "fake" } });
  if (res.status !== 200 && res.status !== 201) throw new Error(`aChiefCompany: onboarding answered ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { chief: Agent & { apiKey?: AgentApiKeyIssued }; conversationTaskId: string };
  const token = body.chief.apiKey?.token ?? ((await created(ctx, `/api/v1/companies/${company.id}/agents/${body.chief.id}/api-keys`, { name: "test" })) as { token: string }).token;
  const chief = body.chief as Agent & { apiKey: AgentApiKeyIssued };
  return { company, chief, token, conversationTaskId: body.conversationTaskId };
}

/**
 * P10b Task 8: the Chief at `research`, which is where the board can first be drafted — she asked the Boss what he
 * wanted (her own comment moves `objective → details`), he answered, and she took the breakdown on, which opens the
 * objective's project and her two tasks.
 *
 * `project` is that project and `tasks` her two, the research first and the drafting blocked behind it.
 *
 * P11b D1: `shape` is the shape she picked at the handoff. It defaults to `initiative`, so the second task is still
 * the drafting and every caller written before P11b reads the same walk.
 */
export async function aChiefAtResearch(ctx: TestContext, companyBody?: Record<string, unknown>, shape: OrientationShape = "initiative"): Promise<AChiefCompany & { project: Project; tasks: Task[] }> {
  const base = companyBody ? await aChiefCompany(ctx, companyBody) : await aChiefCompany(ctx);
  const ask = await ctx.request("POST", `/api/v1/companies/${base.company.id}/tasks/${base.conversationTaskId}/comments`, { body: "What is the channel about, Boss, and who is it for?" }, asAgent(base.token));
  if (ask.status !== 201) throw new Error(`aChiefAtResearch: the Chief's question answered ${ask.status}: ${await ask.text()}`);
  const answered = await ctx.request("POST", `/api/v1/companies/${base.company.id}/tasks/${base.conversationTaskId}/comments`, { body: VIDEO_OBJECTIVE });
  if (answered.status !== 201) throw new Error(`aChiefAtResearch: the Boss's answer answered ${answered.status}: ${await answered.text()}`);
  const started = await startDecomposition(ctx, base.token, shape === "project" ? { shape, because: "He asked for one thing, and he named it." } : { shape, because: "He wants this measured every week." });
  return { ...base, project: started.project, tasks: started.tasks };
}

/**
 * `start_decomposition` as the Chief calls it: the project, her two tasks, and the sentences she said to the Boss.
 *
 * The shape defaults to `initiative`, which is what every walk before P11b took.
 */
export async function startDecomposition(ctx: TestContext, token: string, choice: ShapeChoice = { shape: "initiative", because: "He wants this measured every week." }): Promise<DecompositionStarted> {
  const res = await ctx.request("POST", "/api/v1/agents/me/start-decomposition", choice, asAgent(token));
  if (res.status !== 201) throw new Error(`startDecomposition: answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as DecompositionStarted;
}

/**
 * The Chief did her research, drafted the objective tree and the Boss agreed it: two findings on the company's
 * record, a root objective with two sub-objectives and four numbers between them, every node `active`, and the
 * orientation at `team_pending`.
 *
 * P10b Task 8: the walk starts at `research` rather than `objective`, because a tree cannot be drafted before the
 * research task that pays for it exists — so the fixture takes the handoff first, like the Chief does.
 *
 * `draft` is the root as the goal page reads it (its description carries the decision); `tree` is the whole board;
 * `keyResults` are the numbers on its leaves, which is what a team proposal hands out to owners.
 */
export async function aChiefCompanyWithAgreedOkr(ctx: TestContext): Promise<AChiefCompany & { draft: GoalDetail; tree: GoalTreeNode; keyResults: KeyResult[]; findings: Finding[]; project: Project }> {
  const base = await aChiefAtResearch(ctx);
  const findings = await recordVideoFindings(ctx, base.company.id, base.chief.id);
  const drafted = await ctx.request("POST", "/api/v1/agents/me/okr-tree", videoTree(findings.map((f) => f.id)), asAgent(base.token));
  if (drafted.status !== 201) throw new Error(`aChiefCompanyWithAgreedOkr: draft answered ${drafted.status}: ${await drafted.text()}`);
  const { goal, tree } = (await drafted.json()) as { goal: GoalDetail; tree: GoalTreeNode };
  const agreed = await ctx.request("POST", "/api/v1/agents/me/okr-drafts/agree", undefined, asAgent(base.token));
  if (agreed.status !== 200) throw new Error(`aChiefCompanyWithAgreedOkr: agree answered ${agreed.status}: ${await agreed.text()}`);
  return { ...base, draft: goal, tree, keyResults: await treeKeyResults(ctx, base.company.id, tree), findings };
}

/** Enough of a key result for a hire to own one: P10b puts them on the tree's leaves, so a proposal takes the list, not a goal. */
export type OwnableKeyResult = Pick<KeyResult, "id" | "metric" | "target" | "unit" | "dueDate">;

/**
 * The four `video_production` roles as hires, each owning one key result: the one its template hint names where the
 * tree has it, else the next number nobody has taken. One owner per number, which is the rule the product is about
 * and which `propose_team` now refuses to break: with more roles than numbers the extra role owns nothing, and the
 * Chief gives it its first work in conversation.
 */
export function defaultTeamHires(keyResults: readonly OwnableKeyResult[]): OrgProposalHireInput[] {
  if (keyResults.length === 0) throw new Error("defaultTeamHires: the tree has no key results to own");
  const unclaimed = [...keyResults];
  return TEAM_TEMPLATES.video_production.roles.map((role) => {
    const hinted = unclaimed.findIndex((kr) => kr.metric === role.ownsHint);
    const owned = unclaimed.splice(hinted >= 0 ? hinted : 0, 1)[0] ?? null;
    return {
      name: role.title,
      title: role.title,
      templateKey: "video_production",
      roleKey: role.key,
      lead: role.lead === true,
      mission: owned ? `Own ${owned.metric}: ${owned.target} ${owned.unit} by ${owned.dueDate}.` : `${role.title}: the Chief says what this role owns.`,
      ownsKeyResultId: owned?.id ?? null,
    };
  });
}

/**
 * P11c D3: the default team's operational layer. One bounded workstream per number, plus one repeating workstream
 * on the first number, which is the weekly reading of it.
 *
 * Every caller of `proposeDefaultTeam` goes through this, so the layer is the default rather than something each
 * test spells out. It must stay under the route's ceiling. The video tree has four numbers, so the ceiling is six
 * and this builds five. The first number carries two, which is the per-number limit. If a fixture tree grows, this
 * is the function that fails first and this is where to fix it.
 */
export function defaultTeamWorkstreams(keyResults: readonly OwnableKeyResult[], hires: readonly OrgProposalHireInput[]): WorkstreamInput[] {
  const lead = hires.find((hire) => hire.lead === true) ?? hires[0];
  const ownerOf = (keyResultId: string): string => hires.find((hire) => hire.ownsKeyResultId === keyResultId)?.name ?? lead?.name ?? "";
  const streams: WorkstreamInput[] = keyResults.map((kr) => ({
    name: `Move ${kr.metric}`,
    kind: "project",
    deliverable: `The week-one work that moves ${kr.metric}`,
    movesKeyResultId: kr.id,
    ownerName: ownerOf(kr.id),
  }));
  const first = keyResults[0];
  if (first) {
    streams.push({ name: `Read ${first.metric}`, kind: "routine", deliverable: `A weekly reading of ${first.metric}`, cadence: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, movesKeyResultId: first.id, ownerName: ownerOf(first.id) });
  }
  return streams;
}

/**
 * P11b D2: a project plan as the Chief sends it. The plan names the one thing the company hands over, so it carries
 * a deliverable and no numbers, and one hire leads it.
 *
 * Returns the bare `Approval`, exactly as `proposeDefaultTeam` does, so neither call site destructures.
 */
export async function proposeProjectPlan(ctx: TestContext, token: string, over: Record<string, unknown> = {}): Promise<Approval> {
  const body = {
    objective: "Win more deals against our closest competitor",
    deliverable: "A battlecard for each of the three named competitors",
    notDoing: ["No pricing changes. The cards describe what we already sell."],
    hires: [
      { name: "Battlecard Lead", title: "Battlecard Lead", lead: true, mission: "Writes the three cards and gets them checked." },
      { name: "Competitor Analyst", title: "Competitor Analyst", mission: "Reads each competitor and hands the lead the facts." },
    ],
    // P11c D3: one bounded piece of work, naming no number, because a project has none. It names no owner either,
    // so a caller that overrides the hires does not have to rewrite the layer as well.
    workstreams: [{ name: "The three battlecards", kind: "project", deliverable: "A battlecard for each of the three named competitors" }] satisfies WorkstreamInput[],
    ...over,
  };
  const res = await ctx.request("POST", "/api/v1/agents/me/org-proposals", body, asAgent(token));
  if (res.status !== 201) throw new Error(`proposeProjectPlan: answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { approval: Approval }).approval;
}

/** `propose_team` with the default video team over the tree's numbers; returns the pending `org_proposal` approval. */
export async function proposeDefaultTeam(ctx: TestContext, token: string, keyResults: readonly OwnableKeyResult[], over: Record<string, unknown> = {}): Promise<Approval> {
  // The layer names its owners, so it is built from the hires the caller actually sends. A caller that overrides
  // `hires` would otherwise get a layer naming people who are not on the proposal, which the route refuses.
  const hires = (over.hires as OrgProposalHireInput[] | undefined) ?? defaultTeamHires(keyResults);
  const res = await ctx.request("POST", "/api/v1/agents/me/org-proposals", { templateKey: "video_production", hires, workstreams: defaultTeamWorkstreams(keyResults, hires), ...over }, asAgent(token));
  if (res.status !== 201) throw new Error(`proposeDefaultTeam: answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { approval: Approval }).approval;
}
