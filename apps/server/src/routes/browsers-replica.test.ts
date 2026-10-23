import { eq } from "drizzle-orm";
import { browserSessions, environmentLeases } from "@hindsight-os/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TaskBrowser, ToolConnection } from "@hindsight-os/shared";
import type { BrowserLauncher, RelayFetch } from "../services/browser-launcher";
import { createLocalBrowserHost } from "../services/browser-local";
import type { CdpConnect, CdpEvent } from "../services/cdp";
import { aProfile, boundAgent, createCompany, createProject, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createLogger } from "../log";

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
  const state = { name, connectedTo: [] as string[], commands: [] as Array<{ method: string; params: Record<string, unknown> }>, emit: (_event: CdpEvent) => {}, closed: 0 };
  const connect: CdpConnect = async (wsUrl) => {
    state.connectedTo.push(wsUrl);
    const handlers = new Map<string, Set<(e: CdpEvent) => void>>();
    state.emit = (event) => {
      for (const h of handlers.get(event.method) ?? []) h(event);
    };
    return {
      async send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
        state.commands.push({ method, params });
        const answer = (v: unknown) => v as T;
        switch (method) {
          case "Target.createTarget": return answer({ targetId: "t1" });
          case "Target.getTargets": return answer({ targetInfos: [{ targetId: "t1", type: "page", url: "https://example.com/" }] });
          case "Target.attachToTarget": return answer({ sessionId: "s1" });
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
      onClose() {
        return () => undefined;
      },
      close() {},
    };
  };
  return { state, connect };
}

/** The relay as the first instance's launcher sees it: a portable endpoint with the pod's own relay token. */
const launches = { count: 0, killed: 0 };
const relayLauncher: BrowserLauncher = {
  kind: "relay",
  async launch() {
    launches.count += 1;
    return {
      endpoint: { launcher: "relay", wsUrl: `ws://browser.internal:9000/sessions/s-1/devtools`, token: SESSION_TOKEN, relayUrl: RELAY_URL, relaySessionId: "s-1", relayToken: RELAY_TOKEN, portable: true },
      kill: async () => void (launches.killed += 1),
    };
  },
};
/** The relay as the second instance reaches it, with no launcher of its own: every call recorded. */
const relayCalls: Array<{ method: string; url: string; authorization: string | undefined }> = [];
const relayFetch: RelayFetch = async (url, init = {}) => {
  const headers = (init.headers ?? {}) as Record<string, string>;
  relayCalls.push({ method: (init.method ?? "GET").toUpperCase(), url, authorization: headers.authorization });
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
let task: { id: string };
let key: Record<string, string>;

beforeAll(async () => {
  const hostOne = createLocalBrowserHost({ log: createLogger("debug", sink), launcher: relayLauncher, connect: first.connect });
  const hostTwo = createLocalBrowserHost({ log: createLogger("debug", sink), connect: second.connect });
  // One database, named once: the second context finds it made and migrated, and seeds it again, which is why
  // every test resets through the first and nothing is created before both exist.
  one = await createTestContext({ publicUrl: "https://hos.test" }, { databaseSuffix: "browsersreplica", browserLocal: hostOne, browserRelayFetch: relayFetch });
  two = await createTestContext({ publicUrl: "https://hos.test" }, { databaseSuffix: "browsersreplica", browserLocal: hostTwo, browserRelayFetch: relayFetch });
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
  logLines.length = 0;
  launches.count = 0;
  launches.killed = 0;
  companyId = (await createCompany(one)).id;
  const res = await one.request("POST", `/api/v1/companies/${companyId}/connectors/hindsightbrowser/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  connection = ((await (await one.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "hindsight_browser")!;
  const agent = (await hireAgent(one, companyId, { role: "engineer", name: "Operator" })) as { id: string; apiKey: { token: string } };
  await one.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(one, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await one.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  const project = (await createProject(one, companyId, { key: "WEB", name: "Web" })) as { id: string };
  task = (await createTask(one, companyId, { title: "Read the example page", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(one, companyId, agent.id, task.id);
  key = boundAgent(agent.apiKey.token, run.id);
});

const callThrough = async (ctx: TestContext, name: string, args: Record<string, unknown> = {}) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/hindsight_browser__${name}/call`, { arguments: args }, key)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
const listThrough = async (ctx: TestContext): Promise<TaskBrowser[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers`)).json()).items;
const endpointKey = (sessionId: string) => `BROWSER_SESSION_${sessionId.replace(/-/g, "").toUpperCase()}_ENDPOINT`;
const sessionRow = async (id: string) => (await one.db.select().from(browserSessions).where(eq(browserSessions.id, id)))[0]!;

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
    expect(stored).toEqual({ launcher: "relay", wsUrl: "ws://browser.internal:9000/sessions/s-1/devtools", token: SESSION_TOKEN, relayUrl: RELAY_URL, relaySessionId: "s-1", relayToken: RELAY_TOKEN });
    // The tokens are in the vault and nowhere else: not on the row, not in the listing, not in a log line.
    for (const text of [JSON.stringify(row), JSON.stringify(await listThrough(one)), JSON.stringify(await listThrough(two)), logLines.join("\n")]) {
      expect(text).not.toContain(SESSION_TOKEN);
      expect(text).not.toContain(RELAY_TOKEN);
    }

    // The second instance holds no handle: the live view attaches through the stored endpoint, to the page the
    // browser already has, and the frames the person sees are the second instance's own socket's.
    const browser = (await listThrough(two))[0]!;
    const res = await two.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/stream`);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("event: frame")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    expect(text).toContain('"data":"/9j/second"');
    await reader.cancel();
    expect(second.state.connectedTo).toEqual([`ws://browser.internal:9000/sessions/s-1/devtools/${SESSION_TOKEN}`]);
    expect(second.state.commands.map((c) => c.method)).toContain("Target.getTargets");
    expect(second.state.commands.map((c) => c.method)).not.toContain("Target.createTarget");
    expect(second.state.commands.some((c) => c.method === "Target.attachToTarget" && c.params.targetId === "t1")).toBe(true);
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
    expect(ended.result).toMatchObject({ status: "closed" });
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

  it("a row that is not portable is no longer running on a replica that has no handle, and the endpoint goes with it", async () => {
    const { sessionId } = (await callThrough(one, "browser_start")).result as { sessionId: string };
    await one.db.update(browserSessions).set({ portable: false }).where(eq(browserSessions.id, sessionId));
    const browser = (await listThrough(two))[0]!;
    expect((await two.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${browser.id}/stream`)).status).toBe(409);
    const status = await callThrough(two, "browser_status", { sessionId });
    expect(status.status).toBe("failed");
    expect(status.message).toContain("That browser is closed");
    expect(await sessionRow(sessionId)).toMatchObject({ status: "closed", error: "The browser is no longer running", endpointRef: null, launcher: "relay" });
    expect(await one.services.secrets.readValue(companyId, endpointKey(sessionId))).toBeNull();
    expect(second.state.connectedTo).toEqual([]);
    expect(relayCalls).toEqual([]);
  });
});
