// The relay against a fake Chromium: `spawn` answers a child whose stderr prints a DevTools address that points at a
// tiny TCP server in this file, so the protocol, the directories, the token checks and the idle timer are all
// exercised without a browser. `node --test docker/browser/relay.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createRelay, chromiumArgs } from "./relay.mjs";

const RELAY_TOKEN = "relay-secret";

/** Answers the WebSocket handshake with a 101 and then echoes bytes; records each request head it saw. */
async function fakeDevTools() {
  const heads = [];
  const server = createServer((socket) => {
    let buffered = "";
    let upgraded = false;
    socket.on("data", (chunk) => {
      if (upgraded) {
        socket.write(chunk);
        return;
      }
      buffered += chunk.toString("latin1");
      const end = buffered.indexOf("\r\n\r\n");
      if (end === -1) return;
      heads.push(buffered.slice(0, end));
      upgraded = true;
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      const rest = Buffer.from(buffered.slice(end + 4), "latin1");
      if (rest.length) socket.write(rest);
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, heads, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** A child process stand-in: `kill` ends it the way a signal would. */
function fakeChild() {
  const child = new EventEmitter();
  child.pid = 4242;
  child.stderr = new PassThrough();
  child.killed = false;
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal);
    if (child.killed) return;
    child.killed = true;
    setImmediate(() => child.emit("exit", null, signal));
  };
  return child;
}

async function setup(options = {}) {
  const devtools = await fakeDevTools();
  const dataDir = mkdtempSync(join(tmpdir(), "hos-relay-"));
  const spawned = [];
  const spawn = (binary, args, spawnOptions) => {
    const child = fakeChild();
    spawned.push({ binary, args, spawnOptions, child });
    setImmediate(() => {
      if (options.failToStart) {
        child.stderr.write("Fontconfig error: no fonts\n");
        child.emit("exit", 1, null);
        return;
      }
      child.stderr.write(`DevTools listening on ws://127.0.0.1:${devtools.port}/devtools/browser/x\n`);
    });
    return child;
  };
  const relay = createRelay({ port: 0, host: "127.0.0.1", token: RELAY_TOKEN, chromiumPath: "/fake/chromium", dataDir, spawn, idleMs: options.idleMs ?? 60_000, startTimeoutMs: 2_000, log: () => {} });
  const { port } = await relay.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = (method, path, body, headers = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${RELAY_TOKEN}`, "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const teardown = async () => {
    await relay.close();
    await devtools.close();
  };
  return { relay, devtools, dataDir, spawned, port, base, call, teardown };
}

/** Opens the upgrade on the relay as raw TCP and resolves once the 101 has arrived. */
function upgrade(port, path) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    let head = "";
    const onData = (chunk) => {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      socket.off("data", onData);
      const status = head.slice(0, end);
      const rest = Buffer.from(head.slice(end + 4), "latin1");
      if (!status.startsWith("HTTP/1.1 101")) {
        socket.destroy();
        reject(new Error(status));
        return;
      }
      resolve({ socket, rest });
    };
    socket.on("data", onData);
    socket.on("error", reject);
    socket.on("connect", () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: http://evil.example\r\n\r\n`);
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("every route but healthz wants the relay bearer", async () => {
  const t = await setup();
  try {
    const health = await fetch(`${t.base}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, sessions: 0 });
    for (const [method, path] of [["POST", "/sessions"], ["DELETE", "/sessions/a"], ["GET", "/profiles"]]) {
      const res = await fetch(`${t.base}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path}`);
      assert.ok((await res.json()).error);
      const wrong = await fetch(`${t.base}${path}`, { method, headers: { authorization: "Bearer nope" } });
      assert.equal(wrong.status, 401, `${method} ${path} with the wrong token`);
    }
    assert.equal(t.spawned.length, 0);
  } finally {
    await t.teardown();
  }
});

test("POST /sessions starts Chromium with the control plane's flags and answers id, wsUrl and token", async () => {
  const t = await setup();
  try {
    const res = await t.call("POST", "/sessions", { width: 1280, height: 720, proxyServer: "http://proxy:3128" });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.id, /^[0-9a-f-]{36}$/);
    assert.equal(body.wsUrl, `ws://127.0.0.1:${t.port}/sessions/${body.id}/devtools`);
    assert.match(body.token, /^[A-Za-z0-9_-]{32}$/);
    assert.deepEqual(Object.keys(body).sort(), ["id", "token", "wsUrl"]);

    const { binary, args, spawnOptions } = t.spawned[0];
    assert.equal(binary, "/fake/chromium");
    assert.equal(args[0], "--headless=new");
    assert.ok(args.includes("--proxy-server=http://proxy:3128"));
    assert.ok(args.includes("--remote-debugging-port=0"));
    assert.ok(args.includes("--window-size=1280,720"));
    assert.ok(args.includes("--disable-dev-shm-usage"));
    assert.ok(args.includes("--disable-gpu"));
    assert.ok(!args.includes("--no-sandbox"));
    assert.equal(args.at(-1), "about:blank");
    assert.deepEqual(spawnOptions.stdio, ["ignore", "ignore", "pipe"]);
    assert.deepEqual(args, chromiumArgs({ userDataDir: join(t.dataDir, "sessions", body.id), width: 1280, height: 720, proxyServer: "http://proxy:3128" }));

    const health = await (await fetch(`${t.base}/healthz`)).json();
    assert.equal(health.sessions, 1);
    assert.equal(t.relay.sessions()[0].id, body.id);
  } finally {
    await t.teardown();
  }
});

test("wsUrl follows the Host header and X-Forwarded-Proto", async () => {
  const t = await setup();
  try {
    // fetch() will not send a Host of its own, so this one goes over http.request as an ingress would.
    const res = await new Promise((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port: t.port, method: "POST", path: "/sessions", headers: { authorization: `Bearer ${RELAY_TOKEN}`, "content-type": "application/json", host: "browser.internal:9222", "x-forwarded-proto": "https" } },
        (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(body) }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ id: "s1", width: 800, height: 600 }));
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.wsUrl, "wss://browser.internal:9222/sessions/s1/devtools");
    assert.ok(!t.spawned[0].args.some((a) => a.startsWith("--proxy-server")), "no proxy flag without a proxy");
  } finally {
    await t.teardown();
  }
});

test("a profile keeps its directory under profiles/, a session gets one under sessions/ that is removed with it", async () => {
  const t = await setup();
  try {
    const profile = await (await t.call("POST", "/sessions", { id: "p", width: 1, height: 1, profileId: "acme-twitter" })).json();
    assert.equal(profile.id, "p");
    assert.ok(t.spawned[0].args.includes(`--user-data-dir=${join(t.dataDir, "profiles", "acme-twitter")}`));
    assert.ok(existsSync(join(t.dataDir, "profiles", "acme-twitter")));

    await t.call("POST", "/sessions", { id: "s", width: 1, height: 1 });
    assert.ok(t.spawned[1].args.includes(`--user-data-dir=${join(t.dataDir, "sessions", "s")}`));
    assert.ok(existsSync(join(t.dataDir, "sessions", "s")));

    assert.equal((await t.call("DELETE", "/sessions/s")).status, 204);
    assert.equal((await t.call("DELETE", "/sessions/p")).status, 204);
    await sleep(20);
    assert.ok(!existsSync(join(t.dataDir, "sessions", "s")), "the session directory is gone");
    assert.ok(existsSync(join(t.dataDir, "profiles", "acme-twitter")), "the profile stays");
    assert.deepEqual(t.spawned[0].child.signals, ["SIGTERM"]);
  } finally {
    await t.teardown();
  }
});

test("GET /profiles lists the profile directories, sorted, and nothing before any profile has been kept", async () => {
  const t = await setup();
  try {
    assert.deepEqual(await (await t.call("GET", "/profiles")).json(), { profiles: [] });
    await t.call("POST", "/sessions", { id: "p1", width: 1, height: 1, profileId: "zeta-login" });
    await t.call("POST", "/sessions", { id: "p2", width: 1, height: 1, profileId: "acme-twitter" });
    await t.call("POST", "/sessions", { id: "s", width: 1, height: 1 });
    // A stray file beside the directories is not a profile.
    writeFileSync(join(t.dataDir, "profiles", "notes.txt"), "");
    assert.deepEqual(await (await t.call("GET", "/profiles")).json(), { profiles: ["acme-twitter", "zeta-login"] });
    // Kept after the sessions end: a profile is the directory, not the process.
    await t.call("DELETE", "/sessions/p1");
    await t.call("DELETE", "/sessions/p2");
    assert.deepEqual(await (await t.call("GET", "/profiles")).json(), { profiles: ["acme-twitter", "zeta-login"] });
  } finally {
    await t.teardown();
  }
});

test("a profile id or session id that is not one path segment is refused", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call("POST", "/sessions", { width: 1, height: 1, profileId: "../etc" })).status, 400);
    assert.equal((await t.call("POST", "/sessions", { id: "a/b", width: 1, height: 1 })).status, 400);
    assert.equal((await t.call("POST", "/sessions", { id: "ok", width: "1", height: 1 })).status, 400);
    assert.equal(t.spawned.length, 0);
  } finally {
    await t.teardown();
  }
});

