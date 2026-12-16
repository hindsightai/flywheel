import { eq } from "drizzle-orm";
import { browserSessions, environmentLeases } from "@hindsightai/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LOCAL_BROWSER_IDENTITY, type TaskBrowser, type ToolConnection } from "@hindsightai/shared";
import type { BrowserLauncher, RelayFetch } from "../../src/services/browser-launcher";
import { createLocalBrowserHost } from "../../src/services/browser-local";
import type { CdpConnect, CdpEvent } from "../../src/services/cdp";
import { aProfile, boundAgent, createCompany, createProject, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { createLogger } from "../../src/log";

/**
 * The endpoint is on the row (P4b D4), so any replica can serve a browser. Two API instances over one database:
 * the first launches a browser through a relay, the second — which holds no handle — streams it, takes the
 * person's input, answers the agent's tool call and closes it, all from the row and the vault. The relay is a
 * recording fetch; Chromium is a CDP endpoint in memory, one per instance, so what each instance sent is its own.
 */
const SESSION_TOKEN = "per-session-token-secret";
const RELAY_TOKEN = "pod-relay-token-secret";
const RELAY_URL = "http://browser.internal:9000";
const AX_TREE = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Example Domain" }, childIds: ["2"] },
  { nodeId: "2", role: { value: "link" }, name: { value: "More information..." }, backendDOMNodeId: 44, childIds: [] },
];

