/**
 * Connecting one catalogue entry, through the aggregator that offers it.
 *
 * Most of the 1,557 services in the catalogue are reached *through* Composio or Arcade rather than directly, so
 * "Connect Slack" on a Composio-backed card is not a new tool connection. The company already has one — the
 * Composio account itself, which Task 1 made a `tool_connections` row — and what Connect does is authorize the
 * Slack *toolkit* inside it, by calling the aggregator's own management tool over that same connection.
 *
 * ---
 *
 * **The result shapes, written down before any of the code below was, because getting them wrong is the whole
 * risk here.** An MCP tool result is not one shape; it is a small family of them, and the aggregators use most
 * of the family. The list below records the shapes this code handles.
 *
 * *Where the payload hides.* Four places, and any given answer uses one or more:
 *
 * 1. the top level itself — `{ results: { slack: { … } } }`, a bare object with no envelope at all;
 * 2. under `result` — a JSON-RPC envelope: `{ jsonrpc, id, result: { … } }`;
 * 3. under `result.structuredContent` — the typed channel of the MCP spec:
 *    `{ result: { structuredContent: { data: { results: { slack: { … } } } } } }`;
 * 4. **inside a `result.content[]` text block** — `{ result: { content: [{ type: "text", text: "{…json…}" }] } }`.
 *    This is the common real shape. The payload is a JSON *string*, so anything that only walks objects sees an
 *    empty result and reports "not connected" against a toolkit that is live. Every block is parsed; a block
 *    that is not JSON is prose and proves nothing.
 *
 * *What "connected" looks like.* Somewhere under the payload, an entry keyed by or naming the toolkit carries a
 * status: `{ results: { circleback_mcp: { toolkit: "circleback_mcp", status: "active", accounts: [{ status:
 * "active", is_default: true }] } } }`. The live gateway sends it lower-case and the documentation sends it
 * upper-case, so it is compared case-insensitively; `connected: true` means the same thing. Only the *requested*
 * toolkit can establish success — a payload listing `gmail: { status: "ACTIVE" }` beside `slack: { accounts:
 * [{ status: "INITIATED" }] }` means Slack is not connected, and a reader that does not scope by toolkit says it
 * is.
 *
 * *What "authorization required" looks like.* Three different shapes, one per aggregator and one from the
 * protocol:
 *
 * - **Composio** answers the `add` action with a hosted link: `{ results: { slack: { redirect_url:
 *   "https://connect.composio.dev/link/<id>" } } }`, nested at any depth. The host and the `/link/` path are
 *   checked, because `redirect_url` is an ordinary field name that arbitrary application data also uses, and a
 *   link we hand a browser is a navigation target we are vouching for.
 * - **Arcade** answers an errored result with the provider's own sign-in URL in a text block:
 *   `{ result: { isError: true, content: [{ type: "text", text: "{\"authorization_url\":\"https://…\"}" }] } }`.
 * - **The protocol itself** elicits: either a request `{ method: "elicitation/create", params: { mode: "url",
 *   elicitationId, url } }`, or a JSON-RPC error `{ error: { code: -32042, data: { elicitations: [{ mode:
 *   "url", elicitationId, url }] } } }`.
 *
 * *What failure looks like.* `{ error: … }` at the top, `result.isError === true`, or a payload carrying
 * `successful: false` / `success: false` / a non-null `error`. Note the trap in the last one: a *successful*
 * Composio answer carries `error: null`, so the test has to be for a truthy error and not for the key.
 *
 * *What accounts look like.* `{ results: { slack: { accounts: [{ id, alias, status, is_default }] } } }`, and
 * the account records also carry `access_token`. Only identity and state are kept.
 *
 * ---
 *
 * Nothing a provider *says* leaves this file. Every failure becomes a code and parameters the web renders from
 * its own `en.json`, exactly as `aggregator-providers.ts` does and for exactly the same reason: Composio's
 * refusals quote a masked fragment of the API key back at you, and an MCP transport error carries the whole
 * response body.
 */
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import type { Database } from "@hindsight-os/db";
import {
  connectorIdentity,
  type AggregatorProvider,
  type ConnectorAppAccount,
  type ConnectorConnectMessageCode,
  type ConnectorConnectResult,
  type ConnectorDefinition,
  type ConnectorSetupStatus,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { McpSession } from "../mcp/client";
import { findCompanyById } from "../repos/companies";
import { classifyProbeFailure } from "./aggregator-providers";
import type { ConnectorAppsService } from "./connector-apps";
import type { SecretsService } from "./secrets";
import type { ToolConnectionsService } from "./tool-connections";

/** The same file the browse page reads, indexed by the key a card is addressed with. Read once, never written. */
const BY_IDENTITY = new Map((catalogue as { connectors: ConnectorDefinition[] }).connectors.map((connector) => [connector.identity, connector]));

/** Composio's one tool for this, and the only one it offers: listing, adding, renaming and removing accounts. */
export const COMPOSIO_MANAGE = "COMPOSIO_MANAGE_CONNECTIONS";

/**
 * Arcade names a tool `<Toolkit>_ManageAuthorization` (or `<Toolkit>.ManageAuthorization`) where it offers one.
 * It is the only tool we will call to authorize: Arcade also answers `authorization_url` from *any* unauthorized
 * tool, and reaching for an arbitrary one of those would mean invoking a stranger's write to find out whether a
 * sign-in is needed.
 */
const ARCADE_MANAGE = /(?:^|[._])manageauthorization$/iu;

/** Composio vouches for its own handoff links and nowhere else; `redirect_url` is too ordinary a name to trust bare. */
const COMPOSIO_LINK_HOST = "connect.composio.dev";

/** Deep enough for the nesting these gateways actually use, shallow enough that a cyclic answer cannot hang a request. */
const MAX_DEPTH = 12;
const MAX_VISITS = 20_000;

/** A JSON object and nothing else: an array is a container to walk, not a record to read fields off. */
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * Every place a tool result might have put its payload, as a flat list to walk.
 *
 * The `content[].text` branch is the one that matters: a gateway that answers in the text channel and is read
 * only through the structured one reports "not connected" for a toolkit that is live.
 */
export function payloadsOf(response: unknown): Record<string, unknown>[] {
  const root = record(response);
  if (!root) return [];
  const result = record(root.result) ?? root;
  const payloads: Record<string, unknown>[] = [result];
  const structured = record(result.structuredContent);
  if (structured) payloads.push(structured);
  if (Array.isArray(result.content)) {
    for (const item of result.content.slice(0, 100)) {
      const block = record(item);
      if (block?.type !== "text" || typeof block.text !== "string") continue;
      try {
        const parsed = record(JSON.parse(block.text));
        if (parsed) payloads.push(parsed);
      } catch {
        // A block that is not JSON is the gateway talking to a model. It is not evidence either way.
      }
    }
  }
  return payloads;
}

/** Whether the aggregator said the call itself failed. A successful Composio answer carries `error: null`, so truthiness is the test. */
function refused(response: unknown, payloads: Record<string, unknown>[]): boolean {
  const root = record(response);
  const result = record(root?.result) ?? root;
  if (root?.error || result?.isError === true) return true;
  return payloads.some((payload) => Boolean(payload.error) || payload.successful === false || payload.success === false);
}

/**
 * The loose key two spellings of the same toolkit meet on. Composio echoes back exactly what it was sent, so raw
 * equality carries that case; Arcade's catalogue slug (`slack-api`) and its tool prefix (`Slack`) are different
 * strings for one thing, which is what this is for.
 */
export const toolkitKey = (value: string): string => connectorIdentity(value.replace(/[-_]+/gu, " "));

/** Whether this entry is about the toolkit we asked about, by the several names an aggregator gives it. */
function names(entry: Record<string, unknown>, toolkit: string): boolean {
  const candidates = [entry.toolkit, entry.toolkit_name, entry.toolkit_slug, entry.name, record(entry.toolkit)?.slug];
  return candidates.some((candidate) => typeof candidate === "string" && (candidate === toolkit || toolkitKey(candidate) === toolkitKey(toolkit)));
}

/**
 * Walk the payloads, visiting only what the requested toolkit owns.
 *
 * A payload is a map keyed by toolkit as often as it is a list of records naming one, so selection travels two
 * ways: a key that is the toolkit, and a field inside the entry that names it. Once selected it stays selected
 * for everything below, because the accounts are nested under the entry that names the toolkit, not beside it.
 */
function walk(payloads: Record<string, unknown>[], toolkit: string, visit: (entry: Record<string, unknown>, selected: boolean) => void): void {
  let visited = 0;
  const descend = (value: unknown, selected: boolean, depth: number): void => {
    if (++visited > MAX_VISITS || depth > MAX_DEPTH) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 1000)) descend(item, selected, depth + 1);
      return;
    }
    const entry = record(value);
    if (!entry) return;
    const here = selected || names(entry, toolkit);
    visit(entry, here);
    for (const [key, child] of Object.entries(entry)) descend(child, here || key === toolkit || toolkitKey(key) === toolkitKey(toolkit), depth + 1);
  };
  for (const payload of payloads) descend(payload, false, 0);
}

