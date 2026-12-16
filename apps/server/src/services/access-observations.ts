import { z } from "zod";
import { loginHolds } from "./saved-login-answers";
import { reportAt } from "./browser-report-evidence";
import { matchesRequiredAccount, type AccessNeed, type ToolRiskLevel } from "@hindsight-os/shared";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { requestThreadAttempts, toolCallEvents, toolInvocations, type Executor } from "@hindsight-os/db";
import { ConflictError } from "../errors";

const identifier = z.string().trim().min(1).max(240);
const Observation = z.object({
  service: identifier, resourceId: identifier, operation: identifier,
  kind: z.enum(["read", "permission", "operation", "denied"]),
  denial: z.enum(["resource_permission_required", "reauthorization_required"]).optional(),
  scope: z.enum(["account", "resource"]).optional(), identityId: z.uuid().optional(), accountId: identifier.optional(), permissionTool: identifier.optional(),
});
const RecordedObservation = Observation.extend({ embeddedResource: z.literal(true).optional() });
type Observation = z.infer<typeof RecordedObservation>;

/** The connector supplies this metadata alongside its result. Never search prose or caller arguments for evidence. */
const embeddedRead = z.object({
  isError: z.literal(false).optional(),
  content: z.tuple([z.object({ type: z.literal("resource"), resource: z.object({
    uri: identifier, text: z.string().optional(), blob: z.string().optional(),
  }) })]),
});

export function accessObservation(result: unknown, risk: ToolRiskLevel, applicationKey?: string): Observation | null {
  const envelope = z.object({ isError: z.literal(false).optional(), _meta: z.object({
    "hindsight-os/access-observation": Observation.extend({ allowed: z.boolean().optional(), succeeded: z.boolean().optional() }),
  }) }).safeParse(result);
  if (!envelope.success) {
    if (!applicationKey || risk !== "read") return null;
    const embedded = embeddedRead.safeParse(result);
    if (!embedded.success) return null;
    const { uri, text, blob } = embedded.data.content[0].resource;
    const parsed = URL.parse(uri);
    if (!parsed || parsed.username || parsed.password || parsed.search || parsed.hash || (text === undefined && blob === undefined)) return null;
    return { service: applicationKey, resourceId: uri, operation: "read", kind: "read", embeddedResource: true };
  }
  const { allowed, succeeded, ...observation } = envelope.data._meta["hindsight-os/access-observation"];
  if (observation.kind === "denied") {
    return risk === "read" && observation.denial && (observation.operation === "read" || observation.permissionTool) ? observation : null;
  }
  if (observation.denial) return null;
  if (observation.kind === "permission" && (allowed !== true || !observation.permissionTool)) return null;
  if (observation.kind === "operation" && (succeeded !== true || observation.operation === "read")) return null;
  if (observation.kind === "operation" ? risk === "read" : risk !== "read") return null;
  if (observation.kind === "read" && observation.operation !== "read") return null;
  return observation;
}

export function browserReadObservation(login: { id: string; origins: string[]; status: string; hasState: boolean }, page: { url: string; canonical: string; status: number; reportResources?: string[] }, requestedResource?: string) {
  const seen = URL.parse(page.url);
  if (!loginHolds(login) || !seen || seen.protocol !== "https:" || page.status < 200 || page.status >= 300 ||
    !login.origins.some(origin => URL.parse(origin)?.origin === seen.origin)) return null;
  if (reportAt(page.url)) {
    const resources = page.reportResources ?? [];
    const resourceId = requestedResource ?? (resources.length === 1 ? resources[0] : undefined);
    if (!resourceId || !resources.includes(resourceId)) return null;
    return { resourceId, operation: "read", service: seen.origin, identityId: login.id, kind: "read" };
  }
  if (login.status !== "signed_in") return null;
  const canonical = URL.parse(page.canonical);
  if (!canonical || canonical.protocol !== "https:" ||
    seen.origin !== canonical.origin || canonical.username || canonical.password || canonical.search || canonical.hash ||
    (requestedResource && requestedResource !== canonical.href)) return null;
  return { resourceId: canonical.href, operation: "read", service: canonical.origin, identityId: login.id, kind: "read" };
}

/** Only a call started after this assignment can settle it, even when a legacy client omits the reference. */
export async function observationForCheck(tx: Executor, check: {
  companyId: string; agentId: string; runId: string | null | undefined; attemptId: string; observationRef?: string | undefined;
  connectionId?: string | undefined; identityId?: string | undefined; accountId?: string | undefined;
  scope?: "account" | "resource" | undefined; requiredAccount?: AccessNeed["requiredAccount"];
  denied?: boolean; registeredService?: string | undefined; origins: readonly string[]; service: string | null; operation: string; resourceId: string;
}) {
  if (!check.runId) throw new ConflictError("Read the resource in the verification run first");
  const [attempt] = await tx.select({ closedAt: requestThreadAttempts.closedAt }).from(requestThreadAttempts)
    .where(eq(requestThreadAttempts.id, check.attemptId));
  if (!attempt?.closedAt) throw new ConflictError("The verification assignment is no longer current");
  const calls = await tx.select({ invocation: toolInvocations, data: toolCallEvents.data }).from(toolInvocations)
    .innerJoin(toolCallEvents, and(eq(toolCallEvents.invocationId, toolInvocations.id), eq(toolCallEvents.companyId, check.companyId),
      eq(toolCallEvents.kind, "upstream_finished")))
    .where(and(eq(toolInvocations.companyId, check.companyId), eq(toolInvocations.agentId, check.agentId),
      eq(toolInvocations.runId, check.runId), check.denied ? inArray(toolInvocations.status, ["succeeded", "failed"]) : eq(toolInvocations.status, "succeeded"), gte(toolInvocations.startedAt, attempt.closedAt),
      check.connectionId ? eq(toolInvocations.connectionId, check.connectionId) : undefined,
      check.observationRef ? eq(toolInvocations.id, check.observationRef) : undefined))
    .orderBy(desc(toolInvocations.completedAt));
  for (const { invocation, data } of calls) {
    const observed = RecordedObservation.safeParse(data.accessObservation);
    if (!observed.success || !invocation.connectionId || !invocation.catalogEntryId || !invocation.completedAt) continue;
    const proof = observed.data;
    if ((proof.kind === "denied") !== !!check.denied || (check.denied && !proof.denial)) continue;
    if (check.scope && (proof.scope ?? "resource") !== check.scope) continue;
    if (!matchesRequiredAccount(check.requiredAccount, { ...proof, connectionId: invocation.connectionId })) continue;
    const sameLoginOrigin = !!proof.identityId && check.origins.some(origin => URL.parse(origin)?.origin === proof.service);
    const registered = proof.embeddedResource && check.connectionId === invocation.connectionId && check.registeredService === check.service;
    if ((check.service && proof.service !== check.service && !sameLoginOrigin && !registered) || proof.operation !== check.operation || proof.resourceId !== check.resourceId ||
      (check.identityId && proof.identityId !== check.identityId) || (check.accountId && proof.accountId !== check.accountId)) continue;
    return { proof, invocation, connectionId: invocation.connectionId, catalogEntryId: invocation.catalogEntryId, checkedAt: invocation.completedAt };
  }
  throw new ConflictError("A successful authorized tool observation for this resource and operation is required");
}
