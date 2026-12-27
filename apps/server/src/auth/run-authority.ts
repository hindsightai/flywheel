import { lookbackDuty } from "../repos/lookback-duty";
import { retryOnLockConflict } from "../db/errors";
import { functionsOfItsTeam } from "../repos/function-of-task";
import { findWorkProduct } from "../repos/work-products";
import { findAgent } from "../repos/agents";
import { request } from "./mutation-context";
import { capClaims } from "@hindsightai/shared";
import type { AgentPrincipal, RequestActor } from "./current-actor";
import { ownershipLockKey } from "../runtime/run-leases";
import { grantedClaims } from "../services/trust";
import { lockCompany } from "../repos/companies";
import { agents, agentApiKeys, agentWakeupRequests, businessFunctions, inboxSubjects, tasks, workProducts, runs, type Database, type Executor, type Tx } from "@hindsightai/db";
import { and, isNotNull, or, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { ForbiddenError, NotFoundError } from "../errors";

type Origin = { runId: string; companyId: string; agentId: string; leaseKey?: string };

// Authentication and write admission share the same predicate. Writes that can
// outlive admission must hold the run lock in their own mutation transaction.
export async function requireActiveRun(db: Executor, origin: Origin, mode: "admit" | "lock") {
  const { runId, companyId, agentId, leaseKey } = origin;
  const query = db.select({ marks: runs.marks, taskId: runs.taskId, wakeId: runs.wakeId, invocationSource: runs.invocationSource }).from(runs).where(and(
    eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.agentId, agentId),
    eq(runs.status, "running"), isNull(runs.cancelRequestedAt),
    leaseKey === undefined ? sql`not exists (select 1 from flywheel.run_worker_leases l where l.run_id = ${runs.id})` : sql`exists (select 1 from flywheel.run_worker_leases l
      where l.run_id = ${runs.id} and l.agent_key_id = ${leaseKey} and l.expires_at > clock_timestamp())`,
  ));
  const [run] = await (mode === "lock" ? query.for("update") : query);
  if (!run) throw new ForbiddenError("This run is no longer active for this agent", { code: "run_not_active", runId });
  if (run.taskId) {
    const receipt = await lookbackDuty(db, companyId, run.taskId, agentId);
    const duty = run.marks.lookback;
    if (receipt || duty) {
      if (!receipt || !duty || receipt.workProductId !== duty.workProductId || receipt.generation !== duty.generation)
        throw new ForbiddenError("This lookback must be reissued.");
      return { ...run, reviewClosed: !!receipt.disposition };
    }
  }
  return { ...run, reviewClosed: false };
}

// Reopening the task never restores an earlier execution's authority.
export async function revokeTaskRuns(tx: Executor, companyId: string, taskId: string) {
  await tx.update(runs).set({ cancelRequestedAt: new Date() }).where(and(
    eq(runs.companyId, companyId), eq(runs.taskId, taskId),
    inArray(runs.status, ["queued", "running"]), isNull(runs.cancelRequestedAt),
  ));
}

type Target = {
  companyId: string;
  taskIds?: readonly (string | null | undefined)[];
  functionIds?: readonly (string | null | undefined)[];
  productIds?: readonly (string | null | undefined)[];
  documentTaskId?: string | undefined;
  standing?: boolean;
  checkout?: boolean;
  lockCompany?: boolean;
  createTask?: { workProductId: string | null | undefined; assigneeId: string | null | undefined };
};

/** A step for the same team's product can be assigned without a delegation grant. */
export async function teamStep(tx: Executor, companyId: string, agentId: string,
  workProductId: string | null | undefined, assigneeId: string | null | undefined) {
  if (!workProductId) return false;
  const product = await findWorkProduct(tx, companyId, workProductId);
  if (!product || !(await functionsOfItsTeam(tx, companyId, agentId)).includes(product.businessFunctionId)) return false;
  if (!assigneeId || assigneeId === agentId) return true;
  const [me, assignee] = await Promise.all([findAgent(tx, companyId, agentId), findAgent(tx, companyId, assigneeId)]);
  return Boolean(me?.teamId && assignee?.teamId === me.teamId && assignee.status === "active");
}