/** A CDP endpoint that records what it was asked and where it was asked for. */
function fakeChromium(name: string) {
  const state = {
    name,
    connectedTo: [] as string[],
    commands: [] as Array<{ method: string; params: Record<string, unknown> }>,
    emit: (_event: CdpEvent) => {},
    closed: 0,
    /** Drops the most recent socket the way a network would: the host's `onClose` fires, nothing is sent. */
    dropSocket: () => {},
    /** When set, the socket cannot be opened at all: a relay this replica cannot reach. */
    refuse: false,
  };
  const connect: CdpConnect = async (wsUrl) => {
    if (state.refuse) throw new Error("connect ECONNREFUSED browser.internal:9000");
    state.connectedTo.push(wsUrl);
    const handlers = new Map<string, Set<(e: CdpEvent) => void>>();
    state.emit = (event) => {
      for (const h of handlers.get(event.method) ?? []) h(event);
    };
    let onClosed = () => {};
    state.dropSocket = () => onClosed();
    return {
      async send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
        state.commands.push({ method, params });
        const answer = (v: unknown) => v as T;
        switch (method) {
          case "Target.createTarget": return answer({ targetId: name === "first" ? "t1" : "t2" });
          // Two pages, as a real Chromium has: the about:blank tab it started with and the one `open` made. A
          // replica that attached to "the first page" would land on t0.
          case "Target.getTargets": return answer({ targetInfos: [{ targetId: "t0", type: "page", url: "about:blank" }, { targetId: "t1", type: "page", url: "https://example.com/" }] });
          case "Target.attachToTarget": {
            if (params.targetId === "t-gone") throw new Error("No target with given id found");
            return answer({ sessionId: "s1" });
          }
          // The headful override reads the browser's own version; a relay-run Chromium answers this one with no page.
          case "Browser.getVersion": return answer({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/155.0 Safari/537.36" });
          case "Accessibility.getFullAXTree": return answer({ nodes: AX_TREE });
          case "Runtime.evaluate": return answer({ result: { value: JSON.stringify({ url: "https://example.com/", title: "Example Domain" }) } });
          case "Page.navigate": {
            setTimeout(() => state.emit({ method: "Page.loadEventFired", params: {}, sessionId }), 5);
            return answer({ frameId: "f1" });
          }
          case "Page.startScreencast": {
            setTimeout(() => state.emit({ method: "Page.screencastFrame", params: { data: `/9j/${name}`, sessionId: 7, metadata: { deviceWidth: 1280, deviceHeight: 800 } }, sessionId }), 5);
            return answer({});
          }
          case "Browser.close": state.closed++; return answer({});
          default: return answer({});
        }
      },
      on(method, handler) {
        if (!handlers.has(method)) handlers.set(method, new Set());
        handlers.get(method)!.add(handler);
        return () => handlers.get(method)?.delete(handler);
      },
      onClose(handler) {
        onClosed = handler;
        return () => undefined;
      },
      close() {},
    };
  };
  return { state, connect };
}

/** The relay as the first instance's launcher sees it: a portable endpoint with the pod's own relay token; a desktop one when the relay runs the full image. */
const launches = { count: 0, killed: 0, desktop: false };
const relayLauncher: BrowserLauncher = {
  kind: "relay",
  async launch() {
    launches.count += 1;
    return {
      endpoint: { launcher: "relay", wsUrl: `ws://browser.internal:9000/sessions/s-1/devtools`, token: SESSION_TOKEN, relayUrl: RELAY_URL, relaySessionId: "s-1", relayToken: RELAY_TOKEN, ...(launches.desktop ? { desktop: true } : {}), portable: true },
      kill: async () => void (launches.killed += 1),
    };
  },
};
/** A baseline JPEG by hand, the size given in its frame header: what the full image's relay streams, minus the picture. */
function jpeg(width: number, height: number): Buffer {
  const u16 = (n: number) => [n >> 8, n & 0xff];
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...u16(8), 0xff, 0xd9, 0xff, 0xd8, 0x00, 0x00, 0xff, 0xc0, ...u16(17), 0x08, ...u16(height), ...u16(width), 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda, ...u16(12), 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a, 0xff, 0xd9]);
}
const DESKTOP_FRAMES = [jpeg(1600, 1000), jpeg(1600, 1000)];
const multipart = (frames: Buffer[]) => Buffer.concat(frames.flatMap((frame) => [Buffer.from(`--hindsight-frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${frame.length}\r\n\r\n`), frame, Buffer.from("\r\n")]));
/** The relay as the second instance reaches it, with no launcher of its own: every call recorded; the desktop routes answered the way the full image's relay does. */
const relayCalls: Array<{ method: string; url: string; authorization: string | undefined; body?: unknown }> = [];
/** How many frame streams the control plane has ended: at the relay, each is an ffmpeg stopped. */
const relayStreams = { ended: 0 };
const relayFetch: RelayFetch = async (url, init = {}) => {
  const headers = (init.headers ?? {}) as Record<string, string>;
  const method = (init.method ?? "GET").toUpperCase();
  relayCalls.push({ method, url, authorization: headers.authorization, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (url.endsWith("/desktop/frames")) {
    // Two frames a little apart — the SSE route forwards only the newest it holds, so two in one chunk would
    // reach the tab as one — the second split as a pipe would split it, then a stream that stays open until
    // the watcher goes.
    const bytes = multipart(DESKTOP_FRAMES);
    const firstPart = multipart(DESKTOP_FRAMES.slice(0, 1)).length;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // A watcher who leaves before the later pieces closes the stream; a piece timed to land after that is dropped, as a socket drops it.
        let closed = false;
        const enqueue = (piece: Uint8Array) => {
          if (!closed) controller.enqueue(piece);
        };
        enqueue(bytes.subarray(0, firstPart));
        setTimeout(() => enqueue(bytes.subarray(firstPart, firstPart + 70)), 150);
        setTimeout(() => enqueue(bytes.subarray(firstPart + 70)), 160);
        init.signal?.addEventListener("abort", () => {
          if (closed) return;
          closed = true;
          relayStreams.ended += 1;
          controller.close();
        });
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "multipart/x-mixed-replace; boundary=hindsight-frame" } });
  }
  return new Response(null, { status: 204 });
};
/** Every line either host logs, so the test can read them for a token. */
const logLines: string[] = [];
const sink = { log: (line: string) => void logLines.push(line), error: (line: string) => void logLines.push(line) };

const first = fakeChromium("first");
const second = fakeChromium("second");
let one: TestContext;
let two: TestContext;
let companyId: string;
let connection: ToolConnection;
let agent: { id: string; apiKey: { token: string } };
let task: { id: string };
let key: Record<string, string>;

