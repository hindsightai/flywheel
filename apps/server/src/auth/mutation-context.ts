import { AsyncLocalStorage } from "node:async_hooks";
import type { Claim } from "@hindsightai/shared";
import type { AgentPrincipal } from "./current-actor";

type Authenticated = { principal: AgentPrincipal; claims: Set<Claim>; destinations: Set<string | null> };
export const request = new AsyncLocalStorage<Authenticated>();

// The HTTP key and lease must survive adapters that pass only an attribution
// actor to a service. Internal callers supply their own origin explicitly.
export const withAgentPrincipal = <T>(principal: AgentPrincipal, work: () => T) =>
  request.run({ principal, claims: new Set(), destinations: new Set() }, work);

export function rememberRequiredClaims(claims: readonly Claim[]) {
  const current = request.getStore();
  if (current) for (const claim of claims) current.claims.add(claim);
}

export function rememberDestination(taskId: string | null | undefined) {
  request.getStore()?.destinations.add(taskId ?? null);
}
