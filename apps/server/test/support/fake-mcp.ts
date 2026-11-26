import type { McpConnector, McpSession, McpToolDescriptor } from "../../src/mcp/client";

export interface OpenedSession {
  connectionId: string;
  transport: "mcp_http" | "local_stdio" | "rest_api";
  config: Record<string, unknown>;
  /** configPath → plaintext, exactly as the resolver handed it over. Asserted on, never logged. */
  credentials: Record<string, string>;
  command: { command: string; args: string[] } | null;
  /** Whether the session was opened with an `OAuthClientProvider` — true for a connection signed in directly. */
  hasAuthProvider: boolean;
}

export function createFakeMcp() {
  const tools = new Map<string, McpToolDescriptor[]>();
  const answers = new Map<string, unknown>();
  const failures = new Map<string, Error>();
  const connectFailures = new Map<string, string>();
  const calls: { connectionId: string; name: string; args: Record<string, unknown>; credentials: Record<string, string> }[] = [];
  const opened: OpenedSession[] = [];
  let everyConnection: McpToolDescriptor[] | null = null;

  /**
   * The connector the app is built with. `config.__connectionId` is how the fake knows which connection it is
   * being opened for: the service puts the id there on every open (one line in `openSession`, commented as
   * test-only plumbing) because `McpConnector`'s signature deliberately says nothing about connections.
   */
  const connector: McpConnector = async (input) => {
    const connectionId = String(input.config.__connectionId ?? "");
    const reason = connectFailures.get(connectionId);
    if (reason) throw new Error(reason);
    opened.push({ connectionId, transport: input.transport, config: input.config, credentials: input.credentials, command: input.command ?? null, hasAuthProvider: Boolean(input.authProvider) });
    const session: McpSession = {
      listTools: async () => tools.get(connectionId) ?? everyConnection ?? [],
      callTool: async (name, args) => {
        calls.push({ connectionId, name, args, credentials: input.credentials });
        const failure = failures.get(name);
        if (failure) throw failure;
        if (!answers.has(name)) throw new Error(`fakeMcp: no answer registered for ${name}`);
        return answers.get(name);
      },
      close: async () => {},
    };
    return session;
  };

  return {
    connector,
    /** What this connection says it can do. Each tool is the shape `listTools` returns, annotations included. */
    serve(connectionId: string, descriptors: Array<Partial<McpToolDescriptor> & { name: string }>): void {
      tools.set(connectionId, descriptors.map((d) => ({ description: "", inputSchema: { type: "object" }, ...d })) as McpToolDescriptor[]);
    },
    /**
     * What any connection says, for a server opened before the connection it belongs to exists. An aggregator
     * is probed to see what is on the other end and read again through the connection that probe creates; one
     * server answers both, so the fake has to as well. A connection with its own `serve` still wins.
     */
    serveAll(descriptors: Array<Partial<McpToolDescriptor> & { name: string }>): void {
      everyConnection = descriptors.map((d) => ({ description: "", inputSchema: { type: "object" }, ...d })) as McpToolDescriptor[];
    },
    /** What a call to this tool returns. */
    answer(toolName: string, result: unknown): void {
      answers.set(toolName, result);
    },
    /** What a call to this tool throws. */
    fail(toolName: string, error: Error): void {
      failures.set(toolName, error);
    },
    /** Opening a session for this connection throws with this message (ECONNREFUSED, spawn ENOENT, …). */
    failConnect(connectionId: string, reason: string): void {
      connectFailures.set(connectionId, reason);
    },
    /** Every call made, in order: `{ connectionId, name, args, credentials }`. */
    calls,
    /** Every session opened, in order — `opened.length` is how "started one child and reused it" is asserted. */
    opened,
    reset(): void {
      everyConnection = null;
      tools.clear();
      answers.clear();
      failures.clear();
      connectFailures.clear();
      calls.length = 0;
      opened.length = 0;
    },
  };
}