beforeAll(async () => {
  const hostOne = createLocalBrowserHost({ log: createLogger("debug", sink), launcher: relayLauncher, connect: first.connect });
  const hostTwo = createLocalBrowserHost({ log: createLogger("debug", sink), connect: second.connect });
  // One database, named once: the second context finds it made and migrated, and seeds it again, which is why
  // every test resets through the first and nothing is created before both exist.
  one = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "browsersreplica", browserLocal: hostOne, browserRelayFetch: relayFetch });
  two = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "browsersreplica", browserLocal: hostTwo, browserRelayFetch: relayFetch });
}, 120_000);
afterAll(async () => {
  await two.close();
  await one.close();
});
beforeEach(async () => {
  await one.reset();
  first.state.commands.length = 0;
  first.state.connectedTo.length = 0;
  second.state.commands.length = 0;
  second.state.connectedTo.length = 0;
  relayCalls.length = 0;
  relayStreams.ended = 0;
  logLines.length = 0;
  first.state.closed = 0;
  second.state.closed = 0;
  second.state.refuse = false;
  launches.count = 0;
  launches.killed = 0;
  launches.desktop = false;
  companyId = (await createCompany(one)).id;
  const res = await one.request("POST", `/api/v1/companies/${companyId}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  connection = ((await (await one.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "flywheel_browser")!;
  agent = (await hireAgent(one, companyId, { role: "engineer", name: "Operator" })) as { id: string; apiKey: { token: string } };
  await one.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(one, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await one.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  const project = (await createProject(one, companyId, { key: "WEB", name: "Web" })) as { id: string };
  task = (await createTask(one, companyId, { title: "Read the example page", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(one, companyId, agent.id, task.id);
  key = boundAgent(agent.apiKey.token, run.id);
});

const callThrough = async (ctx: TestContext, name: string, args: Record<string, unknown> = {}) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/flywheel_browser__${name}/call`, { arguments: args }, key)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
const listThrough = async (ctx: TestContext): Promise<TaskBrowser[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers`)).json()).items;
const endpointKey = (sessionId: string) => `BROWSER_SESSION_${sessionId.replace(/-/g, "").toUpperCase()}_ENDPOINT`;
const sessionRow = async (id: string) => (await one.db.select().from(browserSessions).where(eq(browserSessions.id, id)))[0]!;

/** Up to two seconds for something to become true. The socket's own work happens after the handshake answers. */
const until = async (what: () => boolean) => {
  for (let i = 0; i < 100 && !what(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  return what();
};

/** A frame as the live socket sends it: four bytes of page size, big-endian, and then the JPEG itself. */
const frameOf = (message: ArrayBuffer) => {
  const view = new DataView(message);
  return { width: view.getUint16(0), height: view.getUint16(2), data: Buffer.from(new Uint8Array(message).slice(4)) };
};

/**
 * The live view as a person's tab has it, on the replica asked.
 *
 * The viewer hands out an address with a one-minute ticket in it; the socket is opened on that replica's own
 * HTTP server, because an upgrade is not a fetch. Frames come down as bytes and the person's mouse and keys go
 * back up the same socket.
 */
async function openLive(ctx: TestContext, browserId: string, on?: Awaited<ReturnType<TestContext["listen"]>>) {
  const path = `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browserId}`;
  const res = await ctx.request("GET", `${path}/viewer`);
  expect(res.status, await res.clone().text()).toBe(200);
  const ticket = new URL((await res.json()).url as string, "http://127.0.0.1").searchParams.get("ticket")!;
  const served = on ?? (await ctx.listen());
  const socket = new WebSocket(`ws://127.0.0.1:${new URL(served.url).port}${path}/live?ticket=${ticket}`);
  socket.binaryType = "arraybuffer";
  const frames: Array<{ data: Buffer; width: number; height: number }> = [];
  socket.onmessage = (event) => frames.push(frameOf(event.data as ArrayBuffer));
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("the live socket was refused"));
  });
  return {
    frames,
    /** Up to two seconds for `count` frames; what arrived is what the assertion reads. */
    async waitFor(count: number) {
      for (let i = 0; i < 100 && frames.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 20));
      return frames;
    },
    /** Up to two seconds for this exact picture. A socket sends every frame, so a tab that joined late has the later ones. */
    async sawFrame(data: Buffer) {
      for (let i = 0; i < 100; i++) {
        if (frames.some((frame) => frame.data.equals(data))) return true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return false;
    },
    send: (events: unknown[]) => socket.send(JSON.stringify(events)),
    async close() {
      socket.close();
      await new Promise((resolve) => setTimeout(resolve, 30));
      // A server this helper opened is this helper's to close; one the test passed in outlives the socket.
      if (!on) await served.close();
    },
  };
}

