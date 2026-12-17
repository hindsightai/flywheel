import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalChromiumLauncher, createRelayLauncher, ProfileInUseError, relayWsUrl, type BrowserEndpoint, type RelayFetch } from "../../src/services/browser-launcher";
import type { ChromiumLauncher } from "../../src/services/chromium";

/**
 * The two launchers a control plane can have without a sandbox: a Chromium on this machine, and the relay in the
 * browser image. Chromium is a fake that records what it was asked; the relay is a recording fetch.
 */
const dataDir = mkdtempSync(join(tmpdir(), "flywheel-launcher-"));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function fakeChromium() {
  const state = { launches: [] as Array<{ userDataDir: string; width: number; height: number; proxyServer?: string | undefined }>, killed: 0 };
  const chromium: ChromiumLauncher = async (options) => {
    state.launches.push(options);
    return { wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc", pid: 1, kill: () => void state.killed++ };
  };
  return { state, chromium };
}

/** Answers keyed `"${method} ${pathname}"`; an unrecorded request throws with its key, which names the call the test did not expect. */
function recordedRelay(answers: Record<string, { status: number; body?: unknown; text?: string }>) {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body: unknown }> = [];
  const fetchImpl: RelayFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ method, url, headers, body: init.body ? JSON.parse(String(init.body)) : null });
    const answer = answers[`${method} ${new URL(url).pathname}`];
    if (!answer) throw new Error(`recordedRelay: no answer for ${method} ${new URL(url).pathname}`);
    if (answer.status === 204) return new Response(null, { status: 204 });
    return new Response(answer.text ?? JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { "content-type": answer.text ? "text/plain" : "application/json" } });
  };
  return { calls, fetchImpl };
}

const TOKEN = "relay-secret-token";
const started = { status: 201, body: { id: "s-1", wsUrl: "ws://browser.internal:9000/sessions/s-1", token: "per-session-token" } };

it("ends the requested relay session when the start response is lost", async () => {
  const calls: string[] = [];
  const launcher = createRelayLauncher({ url: "http://relay.test", token: TOKEN, fetchImpl: async (url, init) => {
    calls.push(`${init?.method} ${new URL(url).pathname}`);
    if (init?.method === "POST") throw new Error("Connection reset after the relay received the start");
    return new Response(null, { status: 204 });
  } });
  await expect(launcher.launch({ sessionId: "lost-response", width: 1280, height: 800 })).rejects.toThrow("Connection reset");
  expect(calls).toEqual(["POST /sessions", "DELETE /sessions/lost-response"]);
});