/** Whether the requested toolkit — and only it — is live. `gmail: ACTIVE` next to `slack: INITIATED` is not Slack. */
export function isConnected(payloads: Record<string, unknown>[], toolkit: string): boolean {
  let connected = false;
  walk(payloads, toolkit, (entry, selected) => {
    if (!selected) return;
    if (entry.connected === true) connected = true;
    if (typeof entry.status === "string" && entry.status.toUpperCase() === "ACTIVE") connected = true;
  });
  return connected;
}

/** Identity and state only. An aggregator's account record also holds the token it keeps on the company's behalf. */
export function accountsOf(payloads: Record<string, unknown>[], toolkit: string): ConnectorAppAccount[] {
  const accounts = new Map<string, ConnectorAppAccount>();
  walk(payloads, toolkit, (entry, selected) => {
    if (!selected || !Array.isArray(entry.accounts)) return;
    for (const item of entry.accounts.slice(0, 200)) {
      const account = record(item);
      const id = account?.id ?? account?.account_id ?? account?.connected_account_id;
      if (typeof id !== "string" || id.length === 0 || id.length > 200) continue;
      accounts.set(id, {
        id,
        alias: typeof account?.alias === "string" ? account.alias.slice(0, 100) : null,
        status: typeof account?.status === "string" ? account.status.toUpperCase().slice(0, 40) : "UNKNOWN",
        isDefault: account?.is_default === true || account?.isDefault === true,
      });
    }
  });
  return [...accounts.values()];
}