describe("a browser one replica launched", () => {
  it("is streamed, driven, read and closed by another, from the row and the vault alone", async () => {
    // The first instance launches through the relay; the row says where, and the vault says how.
    const started = await callThrough(one, "browser_start", { url: "https://example.com/" });
    expect(started.status, started.message).toBe("ok");
    const sessionId = started.result!.sessionId as string;
    expect(launches.count).toBe(1);
    expect(first.state.connectedTo).toEqual([`ws://browser.internal:9000/sessions/s-1/devtools/${SESSION_TOKEN}`]);
    const row = await sessionRow(sessionId);
    expect(row).toMatchObject({ status: "running", launcher: "relay", portable: true, endpointRef: endpointKey(sessionId) });
    const stored = JSON.parse((await one.services.secrets.readValue(companyId, endpointKey(sessionId)))!);
    expect(stored).toEqual({ launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-1/devtools", token: SESSION_TOKEN, relayUrl: RELAY_URL, relaySessionId: "s-1", relayToken: RELAY_TOKEN, targetId: "t1" });
    // The tokens are in the vault and nowhere else: not on the row, not in the listing, not in a log line.
    for (const text of [JSON.stringify(row), JSON.stringify(await listThrough(one)), JSON.stringify(await listThrough(two)), logLines.join("\n")]) {
      expect(text).not.toContain(SESSION_TOKEN);
      expect(text).not.toContain(RELAY_TOKEN);
    }

    // The second instance holds no handle: the live view attaches through the stored endpoint, to the page the
    // browser already has, and the frames the person sees are the second instance's own socket's.
    const browser = (await listThrough(two))[0]!;
    // Rolling the API that opened the browser drops its socket without closing the relay.
    one.services.browsers.detachAll();
    expect(first.state.closed).toBe(0);
    const serving = await two.listen();
    const live = await openLive(one, browser.id, serving);
    expect((await live.waitFor(1))[0]!.data).toEqual(Buffer.from("/9j/second", "base64"));
    await live.close();
    await serving.close();
    expect(second.state.connectedTo).toEqual([`ws://browser.internal:9000/sessions/s-1/devtools/${SESSION_TOKEN}`]);
    // To the page `open` made, by the id the endpoint carries — not to the first page the browser lists, which
    // is its about:blank tab, and not to a new one.
    expect(second.state.commands.map((c) => c.method)).not.toContain("Target.createTarget");
    expect(second.state.commands.map((c) => c.method)).not.toContain("Target.getTargets");
    expect(second.state.commands.filter((c) => c.method === "Target.attachToTarget").map((c) => c.params.targetId)).toEqual(["t1"]);
    expect(second.state.commands.filter((c) => c.method === "Page.startScreencast")).toHaveLength(1);
    expect(relayCalls).toEqual([]);

    // The person's input and the agent's call land on the second instance too.
    const input = await two.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/input`, { events: [{ type: "text", text: "bc" }] });
    expect(input.status).toBe(204);
    expect(second.state.commands.filter((c) => c.method === "Input.insertText").at(-1)!.params).toEqual({ text: "bc" });
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.status, status.message).toBe("ok");
    expect(status.result).toMatchObject({ sessionId, status: "running", url: "https://example.com/", title: "Example Domain" });
    expect(status.result!.page).toContain('link "More information..." [ref=e1]');
    // Attached once, for every call since.
    expect(second.state.connectedTo).toHaveLength(1);
    // And the sweep on the second instance keeps it, because it has a handle now.
    await two.services.browsers.sweep(new Date());
    expect((await sessionRow(sessionId)).status).toBe("running");

    // Closed through the second instance: the relay session is ended exactly once, with the pod's own token;
    // the lease is released; the endpoint leaves the vault and the row, and the launcher stays for the record.
    const ended = await callThrough(two, "browser_end", { sessionId });
    expect(ended.status, ended.message).toBe("ok");
    expect(ended.result).toMatchObject({ status: "running" });
    await two.services.browsers.control(companyId, task.id, browser.id, "end");
    expect(second.state.closed).toBe(1);
    expect(relayCalls).toEqual([{ method: "DELETE", url: `${RELAY_URL}/sessions/s-1`, authorization: `Bearer ${RELAY_TOKEN}` }]);
    expect(launches.killed).toBe(0);
    const closed = await sessionRow(sessionId);
    expect(closed).toMatchObject({ status: "closed", launcher: "relay", portable: true, endpointRef: null });
    expect(await one.services.secrets.readValue(companyId, endpointKey(sessionId))).toBeNull();
    const [lease] = await one.db.select().from(environmentLeases).where(eq(environmentLeases.id, closed.environmentLeaseId!));
    expect(lease!.status).toBe("released");
    // The first instance's next call finds a row that is closed, and says so without touching the relay again.
    const gone = await callThrough(one, "browser_status", { sessionId });
    expect(gone.status).toBe("failed");
    expect(gone.message).toContain("That browser is closed");
    expect(relayCalls).toHaveLength(1);
    for (const text of [JSON.stringify(closed), logLines.join("\n")]) {
      expect(text).not.toContain(SESSION_TOKEN);
      expect(text).not.toContain(RELAY_TOKEN);
    }
  });

  it("opens a sibling target on the owning relay from a worker with no launcher", async () => {
    const holderKey = key;
    launches.desktop = true;
    await one.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: [], maxCostUsd: null, view: "full" });
    const firstTab = await callThrough(one, "browser_start");
    const browser = (await listThrough(two))[0]!;
    expect(browser.view).toBe("page");
    expect(await two.services.browsers.windowUrl(companyId, task.id, browser.id)).toBeNull();
    expect(await two.services.browsers.windowRelay(companyId, task.id, browser.id)).toBeNull();
    const sibling = await createTask(one, companyId, { title: "Work in another tab", assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(one, companyId, agent.id, sibling.id);
    const siblingKey = boundAgent(agent.apiKey.token, run.id);
    key = siblingKey;
    const other = await callThrough(two, "browser_start");
    expect(other.status, other.message).toBe("ok");
    const firstId = firstTab.result!.sessionId as string;
    const siblingId = other.result!.sessionId as string;
    expect(siblingId).not.toBe(firstId);
    expect(launches.count).toBe(1);
    const stop = await two.services.browsers.watch(companyId, task.id, browser.id, () => {});
    await two.services.browsers.input(companyId, task.id, browser.id, [{ type: "text", text: "only the first tab" }]);
    stop();
    expect(second.state.commands.map(c => c.method)).toContain("Input.insertText");
    expect(relayCalls).toEqual([]);
    expect((await sessionRow(siblingId)).environmentLeaseId).toBe((await sessionRow(firstId)).environmentLeaseId);
    expect(JSON.parse((await one.services.secrets.readValue(companyId, endpointKey(siblingId)))!).targetId).toBe("t2");
    key = holderKey;
    await one.services.browsers.control(companyId, task.id, browser.id, "end");
    expect(relayCalls).toEqual([]);
    expect(first.state.commands).toContainEqual({ method: "Target.closeTarget", params: { targetId: "t1" } });
    key = siblingKey;
    expect((await callThrough(two, "browser_status", { sessionId: siblingId })).status).toBe("ok");
    await callThrough(two, "browser_end", { sessionId: siblingId });
    expect(relayCalls.filter(call => call.method === "DELETE")).toHaveLength(1);
  });

  it("preserves a private endpoint on a foreign host and explains relay routing", async () => {
    const { sessionId } = (await callThrough(one, "browser_start")).result as { sessionId: string };
    await one.db.update(browserSessions).set({ launcher: "ssh", processHost: "another-worker", portable: false, nextPollAt: new Date(0) }).where(eq(browserSessions.id, sessionId));
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.message).toContain("use a browser relay");
    await two.services.browsers.sweep();
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", attachFailures: 0 });
    const row = await sessionRow(sessionId);
    await one.services.environments.releaseForBrowser(row.environmentLeaseId!);
    await two.services.browsers.sweep();
    expect(await sessionRow(sessionId)).toMatchObject({ status: "closed", error: "The browser's lease ended" });
    expect(relayCalls).toEqual([]);
  });

  it("claims an upgraded local endpoint only after attaching to its recorded target", async () => {
    const { sessionId } = (await callThrough(one, "browser_start")).result as { sessionId: string };
    await one.db.update(browserSessions).set({ launcher: "local", processHost: null, portable: false }).where(eq(browserSessions.id, sessionId));
    const endpoint = { launcher: "local", wsUrl: "ws://127.0.0.1:9222/devtools/browser/fixture", targetId: "t-gone" };
    await one.services.secrets.put(companyId, endpointKey(sessionId), JSON.stringify(endpoint));
    for (let n = 1; n <= 4; n++) await two.services.browsers.sweep(new Date(Date.now() + n * 60_000));
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", processHost: null, attachFailures: 0 });
    await one.services.secrets.put(companyId, endpointKey(sessionId), JSON.stringify({ ...endpoint, targetId: "t1" }));
    expect((await callThrough(two, "browser_status", { sessionId })).status).toBe("ok");
    expect((await sessionRow(sessionId)).processHost).toBeTruthy();
    expect(relayCalls).toEqual([]);
  });

  it("a row that is not portable is no longer running on a replica that has no handle, and the endpoint goes with it", async () => {
    const { sessionId } = (await callThrough(one, "browser_start")).result as { sessionId: string };
    await one.db.update(browserSessions).set({ portable: false }).where(eq(browserSessions.id, sessionId));
    const browser = (await listThrough(two))[0]!;
    // The live view is where a person meets it: a row this replica cannot reach is answered as gone, not streamed.
    expect((await two.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/viewer`)).status).toBe(409);
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.status).toBe("failed");
    expect(status.message).toContain("That browser is closed");
    expect(await sessionRow(sessionId)).toMatchObject({ status: "closed", error: "The browser is no longer running", endpointRef: null, launcher: "relay" });
    expect(await one.services.secrets.readValue(companyId, endpointKey(sessionId))).toBeNull();
    expect(second.state.connectedTo).toEqual([]);
    expect(relayCalls).toEqual([]);
  });
});

