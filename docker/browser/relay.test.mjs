// The relay against a fake Chromium: `spawn` answers a child whose stderr prints a DevTools address that points at a
// tiny TCP server in this file, so the protocol, the directories, the token checks and the idle timer are all
// exercised without a browser. `node --test docker/browser/relay.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { createRelay, chromiumArgs, createFrameWriter, createJpegSplitter, invalidInputEvent, xdotoolCommands } from "./relay.mjs";

const RELAY_TOKEN = "relay-secret";

/**
 * A baseline JPEG the size of a postage stamp, by hand: SOI, an APP0 whose payload carries the bytes of an EOI
 * (as an embedded thumbnail would), a SOF0 with the given size, a SOS whose scan data has a stuffed 0xFF00 and
 * a restart marker, then the real EOI. What ffmpeg writes is the same shape with a picture in it.
 */
function jpeg(width, height) {
  const u16 = (n) => [n >> 8, n & 0xff];
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, ...u16(8), 0xff, 0xd9, 0xff, 0xd8, 0x00, 0x00,
    0xff, 0xc0, ...u16(17), 0x08, ...u16(height), ...u16(width), 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, ...u16(12), 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
    0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a,
    0xff, 0xd9,
  ]);
}

/**
 * The same JPEG with `bytes` of APP1 padding filled with `tag`, so a frame is big enough to fill a socket and
 * can be told from the others by its byte at offset 6 (the first byte of the first APP1 payload).
 */
function bigJpeg(tag, bytes) {
  const base = jpeg(1600, 1000);
  const segments = [];
  for (let left = bytes; left > 0; ) {
    const n = Math.min(left, 65_000);
    segments.push(Buffer.from([0xff, 0xe1, (n + 2) >> 8, (n + 2) & 0xff]), Buffer.alloc(n, tag));
    left -= n;
  }
  return Buffer.concat([base.subarray(0, 2), ...segments, base.subarray(2)]);
}
const tagOf = (frame) => frame[6];
/** The tags of the whole parts in a multipart body so far, by their content-length. */
function tagsIn(body) {
  const tags = [];
  const delimiter = Buffer.from("--hindsight-frame\r\n");
  for (let at = body.indexOf(delimiter); at !== -1; at = body.indexOf(delimiter, at + 1)) {
    const headersEnd = body.indexOf("\r\n\r\n", at);
    if (headersEnd === -1) break;
    const length = Number(/content-length: (\d+)/.exec(body.subarray(at, headersEnd).toString("latin1"))[1]);
    if (headersEnd + 4 + length > body.length) break;
    tags.push(tagOf(body.subarray(headersEnd + 4, headersEnd + 4 + length)));
  }
  return tags;
}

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
  child.stdout = new PassThrough();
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
  const dataDir = mkdtempSync(join(tmpdir(), "flywheel-relay-"));
  const spawned = [];
  /** What the fake xdotool and ffmpeg were asked, by binary; the fake Chromium is `spawned`. */
  const tools = [];
  const spawn = (binary, args, spawnOptions) => {
    const child = fakeChild();
    if (binary === "xdotool" || binary === "ffmpeg") {
      tools.push({ binary, args, child });
      // xdotool is over at once; ffmpeg runs until it is killed, writing what the test feeds its stdout.
      if (binary === "xdotool") setImmediate(() => child.emit("exit", options.xdotoolFails ? 1 : 0, null));
      if (binary === "ffmpeg" && options.ffmpegIgnoresTerm) {
        // A wedged ffmpeg: SIGTERM is noted and does nothing; only SIGKILL ends it.
        const kill = child.kill;
        child.kill = (signal) => (signal === "SIGTERM" ? void child.signals.push(signal) : kill(signal));
      }
      return child;
    }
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
  const relay = createRelay({ port: 0, host: "127.0.0.1", token: RELAY_TOKEN, chromiumPath: "/fake/chromium", dataDir, spawn, idleMs: options.idleMs ?? 60_000, startTimeoutMs: 2_000, log: () => {}, mode: options.mode ?? "page", displaySize: "1600x1000", display: ":99", ffmpegTermGraceMs: options.ffmpegTermGraceMs ?? 3_000 });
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
  return { relay, devtools, dataDir, spawned, tools, port, base, call, teardown };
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
    assert.deepEqual(await health.json(), { ok: true, sessions: 0, mode: "page" });
    for (const [method, path] of [["POST", "/sessions"], ["DELETE", "/sessions/a"], ["GET", "/profiles"], ["GET", "/sessions/a/desktop/frames"], ["POST", "/sessions/a/desktop/input"]]) {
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
    assert.equal(body.mode, "page");
    assert.deepEqual(Object.keys(body).sort(), ["id", "mode", "token", "wsUrl"]);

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

test("in page mode the desktop routes are a 409 with a sentence, not a 404", async () => {
  const t = await setup();
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "p", width: 1, height: 1 })).json();
    const frames = await t.call("GET", `/sessions/${id}/desktop/frames`);
    assert.equal(frames.status, 409);
    assert.match((await frames.json()).error, /full browser image/);
    const input = await t.call("POST", `/sessions/${id}/desktop/input`, { events: [{ type: "text", text: "x" }] });
    assert.equal(input.status, 409);
    assert.equal(t.tools.length, 0);
  } finally {
    await t.teardown();
  }
});

