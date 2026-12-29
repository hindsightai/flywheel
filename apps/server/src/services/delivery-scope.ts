import { assertOwnerRelease } from "./owner-release";
import { isDeepStrictEqual } from "node:util";
import { artifacts, browserIdentities, browserSettings, businessFunctions, deliverableTypes, documentRevisions, evidenceTypes, evidenceTypeVersions, finalStagePolicies, pipelineStages, tasks, toolApplications, toolCatalogEntries, toolConnections, type Executor } from "@hindsightai/db";
import { verifiesAfterHandoff, type DeliveryScope, type EvidenceDefinition } from "@hindsightai/shared";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { fromMarkdown } from "mdast-util-from-markdown";
import { offTools } from "./tool-permissions";
import { refusalOfCall } from "./connection-reach";
import { providerOf } from "./browsers";
import { ConflictError } from "../errors";
import { policyFor } from "../repos/completion-evidence";
import type { WorkProductRow } from "../repos/work-products";

interface DeliveryPolicy { policyId: string; definition: EvidenceDefinition; evidenceType: string }

async function resolveScope(db: Executor, companyId: string, teamId: string, planRevisionId: string | null, policy: DeliveryPolicy): Promise<DeliveryScope | null> {
  const declaration = policy.definition.delivery;
  if (!declaration && !verifiesAfterHandoff(policy.definition)) return null;
  const operation = declaration?.operation ?? "manual_handoff";
  const base = { policyId: policy.policyId, planRevisionId, evidenceType: policy.evidenceType, operation,
    destination: declaration?.destination ?? "Owner", account: declaration?.account ?? "owner",
    connectionId: null, identityId: null, blocker: null } as const;
  if (operation === "manual_handoff") return { ...base, actor: "owner", method: "manual" };
  const [stage] = await db.select({ agentId: pipelineStages.ownerAgentId, functionId: deliverableTypes.businessFunctionId }).from(finalStagePolicies)
    .innerJoin(pipelineStages, eq(pipelineStages.id, finalStagePolicies.stageId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, finalStagePolicies.typeId)).where(eq(finalStagePolicies.id, policy.policyId));
  if (!stage?.agentId) return { ...base, actor: "stage_owner", method: "blocked", blocker: "Assign an agent to the delivery stage." };
  const agentId = stage.agentId;
  async function permitted(connectionId: string, applicationKey: string, toolName: string) {
    const off = await offTools(db, { companyId, functionIds: [stage!.functionId], tools: [{ connectionId, toolName }] });
    return !off.size && !await refusalOfCall(db, companyId, agentId, { connectionId, applicationKey, toolName });
  }
  const binding = policy.definition.deliveryTool;
  if (binding) {
    const [active] = await db.select({ id: toolConnections.id, app: toolApplications.key, tool: toolCatalogEntries.toolName }).from(toolConnections)
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .innerJoin(toolCatalogEntries, eq(toolCatalogEntries.connectionId, toolConnections.id))
      .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, binding.connectionId),
        eq(toolConnections.enabled, true), eq(toolConnections.status, "active"), eq(toolCatalogEntries.status, "active"),
        eq(toolCatalogEntries.name, binding.name), inArray(toolCatalogEntries.riskLevel, ["write", "destructive"]),
        inArray(toolConnections.health, ["healthy", "unchecked"])));
    if (active && await permitted(active.id, active.app, active.tool)) return { ...base, actor: "stage_owner", method: "connector", connectionId: active.id };
  }
  const browser = declaration?.browser;
  let blocker = "No enabled delivery connection or authorized browser is available for this account.";
  if (browser) {
    const [login] = await db.select({ identity: browserIdentities, config: toolConnections.config, app: toolApplications.key, profiles: browserSettings.allowedProfileIds }).from(browserIdentities)
      .innerJoin(browserSettings, eq(browserSettings.connectionId, browserIdentities.connectionId))
      .innerJoin(toolConnections, eq(toolConnections.id, browserIdentities.connectionId))
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.id, browser.identityId),
        eq(browserIdentities.teamId, teamId), eq(browserIdentities.profileQuarantined, false),
        eq(toolConnections.enabled, true), eq(toolConnections.status, "active")));
    if (login && providerOf(login) === "self_hosted" && login.profiles.includes(browser.identityId) && login.identity.origins.includes(new URL(browser.formUrl).origin)) {
      if (login.identity.status === "signed_in" && login.identity.hasState && await permitted(login.identity.connectionId, login.app, "browser_deliver_revision"))
        return { ...base, actor: "stage_owner", method: "browser", connectionId: login.identity.connectionId, identityId: browser.identityId };
      blocker = login.identity.status !== "signed_in" || !login.identity.hasState ? "Sign in again to the configured browser account before delivery." :
        "Allow the delivery actor to use the configured browser.";
    }
  }
  return { ...base, actor: "stage_owner", method: "blocked", blocker };
}