/** An attached handle does not own the browser's life: only a deliberate end reaches the relay. */
/** The three-strike count lives on the row: any replica sweeps any row, and the strikes add up across them. */
describe("a browser the sweep cannot reach", () => {
  it("is closed after three failed attaches counted across replicas, a success on any replica starting the count over, and the relay is told", async () => {
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    const at = (seconds: number) => new Date(Date.now() + seconds * 1000);
    second.state.refuse = true;
    // Two strikes from the replica that only attaches.
    await two.services.browsers.sweep(at(6));
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", attachFailures: 1 });
    await two.services.browsers.sweep(at(12));
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", attachFailures: 2 });
    // The replica that launched it still reaches it: the count starts over, for every replica.
    await one.services.browsers.sweep(at(18));
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", attachFailures: 0 });
    // Two more strikes, and the third closes it, from wherever it lands.
    await two.services.browsers.sweep(at(24));
    await two.services.browsers.sweep(at(30));
    expect(await sessionRow(sessionId)).toMatchObject({ status: "running", attachFailures: 2 });
    expect(relayCalls).toEqual([]);
    await two.services.browsers.sweep(at(36));
    const closed = await sessionRow(sessionId);
    expect(closed).toMatchObject({ status: "closed", error: "The browser could not be reached", endpointRef: null });
    // The relay was told from the stored endpoint before the endpoint went, so its Chromium does not live on
    // until the relay's own idle reap; and the lease is over.
    expect(relayCalls).toEqual([{ method: "DELETE", url: `${RELAY_URL}/sessions/s-1`, authorization: `Bearer ${RELAY_TOKEN}` }]);
    const [lease] = await one.db.select().from(environmentLeases).where(eq(environmentLeases.id, closed.environmentLeaseId!));
    expect(lease!.status).toBe("released");
    expect(logLines.join("\n")).not.toContain(RELAY_TOKEN);
  });
});

