import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TaskBrowser, ToolConnection } from "@hindsight-os/shared";
import { assertPublicHttpUrl, createLocalBrowserHost, renderAxTree } from "../services/browser-local";
import type { CdpConnect, CdpEvent } from "../services/cdp";
import { aProfile, boundAgent, createCompany, createProject, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createLogger } from "../log";

/**
 * Browsers, part 2: a Chromium this instance runs itself. The suite is Chromium: a launcher that answers a
 * socket address, and a CDP endpoint in memory that answers the handful of commands the host sends.
 */
const AX_TREE = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Example Domain" }, childIds: ["2", "3", "4", "5"] },
  { nodeId: "2", role: { value: "heading" }, name: { value: "Example Domain" }, childIds: [] },
  { nodeId: "3", role: { value: "StaticText" }, name: { value: "This domain is for use in examples." }, childIds: [] },
  { nodeId: "4", role: { value: "link" }, name: { value: "More information..." }, backendDOMNodeId: 44, childIds: [] },
  { nodeId: "5", role: { value: "textbox" }, name: { value: "Search" }, backendDOMNodeId: 55, childIds: [], properties: [{ name: "required", value: { value: true } }] },
  { nodeId: "6", role: { value: "generic" }, ignored: true, childIds: [] },
];

function fakeChromium() {
  const state = {
    launches: [] as Array<{ userDataDir: string; width: number; height: number }>,
    killed: 0,
    commands: [] as Array<{ method: string; params: Record<string, unknown> }>,
    url: "about:blank",
    title: "",
    emit: (_event: CdpEvent) => {},
    closed: 0,
  };
  const launch = async (options: { userDataDir: string; width: number; height: number }) => {
    state.launches.push(options);
    return { wsUrl: "ws://127.0.0.1:1/devtools/browser/fake", pid: 4242, kill: () => void state.killed++ };
  };
  const connect: CdpConnect = async () => {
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
          case "Target.attachToTarget": return answer({ sessionId: "s1" });
          case "Accessibility.getFullAXTree": return answer({ nodes: AX_TREE });
          case "Runtime.evaluate": {
            const expression = String(params.expression);
            if (expression.includes("location.href")) return answer({ result: { value: JSON.stringify({ url: state.url, title: state.title }) } });
            return answer({ result: { value: "Example Domain\nThis domain is for use in examples." } });
          }
          case "Page.navigate": {
            state.url = String(params.url);
            state.title = "Example Domain";
            setTimeout(() => state.emit({ method: "Page.loadEventFired", params: {}, sessionId }), 5);
            return answer({ frameId: "f1" });
          }
          case "DOM.getBoxModel": return answer({ model: { content: params.backendNodeId === 44 ? [100, 200, 180, 200, 180, 220, 100, 220] : [10, 10, 110, 10, 110, 40, 10, 40] } });
          case "Page.captureScreenshot": return answer({ data: "/9j/fake" });
          case "Page.startScreencast": {
            setTimeout(() => state.emit({ method: "Page.screencastFrame", params: { data: "/9j/frame1", sessionId: 7, metadata: { deviceWidth: 1280, deviceHeight: 800 } }, sessionId }), 5);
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
  return { state, launch, connect };
}

const chromium = fakeChromium();
const dataDir = `/private/tmp/claude-501/-Users-christopher-repos-hindsight-os/33add895-381a-49ee-9f94-65e351c6b8c4/scratchpad/hos-local-browser-${process.pid}`;
let ctx: TestContext;
let companyId: string;
let connection: ToolConnection;
let agent: { id: string; apiKey: { token: string } };
let task: { id: string };
let key: Record<string, string>;

beforeAll(async () => {
  const host = createLocalBrowserHost({ log: createLogger("error"), launch: chromium.launch, connect: chromium.connect, dataDir });
  ctx = await createTestContext({ publicUrl: "https://hos.test" }, { databaseSuffix: "browserslocal", browserLocal: host });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  chromium.state.launches.length = 0;
  chromium.state.commands.length = 0;
  chromium.state.killed = 0;
  chromium.state.closed = 0;
  chromium.state.url = "about:blank";
  companyId = (await createCompany(ctx)).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/hindsightbrowser/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  connection = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "hindsight_browser")!;
  agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Operator" })) as typeof agent;
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(ctx, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  const project = (await createProject(ctx, companyId, { key: "WEB", name: "Web" })) as { id: string };
  task = (await createTask(ctx, companyId, { title: "Read the example page", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, companyId, agent.id, task.id);
  key = boundAgent(agent.apiKey.token, run.id);
});

const call = async (name: string, args: Record<string, unknown> = {}) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/hindsight_browser__${name}/call`, { arguments: args }, key)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
const list = async (): Promise<TaskBrowser[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers`)).json()).items;
const sent = (method: string) => chromium.state.commands.filter((c) => c.method === method);

describe("the page as the agent reads it", () => {
  it("renders the accessibility tree as lines with refs only on what can be acted on", () => {
    const { tree, refs } = renderAxTree(AX_TREE);
    expect(tree).toBe(['- RootWebArea "Example Domain"', '  - heading "Example Domain"', '  - text "This domain is for use in examples."', '  - link "More information..." [ref=e1]', '  - textbox "Search" [ref=e2] (required)'].join("\n"));
    expect([...refs]).toEqual([["e1", 44], ["e2", 55]]);
  });

  it("only sends the agent to the public web", () => {
    expect(assertPublicHttpUrl("https://example.com/a").href).toBe("https://example.com/a");
    for (const bad of ["file:///etc/passwd", "chrome://settings", "http://localhost:8888/", "http://127.0.0.1/", "http://10.1.2.3/", "http://169.254.169.254/latest/meta-data", "http://192.168.1.1/", "http://[::1]/", "http://hindsight.internal/", "not a url"]) {
      expect(() => assertPublicHttpUrl(bad), bad).toThrow();
    }
  });
});

describe("the connection", () => {
  it("is healthy where a Chromium was found, and offers the page-level tools", async () => {
    expect(connection).toMatchObject({ transport: "rest_api", authKind: "none", health: "healthy", config: { url: "hindsight://browser" } });
    const catalog = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog`)).json()).items as Array<{ toolName: string }>;
    expect(catalog.map((t) => t.toolName).sort()).toEqual(["browser_click", "browser_end", "browser_navigate", "browser_press", "browser_profiles", "browser_read", "browser_screenshot", "browser_scroll", "browser_sessions", "browser_start", "browser_status", "browser_type"]);
  });

  it("says plainly when there is no Chromium on the machine", async () => {
    const bare = await createTestContext({ publicUrl: "https://hos.test" }, { databaseSuffix: "browserslocalnone" });
    try {
      const co = (await createCompany(bare)).id;
      const res = await bare.request("POST", `/api/v1/companies/${co}/connectors/hindsightbrowser/connect`, { method: "open" });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "not_connected" });
      const row = ((await (await bare.request("GET", `/api/v1/companies/${co}/tool-connections`)).json()).items as ToolConnection[]).find((r) => r.applicationKey === "hindsight_browser")!;
      expect(row.health).toBe("failed");
      expect(row.healthMessage).toContain("No Chromium was found on this machine");
    } finally {
      await bare.close();
    }
  }, 120_000);
});

describe("the agent drives it", () => {
  it("opens a browser at a URL, reads the tree, clicks a ref, types into a field, and the person sees it on the task", async () => {
    const started = await call("browser_start", { url: "https://example.com/" });
    expect(started.status, started.message).toBe("ok");
    expect(started.result).toMatchObject({ status: "running", url: "https://example.com/", title: "Example Domain" });
    expect(started.result!.page).toContain('link "More information..." [ref=e1]');
    const sessionId = started.result!.sessionId as string;
    expect(chromium.state.launches[0]).toMatchObject({ width: 1280, height: 800 });
    expect(chromium.state.launches[0]!.userDataDir).toContain("/browsers/sessions/");
    expect(sent("Page.navigate")[0]!.params.url).toBe("https://example.com/");

    const clicked = await call("browser_click", { sessionId, ref: "e1" });
    expect(clicked.status, clicked.message).toBe("ok");
    const presses = sent("Input.dispatchMouseEvent").filter((c) => c.params.type === "mousePressed");
    expect(presses.at(-1)!.params).toMatchObject({ x: 140, y: 210, button: "left" });

    const typed = await call("browser_type", { sessionId, text: "renewal", ref: "e2", submit: true });
    expect(typed.status, typed.message).toBe("ok");
    expect(sent("Input.insertText").at(-1)!.params).toEqual({ text: "renewal" });
    expect(sent("Input.dispatchKeyEvent").some((c) => c.params.key === "Enter" && c.params.type === "keyDown")).toBe(true);

    const read = await call("browser_read", { sessionId });
    expect(read.result).toMatchObject({ text: expect.stringContaining("This domain is for use in examples.") });
    const shot = await call("browser_screenshot", { sessionId });
    expect(shot.result).toEqual({ content: [{ type: "image", data: "/9j/fake", mimeType: "image/jpeg" }] });

    const rows = await list();
    expect(rows[0]).toMatchObject({ provider: "self_hosted", status: "running", runStatus: null, costCents: 0 });
    expect(rows[0]!.id).not.toBe(rows[0]!.sessionId);
    expect(rows[0]!.idleDeadline).toBeTruthy();

    const ended = await call("browser_end", { sessionId });
    expect(ended.result).toMatchObject({ status: "closed" });
    expect(chromium.state.closed).toBe(1);
    expect(chromium.state.killed).toBe(1);
    const gone = await call("browser_status", { sessionId });
    expect(gone.status).toBe("failed");
    expect(gone.message).toContain("That browser is closed; start a new one with browser_start");
  });

  it("refuses an address inside the machine, a ref that is not on the page, and a profile not allowed", async () => {
    const inside = await call("browser_start", { url: "http://localhost:8888/" });
    expect(inside.status).toBe("failed");
    expect(inside.message).toContain("inside this machine");
    const { sessionId } = (await call("browser_start")).result as { sessionId: string };
    const stale = await call("browser_click", { sessionId, ref: "e9" });
    expect(stale.status).toBe("failed");
    expect(stale.message).toContain("No element on the page has ref e9");
    const profile = await call("browser_start", { profileId: "work" });
    expect(profile.status).toBe("failed");
    expect(profile.message).toContain("not one this connection allows");
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: ["work"], maxCostUsd: null });
    const ok = await call("browser_start", { profileId: "work" });
    expect(ok.status, ok.message).toBe("ok");
    expect(chromium.state.launches.at(-1)!.userDataDir).toContain("/browsers/profiles/work");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-profiles`)).json()).items).toEqual([{ id: "work", name: "work" }]);
  });
});