/**
 * A link is a navigation target we are vouching for, so it is checked before it is one: https, a real host, no
 * userinfo (which is how a link is dressed up as one host while reaching another) and no fragment.
 */
function safeLink(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.hash) return null;
  return url.toString();
}

/** A URL elicitation, whether it arrived as a request or inside a JSON-RPC error. */
function elicitedLink(value: unknown): string | null {
  const item = record(value);
  if (item?.mode !== "url" || typeof item.elicitationId !== "string") return null;
  return safeLink(item.url);
}

/**
 * Where to send the browser, read out of whichever of the three shapes the aggregator used.
 *
 * The provider decides which fields count. `redirect_url` and `authorization_url` are ordinary names that
 * ordinary application data also carries, so neither is read from a tool that was not asked to authorize
 * anything — the caller has already narrowed this to the management tool it chose.
 */
function authorizationUrl(response: unknown, payloads: Record<string, unknown>[], provider: AggregatorProvider, toolkit: string): string | null {
  const root = record(response);
  if (root?.method === "elicitation/create") {
    const link = elicitedLink(root.params);
    if (link) return link;
  }
  const error = record(root?.error);
  const elicitations = record(error?.data)?.elicitations;
  if (error?.code === -32042 && Array.isArray(elicitations)) {
    for (const item of elicitations.slice(0, 8)) {
      const link = elicitedLink(item);
      if (link) return link;
    }
  }

  let found: string | null = null;
  walk(payloads, toolkit, (entry) => {
    if (found) return;
    if (provider === "arcade") {
      found = safeLink(entry.authorization_url);
      return;
    }
    // Composio hands back a hosted link on its own domain. Any other host under this field name is application
    // data that happens to be called `redirect_url`, and following it would be navigating somewhere nobody vouched for.
    const link = safeLink(entry.redirect_url);
    if (link && new URL(link).host === COMPOSIO_LINK_HOST && new URL(link).pathname.startsWith("/link/")) found = link;
  });
  return found;
}

/** One more account for a tool that may already have one, and the name it takes in the aggregator. */
export interface AnotherAccount {
  another?: boolean | undefined;
  alias?: string | undefined;
}

export interface ConnectorConnectDeps {
  db: Database;
  log: Logger;
  /** The aggregator's own connection, its catalogue, and the one place a session on it is opened. */
  toolConnections: Pick<ToolConnectionsService, "listConnections" | "listCatalog" | "openCallSession" | "refreshCatalog">;
  /** `resolveForTool` and nothing else: the credential is named on the connection and resolved by the vault, never held here. */
  secrets: Pick<SecretsService, "resolveForTool">;
  /**
   * Where what this check saw gets written down.
   *
   * `record` and nothing else. Every answer here is an observation the browse page needs: without it an operator
   * authorizes Slack, watches this dialog say connected, closes it, and finds a card that still says nothing
   * until the next background sweep.
   */
  apps: Pick<ConnectorAppsService, "record">;
}