export function mutationTransaction<T>(db: Database, write: (tx: Tx) => Promise<T>) {
  return retryOnLockConflict(() => db.transaction(write));
}

type MutationOrigin = AgentPrincipal | RequestActor | null;
const ids = (values: readonly (string | null | undefined)[]) => [...new Set(values.filter((id): id is string => !!id))].sort();
const inactive = () => new ForbiddenError("This run is no longer active for this agent", { code: "run_not_active" });
type LockedOrigin = { agentId: string; companyId: string } & (
  | { kind: "run"; lateAnswer: boolean; runId: string; taskId: string | null; leaseKey: string | undefined }
  | { kind: "standing"; runId: null; taskId: null }
);
const locks = new WeakMap<Tx, {
  origin: LockedOrigin;
  keyId: string | undefined;
  destinations: ReadonlySet<string>;
  tasks: ReadonlySet<string>;
  functions: ReadonlySet<string>;
  products: Set<string>;
}>();

function assertDestination(destinations: ReadonlySet<string>, target: Target) {
  if (target.documentTaskId && !destinations.has(target.documentTaskId))
    throw new ForbiddenError("This agent has no grant to edit the destination task.", { code: "outside_boundary" });
}

// Resolve the lock set without granting anything from the snapshot. A concurrent
// transfer to a different parent or function invalidates the entire attempt.
async function lockResources(tx: Executor, target: Target, taskId: string | null) {
  const { companyId } = target;
  const requested = ids([taskId, target.documentTaskId, ...target.taskIds ?? []]);

  // Lock both sides of a conversation in UUID order for review, close,
  // comment and delivery. A link never contributes a destination grant.
  const links = async () => requested.length ? tx.select({thread:inboxSubjects.taskId, assignment:inboxSubjects.assignmentId})
    .from(inboxSubjects).where(and(eq(inboxSubjects.companyId,companyId),isNotNull(inboxSubjects.assignmentId),
      or(inArray(inboxSubjects.taskId,requested),inArray(inboxSubjects.assignmentId,requested)))).orderBy(inboxSubjects.taskId) : [];
  const beforeLinks = await links();
  const projection = { id: tasks.id, parent: tasks.parentTaskId, fn: tasks.businessFunctionId, product: tasks.workProductId };
  const snapshot = requested.length ? await tx.select(projection).from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, requested))) : [];
  const related = ids([...requested, ...snapshot.map(t => t.parent)]);
  const locked = ids([...related, ...beforeLinks.flatMap(l => [l.thread, l.assignment])]);
  const capacity = ids([...target.functionIds ?? [], ...snapshot.map(t => t.fn)]);
  if (capacity.length) await tx.select({ id: businessFunctions.id }).from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), inArray(businessFunctions.id, capacity)))
    .orderBy(businessFunctions.id).for("no key update");
  const rows = related.length ? await tx.select({ ...projection, assigneeId: tasks.assigneeId, assigneeKind: tasks.assigneeKind,
    status: tasks.status, completedAt: tasks.completedAt, conversationAgentId: tasks.conversationAgentId }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, locked))).orderBy(tasks.id).for("update") : [];
  if (JSON.stringify(beforeLinks) !== JSON.stringify(await links()))
    throw Object.assign(new Error("Conversation changed during admission"), { code: "40001" });
  for (const before of snapshot) {
    const after = rows.find(t => t.id === before.id);
    if (!after || before.parent !== after.parent || before.fn !== after.fn || before.product !== after.product)
      throw Object.assign(new Error("Task relationships changed during admission"), { code: "40001" });
  }
  return { rows: rows.filter(t => related.includes(t.id)), capacity, related, products: ids([...target.productIds ?? [], ...snapshot.map(t => t.product)]) };
}