test("a duplicate id is a 409 and starts nothing", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call("POST", "/sessions", { id: "dup", width: 1, height: 1 })).status, 201);
    const res = await t.call("POST", "/sessions", { id: "dup", width: 1, height: 1 });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /dup/);
    assert.equal(t.spawned.length, 1);
  } finally {
    await t.teardown();
  }
});

test("DELETE answers 204 then 404", async () => {
  const t = await setup();
  try {
    await t.call("POST", "/sessions", { id: "d", width: 1, height: 1 });
    assert.equal((await t.call("DELETE", "/sessions/d")).status, 204);
    assert.ok(t.spawned[0].child.killed);
    assert.equal((await t.call("DELETE", "/sessions/d")).status, 404);
    assert.equal((await (await fetch(`${t.base}/healthz`)).json()).sessions, 0);
  } finally {
    await t.teardown();
  }
});

test("Chromium that does not start is a 503 carrying its stderr", async () => {
  const t = await setup({ failToStart: true });
  try {
    const res = await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 });
    assert.equal(res.status, 503);
    const { error } = await res.json();
    assert.match(error, /exited with 1/);
    assert.match(error, /Fontconfig error/);
    assert.ok(!error.includes(RELAY_TOKEN));
    assert.equal(t.relay.sessions().length, 0);
    assert.ok(!existsSync(join(t.dataDir, "sessions", "f")));
  } finally {
    await t.teardown();
  }
});