export function createConnectorConnectService(deps: ConnectorConnectDeps) {
  /** The company's own account with this aggregator, which is an ordinary tool connection keyed by its name. */
  const aggregatorConnection = async (companyId: string, provider: AggregatorProvider) =>
    (await deps.toolConnections.listConnections(companyId)).find((candidate) => candidate.applicationKey === provider && candidate.enabled);

  /**
   * One round trip to an aggregator about one toolkit.
   *
   * `list` asks what it already holds; `add` asks it to start an authorization. They answer in the same shapes,
   * which is why there is one reader: the difference between "what is the state" and "make it so" is an argument,
   * not a code path.
   */
  async function ask(companyId: string, userId: string, identity: string, provider: AggregatorProvider, action: "list" | "add", more: AnotherAccount = {}): Promise<ConnectorConnectResult> {
    if (!(await findCompanyById(deps.db, companyId))) throw new NotFoundError("Organization not found", { companyId });
    const connector = BY_IDENTITY.get(identity);
    if (!connector) throw new NotFoundError("No such connector", { identity });
    const toolkit = connector.toolkits[provider];
    if (!toolkit) {
      throw new ValidationError("That aggregator does not offer this service", {
        fields: [{ path: "provider", message: `${connector.name} is not reachable through ${provider}` }],
      });
    }

    const answer = (status: ConnectorSetupStatus, messageCode: ConnectorConnectMessageCode, extra: { authorizationUrl?: string; accounts?: ConnectorAppAccount[] } = {}): ConnectorConnectResult => ({
      identity,
      provider,
      toolkit,
      status,
      authorizationUrl: extra.authorizationUrl ?? null,
      accounts: extra.accounts ?? [],
      messageCode,
      // The service's own name, which is ours and not the provider's: every sentence on the card wants it.
      messageParams: { service: connector.name },
    });

    // An aggregator account *is* a tool connection (Task 1), so this is the connection — there is no second one
    // to make, and the whole of "connect Slack" happens inside the account the company already has.
    const connection = await aggregatorConnection(companyId, provider);
    if (!connection) throw new ConflictError("No aggregator account is connected for this provider", { provider });

    // Which tool to call is read off the connection's own catalogue rather than assumed: a gateway that has not
    // been refreshed, or one the operator built without the authorization tools, cannot do this and should say so
    // rather than fail upstream with a sentence we would have to repeat.
    const catalog = await deps.toolConnections.listCatalog(companyId, connection.id);
    const management = catalog.find((entry) =>
      provider === "composio" ? entry.toolName === COMPOSIO_MANAGE : ARCADE_MANAGE.test(entry.toolName) && toolkitKey(entry.toolName.split(/[._]/u)[0] ?? "") === toolkitKey(toolkit),
    );
    if (!management) return answer("not_connected", "no_management_tool");

    const credentials = await deps.secrets.resolveForTool({ companyId, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    if (!credentials.ok) throw new ConflictError("This connection is waiting on a credential", { missing: credentials.missing, refused: credentials.refused });

    // Composio takes a batch of toolkit operations; Arcade's authorization tool is already per-toolkit and takes
    // nothing. One shape each, because this is the only call either of them is made for.
    // An alias names the new account in Composio. A team's connect task sends the team's name.
    const args = provider === "composio" ? { toolkits: [{ name: toolkit, action, ...(action === "add" && more.alias ? { alias: more.alias } : {}) }] } : {};

    let response: unknown;
    let session: McpSession | null = null;
    try {
      session = await deps.toolConnections.openCallSession(companyId, connection.id, credentials.values);
      response = await session.callTool(management.toolName, args);
    } catch (error) {
      // The message is matched and then thrown away. What it quotes — a masked key fragment, a whole response
      // body — is exactly what must not reach a log line or a page.
      const code = classifyProbeFailure(error);
      deps.log.warn("connector authorization did not complete", { companyId, provider, identity, code });
      return answer("not_connected", code);
    } finally {
      if (session) await session.close().catch(() => undefined);
    }

    const payloads = payloadsOf(response);
    const accounts = accountsOf(payloads, toolkit);
    const observed = isConnected(payloads, toolkit);

    /**
     * Write down what this answer established, so the service's card reflects it without waiting for a sweep.
     *
     * Awaited, not fired and forgotten. It is one local upsert, and the operator who just watched this dialog
     * say "connected" is about to look at the card behind it: an answer that can arrive before its own evidence
     * is a race that shows them the old state exactly when they are checking.
     *
     * The failure is swallowed, though. A note we could not take is not a reason to refuse to tell them what
     * the aggregator said.
     */
    const note = async (status: "connected" | "not_connected") => {
      try {
        await deps.apps.record(companyId, provider, userId, toolkit, status, accounts);
      } catch (error) {
        deps.log.warn("could not record what the aggregator said about a service", { companyId, provider, identity, message: error instanceof Error ? error.message : String(error) });
      }
    };

    // The handoff is read before the refusal, because for Arcade they are the same answer: it reports "not
    // executed; authorize first" as an *errored* result whose only useful content is the sign-in URL. Reading
    // the error first would turn every Arcade authorization into a provider failure.
    const url = authorizationUrl(response, payloads, provider, toolkit);
    // The person asked for one more account. The link is the sign-in of that account. An account that is already
    // ACTIVE stays connected, so the tool is not recorded as not connected.
    if (url && more.another) {
      await note(observed ? "connected" : "not_connected");
      return answer("authorization_required", "authorization_required", { authorizationUrl: url, accounts });
    }
    // An account that is already ACTIVE wins over a new link. Composio answers a second "add" with a link for one
    // more account, and the tool is connected all the same.
    if (url && observed) {
      await note("connected");
      return answer("connected", "connected", { accounts });
    }
    if (url) {
      // A sign-in that has not happened yet is genuinely not connected, and recording that is how a card stops
      // claiming a service the operator abandoned halfway through is live.
      await note("not_connected");
      return answer("authorization_required", "authorization_required", { authorizationUrl: url, accounts });
    }
    if (refused(response, payloads)) {
      // Deliberately records nothing. A refusal is not an observation of the account: it is the aggregator
      // declining to look, and writing "not connected" for it would un-connect a live service on the strength
      // of a bad request.
      deps.log.warn("aggregator refused a connector authorization", { companyId, provider, identity });
      return answer("not_connected", "provider_error");
    }
    await note(observed ? "connected" : "not_connected");
    if (observed) return answer("connected", "connected", { accounts });
    return answer("not_connected", "not_connected", { accounts });
  }

  return {
    aggregatorConnection,
    /**
     * Authorize this service inside the chosen aggregator.
     *
     * Deliberately one call and not a check-then-act pair: asking Composio to add an account it already holds
     * answers with the account, so the "already connected" case falls out of the same round trip rather than
     * costing a second one that could disagree with the first.
     */
    async connect(companyId: string, userId: string, identity: string, provider: AggregatorProvider, more: AnotherAccount = {}): Promise<ConnectorConnectResult> {
      if (more.another && provider !== "composio") {
        throw new ValidationError("Only Composio holds more than one account for a tool", { fields: [{ path: "another", message: "Arcade holds one sign-in for each tool" }] });
      }
      const result = await ask(companyId, userId, identity, provider, "add", more);
      /**
       * A newly authorized service can change what the aggregator's connection offers, so its catalogue is read
       * again. It matters for a gateway that exposes a tool
       * per service, like Arcade's: without this, an operator authorizes Slack and the tools they just unlocked
       * never appear to an agent.
       *
       * It changes nothing for Composio, whose endpoint offers a fixed set of meta-tools and reaches an
       * authorized service *through* them rather than adding one. That difference is the aggregator's, not ours,
       * and the refresh is cheap enough not to be worth branching on.
       *
       * A refresh that fails does not undo an authorization that succeeded: the account is connected either way,
       * and the next check picks the catalogue up.
       */
      if (result.status === "connected") {
        const connection = await aggregatorConnection(companyId, provider);
        if (connection) {
          try {
            await deps.toolConnections.refreshCatalog(companyId, connection.id);
          } catch (error) {
            deps.log.warn("could not re-read the aggregator's catalogue after an authorization", { companyId, provider, identity, message: error instanceof Error ? error.message : String(error) });
          }
        }
      }
      return result;
    },

    /** What the aggregator already holds for this service, so a card can show which account is authorized. */
    status: (companyId: string, userId: string, identity: string, provider: AggregatorProvider): Promise<ConnectorConnectResult> => ask(companyId, userId, identity, provider, "list"),
  };
}

export type ConnectorConnectService = ReturnType<typeof createConnectorConnectService>;
