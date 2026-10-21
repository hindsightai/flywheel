import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { defaultConnector } from "./client";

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