/** D8: the full browser is the relay's stream of the whole display and its input route, relayed by whichever replica serves the tab. */
describe("the full browser view", () => {
  const settings = (view: "page" | "full") => one.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: [], maxCostUsd: null, view });
  /** `count` frames off a live socket on that replica, and then the socket goes. */
  const readFrames = async (ctx: TestContext, browserId: string, count: number) => {
    const live = await openLive(ctx, browserId);
    const frames = await live.waitFor(count);
    await live.close();
    return frames;
  };

  it("streams a dedicated display's frames and relays the person's input to the relay, from a replica that holds no handle, when the connection asks for it and the browser runs in the full image", async () => {
    launches.desktop = true;
    expect((await settings("full")).status).toBe(200);
    const started = await callThrough(one, "browser_start", { url: "https://example.com/" });
    expect(started.status, started.message).toBe("ok");
    const sessionId = started.result!.sessionId as string;
    // An older dedicated window has no shared profile reservation.
    await one.db.update(browserSessions).set({ processProfileId: null }).where(eq(browserSessions.id, sessionId));
    expect(await sessionRow(sessionId)).toMatchObject({ desktop: true });
    expect(JSON.parse((await one.services.secrets.readValue(companyId, endpointKey(sessionId)))!)).toMatchObject({ desktop: true });
    // The list says which view the stream serves, on either replica.
    const browser = (await listThrough(two))[0]!;
    expect(browser.view).toBe("full");
    expect((await listThrough(one))[0]!.view).toBe("full");

    // The frames are the relay's JPEGs, whole, with the size their headers say, over the relay's own token.
    const frames = await readFrames(two, browser.id, 2);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({ data: DESKTOP_FRAMES[0]!, width: 1600, height: 1000 });
    expect(frames[1]!.data).toEqual(DESKTOP_FRAMES[1]!);
    expect(relayCalls).toEqual([{ method: "GET", url: `${RELAY_URL}/sessions/s-1/desktop/frames`, authorization: `Bearer ${RELAY_TOKEN}` }]);
    // The CDP handle was still attached (it is what says the browser is there), but no screencast was started.
    expect(second.state.connectedTo).toHaveLength(1);
    expect(second.state.commands.map((c) => c.method)).not.toContain("Page.startScreencast");

    // The input goes to the relay's display, not to the page over CDP.
    const events = [{ type: "mouse", kind: "down", x: 10, y: 20 }, { type: "key", kind: "down", key: "Enter", code: "Enter" }];
    const input = await two.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/input`, { events });
    expect(input.status).toBe(204);
    expect(relayCalls.at(-1)).toEqual({ method: "POST", url: `${RELAY_URL}/sessions/s-1/desktop/input`, authorization: `Bearer ${RELAY_TOKEN}`, body: { events } });
    expect(second.state.commands.map((c) => c.method)).not.toContain("Input.dispatchMouseEvent");
    expect(logLines.join("\n")).not.toContain(RELAY_TOKEN);

    // Back to the page view: the same browser, the screencast again, and the list says so.
    await settings("page");
    expect((await listThrough(two))[0]!.view).toBe("page");
    const pageFrames = await readFrames(two, browser.id, 1);
    expect(pageFrames[0]!.data).toEqual(Buffer.from("/9j/second", "base64"));
    expect(relayCalls.filter((c) => c.url.endsWith("/desktop/frames"))).toHaveLength(1);
  });

  it("shares one stream of the display between the tabs watching a browser, and ends it with the last of them", async () => {
    launches.desktop = true;
    await settings("full");
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    // An older dedicated window has no shared profile reservation.
    await one.db.update(browserSessions).set({ processProfileId: null }).where(eq(browserSessions.id, sessionId));
    expect(await sessionRow(sessionId)).toMatchObject({ desktop: true });
    const browser = (await listThrough(two))[0]!;
    // Both tabs talk to one server, as two tabs of one person's browser do.
    const served = await two.listen();
    const open = () => openLive(two, browser.id, served);
    try {
      const streams = () => relayCalls.filter((c) => c.url.endsWith("/desktop/frames")).length;
      // Two tabs on the same browser: one request to the relay, and both draw its frames.
      const firstTab = await open();
      const secondTab = await open();
      expect(await firstTab.sawFrame(DESKTOP_FRAMES[1]!)).toBe(true);
      expect(await secondTab.sawFrame(DESKTOP_FRAMES[1]!)).toBe(true);
      expect(streams()).toBe(1);
      // The first tab closes: the stream stays for the second.
      await firstTab.close();
      expect(relayStreams.ended).toBe(0);
      // The last tab closes: the stream, and the ffmpeg behind it, end.
      await secondTab.close();
      expect(await until(() => relayStreams.ended === 1)).toBe(true);
      expect(streams()).toBe(1);
      // A tab that opens afterwards gets a stream of its own.
      const thirdTab = await open();
      expect(await until(() => streams() === 2)).toBe(true);
      await thirdTab.close();
      expect(await until(() => relayStreams.ended === 2)).toBe(true);
    } finally {
      await served.close();
    }
  });

  it("falls back to the page view, and says so, when the connection asks for the full browser but the browser does not run in the full image", async () => {
    await settings("full");
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    expect(await sessionRow(sessionId)).toMatchObject({ desktop: false });
    const browser = (await listThrough(two))[0]!;
    expect(browser.view).toBe("page");
    const frames = await readFrames(two, browser.id, 1);
    expect(frames[0]!.data).toEqual(Buffer.from("/9j/second", "base64"));
    expect(relayCalls).toEqual([]);
    const input = await two.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/input`, { events: [{ type: "text", text: "a" }] });
    expect(input.status).toBe(204);
    expect(second.state.commands.filter((c) => c.method === "Input.insertText")).toHaveLength(1);
    expect(relayCalls).toEqual([]);
  });
});

