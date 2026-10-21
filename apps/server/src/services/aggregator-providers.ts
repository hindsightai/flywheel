import type { AggregatorMessageCode, AggregatorProvider } from "@hindsight-os/shared";

/**
 * What one check of an aggregator account came back with.
 *
 * The failure half carries a *code*, never the provider's own words, and that is a security property rather than
 * a stylistic one: Composio's 401 body is `{"error":{"message":"Invalid API key: bog**c123", ...}}` — it echoes a
 * masked fragment of the key you sent. Nothing a provider says about a credential is repeated into our logs, our
 * database or our page. The HTTP status survives as a message param, because "Composio answered 503" is worth
 * being told and worth retrying, while the body it arrived in is not.
 */
export type AggregatorProbe =
  | { ok: true; accountLabel: string | null; catalogCount: number | null }
  | { ok: false; code: Extract<AggregatorMessageCode, "key_rejected" | "provider_error" | "unreachable">; params: Record<string, string | number> };

export interface AggregatorProviderDescriptor {
  provider: AggregatorProvider;
  /** The provider's own name for itself. Used in logs; the page reads its own `en.json` key. */
  label: string;
  /** Where the key lives in the vault. Fixed per provider, so this page and the Secrets page name the same thing. */
  secretKey: string;
  /** Where the operator gets a key, so nobody has to go hunting for it mid-form. */
  apiKeyUrl: string;
  check(apiKey: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<AggregatorProbe>;
}

/** A provider that cannot say hello inside this is not something to make an operator watch a spinner for. */
export const PROBE_TIMEOUT_MS = 10_000;

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const count = (source: Record<string, unknown>, key: string): number | null => (typeof source[key] === "number" && Number.isFinite(source[key]) ? (source[key] as number) : null);

/**
 * One request, one reading of the answer. Every provider funnels through here so the three failure shapes are
 * decided in one place rather than once per provider: the key was refused, the provider answered with something
 * else, or no answer came at all. Neither provider has a `whoami` a project key may call, so a successful check
 * proves the key works and reports a count — it cannot report whose account it is. We say the count.
 */
async function probe(
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  url: string,
  headers: Record<string, string>,
  read: (body: Record<string, unknown>) => number | null,
): Promise<AggregatorProbe> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json", ...headers }, signal });
  } catch {
    // DNS, a refused connection, or our own timeout. Nothing was said, so nothing is claimed about the key.
    return { ok: false, code: "unreachable", params: {} };
  }
  // Both providers answer 401 for a key that is wrong, missing or revoked. A 403 means the key is real but is not
  // allowed here, which is still something only the operator can fix, so it reads the same way.
  if (response.status === 401 || response.status === 403) return { ok: false, code: "key_rejected", params: {} };
  if (!response.ok) return { ok: false, code: "provider_error", params: { status: response.status } };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // A 200 that is not JSON is the provider misbehaving, not the key being wrong.
    return { ok: false, code: "provider_error", params: { status: response.status } };
  }
  return { ok: true, accountLabel: null, catalogCount: read(asRecord(body)) };
}

/**
 * Composio. `GET /toolkits` is the cheapest call that both proves the key and answers "what did connecting this
 * get me": its envelope carries `total_items`, the number of toolkits the project can reach. There is no public
 * toolkit list — the catalogue needs the key too — so this one call stands in for both questions.
 *
 * v3.1 is current; v3.0 still answers and is documented as the previous version, so the version is pinned here
 * rather than left to a default that could move under us.
 */
const composio: AggregatorProviderDescriptor = {
  provider: "composio",
  label: "Composio",
  secretKey: "COMPOSIO_API_KEY",
  apiKeyUrl: "https://app.composio.dev/developers",
  check: (apiKey, fetchImpl, signal) => probe(fetchImpl, signal, "https://backend.composio.dev/api/v3.1/toolkits?limit=1", { "x-api-key": apiKey }, (body) => count(body, "total_items")),
};

/**
 * Arcade. Three differences from Composio, all of them load-bearing:
 *
 * - it authenticates with a bearer token rather than a custom header;
 * - it has **no** `/toolkits` route, so `/apps` is the list of reachable services and `total_count` is its size;
 * - `/v1/health` exists but is unauthenticated, so it cannot be used to check a key, however cheap it looks.
 */
const arcade: AggregatorProviderDescriptor = {
  provider: "arcade",
  label: "Arcade",
  secretKey: "ARCADE_API_KEY",
  apiKeyUrl: "https://api.arcade.dev/dashboard/api-keys",
  check: (apiKey, fetchImpl, signal) => probe(fetchImpl, signal, "https://api.arcade.dev/v1/apps?limit=1", { authorization: `Bearer ${apiKey}` }, (body) => count(body, "total_count")),
};

export const AGGREGATOR_DESCRIPTORS: Record<AggregatorProvider, AggregatorProviderDescriptor> = { composio, arcade };