describe("the person watches and takes over", () => {
  it("gets the live view as frames from this server, sends their own clicks and keys, and the idle clock follows", async () => {
    const { sessionId } = (await call("browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    const row = (await list())[0]!;
    const viewer = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewer`)).json();
    expect(viewer.url).toBe(`/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/stream`);

    const res = await ctx.request("GET", viewer.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes("event: frame")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    expect(text).toContain('"data":"/9j/frame1"');
    expect(text).toContain('"width":1280');
    await reader.cancel();
    expect(sent("Page.startScreencast")).toHaveLength(1);

    const input = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/input`, { events: [{ type: "mouse", kind: "down", x: 10, y: 20 }, { type: "mouse", kind: "up", x: 10, y: 20 }, { type: "key", kind: "down", key: "a", code: "KeyA" }, { type: "text", text: "bc" }, { type: "wheel", x: 5, y: 5, deltaX: 0, deltaY: 120 }] });
    expect(input.status).toBe(204);
    expect(sent("Input.dispatchMouseEvent").filter((c) => c.params.type === "mousePressed").at(-1)!.params).toMatchObject({ x: 10, y: 20, button: "left" });
    expect(sent("Input.dispatchKeyEvent").at(-1)!.params).toMatchObject({ type: "keyDown", key: "a", text: "a" });
    expect(sent("Input.insertText").at(-1)!.params).toEqual({ text: "bc" });

    const resized = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewport`, { preset: "phone" });
    expect(resized.status).toBe(200);
    expect(sent("Emulation.setDeviceMetricsOverride").at(-1)!.params).toMatchObject({ width: 390, height: 844, mobile: true });

    // Ten minutes without anybody: closed, process and all. Presence or keep-open would have prevented it.
    await ctx.services.browsers.sweep(new Date(Date.now() + 11 * 60_000));
    const closed = (await list()).find((b) => b.sessionId === sessionId)!;
    expect(closed).toMatchObject({ status: "closed", error: "Closed after ten minutes idle" });
    expect(chromium.state.killed).toBe(1);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewer`)).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/input`, { events: [{ type: "text", text: "x" }] })).status).toBe(409);
  });

  it("keep open waives the clock, and removing the connection closes the browser", async () => {
    await call("browser_start");
    const row = (await list())[0]!;
    const kept = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/control`, { action: "keep_open" })).json();
    expect(kept).toMatchObject({ keepOpen: true, idleDeadline: null });
    await ctx.services.browsers.sweep(new Date(Date.now() + 5 * 3600_000));
    expect((await list())[0]!.status).toBe("running");
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/tool-connections/${connection.id}`)).status).toBe(204);
    expect(chromium.state.killed).toBe(1);
  });
});