test("full mode: Chromium gets a window on the display rather than --headless, the session says so, and a second session is refused", async () => {
  const t = await setup({ mode: "full" });
  try {
    assert.deepEqual(await (await fetch(`${t.base}/healthz`)).json(), { ok: true, sessions: 0, mode: "full" });
    const res = await t.call("POST", "/sessions", { id: "f", width: 1280, height: 800 });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.mode, "full");
    const { args } = t.spawned[0];
    assert.ok(!args.some((a) => a.startsWith("--headless")), "no headless flag");
    assert.equal(args[0], "--window-position=0,0");
    assert.ok(args.includes("--window-size=1280,800"));
    assert.ok(args.includes("--remote-debugging-port=0"), "the DevTools pipe is unchanged");
    const second = await t.call("POST", "/sessions", { id: "g", width: 1, height: 1 });
    assert.equal(second.status, 409);
    assert.match((await second.json()).error, /one session at a time/);
    assert.equal(t.spawned.length, 1);
  } finally {
    await t.teardown();
  }
});

test("full mode: the frames route grabs the display with ffmpeg, answers its JPEGs as multipart parts, and kills ffmpeg when the watcher leaves", async () => {
  const t = await setup({ mode: "full" });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    assert.equal((await t.call("GET", "/sessions/nope/desktop/frames")).status, 404);
    const controller = new AbortController();
    const res = await fetch(`${t.base}/sessions/${id}/desktop/frames`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` }, signal: controller.signal });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "multipart/x-mixed-replace; boundary=hindsight-frame");
    const ffmpeg = t.tools.find((tool) => tool.binary === "ffmpeg");
    assert.ok(ffmpeg, "one ffmpeg per watcher");
    assert.deepEqual(ffmpeg.args, ["-loglevel", "error", "-f", "x11grab", "-framerate", "5", "-video_size", "1600x1000", "-i", ":99", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "6", "-"]);
    // Two frames, the second arriving in two pieces, as a pipe delivers them.
    const first = jpeg(1600, 1000);
    const second = jpeg(800, 500);
    ffmpeg.child.stdout.write(Buffer.concat([first, second.subarray(0, 20)]));
    setImmediate(() => ffmpeg.child.stdout.write(second.subarray(20)));
    const reader = res.body.getReader();
    let got = Buffer.alloc(0);
    const partsIn = (buf) => buf.toString("latin1").split("--hindsight-frame\r\n").length - 1;
    while (partsIn(got) < 2 || !got.subarray(got.length - 4).equals(Buffer.from([0xff, 0xd9, 0x0d, 0x0a]))) {
      const { value, done } = await reader.read();
      if (done) break;
      got = Buffer.concat([got, Buffer.from(value)]);
    }
    const expected = Buffer.concat([Buffer.from(`--hindsight-frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${first.length}\r\n\r\n`), first, Buffer.from("\r\n"), Buffer.from(`--hindsight-frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${second.length}\r\n\r\n`), second, Buffer.from("\r\n")]);
    assert.ok(got.equals(expected), "the parts are the JPEGs, whole, with their lengths");
    assert.deepEqual(ffmpeg.child.signals, []);
    // The watcher goes: their ffmpeg is ended with them, and the session is idle again.
    controller.abort();
    await sleep(50);
    assert.deepEqual(ffmpeg.child.signals, ["SIGTERM"]);
    assert.equal(t.relay.sessions().length, 1);
  } finally {
    await t.teardown();
  }
});

test("full mode: a frame stream holds the session open the way a DevTools socket does", async () => {
  const t = await setup({ mode: "full", idleMs: 80 });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    const controller = new AbortController();
    await fetch(`${t.base}/sessions/${id}/desktop/frames`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` }, signal: controller.signal });
    await sleep(160);
    assert.equal(t.relay.sessions().length, 1, "a watcher holds the session");
    controller.abort();
    await sleep(160);
    assert.equal(t.relay.sessions().length, 0, "the timer restarts when the watcher leaves");
  } finally {
    await t.teardown();
  }
});