async function latestPolicies(db: Executor, companyId: string, functionId: string, typeId?: string) {
  return db.selectDistinctOn([finalStagePolicies.typeId, finalStagePolicies.stageId], {
    policyId: finalStagePolicies.id, stageId: finalStagePolicies.stageId, typeKey: deliverableTypes.key, definition: evidenceTypeVersions.definition, evidenceType: evidenceTypes.key,
  }).from(finalStagePolicies).innerJoin(deliverableTypes, eq(deliverableTypes.id, finalStagePolicies.typeId))
    .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
    .innerJoin(evidenceTypes, eq(evidenceTypes.id, evidenceTypeVersions.evidenceTypeId))
    .where(and(eq(finalStagePolicies.companyId, companyId), eq(evidenceTypes.businessFunctionId, functionId), typeId ? eq(deliverableTypes.id, typeId) : undefined))
    .orderBy(finalStagePolicies.typeId, finalStagePolicies.stageId, desc(finalStagePolicies.version));
}

export async function ownerHandoffsByStage(db: Executor, fn: typeof businessFunctions.$inferSelect) {
  const result = new Map<string, string[]>();
  if (!fn.planAcceptedRevisionId) return result;
  const manual = new Set(fn.planDeliveryScopes?.filter(scope => scope.planRevisionId === fn.planAcceptedRevisionId &&
    scope.operation === "manual_handoff" && scope.actor === "owner").map(scope => scope.policyId));
  if (!manual.size) return result;
  for (const policy of await latestPolicies(db, fn.companyId, fn.id)) {
    if (!policy.stageId || !manual.has(policy.policyId)) continue;
    result.set(policy.stageId, [...(result.get(policy.stageId) ?? []), policy.typeKey]);
  }
  return result;
}

export async function resolvePlanDelivery(db: Executor, fn: typeof businessFunctions.$inferSelect, planRevisionId: string) {
  const scopes = await Promise.all((await latestPolicies(db, fn.companyId, fn.id)).map(policy => resolveScope(db, fn.companyId, fn.teamId, planRevisionId, policy)));
  return scopes.filter((scope): scope is DeliveryScope => !!scope);
}

async function deliveryPolicyForProduct(db: Executor, work: WorkProductRow) {
  let policy = await policyFor(db, work.companyId, work);
  if (!policy) {
    const policies = await latestPolicies(db, work.companyId, work.businessFunctionId, work.typeId);
    if (policies.length === 1) policy = policies[0]!;
  }
  return policy;
}

/** Read the accepted handoff for context only. Authorization still resolves the live scope at delivery. */
export async function hasOwnerHandoff(db: Executor, work: WorkProductRow): Promise<boolean> {
  const policy = await deliveryPolicyForProduct(db, work);
  if (!policy) return false;
  const [plan] = await db.select({ revision: businessFunctions.planAcceptedRevisionId, scopes: businessFunctions.planDeliveryScopes })
    .from(businessFunctions).where(and(eq(businessFunctions.companyId, work.companyId), eq(businessFunctions.id, work.businessFunctionId)));
  return !!plan?.revision && !!plan.scopes?.some(scope => scope.planRevisionId === plan.revision &&
    scope.policyId === policy.policyId && scope.operation === "manual_handoff" && scope.actor === "owner");
}