describe("a replica that attached", () => {
  it("leaves the browser running when its socket drops or it shuts down, and ends it exactly once on browser_end", async () => {
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.status, status.message).toBe("ok");
    expect(second.state.connectedTo).toHaveLength(1);
    // The network drops the second instance's socket: the browser is not killed and the relay is not told.
    second.state.dropSocket();
    expect(relayCalls).toEqual([]);
    expect(launches.killed).toBe(0);
    expect((await sessionRow(sessionId)).status).toBe("running");
    // The next call attaches again, as if nothing happened.
    const again = await callThrough(two, "browser_status", { sessionId });
    expect(again.status, again.message).toBe("ok");
    expect(second.state.connectedTo).toHaveLength(2);
    // Shutdown of the second instance lets go of what it only attached to; the row and the relay are untouched.
    await two.services.browsers.closeAll();
    expect(relayCalls).toEqual([]);
    expect(second.state.closed).toBe(0);
    expect((await sessionRow(sessionId)).status).toBe("running");
    // The deliberate end from the attaching replica ends the relay session, once.
    const ended = await callThrough(two, "browser_end", { sessionId });
    expect(ended.status, ended.message).toBe("ok");
    expect(relayCalls).toEqual([{ method: "DELETE", url: `${RELAY_URL}/sessions/s-1`, authorization: `Bearer ${RELAY_TOKEN}` }]);
    expect((await sessionRow(sessionId)).status).toBe("closed");
  });

  it("still ends the browser at the relay when it cannot open a socket to it, and releases the lease", async () => {
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    second.state.refuse = true;
    const ended = await callThrough(two, "browser_end", { sessionId });
    expect(ended.status, ended.message).toBe("ok");
    expect(ended.result).toMatchObject({ status: "closed" });
    expect(second.state.connectedTo).toEqual([]);
    expect(relayCalls).toEqual([{ method: "DELETE", url: `${RELAY_URL}/sessions/s-1`, authorization: `Bearer ${RELAY_TOKEN}` }]);
    const closed = await sessionRow(sessionId);
    expect(closed).toMatchObject({ status: "closed", endpointRef: null });
    const [lease] = await one.db.select().from(environmentLeases).where(eq(environmentLeases.id, closed.environmentLeaseId!));
    expect(lease!.status).toBe("released");
    expect(logLines.join("\n")).not.toContain(RELAY_TOKEN);
  });

  it("says plainly when the page the session was on is gone, rather than attaching to another", async () => {
    const { sessionId } = (await callThrough(one, "browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    const stored = JSON.parse((await one.services.secrets.readValue(companyId, endpointKey(sessionId)))!) as Record<string, unknown>;
    await one.services.secrets.put(companyId, endpointKey(sessionId), JSON.stringify({ ...stored, targetId: "t-gone" }));
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.status).toBe("failed");
    expect(status.message).toContain("That browser could not be reached: The browser no longer has the page this session was on");
    expect(second.state.commands.filter((c) => c.method === "Target.attachToTarget").map((c) => c.params.targetId)).toEqual(["t-gone"]);
    expect(second.state.commands.map((c) => c.method)).not.toContain("Target.getTargets");
  });
});
