import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { defaultConnector, remoteUrl } from "../../src/mcp/client";

/**
 * What a connection actually puts on the wire.
 *
 * `config.headers` carries the headers a server needs that are not credentials — the acting user an Arcade
 * gateway resolves its authorizations against, say — and that is a claim about a socket, not about a service.
 * So this suite opens one: a server that records what arrived and refuses, which is all the handshake needs to
 * get as far as the headers.
 */
describe("opening an HTTP connection", () => {
  const seen: IncomingHttpHeaders[] = [];
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({ ...req.headers });
      res.writeHead(401, { "content-type": "application/json" }).end('{"error":"nope"}');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));

  /** Open, let the refusal end it, and hand back the headers of the request that reached the server. */
  async function headersOf(config: Record<string, unknown>, credentials: Record<string, string>): Promise<IncomingHttpHeaders> {
    seen.length = 0;
    await expect(defaultConnector({ transport: "mcp_http", config: { url, ...config }, credentials, signal: AbortSignal.timeout(5_000) })).rejects.toThrow();
    const headers = seen[0];
    if (!headers) throw new Error("the connector did not reach the server");
    return headers;
  }

  it("sends the headers the config carries beside the credential the resolver supplied", async () => {
    const headers = await headersOf({ headers: { "Arcade-User-ID": "chris@example.com" } }, { "headers.authorization": "Bearer arc-token" });
    expect(headers["arcade-user-id"]).toBe("chris@example.com");
    expect(headers.authorization).toBe("Bearer arc-token");
  });

  /** A credential is the vault's answer and config is an operator's note, so the two must never be able to tie. */
  it("lets a resolved credential win over a config header of the same name", async () => {
    const headers = await headersOf({ headers: { authorization: "Bearer stale" } }, { "headers.authorization": "Bearer fresh" });
    expect(headers.authorization).toBe("Bearer fresh");
  });

  it("sends nothing of its own when the config names no headers", async () => {
    const headers = await headersOf({}, { "headers.x-consumer-api-key": "ck" });
    expect(headers["x-consumer-api-key"]).toBe("ck");
    expect(headers.authorization).toBeUndefined();
  });
});

/**
 * Where a connection dials, when the address is itself the credential.
 *
 * Zapier hands the operator one string — `https://mcp.zapier.com/api/mcp/s/<token>/mcp` — with no header to put
 * anywhere. So the token-bearing URL lives in the vault and `config.url` holds only the public part, because
 * config is read back by every page that lists connections.
 */
describe("the address a remote connection dials", () => {
  it("uses the configured address when no stored one exists", () => {
    expect(remoteUrl({ url: "https://mcp.example.com/mcp" }, {}).toString()).toBe("https://mcp.example.com/mcp");
  });

  it("prefers the stored address, which is the one carrying the token", () => {
    const url = remoteUrl({ url: "https://mcp.zapier.com/api/mcp/mcp" }, { url: "https://mcp.zapier.com/api/mcp/s/tok/mcp" });
    expect(url.toString()).toBe("https://mcp.zapier.com/api/mcp/s/tok/mcp");
  });

  /**
   * The security rule in this file. The vault is a store, not an authority on where a connection points:
   * without this, overwriting one secret would silently redirect every tool call on a connection that still
   * displays `mcp.zapier.com` — and every credential travelling with those calls — to a host nobody reviewed.
   */
  it("refuses a stored address pointing somewhere other than the configured host", () => {
    expect(() => remoteUrl({ url: "https://mcp.zapier.com/api/mcp/mcp" }, { url: "https://evil.example.com/api/mcp/s/tok/mcp" })).toThrow(/does not match/u);
  });

  it("treats a different scheme or port as a different host, because they are", () => {
    expect(() => remoteUrl({ url: "https://mcp.zapier.com/mcp" }, { url: "http://mcp.zapier.com/mcp" })).toThrow(/does not match/u);
    expect(() => remoteUrl({ url: "https://mcp.zapier.com/mcp" }, { url: "https://mcp.zapier.com:8443/mcp" })).toThrow(/does not match/u);
  });

  /** Neither message may quote the value: it is a token-bearing URL and these reach a log. */
  it("says nothing about the stored value when it cannot be used", () => {
    const secret = "not-a-url-but-still-a-secret";
    expect(() => remoteUrl({ url: "https://mcp.zapier.com/mcp" }, { url: secret })).toThrow(/is not a URL/u);
    try {
      remoteUrl({ url: "https://mcp.zapier.com/mcp" }, { url: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
    try {
      remoteUrl({ url: "https://mcp.zapier.com/mcp" }, { url: "https://evil.example.com/x?token=sekrit" });
    } catch (error) {
      expect((error as Error).message).not.toContain("sekrit");
      expect((error as Error).message).not.toContain("evil.example.com");
    }
  });
});