async function lockProducts(tx: Executor, companyId: string, products: string[]) {
  if (products.length) await tx.select({ id: workProducts.id }).from(workProducts)
    .where(and(eq(workProducts.companyId, companyId), inArray(workProducts.id, products))).orderBy(workProducts.id).for("update");
}

/** Called by the transaction owner, before target-specific permissions and writes.
 * Nested writers share an already locked origin, never a process-wide admission. */
export async function authorizeMutation(tx: Executor, supplied: MutationOrigin, target: Target) {
  const origin = await lockCommand(tx, supplied, target, "write");
  if (origin === "receipt_only") throw inactive();
  return origin;
}

// A command can close its own task. A concurrent retry may only read its
// existing receipt. Never cache a mutation grant on that path.
export async function authorizeRetry(tx: Executor, principal: AgentPrincipal, target: Pick<Target, "companyId" | "taskIds" | "productIds">) {
  return await lockCommand(tx, principal, target, "retry") === "receipt_only" ? "receipt_only" : "write";
}

type ReviewBinding = { workProductId: string; generation: number };

export function authorizeLookback(tx: Executor, principal: AgentPrincipal, binding: ReviewBinding) {
  return lockCommand(tx, principal, { companyId: principal.companyId, productIds: [binding.workProductId] }, "retry", binding);
}

