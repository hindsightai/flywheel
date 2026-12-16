import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import type { ConnectorDefinition } from "@hindsight-os/shared";

/** A URL cut down to its scheme and host, which is what a saved login holds. Null for anything that is not a URL. */
export function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The sign-in page of each tool that has one, by the identity of the tool. */
const SIGN_IN_SITE = new Map(
  (catalogue as { connectors: ConnectorDefinition[] }).connectors.flatMap((entry) => {
    const site = originOf(entry.signInUrl);
    return site ? [[entry.identity, site] as const] : [];
  }),
);

/** What a sign-in is wanted for: the saved login a request opened, the sites it asks for, and the tool it gives. */
export interface SignInWanted {
  identityId: string | null;
  origins: readonly string[];
  identity: string | null;
}

/**
 * A saved login signs the team in when it holds a session and no check found the session lapsed. A sign-in makes
 * the row first, with no session, and a check marks a lapsed one `needs_sign_in`.
 */
export function loginHolds(login: { hasState: boolean; status: string }): boolean {
  return login.hasState && login.status !== "needs_sign_in";
}

/**
 * The one rule for "this saved login answers this". The saved login is the one the request opened, or it holds a
 * site the request asks for, or it holds the sign-in page of the tool the request gives.
 *
 * A kind of tool gives no match. A kind holds several tools, and the person picks the tool.
 */
export function loginAnswers(login: { id: string; origins: readonly string[] }, wanted: SignInWanted): boolean {
  if (wanted.identityId === login.id) return true;
  const held = new Set(login.origins.map((origin) => originOf(origin) ?? origin));
  if (wanted.origins.some((origin) => held.has(originOf(origin) ?? origin))) return true;
  const site = wanted.identity ? SIGN_IN_SITE.get(wanted.identity) : undefined;
  return site !== undefined && held.has(site);
}

/** Older requests can pin the exact saved identity while omitting the sign-in URL. Use the declared service origin in that case. */
export function browserCheckOrigins(request: { origins: string[]; identity: string | null; target: { serviceOrigin?: string | undefined; requiredAccount?: { identityId?: string | undefined } | undefined } | null }) {
  if (request.origins.length || !request.target?.requiredAccount?.identityId || !request.identity) return request.origins;
  const serviceOrigin = request.target.serviceOrigin ?? SIGN_IN_SITE.get(request.identity);
  return serviceOrigin ? [serviceOrigin] : [];
}