test("the DevTools upgrade checks the session token, rewrites the path and Host for Chromium and pipes bytes both ways", async () => {
  const t = await setup();
  try {
    const { id, token } = await (await t.call("POST", "/sessions", { id: "u", width: 1, height: 1 })).json();
    await assert.rejects(upgrade(t.port, `/sessions/${id}/devtools`), /401/);
    await assert.rejects(upgrade(t.port, `/sessions/${id}/devtools/wrong`), /401/);
    await assert.rejects(upgrade(t.port, `/sessions/nope/devtools/${token}`), /404/);
    assert.equal(t.devtools.heads.length, 0, "nothing reached Chromium without the token");

    const { socket } = await upgrade(t.port, `/sessions/${id}/devtools/${token}`);
    const head = t.devtools.heads[0];
    assert.match(head, /^GET \/devtools\/browser\/x HTTP\/1\.1\r\n/);
    assert.match(head, new RegExp(`\r\nHost: 127\\.0\\.0\\.1:${t.devtools.port}\r\n`));
    assert.match(head, /\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n/);
    assert.ok(!/origin:/i.test(head), "the client's Origin does not reach Chromium");
    assert.ok(!/authorization:/i.test(head));

    const echoed = new Promise((resolve) => socket.once("data", (chunk) => resolve(chunk.toString())));
    socket.write("\x81\x01A");
    assert.equal(await echoed, "\x81\x01A");
    socket.destroy();
  } finally {
    await t.teardown();
  }
});

test("a session nobody is connected to is killed after idleMs; an open socket keeps it", async () => {
  const t = await setup({ idleMs: 80 });
  try {
    await t.call("POST", "/sessions", { id: "idle", width: 1, height: 1 });
    await sleep(160);
    assert.equal(t.relay.sessions().length, 0);
    assert.ok(t.spawned[0].child.killed);

    const { id, token } = await (await t.call("POST", "/sessions", { id: "busy", width: 1, height: 1 })).json();
    const { socket } = await upgrade(t.port, `/sessions/${id}/devtools/${token}`);
    await sleep(160);
    assert.equal(t.relay.sessions().length, 1, "an open socket holds the session");
    assert.ok(!t.spawned[1].child.killed);
    socket.destroy();
    await sleep(160);
    assert.equal(t.relay.sessions().length, 0, "the timer restarts when the last socket closes");
    assert.ok(t.spawned[1].child.killed);
  } finally {
    await t.teardown();
  }
});

test("close() ends every session", async () => {
  const t = await setup();
  await t.call("POST", "/sessions", { id: "a", width: 1, height: 1 });
  await t.call("POST", "/sessions", { id: "b", width: 1, height: 1 });
  await t.relay.close();
  await t.devtools.close();
  assert.ok(t.spawned.every(({ child }) => child.killed));
  assert.equal(t.relay.sessions().length, 0);
});
