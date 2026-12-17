// Exercise the packaged Next middleware through TLS termination followed by an HTTP gateway.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer as createTlsServer, get } from "node:https";
import { request } from "node:http";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyAccessProxy(serverJs) {
  const dir = mkdtempSync(join(tmpdir(), "flywheel-proxy-"));
  const token = "local-test-access-token-00000000000000";
  let proxy, web;
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", join(dir, "key"), "-out", join(dir, "cert")], { stdio: "ignore" });
    const key = readFileSync(join(dir, "key"));
    const cert = readFileSync(join(dir, "cert"));
    const reservation = createServer();
    reservation.listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    proxy = createTlsServer({ key, cert }, (incoming, outgoing) => {
      const upstream = request({ hostname: "127.0.0.1", port, path: incoming.url, headers: { ...incoming.headers, host: "web.internal", "x-forwarded-proto": "http" } }, response => {
        outgoing.writeHead(response.statusCode, response.headers);
        response.pipe(outgoing);
      });
      upstream.on("error", () => { outgoing.writeHead(502); outgoing.end(); });
      incoming.pipe(upstream);
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const origin = `https://localhost:${proxy.address().port}`;
    web = spawn(process.execPath, [serverJs], { env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", FLYWHEEL_PUBLIC_URL: origin, FLYWHEEL_ACCESS_TOKEN: token }, stdio: "ignore" });
    const deadline = Date.now() + 60000;
    while (true) {
      if ((await fetch(`http://127.0.0.1:${port}/catalog`).catch(() => null))?.status === 401) break;
      if (web.exitCode !== null || Date.now() > deadline) throw new Error("The web access gate did not start");
      await delay(200);
    }
    const visit = (url, headers = {}) => new Promise((resolve, reject) => get(url, { family: 4, ca: cert, agent: false, headers }, res => { res.resume(); resolve(res); }).on("error", reject));
    const response = await visit(`${origin}/en/catalog?view=all&token=${token}`);
    assert.equal(response.statusCode, 303);
    assert.equal(response.headers.location, origin + "/en/catalog?view=all");
    assert.match(response.headers["set-cookie"].join("; "), /; Secure\b/i);
    const cookie = response.headers["set-cookie"][0].split(";")[0];
    const localized = await visit(response.headers.location, { cookie });
    assert.equal(localized.statusCode, 307);
    assert.equal(localized.headers.location, origin + "/catalog?view=all");
  } finally {
    web?.kill();
    if (proxy?.listening) await new Promise(resolve => proxy.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}
