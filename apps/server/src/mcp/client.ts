import type { BrowserDelivery } from "../services/delivery-calls";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";

/** One tool, exactly as a connection advertises it. `annotations` is the server's own claim about its effect. */
export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined;
}

/** What a connection can do, for exactly as long as one operation needs it. */
export interface McpSession {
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
  const client = new Client({ name: "hindsight-os", version: "0.0.0" }, { capabilities: {} });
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
    // `config.headers` is for the headers a server needs that are not credentials — the acting user an Arcade
    // gateway resolves its authorizations against, say. They sit in config because config is read back by every
    // page that lists connections and so may never hold a secret; a resolved credential at the same name wins,
    // which is why these are laid down first.
    const headers: Record<string, string> = {};
    const configured = input.config.headers;
    if (configured && typeof configured === "object") for (const [name, value] of Object.entries(configured as Record<string, unknown>)) if (typeof value === "string") headers[name] = value;
    for (const [path, value] of Object.entries(input.credentials)) if (path.startsWith("headers.")) headers[path.slice("headers.".length)] = value;
    // The SDK's `StreamableHTTPClientTransport` declares `sessionId: string | undefined` where `Transport`
    // declares it optional; under `exactOptionalPropertyTypes` those are different types, and that mismatch is
    // the whole of what this cast says.
    const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers }, ...(input.authProvider ? { authProvider: input.authProvider } : {}) });
    await client.connect(transport as unknown as Parameters<typeof client.connect>[0]);
  }
  return {
    async listTools() {
      const { tools } = await client.listTools();
      return tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
        annotations: t.annotations as McpToolDescriptor["annotations"],
      }));
    },
    callTool: (name, args) => client.callTool({ name, arguments: args }).then((r) => r as unknown),
    close: () => client.close(),
  };
};
