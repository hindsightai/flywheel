import { LOCAL_BROWSER_IDENTITY, MeasureDefine, type ToolConnection } from "@hindsightai/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BrowserLauncher } from "../../src/services/browser-launcher";
import { createLocalBrowserHost } from "../../src/services/browser-local";
import type { CdpConnect, CdpEvent } from "../../src/services/cdp";
import { aProfile, boundAgent, createBusinessFunction, createCompany, createProject, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { createLogger } from "../../src/log";

/**
 * P3.3: what proves a number was read in the browser.
 *
 * The server grants `browser`. The caller cannot claim it. An agent posts the number, and the server looks
 * for a live browser of that agent on the page the measure names. It writes `browser` only when it finds
 * one. The old model took `source: "platform"` from its caller and checked nothing.
 *
 * The suite is one Chromium: a launcher that answers an endpoint, and a CDP endpoint in memory. The fake
 * browser answers `location.origin` from the page it is on, so the server compares a real page's origin.
 */
const AX_TREE = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Channel analytics" }, childIds: ["2"] },
  { nodeId: "2", role: { value: "StaticText" }, name: { value: "22,140 views" }, childIds: [] },
];

function fakeChromium() {
  const state = { url: "about:blank", title: "", emit: (_event: CdpEvent) => {} };
  const launcher: BrowserLauncher = {
    kind: "local",
    async launch() {
      return { endpoint: { launcher: "local" as const, wsUrl: "ws://127.0.0.1:1/devtools/browser/fake", portable: false }, kill: async () => undefined };
    },
  };
  const connect: CdpConnect = async () => {
    const handlers = new Map<string, Set<(e: CdpEvent) => void>>();
    state.emit = (event) => {
      for (const handler of handlers.get(event.method) ?? []) handler(event);
    };
    return {
      async send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
        const answer = (value: unknown) => value as T;
        switch (method) {
          case "Target.createTarget": return answer({ targetId: "t1" });
          case "Target.getTargets": return answer({ targetInfos: [{ targetId: "t1", type: "page", url: state.url }] });
          case "Target.attachToTarget": return answer({ sessionId: "s1" });
          case "Accessibility.getFullAXTree": return answer({ nodes: AX_TREE });
          case "Runtime.evaluate": {
            const expression = String(params.expression);
            if (expression.includes("location.href")) return answer({ result: { value: JSON.stringify({ url: state.url, title: state.title }) } });
            if (expression === "location.origin") return answer({ result: { value: new URL(state.url).origin } });
            return answer({ result: { value: "22,140 views" } });
          }
          case "Browser.getVersion": return answer({ userAgent: "Mozilla/5.0 (Macintosh) HeadlessChrome/155.0 Safari/537.36" });
          case "Page.navigate": {
            state.url = String(params.url);
            state.title = "Channel analytics";
            setTimeout(() => state.emit({ method: "Page.loadEventFired", params: {}, sessionId }), 5);
            return answer({ frameId: "f1" });
          }
          case "Page.getLayoutMetrics": return answer({ cssLayoutViewport: { clientWidth: 1280, clientHeight: 800 } });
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
  return { state, launcher, connect };
}

const STUDIO = "https://studio.youtube.com";
const chromium = fakeChromium();
let ctx: TestContext;
let companyId: string;
let measureId: string;
let key: Record<string, string>;

beforeAll(async () => {
  const host = createLocalBrowserHost({ log: createLogger("error"), launcher: chromium.launcher, connect: chromium.connect });
  ctx = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "factsbrowser", browserLocal: host });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  chromium.state.url = "about:blank";
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Example channel", slug: "example-channel" });
  const measure = await ctx.services.facts.define(
    companyId,
    fn.id,
    MeasureDefine.parse({ key: "video-views", name: "Video views", source: "browser", from: "YouTube Studio", origin: STUDIO, readAtClock: "07:00" }),
  );
  measureId = measure.id;
  // The company's own browser, and an agent allowed to drive it.
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  const connection = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find(
    (row) => row.applicationKey === "flywheel_browser",
  )!;
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Publisher" })) as { id: string; apiKey: { token: string } };
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(ctx, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  const project = (await createProject(ctx, companyId, { key: "EX", name: "Channel" })) as { id: string };
  const task = (await createTask(ctx, companyId, { title: "Read the three numbers", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, companyId, agent.id, task.id);
  key = boundAgent(agent.apiKey.token, run.id);
});

/** The agent opens the company's browser at a page. */
const openAt = async (url: string) => {
  const res = (await (await ctx.request("POST", `/api/v1/agents/me/tools/flywheel_browser__browser_start/call`, { arguments: { url } }, key)).json()) as {
    status: string;
    message?: string;
  };
  if (res.status !== "ok") throw new Error(`browser_start: ${res.message}`);
};

/** The agent posts the reading. The body names no source, because the server decides it. */
const post = async () => {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, { measureId, value: 22_140, readAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() }, key);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("POST .../facts, and what read the number", () => {
  it("says a browser read it when the agent's browser is on the page the measure names", async () => {
    await openAt(`${STUDIO}/channel/analytics`);
    const { status, body } = await post();
    expect(status).toBe(201);
    expect(body.source).toBe("browser");
    expect(await ctx.services.browsers.readsOrigin(companyId, String((body.recordedBy as { id: string }).id), STUDIO)).toBe(true);
  });

  it("says an agent read it when the agent has no browser open", async () => {
    const { status, body } = await post();
    expect(status).toBe(201);
    expect(body.source).toBe("agent");
  });

  it("says an agent read it when the agent's browser is on another page", async () => {
    await openAt("https://example.com/");
    const { status, body } = await post();
    expect(status).toBe(201);
    // The number may well be right. Nothing proved where it came from, so the tile shows it unverified.
    expect(body.source).toBe("agent");
  });
});