describe("a Chromium on this machine", () => {
  it("gives a session its own user-data-dir and removes it with the process", async () => {
    const fake = fakeChromium();
    const launcher = createLocalChromiumLauncher({ chromium: fake.chromium, dataDir });
    expect(launcher.kind).toBe("local");
    expect(launcher.reattach).toBeUndefined();
    const launched = await launcher.launch({ sessionId: "sess-1", width: 1280, height: 800, proxyServer: "http://egress.example.net:8080" });
    const userDataDir = join(dataDir, "browsers", "sessions", "sess-1");
    expect(fake.state.launches[0]).toEqual({ userDataDir, width: 1280, height: 800, proxyServer: "http://egress.example.net:8080", onSpawn: expect.any(Function) });
    expect(existsSync(userDataDir)).toBe(true);
    expect(launched.endpoint).toEqual({ launcher: "local", wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc", portable: false });
    await launched.kill();
    expect(fake.state.killed).toBe(1);
    expect(existsSync(userDataDir)).toBe(false);
  });

  it("keeps a profile's directory, named safely, across the browser's end, and lists it as a profile", async () => {
    const fake = fakeChromium();
    const launcher = createLocalChromiumLauncher({ chromium: fake.chromium, dataDir });
    expect(await launcher.profiles!()).toEqual([]);
    const launched = await launcher.launch({ sessionId: "sess-2", width: 1024, height: 700, profileId: "../etc/passwd" });
    const userDataDir = join(dataDir, "browsers", "profiles", "___etc_passwd");
    expect(fake.state.launches[0]!.userDataDir).toBe(userDataDir);
    expect(existsSync(userDataDir)).toBe(true);
    await launched.kill();
    expect(fake.state.killed).toBe(1);
    expect(existsSync(userDataDir)).toBe(true);
    expect(await launcher.profiles!()).toEqual(["___etc_passwd"]);
  });
});

/**
 * Part E, Task E5: a crashed server left a Chromium on a profile, and every start on it failed with exit 21. The
 * launcher kills the left-over and tries once more. When nothing it may kill holds the profile, the error names no code.
 */
describe("a profile another process holds", () => {
  const profileDir = join(dataDir, "browsers", "profiles", "connection-7");
  const leftOver = { pid: 4242, parentPid: 1, startedAt: 1_000, args: `/usr/bin/chromium --headless=new --remote-debugging-port=0 --user-data-dir=${profileDir} --window-size=1280,800 about:blank` };
  const busyOnce = () => {
    let calls = 0;
    const chromium: ChromiumLauncher = async () => {
      calls += 1;
      if (calls === 1) throw new Error("Chromium exited with 21 before it was ready");
      return { wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc", pid: 77, kill: () => undefined };
    };
    return { chromium, calls: () => calls };
  };

  it("does not kill a profile holder during launch, even if its original parent exited", async () => {
    const killed: number[] = [];
    const busy = busyOnce();
    const launcher = createLocalChromiumLauncher({ chromium: busy.chromium, dataDir, processes: async () => [leftOver], kill: pid => void killed.push(pid) });
    await expect(launcher.launch({ sessionId: "new", width: 1280, height: 800, profileId: "connection-7" })).rejects.toBeInstanceOf(ProfileInUseError);
    expect(busy.calls()).toBe(1);
    expect(killed).toEqual([]);
  });

  it("spares Chromium owned by another worker and orphaned profiles retained by live sessions", async () => {
    const killed: number[] = [];
    const launcher = createLocalChromiumLauncher({ chromium: busyOnce().chromium, dataDir, processes: async () => [leftOver, { ...leftOver, pid: 5000, parentPid: 500 }], kill: pid => void killed.push(pid) });
    expect(await launcher.reapLeftovers!({ exemptProfileIds: ["connection-7"] })).toBe(0);
    expect(await launcher.reapLeftovers!()).toBe(1);
    expect(killed).toEqual([4242]);
  });

  it("fails with no exit code when nothing it may kill holds the profile", async () => {
    const killed: number[] = [];
    const launcher = createLocalChromiumLauncher({ chromium: busyOnce().chromium, dataDir, processes: async () => [{ pid: 5, startedAt: 1_000, args: "/usr/bin/chromium --remote-debugging-port=0 --user-data-dir=/tmp/elsewhere" }], kill: (pid) => void killed.push(pid) });
    const failed = launcher.launch({ sessionId: "s2", width: 1280, height: 800, profileId: "connection-7" });
    await expect(failed).rejects.toBeInstanceOf(ProfileInUseError);
    await expect(failed).rejects.toThrow(/^Another process holds this browser profile\.$/);
    expect(killed).toEqual([]);
  });

  it("at start, kills each Chromium on its folders and spares the ones it launched", async () => {
    const killed: number[] = [];
    const launcher = createLocalChromiumLauncher({ chromium: async () => ({ wsUrl: "ws://127.0.0.1:1/devtools/browser/x", pid: 900, kill: () => undefined }), dataDir, processes: async () => [leftOver, { pid: 900, startedAt: 1_000, args: leftOver.args }], kill: (pid) => void killed.push(pid) });
    await launcher.launch({ sessionId: "s3", width: 1280, height: 800, profileId: "connection-8" });
    expect(await launcher.reapLeftovers!()).toBe(1);
    expect(killed).toEqual([4242]);
  });

  it("never kills a browser that is still starting", async () => {
    const killed: number[] = [];
    let ready = () => {};
    const chromium: ChromiumLauncher = async ({ onSpawn }) => {
      // The process exists and its DevTools line has not come yet.
      onSpawn?.(4242);
      await new Promise<void>((done) => (ready = done));
      return { wsUrl: "ws://127.0.0.1:1/devtools/browser/x", pid: 4242, kill: () => undefined };
    };
    const launcher = createLocalChromiumLauncher({ chromium, dataDir, processes: async () => [leftOver], kill: (pid) => void killed.push(pid) });
    const starting = launcher.launch({ sessionId: "s4", width: 1280, height: 800, profileId: "connection-7" });
    await new Promise((done) => setTimeout(done, 10));
    expect(await launcher.reapLeftovers!()).toBe(0);
    expect(await launcher.reapLeftovers!({ profileIds: ["connection-7"] })).toBe(0);
    ready();
    await starting;
    expect(killed).toEqual([]);
  });

  it("at start, spares a Chromium that started after the server", async () => {
    const killed: number[] = [];
    const launcher = createLocalChromiumLauncher({ chromium: busyOnce().chromium, dataDir, processes: async () => [{ ...leftOver, startedAt: 5_000 }], kill: (pid) => void killed.push(pid) });
    expect(await launcher.reapLeftovers!({ startedBefore: 5_000 })).toBe(0);
    expect(await launcher.reapLeftovers!({ startedBefore: 5_001 })).toBe(1);
    expect(killed).toEqual([4242]);
  });
});

describe("the relay in the browser image", () => {
  it("starts a session with the relay's bearer token and answers a portable endpoint", async () => {
    const relay = recordedRelay({ "POST /sessions": started });
    const launcher = createRelayLauncher({ url: "http://browser.internal:9000/", token: TOKEN, fetchImpl: relay.fetchImpl });
    expect(launcher.kind).toBe("relay");
    const launched = await launcher.launch({ sessionId: "sess-1", width: 1280, height: 800, proxyServer: "http://egress.example.net:8080", profileId: "p1" });
    expect(relay.calls).toHaveLength(1);
    expect(relay.calls[0]).toMatchObject({ method: "POST", url: "http://browser.internal:9000/sessions", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: { id: "sess-1", width: 1280, height: 800, proxyServer: "http://egress.example.net:8080", profileId: "p1" } });
    expect(launched.endpoint).toEqual({ launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-1", token: "per-session-token", relayUrl: "http://browser.internal:9000", relaySessionId: "s-1", portable: true });
  });

  it("marks the endpoint as a desktop when the relay says it runs in full mode, and not otherwise", async () => {
    const full = recordedRelay({ "POST /sessions": { status: 201, body: { ...started.body, mode: "full" } } });
    const launched = await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: full.fetchImpl }).launch({ sessionId: "sess-1", width: 800, height: 600 });
    expect(launched.endpoint.desktop).toBe(true);
    const page = recordedRelay({ "POST /sessions": { status: 201, body: { ...started.body, mode: "page" } } });
    const headless = await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: page.fetchImpl }).launch({ sessionId: "sess-1", width: 800, height: 600 });
    expect("desktop" in headless.endpoint).toBe(false);
  });

  it("leaves the optional fields out of the request when there is nothing to say", async () => {
    const relay = recordedRelay({ "POST /sessions": started });
    await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl }).launch({ sessionId: "sess-1", width: 800, height: 600 });
    expect(relay.calls[0]!.body).toEqual({ id: "sess-1", width: 800, height: 600 });
  });

  it("names the status and what the relay said when it cannot start one, and never the token", async () => {
    const relay = recordedRelay({ "POST /sessions": { status: 503, text: `no browser slots free (authorization was Bearer ${TOKEN}) ${"x".repeat(300)}` } });
    const launcher = createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl });
    const err = await launcher.launch({ sessionId: "sess-1", width: 800, height: 600 }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain("503");
    expect(message).toContain("no browser slots free");
    expect(message).not.toContain(TOKEN);
    expect(message.length).toBeLessThan(260);
  });

  it("ends the session on kill, and takes an already-gone session as ended", async () => {
    const relay = recordedRelay({ "POST /sessions": started, "DELETE /sessions/s-1": { status: 404, text: "no such session" } });
    const launched = await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl }).launch({ sessionId: "sess-1", width: 800, height: 600 });
    await expect(launched.kill()).resolves.toBeUndefined();
    expect(relay.calls[1]).toMatchObject({ method: "DELETE", url: "http://browser.internal:9000/sessions/s-1", headers: { authorization: `Bearer ${TOKEN}` } });
  });

  it("refuses to pretend a session ended when the relay refused", async () => {
    const relay = recordedRelay({ "POST /sessions": started, "DELETE /sessions/s-1": { status: 500, text: "relay on fire" } });
    const launched = await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl }).launch({ sessionId: "sess-1", width: 800, height: 600 });
    await expect(launched.kill()).rejects.toThrow(/500.*relay on fire/);
  });

  it("reattaches to a stored endpoint, and that handle ends the same relay session", async () => {
    const relay = recordedRelay({ "DELETE /sessions/s-9": { status: 204 } });
    const launcher = createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl });
    const endpoint: BrowserEndpoint = { launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-9", token: "t9", relayUrl: "http://browser.internal:9000", relaySessionId: "s-9", portable: true };
    const handle = launcher.reattach!(endpoint);
    expect(handle.endpoint).toBe(endpoint);
    await handle.kill();
    expect(relay.calls).toEqual([expect.objectContaining({ method: "DELETE", url: "http://browser.internal:9000/sessions/s-9", headers: { authorization: `Bearer ${TOKEN}` } })]);
    expect(() => launcher.reattach!({ launcher: "relay", wsUrl: "ws://x/", portable: true })).toThrow(/no relay session/);
  });

  it("lists the relay's profiles with the bearer, and a refusal is a sentence without the token", async () => {
    const relay = recordedRelay({ "GET /profiles": { status: 200, body: { profiles: ["acme-twitter", "zeta-login"] } } });
    const launcher = createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: relay.fetchImpl });
    expect(await launcher.profiles!()).toEqual(["acme-twitter", "zeta-login"]);
    expect(relay.calls[0]).toMatchObject({ method: "GET", url: "http://browser.internal:9000/profiles", headers: { authorization: `Bearer ${TOKEN}` } });
    const refusing = recordedRelay({ "GET /profiles": { status: 401, text: `the relay token is missing or wrong (got ${TOKEN})` } });
    const err = await createRelayLauncher({ url: "http://browser.internal:9000", token: TOKEN, fetchImpl: refusing.fetchImpl }).profiles!().catch((e: Error) => e);
    expect((err as Error).message).toContain("401");
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("puts the session's token on the socket address, which a local endpoint has no need of", () => {
    expect(relayWsUrl({ launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-1", token: "per-session-token", portable: true })).toBe("ws://browser.internal:9000/sessions/s-1/per-session-token");
    expect(relayWsUrl({ launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-1?v=2", token: "a b", portable: true })).toBe("ws://browser.internal:9000/sessions/s-1/a%20b?v=2");
    expect(relayWsUrl({ launcher: "local", wsUrl: "ws://127.0.0.1:9222/devtools/browser/abc", portable: false })).toBe("ws://127.0.0.1:9222/devtools/browser/abc");
  });
});