async function lockCommand(tx: Executor, supplied: MutationOrigin, target: Target, mode: "write" | "retry", review?: ReviewBinding) {
  const { companyId } = target;
  if (!("rollback" in tx)) throw new Error("Mutation authority requires a transaction");
  const context = request.getStore();
  const principal = context?.principal ?? (supplied && "agentId" in supplied ? supplied : undefined);
  const actor = principal ?? supplied;
  if (!actor || actor.kind !== "agent") {
    if (target.lockCompany && !await lockCompany(tx, companyId, "no key update")) throw new NotFoundError("Organization not found");
    if (target.taskIds?.length || target.productIds?.length || target.documentTaskId) {
      const { products } = await lockResources(tx, target, null);
      await lockProducts(tx, companyId, products);
    }
    return null;
  }
  const agentId = "agentId" in actor ? actor.agentId : actor.id;
  const runId = actor.runId ?? null;
  if ((principal && principal.companyId !== companyId) || (!runId && (!target.standing || principal?.perRunKey || principal?.taskId))) throw inactive();
  if (supplied?.kind === "agent" && (("agentId" in supplied ? supplied.agentId : supplied.id) !== agentId ||
      (supplied.runId && supplied.runId !== runId))) throw inactive();
  const held = locks.get(tx);
  if (held) {
    const { origin } = held;
    if (origin.agentId !== agentId || origin.runId !== runId || origin.companyId !== companyId ||
        (principal && (held.keyId !== principal.keyId || origin.taskId !== principal.taskId))) throw inactive();
    if (origin.kind === "run" && origin.lateAnswer) throw inactive();
    assertDestination(held.destinations, target);
    if (ids(target.taskIds ?? []).some(id => !held.tasks.has(id)) ||
        ids(target.functionIds ?? []).some(id => !held.functions.has(id)))
      throw new ForbiddenError("The command did not lock the destination task or function.");
    // Newly inserted results have no identity at the start of an assignment.
    const additional = ids(target.productIds ?? []).filter(id => !held.products.has(id));
    await lockProducts(tx, companyId, additional);
    for (const id of additional) held.products.add(id);
    return origin;
  }
  const leaseKey = principal?.perRunKey ? principal.keyId : undefined;
  if (leaseKey && runId) await tx.execute(sql`select pg_advisory_xact_lock_shared(${ownershipLockKey(runId)})`);
  if (!await lockCompany(tx, companyId, "no key update")) throw new NotFoundError("Organization not found");
  const [agent] = await tx.select({ id: agents.id, permissions: agents.permissions }).from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId), eq(agents.status, "active"))).for("share");
  if (!agent) throw inactive();
  if (agent.permissions.boundary && context) {
    for (const destination of context.destinations) {
      if (!destination || !agent.permissions.boundary.taskIds.includes(destination))
        throw new ForbiddenError("The destination is outside the current boundary.", { code: "outside_boundary" });
    }
  }
  let keyClaims: string[] = ["*"];
  if (principal) {
    const [key] = await tx.select({ claims: agentApiKeys.claims }).from(agentApiKeys).where(and(
      eq(agentApiKeys.companyId, companyId), eq(agentApiKeys.agentId, agentId), eq(agentApiKeys.id, principal.keyId),
      isNull(agentApiKeys.revokedAt))).for("share");
    if (!key) throw inactive();
    keyClaims = key.claims;
    if (context?.claims.size) {
      const granted = capClaims(await grantedClaims(tx, companyId, agent), key.claims);
      for (const claim of context.claims) if (!granted.includes(claim)) throw new ForbiddenError("Permission revoked", { code: "missing_claim", claim });
    }
  }
  const taskId = principal ? principal.taskId : runId ? (await tx.select({ id: runs.taskId }).from(runs)
    .where(and(eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.agentId, agentId))))[0]?.id ?? null : null;
  const { rows, products, capacity, related } = await lockResources(tx, target, taskId);
  const run = runId ? await requireActiveRun(tx, { companyId, runId, agentId, ...(leaseKey && { leaseKey }) }, "lock") : null;
  if (run && run.taskId !== taskId) throw inactive();
  const duty = run?.marks.lookback;
  if (duty || review) {
    if (!duty || !review || duty.workProductId !== review.workProductId || duty.generation !== review.generation)
      throw new ForbiddenError("This run can only complete its assigned lookback.");
  }
  let lateAnswer = false;
  const assigned = (row: typeof rows[number]) => row.assigneeKind === "agent" && row.assigneeId === agentId || row.conversationAgentId === agentId;
  if (taskId) {
    const source = rows.find(t => t.id === taskId);
    if (!source || ["scheduled", "cancelled"].includes(source.status) ||
        (!assigned(source) && !(target.checkout && !source.assigneeId))) throw inactive();
    if (source.status === "done") {
      if (mode === "retry" && run) {
        await lockProducts(tx, companyId, products);
        return "receipt_only" as const;
      }
      // A late answer can start new work. It never reopens the source or advances a product.
      if (!target.createTask || target.createTask.workProductId || !source.completedAt ||
          !runId || !run?.wakeId || run.invocationSource !== "question_answered") throw inactive();
      const w = agentWakeupRequests;
      const [wake] = await tx.select({ payload: w.payload }).from(w).where(and(
        eq(w.id, run.wakeId), eq(w.runId, runId), eq(w.companyId, companyId), eq(w.agentId, agentId),
        eq(w.taskId, taskId), eq(w.status, "claimed"), eq(w.reason, "question_answered"),
        eq(w.requestedByKind, "user"), gte(w.createdAt, source.completedAt),
      )).for("share");
      if (wake?.payload.answeredAfterDone !== true) throw inactive();
      lateAnswer = true;
    }
  }
  const destinations = new Set(rows.filter(row => agent.permissions.boundary
    ? agent.permissions.boundary.taskIds.includes(row.id) : assigned(row)).map(row => row.id));
  assertDestination(destinations, target);
  await lockProducts(tx, companyId, products);
  if (target.createTask && !await teamStep(tx, companyId, agentId, target.createTask.workProductId, target.createTask.assigneeId)) {
    const claims = capClaims(await grantedClaims(tx, companyId, agent), keyClaims);
    if (!claims.includes("delegation:tasks:create"))
      throw new ForbiddenError("Task creation requires a delegation grant.", { code: "missing_claim", claim: "delegation:tasks:create" });
  }
  const origin: LockedOrigin = runId
    ? { kind: "run", lateAnswer, companyId, agentId, runId, taskId, leaseKey }
    : { kind: "standing", companyId, agentId, runId: null, taskId: null };
  locks.set(tx, { origin, keyId: principal?.keyId, destinations, tasks: new Set(related),
    functions: new Set(capacity), products: new Set(products) });
  return origin;
}
