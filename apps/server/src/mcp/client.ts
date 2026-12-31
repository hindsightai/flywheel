import { ResourceAccessDenied } from "./resource-access-denied";
import { BankConnection, bankQuestion, bankRecallTool, bankResult } from "./bank-recall";
import { customMcpFetch } from "./destination";
import type { BrowserDelivery } from "../services/delivery-calls";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { extractWWWAuthenticateParams, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";

/** One tool, exactly as a connection advertises it. `annotations` is the server's own claim about its effect. */
export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** A locally declared charge on the bound account makes this a write. */
  billable?: boolean;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined;
}

/** What a connection can do, for exactly as long as one operation needs it. */
export interface McpSession {
  /** Set by the inventory service from the account used to open this session. */
  oauthGeneration?: string;
  deliverRevision?(input: BrowserDelivery, lookup: boolean): Promise<unknown>;
  /** A built-in operation whose launcher enforces its own deadline and cleans up before returning. */
  ownsDeadline?(tool: string): boolean;
  listTools(): Promise<McpToolDescriptor[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

/**
 * How a session is opened. The real one builds a transport from the connection; the tests hand in a fake. The
 * credentials arrive already resolved, as plain values, and are used here and nowhere else — they are not stored on
 * the session, not logged, and for stdio they go on `env`, never in `args`.
 */
export type McpConnector = (input: {
  transport: "mcp_http" | "local_stdio" | "rest_api";
  config: Record<string, unknown>;
  credentials: Record<string, string>;
  command?: { command: string; args: string[] } | undefined;
  /**
   * An OAuth client for connections that are signed into rather than keyed. The SDK uses it on every request:
   * it attaches the access token, refreshes an expired one, and asks for authorization when there is none. A
   * connection that has a key passes none of this and nothing about it changes.
   */
  authProvider?: OAuthClientProvider | undefined;
  onScopeChallenge?: (operation: string, scope: string) => Promise<void>;
  fetch?: ReturnType<typeof customMcpFetch> | undefined;
  signal: AbortSignal;
}) => Promise<McpSession>;

/**
 * The address to dial, which is usually configuration and occasionally a credential.
 *
 * Zapier's MCP endpoint carries its token *in the URL*: an operator creates a server in Zapier and is given
 * `https://mcp.zapier.com/api/mcp/s/<token>/mcp`, with no header to put anywhere and no key to paste separately.
 * So a credential bound at the path `url` replaces the configured address, and `config.url` holds only the part
 * that is safe to show — because config is read back by every page that lists connections and may never hold a
 * secret.
 *
 * **The origin must agree, and that is a security rule rather than a validation.** A connection that displays
 * `mcp.zapier.com` must not dial somewhere else because a stored value said so. The vault is a store, not an
 * authority on where a connection points: without this check, overwriting one secret would silently redirect
 * every tool call on that connection — and every credential that travels with them — to a host nobody reviewed.
 * A disagreement is a configuration fault, so it refuses rather than picking one.
 */
export function remoteUrl(config: Record<string, unknown>, credentials: Record<string, string>): URL {
  const configured = new URL(String(config.url ?? ""));
  const secret = credentials.url;
  if (!secret) return configured;
  let resolved: URL;
  try {
    resolved = new URL(secret);
  } catch {
    // Deliberately says nothing about the value: it is a token-bearing URL and this message reaches a log.
    throw new Error("The stored address for this connection is not a URL");
  }
  if (resolved.origin !== configured.origin) throw new Error("The stored address for this connection does not match the one it is configured for");
  return resolved;
}

export const defaultConnector: McpConnector = async (input) => {
  const bank = input.config.customMcp === true && input.config.bank ? BankConnection.parse(input.config.bank) : null;
  const client = new Client({ name: "flywheel", version: "0.0.0" }, { capabilities: {} });
  if (input.transport === "local_stdio") {
    if (!input.command) throw new Error("A local tool server needs a command template");
    // Values on `env`, never on `args`: a command line is readable by every process on the machine.
    //
    // Two things are deliberate here. The child starts from the SDK's default environment — a short allowlist
    // (PATH, HOME and friends) — and never from this process's own, which holds the key every secret in the
    // vault is sealed with and the database URL. And only `env.*` credentials are passed: a `headers.*` path
    // belongs to an HTTP connection and has no business on a child's environment.
    const env: Record<string, string> = { ...getDefaultEnvironment() };
    for (const [path, value] of Object.entries(input.credentials)) if (path.startsWith("env.")) env[path.slice("env.".length)] = value;
    await client.connect(new StdioClientTransport({ command: input.command.command, args: input.command.args, env }));
  } else {
    const url = remoteUrl(input.config, input.credentials);
    if (bank) {
      const suffix = bank.protocol === "mcp" ? "/mcp/" + encodeURIComponent(bank.id) + "/" : "/v1/default/banks/" + encodeURIComponent(bank.id) + "/memories/recall";
      if (!url.pathname.endsWith(suffix) || url.search || url.hash) throw new Error("The stored endpoint does not match the configured bank");
    }
    // `config.headers` is for the headers a server needs that are not credentials — the acting user an Arcade
    // gateway resolves its authorizations against, say. They sit in config because config is read back by every
    // page that lists connections and so may never hold a secret; a resolved credential at the same name wins,
    // which is why these are laid down first.
    const headers: Record<string, string> = {};
    const configured = input.config.headers;
    if (configured && typeof configured === "object") for (const [name, value] of Object.entries(configured as Record<string, unknown>)) if (typeof value === "string") headers[name] = value;
    for (const [path, value] of Object.entries(input.credentials)) if (path.startsWith("headers.")) headers[path.slice("headers.".length)] = value;
    if (input.credentials.bearerToken) headers.Authorization = "Bearer " + input.credentials.bearerToken;
    // The SDK's `StreamableHTTPClientTransport` declares `sessionId: string | undefined` where `Transport`
    // declares it optional; under `exactOptionalPropertyTypes` those are different types, and that mismatch is
    // the whole of what this cast says.
    const origins = [url.origin, ...(typeof input.config.issuerOrigin === "string" ? [input.config.issuerOrigin] : [])];
    const guarded = input.config.customMcp === true ? customMcpFetch(origins, input.signal, async (response, init) => {
      if (response.status !== 403 || !input.onScopeChallenge || typeof init.body !== "string") return;
      const { scope, error } = extractWWWAuthenticateParams(response);
      if (error !== "insufficient_scope" || !scope || !/^[A-Za-z0-9._:/ -]{1,512}$/.test(scope)) return;
      const rpc = JSON.parse(init.body);
      if (rpc.method !== "tools/call" || typeof rpc.params?.name !== "string") return;
      await input.onScopeChallenge(rpc.params.name, scope);
      throw new Error("The account needs additional consent for this operation");
    }, !!bank) : undefined;
    const fetchFn = input.fetch ?? guarded;
    if (bank?.protocol === "rest") {
      return {
        listTools: async () => [bankRecallTool],
        async callTool(name, args) {
          const query = bankQuestion(name, args);
          const reply = await fetchFn!(url, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ query, budget: "low" }) });
          if (!reply.ok) {
            await reply.body?.cancel();
            if (reply.status === 401 || reply.status === 403) throw new ResourceAccessDenied("hindsight", bank.id, reply.status);
            throw new Error("The bank refused the recall operation");
          }
          return bankResult(bank.id, await reply.json());
        },
        close: async () => {},
      };
    }
    const transport = new StreamableHTTPClientTransport(url, { ...(fetchFn ? { fetch: fetchFn } : {}), requestInit: { headers }, ...(input.authProvider ? { authProvider: input.authProvider } : {}) });
    try {
      await client.connect(transport as unknown as Parameters<typeof client.connect>[0]);
    } catch (error) {
      await client.close().catch(() => undefined);
      if (guarded) throw new Error("The custom MCP connection failed");
      throw error;
    }
  }
  return {
    async listTools() {
      try {
        const page = await client.listTools();
        const tools = [...page.tools];
        const seen = new Set<string>();
        let cursor = page.nextCursor;
        while (input.config.customMcp === true && cursor) {
          if (seen.has(cursor) || seen.size >= 50 || tools.length > 1024) throw new Error("Invalid tool list");
          seen.add(cursor);
          const more = await client.listTools({ cursor });
          tools.push(...more.tools);
          cursor = more.nextCursor;
        }
        if (bank) {
          if (!tools.some(tool => tool.name === "recall")) throw new Error("This endpoint does not offer bank recall");
          return [bankRecallTool];
        }
        return tools.map(t => ({
          name: t.name, description: t.description ?? "", inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
          annotations: t.annotations as McpToolDescriptor["annotations"],
        }));
      } catch (error) {
        if (input.config.customMcp === true) throw new Error("Could not read the custom MCP catalog");
        throw error;
      }
    },
    async callTool(name, args) {
      try {
        if (bank) return bankResult(bank.id, await client.callTool({ name: "recall", arguments: { query: bankQuestion(name, args) } }));
        return await client.callTool({ name, arguments: args });
      } catch (error) {
        if (input.config.customMcp === true) throw new Error("The custom MCP operation failed");
        throw error;
      }
    },
    close: () => client.close(),
  };
};