export async function deliveryScopeForProduct(db: Executor, work: WorkProductRow): Promise<DeliveryScope | null> {
  const [fn] = await db.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, work.companyId), eq(businessFunctions.id, work.businessFunctionId))).for("share");
  const policy = await deliveryPolicyForProduct(db, work);
  if (!policy || !fn) return null;
  if (fn.optionalPlanning && policy.definition.delivery) {
    return resolveScope(db, work.companyId, fn.teamId, null, policy);
  }
  if (policy.definition.delivery && !fn.planAcceptedRevisionId) throw new ConflictError("Accept the delivery plan before authorizing this operation.");
  if (!fn.planAcceptedRevisionId || (!policy.definition.delivery && !fn.planDeliveryScopes?.some(s => s.policyId === policy!.policyId))) return null;
  return resolveScope(db, work.companyId, fn.teamId, fn.planAcceptedRevisionId, policy);
}

export async function assertDeliveryMaterial(db: Executor, work: WorkProductRow, revisionId: string, scope: DeliveryScope) {
  await assertOwnerRelease(db, work);
  const [policy] = await db.select({ definition: evidenceTypeVersions.definition }).from(finalStagePolicies)
    .innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
    .where(and(eq(finalStagePolicies.companyId, work.companyId), eq(finalStagePolicies.id, scope.policyId)));
  const minimum = policy?.definition.delivery?.minimumEmbeddedAssets;
  if (!minimum) return;
  const [revision] = await db.select({ body: documentRevisions.body }).from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, work.companyId), eq(documentRevisions.id, revisionId)));
  const tree = fromMarkdown(revision?.body ?? "");
  const urls = new Set<string>();
  const definitions = new Map<string, string>();
  const references = new Set<string>();
  type Node = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>["children"][number];
  function visit(node: Node) {
    if (node.type === "image") urls.add(node.url);
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === "imageReference") references.add(node.identifier);
    if ("children" in node) node.children.forEach(visit);
  }
  visit(tree);
  for (const ref of references) if (definitions.has(ref)) urls.add(definitions.get(ref)!);
  const ids = Array.from(urls).flatMap(url => /^\/api\/v1\/assets\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/content$/i.exec(url)?.slice(1) ?? []);
  const owned = ids.length ? await db.selectDistinct({ id: artifacts.assetId }).from(artifacts)
    .where(and(eq(artifacts.companyId, work.companyId), inArray(artifacts.assetId, ids), eq(artifacts.kind, "image"),
      or(eq(artifacts.workProductId, work.id), inArray(artifacts.taskId, db.select({ id: tasks.id }).from(tasks).where(eq(tasks.workProductId, work.id)))))) : [];
  if (owned.length < minimum) throw new ConflictError(`Embed at least ${minimum} distinct product images in the reviewed revision. Found ${owned.length}.`, { revisionId });
}


/** A policy may grant the exact operation accepted with the plan. Changed scope needs a new owner decision. */
export async function requiresScopedDeliveryReceipt(db: Executor, work: WorkProductRow, scope: DeliveryScope) {
  if (scope.operation === "manual_handoff") return false;
  if (scope.planRevisionId === null) return true;
  const [row] = await db.select({ definition: evidenceTypeVersions.definition, accepted: businessFunctions.planDeliveryScopes })
    .from(finalStagePolicies).innerJoin(evidenceTypeVersions, eq(evidenceTypeVersions.id, finalStagePolicies.evidenceVersionId))
    .innerJoin(businessFunctions, eq(businessFunctions.id, work.businessFunctionId))
    .where(and(eq(finalStagePolicies.companyId, work.companyId), eq(finalStagePolicies.id, scope.policyId)));
  return !row || row.definition.requireApproval || !row.accepted?.some(s => isDeepStrictEqual(s, scope));
}