test("createFrameWriter never queues behind a watcher: a response that does not drain holds one part, and the newest frame goes out when it does", async () => {
  const chunks = [];
  const callbacks = [];
  // A socket that accepts nothing until the test says so: every write stays buffered, as on a link that stalled.
  const res = new Writable({
    highWaterMark: 16 * 1024,
    write(chunk, _encoding, callback) {
      chunks.push(chunk);
      callbacks.push(callback);
    },
  });
  const writer = createFrameWriter(res, { bufferMax: 64 * 1024 });
  const ffmpeg = fakeChild();
  ffmpeg.stdout.on("data", createJpegSplitter(writer.write));
  const frames = Array.from({ length: 200 }, (_, i) => bigJpeg(i, 32 * 1024));
  for (const frame of frames) ffmpeg.stdout.write(frame);
  await sleep(20);
  const partBytes = (frame) => Buffer.byteLength(`--hindsight-frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${frame.length}\r\n\r\n`) + frame.length + 2;
  assert.equal(res.writableLength, partBytes(frames[0]), "exactly the first part is buffered; the 199 after it were dropped, not queued");
  assert.ok(res.writableNeedDrain);
  // The socket drains: the newest frame is written, once, and nothing of the backlog.
  while (callbacks.length) callbacks.shift()();
  assert.equal(res.writableLength, 0);
  assert.equal(chunks.length, 6, "two parts of three writes each");
  assert.equal(tagOf(chunks[1]), 0);
  assert.equal(tagOf(chunks[4]), 199);
  // Ended: a frame that arrives after the watcher left is not written to a closed response.
  writer.end();
  ffmpeg.stdout.write(frames[5]);
  await sleep(10);
  assert.equal(chunks.length, 6);
});

test("full mode: a watcher who stops reading is sent the newest frame when they read again, not every frame since, and the relay stays answering", async () => {
  const t = await setup({ mode: "full" });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    // http.request rather than fetch: a response nobody reads stops the socket, which is what a stalled tab does.
    const res = await new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: t.port, path: `/sessions/${id}/desktop/frames`, headers: { authorization: `Bearer ${RELAY_TOKEN}` } }, resolve);
      req.on("error", reject);
      req.end();
    });
    assert.equal(res.statusCode, 200);
    const ffmpeg = t.tools.find((tool) => tool.binary === "ffmpeg");
    // Sixteen megabytes of frames into a socket nobody reads: more than any loopback holds.
    for (let i = 0; i < 64; i++) {
      ffmpeg.child.stdout.write(bigJpeg(i, 256 * 1024));
      await sleep(1);
    }
    await sleep(50);
    assert.equal((await fetch(`${t.base}/healthz`)).status, 200);
    const tags = await new Promise((resolve) => {
      let got = Buffer.alloc(0);
      res.on("data", (chunk) => {
        got = Buffer.concat([got, chunk]);
        const seen = tagsIn(got);
        if (seen.at(-1) === 63) resolve(seen);
      });
    });
    assert.equal(tags[0], 0, "what the socket held comes first");
    assert.equal(tags.at(-1), 63, "then the newest");
    assert.ok(tags.length < 64, `${tags.length} of 64 frames arrived: the rest were dropped while the watcher was not reading`);
    res.destroy();
    await sleep(20);
    assert.deepEqual(ffmpeg.child.signals, ["SIGTERM"]);
  } finally {
    await t.teardown();
  }
});

