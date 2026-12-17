import { newId, type Executor } from "@hindsightai/db";
import { matchesRequiredAccount, type AccessNeed } from "@hindsightai/shared";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError, DomainError } from "../errors";
import { boundedResponse, guardedHttpDestination, verifyCredentialHeader } from "../mcp/destination";
import { insertCallEvent } from "../repos/tool-call-events";
import { insertInvocation } from "../repos/tool-invocations";
import type { SecretsService } from "./secrets";

export type VaultResourceAccess = { secrets: Pick<SecretsService, "resolveAgentResourceRead" | "recordAccess" | "listAgentResourceReads"> };

function field(body: unknown, path: string): unknown {
  let current = body;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export async function readAgentVaultResource(tx: Executor, deps: VaultResourceAccess, input: {
  companyId: string; agentId: string; runId: string | null | undefined; taskId: string | null; teamId: string | null;
  bindingId: string; serviceOrigin?: string | undefined; service: string; resourceId: string; requiredAccount?: AccessNeed["requiredAccount"];
}) {
  const grant = await deps.secrets.resolveAgentResourceRead(tx, input, false);
  const declaration = grant.declaration;
  if (input.serviceOrigin && new URL(declaration.url).origin !== input.serviceOrigin) throw new ConflictError("Use the resource binding for the supplied service");
  const accountId = declaration.accountId ?? input.bindingId;
  if (!grant.value || declaration.serviceRef !== input.service || declaration.resourceId !== input.resourceId ||
    !matchesRequiredAccount(input.requiredAccount, { accountId, connectionId: null })) {
    throw new ConflictError("The vault binding does not authorize the requested service, account and resource");
  }
  const startedAt = new Date();
  let response: Response;
  try {
    const target = guardedHttpDestination(declaration.url, process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS);
    const headers = new Headers({ Accept: "application/json" });
    const name = declaration.auth === "bearer" ? "Authorization" : declaration.headerName!;
    verifyCredentialHeader(name);
    headers.set(name, (declaration.auth === "bearer" ? "Bearer " : "") + grant.value);
    const options = { method: "GET", headers, dispatcher: target.dispatcher, redirect: "error" as const, signal: AbortSignal.timeout(5000) };
    response = await fetch(target.url, options);
  } catch { throw new DomainError("tool_runtime_unavailable", 502, "The approved resource read could not reach the service"); }
  if (!response.ok || !/^(application\/json|application\/[\w.+-]+\+json)(\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw new ConflictError("The service did not return an authorized resource record");
  }
  let body: unknown;
  try { body = await boundedResponse(response).json(); } catch { throw new ConflictError("The service did not return a valid resource record"); }
  if (field(body, declaration.resourceIdField) !== declaration.resourceId ||
    (declaration.accountIdField && field(body, declaration.accountIdField) !== declaration.accountId)) {
    throw new ConflictError("The service returned a different resource or account");
  }
  const current = await deps.secrets.resolveAgentResourceRead(tx, input, true);
  if (current.secretId !== grant.secretId || current.version !== grant.version ||
    canonicalArgumentsHash(current.declaration) !== canonicalArgumentsHash(declaration)) throw new ConflictError("The vault binding changed during the read");
  await deps.secrets.recordAccess({ companyId: input.companyId, key: current.key, version: current.version,
    actor: { kind: "agent", id: input.agentId }, consumer: "agent_resource_read:" + input.bindingId, runId: input.runId!, taskId: input.taskId, outcome: "resolved" }, tx);
  const checkedAt = new Date();
  const invocation = await insertInvocation(tx, { id: newId(), companyId: input.companyId, agentId: input.agentId, runId: input.runId!,
    taskId: input.taskId, toolName: "vault.resource_read", argumentsHash: canonicalArgumentsHash({ bindingId: input.bindingId, resourceId: input.resourceId }),
    status: "succeeded", decision: "allow", reason: "agent_secret_binding", startedAt, completedAt: checkedAt });
  const proof = { kind: "read" as const, service: input.service, resourceId: input.resourceId, operation: "read" as const,
    accountId, identityId: undefined, scope: "resource" as const };
  await insertCallEvent(tx, { companyId: input.companyId, invocationId: invocation.id, seq: 1, kind: "upstream_finished",
    data: { accessObservation: proof, bindingId: input.bindingId, bindingVersion: grant.version } });
  return { serviceOrigin: new URL(declaration.url).origin, proof, invocation, checkedAt, connectionId: null, bindingId: input.bindingId, bindingVersion: grant.version };
}
