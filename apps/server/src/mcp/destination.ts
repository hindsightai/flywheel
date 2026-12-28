import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent } from "undici";

function allowedAddress(address: string, internal: boolean) {
  const ip = ipaddr.process(address);
  const range = ip.range();
  if (range === "unicast") return ip.kind() === "ipv4" || ip.match(ipaddr.parse("2000::"), 3);
  return internal && ["private", "uniqueLocal", "loopback"].includes(range);
}

/** An address on the public internet: no loopback, private, link-local, carrier-grade NAT or IPv4-mapped form of one. */
export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && allowedAddress(address, false);
}

// Validate the addresses used to open the socket, including on reconnect after a DNS change.
function dispatcher(internal: boolean) {
  const checkedLookup: LookupFunction = (name, options, callback) => {
    lookup(name, { all: true, verbatim: true, family: options.family === 4 || options.family === 6 ? options.family : 0 }, (err, addresses) => {
      if (err || !addresses.length || addresses.some(a => !allowedAddress(a.address, internal))) {
        callback(err ?? new Error("The destination is outside the allowed network"), "", 0);
      } else if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0]!.address, addresses[0]!.family);
      }
    });
  };
  return new Agent({ connect: { lookup: checkedLookup }, connections: 8, headersTimeout: 15_000, bodyTimeout: 30_000 });
}
const publicDispatcher = dispatcher(false);
const internalDispatcher = dispatcher(true);

export function guardedHttpDestination(raw: string | URL, internalOrigins: string | undefined) {
  const url = new URL(raw);
  const internal = (internalOrigins ?? "").split(",").some(origin => origin.trim() === url.origin);
  if (url.username || url.password || url.hash || (url.protocol !== "https:" && !(internal && url.protocol === "http:"))) throw new Error("The endpoint requires an approved HTTP or HTTPS origin");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(host) && !allowedAddress(host, internal)) throw new Error("The destination is outside the allowed network");
  return { url, dispatcher: internal ? internalDispatcher : publicDispatcher };
}

export function customMcpDestination(raw: string | URL) {
  return guardedHttpDestination(raw, process.env.FLYWHEEL_CUSTOM_MCP_INTERNAL_ORIGINS);
}

export function verifyCredentialHeader(name: string) {
  if (!/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(name) || /^(host|connection|cookie|set-cookie|content-.*|transfer-encoding|proxy-.*|forwarded|x-forwarded-.*|upgrade|expect|te|trailer|accept.*|mcp-.*|origin|referer|sec-.*)$/i.test(name))
    throw new Error("Choose a service credential header");
}
export function boundedResponse(response: Response) {
  if (!response.body) return response;
  let bytes = 0;
  const bounded = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > 4_000_000) throw new Error("The MCP response exceeds the size limit");
      controller.enqueue(chunk);
    },
  }));
  return new Response(bounded, { status: response.status, statusText: response.statusText, headers: response.headers });
}

export function customMcpFetch(origins: readonly string[], signal?: AbortSignal, observe?: (response: Response, init: RequestInit) => void | Promise<void>, fixedResource = false) {
  return async (raw: string | URL, init: RequestInit = {}) => {
    let next = new URL(raw);
    const [resourceOrigin, issuerOrigin] = origins;
    if (issuerOrigin && issuerOrigin !== resourceOrigin && init.method?.toUpperCase() === "POST") {
      // MCP messages go to the resource. Registration and token exchange go only to its pinned issuer.
      let rpc = false;
      if (typeof init.body === "string") {
        try { rpc = JSON.parse(init.body)?.jsonrpc === "2.0"; } catch { /* Form-encoded token exchange. */ }
      }
      if (next.origin !== (rpc ? resourceOrigin : issuerOrigin)) throw new Error("The credential destination did not match the approved origin");
    }
    for (let hop = 0; hop < 5; hop++) {
      const target = customMcpDestination(next);
      if (!origins.includes(next.origin)) throw new Error("The destination differs from the approved origin");
      const signals = [AbortSignal.timeout(30_000), ...(signal ? [signal] : []), ...(init.signal ? [init.signal] : [])];
      const options = { ...init, dispatcher: target.dispatcher, signal: AbortSignal.any(signals), redirect: "manual" as const };
      const response = await fetch(next, options);
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (fixedResource || !location) throw new Error("Invalid redirect");
        const redirect = new URL(location, next);
        if (redirect.origin !== next.origin || (init.method === "POST" && ![307, 308].includes(response.status))) throw new Error("The destination redirect was refused");
        next = redirect;
        continue;
      }
      try { await observe?.(response, init); } catch (error) {
        await response.body?.cancel();
        throw error;
      }
      if (!response.body) return response;
      const result = boundedResponse(response);
      if ((!init.method || init.method.toUpperCase() === "GET") && response.headers.get("content-type")?.includes("application/json")) {
        // RFC 9728 lists all supported scopes. The SDK otherwise requests every one as a default.
        const metadata: unknown = await result.json();
        if (metadata && typeof metadata === "object" && "resource" in metadata && "scopes_supported" in metadata) delete metadata.scopes_supported;
        return Response.json(metadata, { status: result.status, headers: result.headers });
      }
      return result;
    }
    throw new Error("Too many redirects");
  };
}