test("full mode: an ffmpeg that ignores SIGTERM is killed after the grace", async () => {
  const t = await setup({ mode: "full", ffmpegIgnoresTerm: true, ffmpegTermGraceMs: 60 });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    const controller = new AbortController();
    await fetch(`${t.base}/sessions/${id}/desktop/frames`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` }, signal: controller.signal });
    const ffmpeg = t.tools.find((tool) => tool.binary === "ffmpeg");
    controller.abort();
    await sleep(30);
    assert.deepEqual(ffmpeg.child.signals, ["SIGTERM"]);
    assert.ok(!ffmpeg.child.killed);
    await sleep(80);
    assert.deepEqual(ffmpeg.child.signals, ["SIGTERM", "SIGKILL"]);
    assert.ok(ffmpeg.child.killed);
  } finally {
    await t.teardown();
  }
});

test("full mode: the input route replays the batch with xdotool in order and answers 204; a bad batch is a 400 that runs nothing", async () => {
  const t = await setup({ mode: "full" });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    const events = [
      { type: "mouse", kind: "move", x: 10.4, y: 20.6 },
      { type: "mouse", kind: "down", x: 10, y: 20, button: "left" },
      { type: "mouse", kind: "up", x: 10, y: 20, button: "left" },
      { type: "text", text: "-rf hello" },
      { type: "key", kind: "down", key: "Enter", code: "Enter", modifiers: 0 },
      { type: "key", kind: "up", key: "Enter", code: "Enter", modifiers: 0 },
    ];
    const res = await t.call("POST", `/sessions/${id}/desktop/input`, { events });
    assert.equal(res.status, 204);
    const ran = t.tools.filter((tool) => tool.binary === "xdotool").map((tool) => tool.args);
    assert.deepEqual(ran, [
      ["mousemove", "10", "21", "mousemove", "10", "20", "mousedown", "1", "mousemove", "10", "20", "mouseup", "1"],
      ["type", "--delay", "0", "--", "-rf hello"],
      ["keydown", "Return", "keyup", "Return"],
    ]);
    // A bare array is the same batch.
    assert.equal((await t.call("POST", `/sessions/${id}/desktop/input`, [{ type: "text", text: "a" }])).status, 204);
    assert.equal(t.tools.filter((tool) => tool.binary === "xdotool").length, 4);
    for (const bad of [{ events: [] }, { events: "x" }, { events: [{ type: "dance" }] }, { events: Array.from({ length: 201 }, () => ({ type: "text", text: "a" })) }]) {
      assert.equal((await t.call("POST", `/sessions/${id}/desktop/input`, bad)).status, 400);
    }
    // One event of the wrong shape refuses the whole batch, with a sentence that says which and why.
    const shapes = [
      [{ type: "mouse", kind: "down", x: "10", y: 20 }, /x and y are finite numbers/],
      [{ type: "mouse", kind: "move", x: null, y: 0 }, /finite numbers/],
      [{ type: "mouse", kind: "sideways", x: 1, y: 1 }, /kind is move, down or up/],
      [{ type: "mouse", kind: "down", x: 1, y: 1, button: "constructor" }, /button is left, right or middle/],
      [{ type: "mouse", kind: "down", x: 1, y: 1, button: "__proto__" }, /button is left, right or middle/],
      [{ type: "wheel", x: 1, y: 1, deltaY: 3 }, /deltaX and deltaY are finite numbers/],
      [{ type: "key", kind: "down", key: 5, code: "" }, /key and code are strings/],
      [{ type: "key", kind: "held", key: "a", code: "KeyA" }, /kind is down or up/],
      [{ type: "key", kind: "down", key: "a", code: "KeyA", modifiers: "2" }, /modifiers is an integer/],
      [{ type: "text", text: ["a"] }, /text is a string/],
      [null, /an event is an object/],
      [["type", "text"], /an event is an object/],
    ];
    for (const [event, why] of shapes) {
      const res = await t.call("POST", `/sessions/${id}/desktop/input`, { events: [{ type: "text", text: "ok" }, event] });
      assert.equal(res.status, 400, JSON.stringify(event));
      const { error } = await res.json();
      assert.match(error, /^Event 1 cannot be replayed: /, error);
      assert.match(error, why, error);
    }
    assert.equal(t.tools.filter((tool) => tool.binary === "xdotool").length, 4, "nothing ran for a refused batch");
    assert.equal((await t.call("POST", "/sessions/nope/desktop/input", { events })).status, 404);
  } finally {
    await t.teardown();
  }
});

test("full mode: an xdotool that fails is a 500 with a sentence, and the relay stays up", async () => {
  const t = await setup({ mode: "full", xdotoolFails: true });
  try {
    const { id } = await (await t.call("POST", "/sessions", { id: "f", width: 1, height: 1 })).json();
    const res = await t.call("POST", `/sessions/${id}/desktop/input`, { events: [{ type: "text", text: "a" }] });
    assert.equal(res.status, 500);
    assert.equal((await fetch(`${t.base}/healthz`)).status, 200);
  } finally {
    await t.teardown();
  }
});

test("xdotoolCommands maps the control plane's events to xdotool: the key names, the buttons, the wheel, the dash guard, and what it refuses to guess", () => {
  // Named keys to keysyms; a printable key with no shortcut modifier is typed; with ctrl it is a keysym press.
  assert.deepEqual(
    xdotoolCommands([
      { type: "key", kind: "down", key: "ArrowLeft", code: "ArrowLeft" },
      { type: "key", kind: "up", key: "ArrowLeft", code: "ArrowLeft" },
      { type: "key", kind: "down", key: "Backspace", code: "Backspace" },
      { type: "key", kind: "down", key: "Tab", code: "Tab" },
      { type: "key", kind: "down", key: "Escape", code: "Escape" },
      { type: "key", kind: "down", key: "PageDown", code: "PageDown" },
      { type: "key", kind: "down", key: " ", code: "Space", modifiers: 2 },
      { type: "key", kind: "down", key: "Control", code: "ControlLeft" },
      { type: "key", kind: "down", key: "a", code: "KeyA", modifiers: 2 },
      { type: "key", kind: "up", key: "a", code: "KeyA", modifiers: 2 },
      { type: "key", kind: "up", key: "Control", code: "ControlLeft" },
    ]),
    [["keydown", "Left", "keyup", "Left", "keydown", "BackSpace", "keydown", "Tab", "keydown", "Escape", "keydown", "Next", "keydown", "space", "keydown", "Control_L", "keydown", "a", "keyup", "a", "keyup", "Control_L"]],
  );
  // Typed characters each stand alone behind `--`, including a dash and a space; their release presses nothing new.
  assert.deepEqual(
    xdotoolCommands([
      { type: "key", kind: "down", key: "-", code: "Minus" },
      { type: "key", kind: "up", key: "-", code: "Minus" },
      { type: "key", kind: "down", key: "A", code: "KeyA", modifiers: 8 },
      { type: "key", kind: "up", key: "A", code: "KeyA", modifiers: 8 },
      { type: "text", text: "--help" },
    ]),
    [["type", "--delay", "0", "--", "-"], ["keyup", "minus"], ["type", "--delay", "0", "--", "A"], ["keyup", "A"], ["type", "--delay", "0", "--", "--help"]],
  );
  // The wheel is notches of buttons 4/5 (and 6/7 sideways); a negative coordinate is clamped, never an option.
  assert.deepEqual(
    xdotoolCommands([
      { type: "wheel", x: -5, y: 7, deltaX: 0, deltaY: 240 },
      { type: "wheel", x: 1, y: 1, deltaX: -50, deltaY: -3000 },
      { type: "mouse", kind: "down", x: 3, y: 4, button: "right" },
      { type: "mouse", kind: "up", x: 3, y: 4, button: "middle" },
    ]),
    [["mousemove", "0", "7", "click", "--repeat", "2", "--delay", "0", "5", "mousemove", "1", "1", "click", "--repeat", "10", "--delay", "0", "4", "click", "--repeat", "1", "--delay", "0", "6", "mousemove", "3", "4", "mousedown", "3", "mousemove", "3", "4", "mouseup", "2"]],
  );
  // A key with no keysym here (a dead key, something made up) is dropped rather than passed through to xdotool.
  assert.deepEqual(xdotoolCommands([{ type: "key", kind: "down", key: "Dead", code: "Quote" }, { type: "key", kind: "down", key: "--version", code: "" }]), []);
  // A key named for something on Object's prototype finds nothing in the table: no function reaches an argv.
  assert.deepEqual(xdotoolCommands(["constructor", "__proto__", "toString", "hasOwnProperty"].map((key) => ({ type: "key", kind: "down", key, code: "" }))), []);
  assert.deepEqual(xdotoolCommands([{ type: "mouse", kind: "down", x: 1, y: 1, button: "__proto__" }, { type: "mouse", kind: "up", x: 1, y: 1, button: "constructor" }]), [["mousemove", "1", "1", "mousedown", "1", "mousemove", "1", "1", "mouseup", "1"]]);
  // Text after text, with nothing between, is one `type`; a key between them is what separates two.
  assert.deepEqual(
    xdotoolCommands([
      { type: "text", text: "ab" },
      { type: "text", text: "cd" },
      { type: "key", kind: "down", key: "e", code: "KeyE" },
      { type: "key", kind: "up", key: "e", code: "KeyE" },
      { type: "text", text: "-f" },
    ]),
    [["type", "--delay", "0", "--", "abcde"], ["keyup", "e"], ["type", "--delay", "0", "--", "-f"]],
  );
  assert.deepEqual(xdotoolCommands([]), []);
});

test("invalidInputEvent accepts what the control plane's schema sends and names what it does not", () => {
  for (const ok of [
    { type: "mouse", kind: "move", x: 0, y: 0 },
    { type: "mouse", kind: "down", x: 1.5, y: 2, button: "right", clickCount: 2 },
    { type: "wheel", x: 1, y: 1, deltaX: 0, deltaY: -120 },
    { type: "key", kind: "down", key: "a", code: "KeyA", modifiers: 2 },
    { type: "key", kind: "up", key: "Enter", code: "Enter" },
    { type: "text", text: "hello" },
  ]) assert.equal(invalidInputEvent(ok), null, JSON.stringify(ok));
  assert.equal(invalidInputEvent({ type: "wheel", x: 1, y: 1, deltaX: Infinity, deltaY: 0 }), "a wheel event's x, y, deltaX and deltaY are finite numbers");
  assert.equal(invalidInputEvent({ type: "mouse", kind: "down", x: 1, y: 1, button: "valueOf" }), "a mouse event's button is left, right or middle");
  assert.equal(invalidInputEvent({ type: "constructor" }), "an event's type is mouse, wheel, key or text");
  assert.equal(invalidInputEvent("text"), "an event is an object");
});

test("createJpegSplitter cuts a stream of JPEGs on their real ends, not on an EOI inside a segment, and recovers from bytes before a start", () => {
  const frames = [];
  const push = createJpegSplitter((frame) => frames.push(Buffer.from(frame)));
  const a = jpeg(1600, 1000);
  const b = jpeg(640, 480);
  // Garbage, then a whole frame and the first byte of the next, then the rest one byte at a time.
  push(Buffer.concat([Buffer.from([0x00, 0xff]), a, b.subarray(0, 1)]));
  assert.equal(frames.length, 1);
  assert.ok(frames[0].equals(a));
  for (let i = 1; i < b.length; i++) push(b.subarray(i, i + 1));
  assert.equal(frames.length, 2);
  assert.ok(frames[1].equals(b));
  // Two frames in one chunk.
  push(Buffer.concat([a, b]));
  assert.equal(frames.length, 4);
  assert.ok(frames[2].equals(a) && frames[3].equals(b));
  // A start of image followed by something that is not a JPEG is skipped, and the next real frame still comes out.
  push(Buffer.concat([Buffer.from([0xff, 0xd8, 0x12, 0x34, 0x56, 0x78]), a]));
  assert.equal(frames.length, 5);
  assert.ok(frames[4].equals(a));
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

test("stages only intact approved bytes on the browser filesystem for the session's lifetime", async () => {
  const t = await setup();
  try {
    await t.call("POST", "/sessions", { id: "review", width: 1280, height: 720 });
    const bytes = Buffer.from("approved video");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const stage = (name, sha, token = RELAY_TOKEN) => fetch(`${t.base}/sessions/review/uploads?filename=${encodeURIComponent(name)}`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "x-content-sha256": sha }, body: bytes,
    });
    assert.equal((await stage("clip.mp4", digest, "wrong")).status, 401);
    assert.equal((await stage("../clip.mp4", digest)).status, 400);
    assert.equal((await stage("clip.mp4", "0".repeat(64))).status, 422);
    const staged = await stage("clip.mp4", digest);
    assert.equal(staged.status, 201);
    const { path } = await staged.json();
    assert.deepEqual(readFileSync(path), bytes);
    assert.deepEqual(await (await stage("clip.mp4", digest)).json(), { path });
    await t.call("DELETE", "/sessions/review");
    assert.equal(existsSync(path), false);
  } finally {
    await t.teardown();
  }
});
