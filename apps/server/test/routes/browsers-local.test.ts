import { fileFixture } from "../support/media-fixture";
import { reportGrid } from "../support/report-grid";
import { createHash } from "node:crypto";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { createPublishFileGuard, type ApprovedUpload } from "../../src/services/publish-file";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { accessRequests, agentWakeupRequests, browserCapacityWaits, browserIdentities, browserSettings, pipelineStages, browserInstances, browserSessions, businessFunctions, companies, connectorAppSnapshots, costEvents, documentRevisions, environmentLeases, newId, runs, tasks, toolApplications, toolCatalogEntries, toolConnections, toolInvocations, workProducts } from "@hindsightai/db";
import { repairStrandedBrowser } from "../../src/services/browser-capacity";
import { findOpenBlocker } from "../../src/repos/task-blockers";
import { browserScopeOfFunction } from "../../src/repos/browser-scope";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_BROWSER_IDENTITY, type TaskBrowser, type ToolConnection } from "@hindsightai/shared";
import { ProfileInUseError, type BrowserLauncher, type BrowserLaunchOptions } from "../../src/services/browser-launcher";
import { PERSON_HOLDS_PROFILE, PROFILE_HELD, cookieJarKey, judge } from "../../src/services/browsers";
import { assertPublicHttpUrl, createLocalBrowserHost, isPublicDestination, renderAxTree, requestAllowed } from "../../src/services/browser-local";
import type { CdpConnect, CdpEvent } from "../../src/services/cdp";
import { aProfile, aWorkProduct, stagesForType, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { createLogger } from "../../src/log";
import { sectionNamed } from "../runtime/prompt/base";

/**
 * Browsers, part 2: a Chromium this instance runs itself. The suite is Chromium: a launcher that answers an
 * endpoint, and a CDP endpoint in memory that answers the handful of commands the host sends.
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
    launches: [] as BrowserLaunchOptions[],
    killed: 0,
    commands: [] as Array<{ method: string; params: Record<string, unknown>; sessionId?: string | undefined }>,
    url: "about:blank",
    title: "",
    emit: (_event: CdpEvent) => {},
    closed: 0,
    /** The cookies the fake browser holds; a sign-in sets one, an import brings them in. */
    cookies: [] as Array<Record<string, unknown>>,
    /** When set, every navigation to the site lands on a sign-in page instead. */
    loginWall: false as boolean | string,
    /** When set, a launch waits on it before answering: a browser that takes its time to start. */
    holdLaunch: null as Promise<void> | null,
    /** When set, every navigation fails the way a proxy that is down or a name that does not resolve does. */
    navigateFails: false,
    /** When set, a click opens a file dialog, as Select files in YouTube Studio does. */
    chooserOnClick: false,
    /** Part E, Task E5: when set, a launch fails as a real launcher does once it could not free the profile. */
    profileInUse: false,
    /** Part E, Task E5: each call to look for left-over Chromium processes, with the folders it named. */
    reaps: [] as Array<{ profileIds?: readonly string[] | undefined; sessionIds?: readonly string[] | undefined } | null>,
    /** Each kept profile the server deleted. */
    removedProfiles: [] as string[],
    /** When set, the page shows an account: an "Account menu" button, as a signed-in site does. */
    account: false,
    /** When set, the page shows a "Sign in" button, as a signed-out site does. */
    signInButton: false,
  };
  const pageNodes = () => {
    const extra = [
      ...(state.account ? [{ nodeId: "7", role: { value: "button" }, name: { value: "Account menu" }, backendDOMNodeId: 70, childIds: [] as string[] }] : []),
      ...(state.signInButton ? [{ nodeId: "8", role: { value: "button" }, name: { value: "Sign in" }, backendDOMNodeId: 80, childIds: [] as string[] }] : []),
    ];
    return [{ ...AX_TREE[0]!, childIds: [...AX_TREE[0]!.childIds, ...extra.map((n) => n.nodeId)] }, ...AX_TREE.slice(1), ...extra];
  };
  const keptCookies = new Map<string, typeof state.cookies>();
  const launcher: BrowserLauncher = {
    kind: "local",
    async launch(options) {
      state.launches.push(options);
      if (state.holdLaunch) await state.holdLaunch;
      if (state.profileInUse) throw new ProfileInUseError();
      // A kept profile keeps its cookies on disk between browsers, as Chrome's does.
      const kept = options.profileId ? keptCookies.get(options.profileId) : undefined;
      if (kept) state.cookies = kept.filter((cookie) => typeof cookie.expires !== "number" || cookie.expires <= 0 || cookie.expires * 1000 > Date.now());
      const kill = async () => {
        state.killed++;
        if (options.profileId) keptCookies.set(options.profileId, [...state.cookies]);
      };
      return { endpoint: { launcher: "local", wsUrl: "ws://127.0.0.1:1/devtools/browser/fake", portable: false }, kill };
    },
    async reapLeftovers(only) {
      state.reaps.push(only ?? null);
      return 0;
    },
    async removeProfile(profileId) {
      state.removedProfiles.push(profileId);
      keptCookies.delete(profileId);
    },
    // A kept profile exists once a browser ran in it, as its directory does on disk.
    async profiles() {
      return [...new Set(state.launches.flatMap((launch) => (launch.profileId ? [launch.profileId] : [])))];
    },
  };
  const connect: CdpConnect = async () => {
    const handlers = new Map<string, Set<(e: CdpEvent) => void>>();
    state.emit = (event) => {
      for (const h of handlers.get(event.method) ?? []) h(event);
    };
    return {
      async send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
        state.commands.push({ method, params, sessionId });
        const answer = (v: unknown) => v as T;
        switch (method) {
          case "Target.createTarget": return answer({ targetId: "t1" });
          case "Target.getTargets": return answer({ targetInfos: [{ targetId: "t1", type: "page", url: state.url }] });
          case "Target.attachToTarget": return answer({ sessionId: params.targetId === "t1" ? "s1" : `s-${String(params.targetId)}` });
          case "Accessibility.getFullAXTree": return answer({ nodes: state.url.includes("/reports/explorer?")
            ? reportGrid(["Hostname", "Views"], [["articles.example", "27"]]) : pageNodes() });
          case "Page.getFrameTree": {
            const url = new URL(state.url);
            return answer({ frameTree: { frame: { id: "f1", loaderId: "loader1", url: url.origin + url.pathname, urlFragment: url.hash } } });
          }
          case "Runtime.evaluate": {
            const expression = String(params.expression);
            if (expression.includes("responseStatus")) return answer({ result: { value: { text: "Supplier report", canonical: state.url, url: state.url, status: 200 } } });
            if (expression.includes("location.href")) return answer({ result: { value: JSON.stringify({ url: state.url, title: state.title }) } });
            if (expression === "location.origin") return answer({ result: { value: new URL(state.url).origin } });
            if (expression.startsWith("(() => { try { for (const [k, v] of")) return answer({ result: { value: undefined } });
            return answer({ result: { value: "Example Domain\nThis domain is for use in examples." } });
          }
          case "Network.getAllCookies": return answer({ cookies: state.cookies });
          case "Network.setCookies": { state.cookies = [...(params.cookies as Array<Record<string, unknown>>)]; return answer({}); }
          case "DOMStorage.getDOMStorageItems": return answer({ entries: String((params.storageId as { securityOrigin: string }).securityOrigin).includes("youtube") ? [["yt-remote-device-id", "dev-1"]] : [] });
          case "Browser.getVersion": return answer({ userAgent: "Mozilla/5.0 (Macintosh) HeadlessChrome/155.0 Safari/537.36" });
          case "Page.navigate": {
            if (state.navigateFails) throw new Error("net::ERR_PROXY_CONNECTION_FAILED");
            state.url = typeof state.loginWall === "string" ? state.loginWall : state.loginWall ? `${new URL(String(params.url)).origin}/login` : String(params.url);
            state.title = state.loginWall ? "Sign in" : "Example Domain";
            setTimeout(() => state.emit({ method: "Page.loadEventFired", params: {}, sessionId }), 5);
            return answer({ frameId: "f1" });
          }
          case "DOM.getBoxModel": return answer({ model: { content: params.backendNodeId === 44 ? [100, 200, 180, 200, 180, 220, 100, 220] : [10, 10, 110, 10, 110, 40, 10, 40] } });
          case "Page.captureScreenshot": return answer({ data: "/9j/fake" });
          case "Page.getLayoutMetrics": return answer({ cssLayoutViewport: { clientWidth: 1280, clientHeight: 800 } });
          case "Page.startScreencast": {
            setTimeout(() => state.emit({ method: "Page.screencastFrame", params: { data: "/9j/frame1", sessionId: 7, metadata: { deviceWidth: 1280, deviceHeight: 800 } }, sessionId }), 5);
            return answer({});
          }
          case "Browser.close": state.closed++; return answer({});
          case "DOM.describeNode": return answer({ node: { nodeName: "BUTTON", attributes: [] } });
          case "Input.dispatchMouseEvent": {
            if (params.type === "mousePressed" && state.chooserOnClick) setTimeout(() => state.emit({ method: "Page.fileChooserOpened", params: { frameId: "f1", mode: "selectSingle", backendNodeId: 77 }, sessionId }), 5);
            return answer({});
          }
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

const chromium = fakeChromium();
let ctx: TestContext;
let companyId: string;
let connection: ToolConnection;
let agent: { id: string; apiKey: { token: string } };
let task: { id: string };
let key: Record<string, string>;
let runId: string;

let host: ReturnType<typeof createLocalBrowserHost>;
let startupTime: number;
beforeAll(async () => {
  host = createLocalBrowserHost({ log: createLogger("error"), launcher: chromium.launcher, connect: chromium.connect, resolveHost: async () => ["93.184.216.34"] });
  // Legacy fixture for the original channel’s per-install sign-in requests.
  ctx = await createLegacyWorkflowContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "browserslocal", browserLocal: host });
  startupTime = Date.now();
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
  chromium.state.cookies = [];
  chromium.state.loginWall = false;
  chromium.state.holdLaunch = null;
  chromium.state.navigateFails = false;
  chromium.state.profileInUse = false;
  chromium.state.reaps.length = 0;
  chromium.state.account = false;
  chromium.state.signInButton = false;
  companyId = (await createCompany(ctx)).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  connection = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "flywheel_browser")!;
  agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Operator" })) as typeof agent;
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(ctx, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  task = (await createTask(ctx, companyId, { title: "Read the example page", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, companyId, agent.id, task.id);
  runId = run.id;
  key = boundAgent(agent.apiKey.token, run.id);
});

const call = async (name: string, args: Record<string, unknown> = {}, callerKey = key) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/flywheel_browser__${name}/call`, { arguments: args }, callerKey)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
const list = async (): Promise<TaskBrowser[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers`)).json()).items;
const sent = (method: string) => chromium.state.commands.filter((c) => c.method === method);

describe("the page as the agent reads it", () => {
  it("renders the accessibility tree as lines with refs only on what can be acted on", () => {
    const { tree, refs } = renderAxTree(AX_TREE);
    expect(tree).toBe(['- RootWebArea "Example Domain"', '  - heading "Example Domain"', '  - text "This domain is for use in examples."', '  - link "More information..." [ref=e1]', '  - textbox "Search" [ref=e2] (required)'].join("\n"));
    expect([...refs]).toEqual([["e1", 44], ["e2", 55]]);
  });

  /**
   * 2026-11-24: the sign-in browser said "You are signed in to YouTube Channel. You are done." over a blank page.
   * youtube.com then showed a Sign in button. A page with no Sign in button was read as signed in.
   */
  it("reads a page as signed in only when it shows an account", () => {
    expect(judge("about:blank", "")).toMatchObject({ status: "unknown" });
    expect(judge("https://studio.youtube.com/", '- RootWebArea ""')).toMatchObject({ status: "unknown", detail: "The page shows nothing of an account" });
    expect(judge("https://www.youtube.com/", '- RootWebArea "YouTube"\n  - button "Create" [ref=e1]\n  - link "Profile" [ref=e2]')).toMatchObject({ status: "unknown" });
    expect(judge("https://www.youtube.com/", '- RootWebArea "YouTube"\n  - link "How to log out of YouTube" [ref=e1]')).toMatchObject({ status: "unknown" });
    expect(judge("https://www.youtube.com/", '- RootWebArea "YouTube"\n  - button "Sign in" [ref=e1]')).toMatchObject({ status: "needs_sign_in", detail: "The page offers a sign-in and nothing of an account" });
    expect(judge("https://accounts.google.com/v3/signin/identifier", '- button "Account menu" [ref=e1]')).toMatchObject({ status: "needs_sign_in", detail: "Landed on a sign-in page: accounts.google.com" });
    for (const evidence of ['button "Account menu"', 'link "Google Account: Chris (chris@example.com)"', 'menuitem "Sign out"', 'link "Log out"', 'button "Your account"', 'img "Avatar image"', 'button "Account"'])
      expect(judge("https://www.youtube.com/", `- RootWebArea "YouTube"\n  - ${evidence} [ref=e1]`), evidence).toMatchObject({ status: "signed_in", detail: "The page shows an account" });
  });

  it("only sends the agent to the public web", () => {
    expect(assertPublicHttpUrl("https://example.com/a").href).toBe("https://example.com/a");
    for (const bad of ["file:///etc/passwd", "chrome://settings", "http://localhost:8888/", "http://127.0.0.1/", "http://10.1.2.3/", "http://169.254.169.254/latest/meta-data", "http://192.168.1.1/", "http://[::1]/", "http://hindsight.internal/", "not a url", "http://[::ffff:127.0.0.1]:4800/", "http://[::ffff:a9fe:a9fe]/", "http://0177.0.0.1/", "http://2130706433/", "http://[fd00::1]/", "http://100.64.0.1/", "http://0.0.0.0/"]) {
      expect(() => assertPublicHttpUrl(bad), bad).toThrow();
    }
  });

  it("refuses a name that resolves to this computer or a private network", async () => {
    const dns = (answers: Record<string, string[]>) => async (host: string) => answers[host] ?? [];
    const resolve = dns({ "web.check.test": ["93.184.216.34"], "rebind.check.test": ["127.0.0.1"], "split.check.test": ["93.184.216.34", "10.0.0.5"], "mapped.check.test": ["::ffff:169.254.169.254"] });
    expect(await isPublicDestination(new URL("https://web.check.test/"), resolve)).toBe(true);
    for (const host of ["rebind.check.test", "split.check.test", "mapped.check.test"]) expect(await isPublicDestination(new URL(`https://${host}/`), resolve), host).toBe(false);
    expect(await requestAllowed("https://rebind.check.test/x", resolve)).toBe(false);
    expect(await requestAllowed("data:text/plain,hi", resolve)).toBe(true);
  });
});

describe("the connection", () => {
  it("is healthy where a Chromium was found, and offers the page-level tools", async () => {
    expect(connection).toMatchObject({ transport: "rest_api", authKind: "none", health: "healthy", config: { url: "flywheel://browser" } });
    const catalog = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog`)).json()).items as Array<{ toolName: string; riskLevel: string }>;
    expect(catalog.map((t) => t.toolName).sort()).toEqual(["browser_click", "browser_deliver_revision", "browser_end", "browser_navigate", "browser_press", "browser_profiles", "browser_read", "browser_screenshot", "browser_scroll", "browser_sessions", "browser_start", "browser_status", "browser_type", "browser_upload"]);
    // 2026-11-20, MYORGA-529: "Ask me before you delete anything outside Flywheel" held the Reviewer's browser_end.
    expect(catalog.find((t) => t.toolName === "browser_end")!.riskLevel).toBe("read");
  });

  /** 2026-11-19: next.48 added browser_upload, and the Publisher did not have it, because the catalog was from the day before. */
  it("gets a tool a release added once the server ticks after it starts", async () => {
    await ctx.db.delete(toolCatalogEntries).where(and(eq(toolCatalogEntries.connectionId, connection.id), eq(toolCatalogEntries.toolName, "browser_upload")));
    const names = async () => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog`)).json()).items as Array<{ toolName: string }>).map((t) => t.toolName);
    expect(await names()).not.toContain("browser_upload");
    await ctx.runtime.tick();
    expect(await names()).toContain("browser_upload");
  });

  it("says plainly when there is no Chromium on the machine", async () => {
    const bare = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "browserslocalnone" });
    try {
      const co = (await createCompany(bare)).id;
      const res = await bare.request("POST", `/api/v1/companies/${co}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "not_connected" });
      const row = ((await (await bare.request("GET", `/api/v1/companies/${co}/tool-connections`)).json()).items as ToolConnection[]).find((r) => r.applicationKey === "flywheel_browser")!;
      expect(row.health).toBe("failed");
      expect(row.healthMessage).toContain("No Chromium was found on this machine");
    } finally {
      await bare.close();
    }
  }, 120_000);
});

describe("the agent drives it", () => {
  /** 2026-11-19: Select files in YouTube Studio opened a dialog nobody could answer, and the Publisher asked the person. */
  it("puts a file from the workspace into the dialog a button opens, and refuses a path with no file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "upload-"));
    const file = join(dir, "short-1.mp4");
    await writeFile(file, "video");
    const started = await call("browser_start", { url: "https://example.com/" });
    const sessionId = started.result!.sessionId as string;
    expect(sent("Page.setInterceptFileChooserDialog").at(-1)!.params).toEqual({ enabled: true });

    chromium.state.chooserOnClick = true;
    try {
      const uploaded = await call("browser_upload", { sessionId, ref: "e1", paths: [file] });
      expect(uploaded.status, uploaded.message).toBe("ok");
      expect(sent("DOM.setFileInputFiles").at(-1)!.params).toEqual({ files: [file], backendNodeId: 77 });

      const missing = await call("browser_upload", { sessionId, ref: "e1", paths: [join(dir, "gone.mp4")] });
      expect(missing.status).not.toBe("ok");
      expect(missing.message).toContain("There is no file at");
    } finally {
      chromium.state.chooserOnClick = false;
      await call("browser_end", { sessionId });
    }
  });

  /**
   * 2026-11-22, Short 6, MYORGA-818: the review page played a 10 s working clip for approval. The publish step now
   * puts into the page only the file of the version the person approved, by its asset id.
   */
  /** A work product of a type with a file field, its final and a clip as files, and one version that names `named`. */
  const aShort = async () => {
    const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: agent.id, agentIds: [agent.id] });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Video", slug: "video", deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, deliverableMedia: "video", fields: [{ name: "file", kind: "file" }, { name: "sha256", kind: "text" }] }] });
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Short 6" });
    const by = { runId, agentId: agent.id };
    const file = async (name: string) => {
      const asset = await ctx.services.attachments.upload(companyId, { filename: name, contentType: "video/mp4", bytes: fileFixture(name), by: null, as: "deliverable" });
      const artifact = await ctx.services.artifacts.create(companyId, { kind: "video", title: name, assetId: asset.id, documentId: null, body: null, taskId: null, workProductId: workProduct.id }, by);
      return { assetId: asset.id, artifactId: artifact.id };
    };
    const final = await file("short-6-v4-final.mp4");
    const clip = await file("loop-seam-sample-d14.mp4");
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Short 6", body: "Script v4" }, { kind: "user", id: ctx.operator.id });
    const name = async (artifactId: string) => ctx.db.update(documentRevisions).set({ mediaArtifactId: artifactId }).where(eq(documentRevisions.id, doc.currentRevision.id));
    const approve = async () => ctx.db.update(workProducts).set({ approvedRevisionId: doc.currentRevision.id, deliveryAuthorization: { revisionId: doc.currentRevision.id, kind: "policy", interactionId: null, ruleId: null } }).where(eq(workProducts.id, workProduct.id));
    return { workProduct, final, clip, name, approve };
  };
  const onDisk = async (filename: string, bytes: Buffer | string) => {
    const dir = await mkdtemp(join(tmpdir(), "upload-"));
    const path = join(dir, filename);
    await writeFile(path, bytes);
    return path;
  };
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const withBrowser = async (body: (sessionId: string) => Promise<void>) => {
    const started = await call("browser_start", { url: "https://example.com/" });
    const sessionId = started.result!.sessionId as string;
    chromium.state.chooserOnClick = true;
    try {
      await body(sessionId);
    } finally {
      chromium.state.chooserOnClick = false;
      await call("browser_end", { sessionId });
    }
  };

  /**
   * 2026-11-22, Short 6, MYORGA-818: the review page played a 10 s working clip for approval. The publish step now
   * puts into the page only the file of the version the person approved. The server reads the bytes, not the name.
   */
  it("uploads by asset ID only the version the boss approved for the work product", async () => {
    const short = await aShort();
    await ctx.db.update(tasks).set({ workProductId: short.workProduct.id }).where(eq(tasks.id, task.id));
    await short.name(short.final.artifactId);
    await withBrowser(async (sessionId) => {
      const unapproved = await call("browser_upload", { sessionId, ref: "e1", assetId: short.final.assetId });
      expect(unapproved.status).not.toBe("ok");
      expect(unapproved.message).toContain("The boss has not approved a version");

      await short.approve();
      const other = await call("browser_upload", { sessionId, ref: "e1", assetId: short.clip.assetId });
      expect(other.status).not.toBe("ok");
      expect(other.message).toContain("The selected delivery version is 1. Read approved.assetId with get_work_product");
      const approved = await call("browser_upload", { sessionId, ref: "e1", assetId: short.final.assetId });
      expect(approved.status, approved.message).toBe("ok");
      const put = (sent("DOM.setFileInputFiles").at(-1)!.params as { files: string[] }).files;
      expect(put).toHaveLength(1);
      expect(put[0]!.endsWith("short-6-v4-final.mp4")).toBe(true);
      expect(await readFile(put[0]!)).toEqual(fileFixture("short-6-v4-final.mp4"));
    });
  }, 15_000);

  it("checks upload paths by their bytes and allows the approved file or a thumbnail", async () => {
    const short = await aShort();
    await ctx.db.update(tasks).set({ workProductId: short.workProduct.id }).where(eq(tasks.id, task.id));
    await short.name(short.final.artifactId);
    await short.approve();
    await withBrowser(async (sessionId) => {
      // The clip's bytes under a picture's name: the server reads the bytes.
      const disguised = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("thumbnail.png", fileFixture("loop-seam-sample-d14.mp4"))] });
      expect(disguised.status).not.toBe("ok");
      expect(disguised.message).toContain("That file is not the file the boss approved.");

      const sameBytes = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("short-6.mp4", fileFixture("short-6-v4-final.mp4"))] });
      expect(sameBytes.status, sameBytes.message).toBe("ok");
      const thumbnail = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("thumbnail.png", PNG)] });
      expect(thumbnail.status, thumbnail.message).toBe("ok");
    });
  });

  it("refuses an upload when a historical pin has no delivery authorization", async () => {
    const short = await aShort();
    await short.name(short.final.artifactId);
    await short.approve();
    await ctx.db.update(workProducts).set({ deliveryAuthorization: null }).where(eq(workProducts.id, short.workProduct.id));
    await ctx.db.update(tasks).set({ workProductId: short.workProduct.id }).where(eq(tasks.id, task.id));
    const guard = createPublishFileGuard({ db: ctx.db, attachments: ctx.services.attachments, instanceDir: undefined });
    await expect(guard(companyId, { taskId: task.id, agentId: agent.id, runId: null }, { paths: [], assetId: short.final.assetId })).rejects.toThrow("not the file the boss approved");
  });

  it("stages only the approved asset stream on the browser owner", async () => {
    const short = await aShort();
    await ctx.db.update(tasks).set({ workProductId: short.workProduct.id }).where(eq(tasks.id, task.id));
    await short.name(short.final.artifactId);
    await short.approve();
    const guard = createPublishFileGuard({ db: ctx.db, instanceDir: undefined, attachments: ctx.services.attachments });
    const stage = vi.fn(async (file: ApprovedUpload) => {
      const bytes = Buffer.from(await new Response(file.stream).arrayBuffer());
      expect(bytes).toEqual(fileFixture("short-6-v4-final.mp4"));
      expect(bytes.length).toBe(file.byteSize);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
      return "/relay/uploads/" + file.filename;
    });
    const caller = { taskId: task.id, agentId: agent.id, runId: null };
    await expect(guard(companyId, caller, { paths: [], assetId: short.clip.assetId }, stage)).rejects.toThrow("not the file the boss approved");
    expect(stage).not.toHaveBeenCalled();
    expect(await guard(companyId, caller, { paths: [], assetId: short.final.assetId }, stage)).toEqual(["/relay/uploads/short-6-v4-final.mp4"]);
  });

  it("refuses from a task outside the work product a working file that no version names, such as an unflagged draft", async () => {
    const short = await aShort();
    await short.name(short.final.artifactId);
    await short.approve();
    await withBrowser(async (sessionId) => {
      const draft = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("upload.mp4", fileFixture("loop-seam-sample-d14.mp4"))] });
      expect(draft.status).not.toBe("ok");
      expect(draft.message).toContain("not the file the boss approved");
      const approved = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("upload.mp4", fileFixture("short-6-v4-final.mp4"))] });
      expect(approved.status, approved.message).toBe("ok");
    });
  });

  it("checks an upload from a task outside the work product when its bytes are a work product's video", async () => {
    const short = await aShort();
    await short.name(short.clip.artifactId);
    await withBrowser(async (sessionId) => {
      const path = await onDisk("anything.bin", fileFixture("loop-seam-sample-d14.mp4"));
      const refused = await call("browser_upload", { sessionId, ref: "e1", paths: [path] });
      expect(refused.status).not.toBe("ok");
      expect(refused.message).toContain("The boss has not approved a version");
      const unrelated = await call("browser_upload", { sessionId, ref: "e1", paths: [await onDisk("notes.txt", "notes")] });
      expect(unrelated.status, unrelated.message).toBe("ok");
      await short.approve();
      const allowed = await call("browser_upload", { sessionId, ref: "e1", paths: [path] });
      expect(allowed.status, allowed.message).toBe("ok");
    });
  });

  it("opens a browser at a URL, reads the tree, clicks a ref, types into a field, and the boss sees it on the task", async () => {
    const started = await call("browser_start", { url: "https://example.com/" });
    expect(started.status, started.message).toBe("ok");
    expect(started.result).toMatchObject({ status: "running", url: "https://example.com/", title: "Example Domain" });
    expect(started.result!.page).toContain('link "More information..." [ref=e1]');
    const sessionId = started.result!.sessionId as string;
    // Every browser of the connection runs in its one kept profile, as a person's own browser does.
    expect(chromium.state.launches[0]).toMatchObject({ sessionId, width: 1280, height: 800, profileId: expect.stringMatching(/^connection-/) });
    expect(sent("Page.navigate")[0]!.params.url).toBe("https://example.com/");

    const clicked = await call("browser_click", { sessionId, ref: "e1" });
    expect(clicked.status, clicked.message).toBe("ok");
    const presses = sent("Input.dispatchMouseEvent").filter((c) => c.params.type === "mousePressed");
    expect(presses.at(-1)!.params).toMatchObject({ x: 140, y: 210, button: "left" });

    const typed = await call("browser_type", { sessionId, text: "renewal", ref: "e2", submit: true });
    expect(typed.status, typed.message).toBe("ok");
    expect(sent("Input.insertText").at(-1)!.params).toEqual({ text: "renewal" });
    expect(sent("Input.dispatchKeyEvent").some((c) => c.params.key === "Enter" && c.params.type === "keyDown")).toBe(true);

    // 2026-11-19: Studio filled the title from the file name, and the Publisher could not empty the field.
    const before = chromium.state.commands.length;
    const replaced = await call("browser_type", { sessionId, text: "The approved title", ref: "e2", clear: true });
    expect(replaced.status, replaced.message).toBe("ok");
    const after = chromium.state.commands.slice(before).filter((c) => (c.method === "Input.dispatchKeyEvent" && c.params.type === "keyDown") || c.method === "Input.insertText");
    expect(after.map((c) => c.params.key ?? c.params.text)).toEqual(["a", "Backspace", "The approved title"]);
    expect(after[0]!.params).toMatchObject({ modifiers: 2, commands: ["selectAll"] });
    expect(after[0]!.params.text).toBeUndefined();

    const combo = await call("browser_press", { sessionId, key: "Shift+Home" });
    expect(combo.status, combo.message).toBe("ok");
    expect(sent("Input.dispatchKeyEvent").at(-1)!.params).toMatchObject({ type: "keyUp", key: "Home", modifiers: 8 });
    const wrong = await call("browser_press", { sessionId, key: "Hyper+a" });
    expect(wrong).toMatchObject({ status: "failed", message: expect.stringContaining("Hyper is not a modifier") });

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

  /**
   * The row is written before the launch, so a sweep can find it `starting` with no handle; past the grace it
   * reads that as a process that died mid-open and closes it. A launch that was merely slow then lands on a row
   * that is closed and a lease that is released, and neither write is allowed to undo the sweep's: the browser
   * it made is ended, the agent is told, and nothing is left running against a row nobody will ever close.
   */
  it("a launch that lands after the sweep gave up on it ends what it started rather than reopening the row", async () => {
    let release!: () => void;
    chromium.state.holdLaunch = new Promise<void>((resolve) => (release = resolve));
    const starting = call("browser_start", { url: "https://example.com/" });
    const rows = () => ctx.db.select().from(browserSessions).where(eq(browserSessions.companyId, companyId));
    // The launch is reached only after the row and its lease are written, so a held launch is a row to read.
    while (chromium.state.launches.length === 0) await new Promise((r) => setTimeout(r, 5));
    const [row] = await rows();
    expect(row).toMatchObject({ status: "starting", portable: false, endpointRef: null, launcher: null });
    expect(row!.environmentLeaseId).not.toBeNull();
    // Well inside the grace the sweep leaves it alone.
    await ctx.services.browsers.sweep(new Date(Date.now() + 60_000));
    expect((await rows())[0]!.status).toBe("starting");
    await ctx.services.browsers.sweep(new Date(Date.now() + 11 * 60_000));
    expect((await rows())[0]).toMatchObject({ status: "closed", error: "The browser is no longer running" });
    const [lease] = await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.id, row!.environmentLeaseId!));
    expect(lease!.status).toBe("released");

    release();
    const answer = await starting;
    expect(answer.status).toBe("failed");
    expect(answer.message).toContain("closed while it was starting");
    expect(chromium.state.killed).toBe(1);
    expect((await rows())[0]).toMatchObject({ status: "closed", error: "The browser is no longer running" });
    expect((await ctx.db.select().from(environmentLeases).where(eq(environmentLeases.id, row!.environmentLeaseId!)))[0]!.status).toBe("released");
    expect(await ctx.services.secrets.readValue(companyId, `BROWSER_SESSION_${row!.id.replace(/-/g, "").toUpperCase()}_ENDPOINT`)).toBeNull();
  });

  it("refuses an address inside the machine, a ref that is not on the page, and a profile not allowed", async () => {
    const inside = await call("browser_start", { url: "http://localhost:8888/" });
    expect(inside.status).toBe("failed");
    expect(inside.message).toContain("inside this machine");
    const { sessionId } = (await call("browser_start")).result as { sessionId: string };
    const stale = await call("browser_click", { sessionId, ref: "e9" });
    expect(stale.status).toBe("failed");
    expect(stale.message).toContain("No element on the page has ref e9");
    const profile = await call("browser_start", { identityId: "00000000-0000-4000-8000-000000000001" });
    expect(profile.status).toBe("failed");
    expect(profile.message).toContain("not one this connection allows");
  });

  it("checks every request the page makes, so a redirect or a script cannot reach this computer", async () => {
    const opened = await call("browser_start", { url: "https://example.com/" });
    expect(opened.status, opened.message).toBe("ok");
    expect(sent("Fetch.enable").at(-1)!.params).toMatchObject({ handleAuthRequests: false, patterns: [{ urlPattern: "*" }] });
    const answered = async (url: string) => {
      const requestId = `r-${chromium.state.commands.length}`;
      chromium.state.emit({ method: "Fetch.requestPaused", params: { requestId, request: { url } }, sessionId: "s1" });
      await vi.waitFor(() => expect(chromium.state.commands.some((c) => c.params.requestId === requestId)).toBe(true));
      return chromium.state.commands.find((c) => c.params.requestId === requestId)!.method;
    };
    expect(await answered("https://example.com/app.js")).toBe("Fetch.continueRequest");
    for (const url of ["http://127.0.0.1:4800/api/v1/companies", "http://[::ffff:127.0.0.1]:4800/api/v1/companies", "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/", "file:///etc/passwd"])
      expect(await answered(url), url).toBe("Fetch.failRequest");
    await call("browser_end", { sessionId: (opened.result as { sessionId: string }).sessionId });
  });
});

/**
 * 2026-12-02: one organization ran two YouTube channels from one entry. The second channel's browser opened signed in to
 * the first channel's Google account, and the second install's sign-in reused the first one's saved login. A later
 * install of an entry now has its own saved logins, its own profile and its own cookie jar.
 */
describe("two installs of one catalog entry", () => {
  const google = { name: "SID", value: "first-channel", domain: ".google.com", path: "/", expires: 4102444800 };
  const asks = async () => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.companyId, companyId))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const callAs = (bound: Record<string, string>) => async (name: string, args: Record<string, unknown> = {}) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/flywheel_browser__${name}/call`, { arguments: args }, bound)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
  const runOn = async (businessFunctionId: string, title: string) => {
    const made = (await createTask(ctx, companyId, { title, businessFunctionId, assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, companyId, agent.id, made.id);
    return callAs(boundAgent(agent.apiKey.token, run.id));
  };
  const profilesOf = async (call: ReturnType<typeof callAs>) => ((await call("browser_profiles")).result as { profiles: Array<{ id: string }> }).profiles.map((p) => p.id);

  it("keeps both teams’ profiles, cookies, and sign-in requests separate", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const first = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "First channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const second = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Second channel", team: {kind: "new", name: "Second video team"}, variables: {}, harness: { kind: "fake", model: null } }, actor);

    // The second install's ask is not dropped while the first one's waits. Its key is its function's slug, the boss
    // reads its function's name, and it signs in apart.
    const [firstAsk, secondAsk] = await asks();
    expect(firstAsk).toMatchObject({ account: `Google [${first.teamId}]`, shownAs: "Google", status: "pending", teamId: first.teamId });
    expect(secondAsk).toMatchObject({ account: `Google [${second.teamId}]`, shownAs: "Google (Second channel)", status: "pending", teamId: second.teamId });
    // A new server can also recognize the keys that pre-upgrade teams have on pending requests.
    await ctx.db.update(accessRequests).set({ account: "Google" }).where(eq(accessRequests.id, firstAsk!.id));
    expect(await ctx.services.accessRequests.raiseWithin(ctx.db, companyId,
      { account: "Google", origins: [], purpose: "Sign in to Studio" }, actor, { taskId: firstAsk!.taskId! })).toBeNull();
    const shown = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items as Array<{ id: string; account: string }>;
    expect(shown.find((ask) => ask.id === secondAsk!.id)!.account).toBe("Google (Second channel)");
    const connectTool = async (taskId: string) => (await ctx.services.connectTasks.view(companyId, taskId)).tools.tools.find((tool) => tool.identity === "youtube")!;

    // The boss signs the first channel in. Its login is shared, as every login was, and it closes only the first ask.
    const firstWhere = await (await ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${firstAsk!.id}/sign-in`, {})).json();
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${firstWhere.taskId}/browsers/${firstWhere.browserId}/viewer`, undefined, key)).status).toBe(403);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${firstWhere.identityId}/check`, {})).status).toBe(404);
    const shared = `team-${first.teamId}`;
    expect(chromium.state.launches.at(-1)!.profileId).toBe(shared);
    chromium.state.cookies = [google];
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${firstWhere.taskId}/browsers/${firstWhere.browserId}/signed-in`)).status).toBe(204);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${firstWhere.taskId}/browsers/${firstWhere.browserId}/control`, { action: "end" });
    const [firstLogin] = await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.companyId, companyId));
    expect(firstLogin).toMatchObject({ id: firstWhere.identityId, teamId: first.teamId });
    expect((await asks()).map((ask) => ask.status)).toEqual(["connected", "pending"]);

    // The first channel's login connects YouTube for the first channel only. The second channel's connect task stays open.
    expect((await connectTool(firstAsk!.taskId!)).connected).toBe(true);
    expect((await connectTool(secondAsk!.taskId!)).connected).toBe(false);
    const statusOf = async (taskId: string) => (await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId)))[0]!.status;
    expect(await statusOf(firstAsk!.taskId!)).toBe("done");
    expect(await statusOf(secondAsk!.taskId!)).not.toBe("done");

    // Composio connects YouTube for the organization. The second channel does not see it, and its task stays open.
    const applicationId = newId();
    const composio = newId();
    await ctx.db.insert(toolApplications).values({ id: applicationId, companyId, key: "composio", name: "Composio", description: "", type: "mcp_http", status: "active" });
    await ctx.db.insert(toolConnections).values({ id: composio, companyId, applicationId, name: "Composio", transport: "mcp_http", status: "active", enabled: true });
    await ctx.db.insert(connectorAppSnapshots).values({ id: newId(), companyId, connectionId: composio, userId: ctx.operator.id, credentialKey: "fingerprint", toolkit: "youtube", status: "connected", accounts: [], checkedAt: new Date() });
    await ctx.services.connectTasks.connected(companyId, "youtube", actor, "organization");
    expect(await statusOf(secondAsk!.taskId!)).not.toBe("done");
    const secondTool = await connectTool(secondAsk!.taskId!);
    expect(secondTool.connected).toBe(false);
    expect(secondTool.ways.map((way) => way.kind)).toEqual(["browser"]);
    const seen = async (agentId: string) => (await ctx.services.connectionReach.listForAgent(companyId, agentId, null)).connections.flatMap((one) => one.tools.map((tool) => `${one.through}:${tool.identity}`));
    expect(await seen(first.agentIds[0]!)).toEqual(expect.arrayContaining(["composio:youtube", "browser:youtube"]));
    expect(await seen(second.agentIds[0]!)).not.toEqual(expect.arrayContaining(["composio:youtube"]));
    expect(await seen(second.agentIds[0]!)).not.toEqual(expect.arrayContaining(["browser:youtube"]));

    // A run of the first channel lists its login and opens it in the shared profile, with the shared jar.
    const firstCall = await runOn(first.businessFunctionId, "Read the first channel's numbers");
    expect(await profilesOf(firstCall)).toEqual([firstLogin!.id]);
    chromium.state.cookies = [];
    const opened = await firstCall("browser_start", { identityId: firstLogin!.id, url: "https://studio.youtube.com/" });
    expect(opened.status, opened.message).toBe("ok");
    expect(chromium.state.launches.at(-1)!.profileId).toBe(shared);
    expect(chromium.state.cookies.map((c) => c.value)).toContain("first-channel");
    await firstCall("browser_end", { sessionId: (opened.result as { sessionId: string }).sessionId });

    // A run of the second channel lists no login, may not open the first channel's, and opens its own profile empty.
    const secondCall = await runOn(second.businessFunctionId, "Read the second channel's numbers");
    expect(await profilesOf(secondCall)).toEqual([]);
    const refused = await secondCall("browser_start", { identityId: firstLogin!.id });
    expect(refused.status).toBe("failed");
    expect(refused.message).toContain("belongs to another team");
    chromium.state.cookies = [];
    const mismatch = await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { identityId: firstLogin!.id, taskId: secondAsk!.taskId });
    expect(mismatch.status).toBe(403);
    const visible = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities?taskId=${secondAsk!.taskId}`)).json();
    expect(visible.items).toEqual([]);
    const own = await secondCall("browser_start", { url: "https://studio.youtube.com/" });
    expect(own.status, own.message).toBe("ok");
    expect(chromium.state.launches.at(-1)!.profileId).toBe(`team-${second.teamId}`);
    expect(chromium.state.cookies).toEqual([]);
    const [secondSession] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, (own.result as { sessionId: string }).sessionId));
    expect(secondSession!.teamId).toBe(second.teamId);
    await secondCall("browser_end", { sessionId: (own.result as { sessionId: string }).sessionId });

    // The boss signs the second channel in. The sign-in makes a login of its own, in its own profile, bound to it.
    const secondWhere = await (await ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${secondAsk!.id}/sign-in`, {})).json();
    expect(secondWhere.identityId).not.toBe(firstLogin!.id);
    expect(chromium.state.launches.at(-1)!.profileId).toBe(`team-${second.teamId}`);
    chromium.state.cookies = [{ ...google, value: "second-channel" }];
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${secondWhere.taskId}/browsers/${secondWhere.browserId}/signed-in`)).status).toBe(204);
    const [secondLogin] = await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.id, secondWhere.identityId));
    expect(secondLogin).toMatchObject({ name: "Google (Second channel)", teamId: second.teamId, status: "signed_in" });
    expect((await asks()).map((ask) => ask.status)).toEqual(["connected", "connected"]);
    // Its own sign-in closes its connect task, and its agents see YouTube through its own login.
    expect(await statusOf(secondAsk!.taskId!)).toBe("done");
    expect(await seen(second.agentIds[0]!)).toEqual(expect.arrayContaining(["browser:youtube"]));
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${secondWhere.taskId}/browsers/${secondWhere.browserId}/control`, { action: "end" });

    const inventory = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities?inventory=1`)).json();
    expect(inventory.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstLogin!.id, sourceTaskId: expect.any(String) }),
      expect.objectContaining({ id: secondLogin!.id, sourceTaskId: expect.any(String) }),
    ]));
    // Each run now lists only its own login, and the shared jar never took the second channel's cookie.
    expect(await profilesOf(secondCall)).toEqual([secondLogin!.id]);
    expect(await profilesOf(firstCall)).toEqual([firstLogin!.id]);
    const sharedJar = JSON.parse((await ctx.services.secrets.readValue(companyId, `BROWSER_CONNECTION_${connection.id.replace(/-/g, "").toUpperCase()}_COOKIES`)) ?? "[]") as Array<{ value: string }>;
    expect(sharedJar.map((c) => c.value)).not.toContain("second-channel");

    // Removing one function keeps its team's sign-in.
    const secondJar = cookieJarKey(second.teamId, second.teamId);
    expect(JSON.parse((await ctx.services.secrets.readValue(companyId, secondJar)) ?? "[]")).toEqual([expect.objectContaining({ value: "second-channel" })]);
    await ctx.services.functionRemoval.removeFunction(companyId, second.businessFunctionId, actor);
    expect((await ctx.db.select({ id: browserIdentities.id }).from(browserIdentities).where(eq(browserIdentities.companyId, companyId))).map((row) => row.id)).toEqual(expect.arrayContaining([firstLogin!.id, secondLogin!.id]));
    expect(await ctx.services.secrets.readValue(companyId, secondJar)).toBeTruthy();
    expect(chromium.state.removedProfiles).not.toContain(`team-${second.teamId}`);
  }, 30_000);

  it("stores whether a function signs in apart, so deleting the first install leaves the later one apart", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const team = await createTeam(ctx, companyId, { name: "By hand", slug: "by-hand" });
    const byHand = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "By hand", slug: "by-hand", deliverableTypes: [{ key: "video", label: "Video", isDeliverable: true, fields: [] }] });
    const first = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "First channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const second = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Second channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const scopeOf = (id: string) => browserScopeOfFunction(ctx.db, companyId, id);
    expect(await scopeOf(byHand.id)).toBe(team.id);
    expect(first.teamId).toBe(second.teamId);
    expect(await scopeOf(first.businessFunctionId)).toBe(first.teamId);
    expect(await scopeOf(second.businessFunctionId)).toBe(second.teamId);
    await ctx.services.functionRemoval.removeFunction(companyId, first.businessFunctionId, actor);
    expect(await scopeOf(second.businessFunctionId)).toBe(second.teamId);
    const [row] = await ctx.db.select({ signsInApart: businessFunctions.signsInApart }).from(businessFunctions).where(eq(businessFunctions.id, second.businessFunctionId));
    expect(row!.signsInApart).toBe(true);
  });
});

/** D5: the company's cap on open self-hosted browsers, one sentence for the agent and the person alike. */
describe("the company's cap on open browsers", () => {
  const settings = (maxOpen: number) => ({ disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen } });
  const setCap = async (maxOpen: number) => {
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}`, { settings: settings(maxOpen) });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  it("creates a usable target when the same task already has one through another connection", async () => {
    const first = await call("browser_start");
    const id = first.result!.sessionId as string;
    const [original] = await ctx.db.select().from(toolConnections).where(eq(toolConnections.id, connection.id));
    const alternate = newId();
    await ctx.db.insert(toolConnections).values({ ...original!, id: alternate, name: "Other team browser connection" });
    // Both connections can map to a single adopted team profile.
    await ctx.db.update(browserSessions).set({ connectionId: alternate }).where(eq(browserSessions.id, id));
    const second = await call("browser_start");
    expect(second.status, second.message).toBe("ok");
    expect(second.result!.sessionId).not.toBe(id);
    expect((await call("browser_status", { sessionId: second.result!.sessionId })).status).toBe("ok");
    expect(chromium.state.launches).toHaveLength(1);
  });

  it("resumes concurrent starts from one task with one process slot and one target", async () => {
    await setCap(1);
    const [one, two] = await Promise.all([call("browser_start"), call("browser_start")]);
    expect(one.status, one.message).toBe("ok");
    expect(two.status, two.message).toBe("ok");
    expect(one.result!.sessionId).toBe(two.result!.sessionId);
    expect(chromium.state.launches).toHaveLength(1);
    expect(sent("Target.createTarget")).toHaveLength(1);
    expect(await list()).toHaveLength(1);
  });

  it("a cap of zero means no self-hosted browsers at all: not the agent's, not the boss's sign-in, not a check browser, and not the hourly check either", async () => {
    // Made while the cap allows it; the creation's device probe is the one launch.
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Channel", origins: ["https://www.youtube.com"] })).json();
    expect(chromium.state.launches).toHaveLength(1);
    await setCap(0);
    const sentence = "Acme does not allow self-hosted browsers; raise the limit in Settings.";
    const refused = await call("browser_start");
    expect(refused.status).toBe("failed");
    expect(refused.message).toContain(sentence);
    const signIn = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${created.id}/sign-in`);
    expect(signIn.status).toBe(409);
    expect((await signIn.json()).error.message).toBe(sentence);
    // A check browser has no row and is not counted against a cap, but a cap of zero is no browsers at all: the
    // same sentence, by hand and on the hour, and nothing is launched.
    const checked = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${created.id}/check`);
    expect(checked.status).toBe(409);
    expect((await checked.json()).error.message).toBe(sentence);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: [created.id], maxCostUsd: null });
    await ctx.db.update(browserIdentities).set({ lastCheckedAt: new Date(Date.now() - 48 * 3600_000) }).where(eq(browserIdentities.id, created.id));
    expect(await ctx.services.browsers.checkDueIdentities()).toBe(0);
    expect(chromium.state.launches).toHaveLength(1);
    expect(await list()).toHaveLength(0);
    // A device probe is a browser too: a new login cannot be made until the cap allows one.
    const refusedCreate = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Another", origins: ["https://example.org"] });
    expect(refusedCreate.status).toBe(409);
  });
});

describe("saved logins", () => {
  const identities = () => ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`).then((r) => r.json()).then((b) => b.items as Array<Record<string, unknown>>);
  const vaultKey = (id: string, kind: "STATE" | "PROXY") => `BROWSER_IDENTITY_${id.replace(/-/g, "").toUpperCase()}_${kind}`;

  it("the boss signs in through the live view and saves it; the agent then opens a browser signed in as that login, and the login is written back when the browser closes", async () => {
    // The agent is on the site; the person takes over, signs in (a cookie appears), and presses Save login.
    const { sessionId } = (await call("browser_start", { url: "https://www.youtube.com/" })).result as { sessionId: string };
    chromium.state.cookies = [{ name: "SID", value: "session-secret-1", domain: ".youtube.com", path: "/", httpOnly: true, secure: true, expires: 4102444800 }, { name: "other", value: "x", domain: "example.org", path: "/" }];
    const row = (await list())[0]!;
    const saved = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/save-login`, { name: "Channel" });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const identity = await saved.json();
    expect(identity).toMatchObject({ name: "Channel", origins: ["https://www.youtube.com"], checkUrl: "https://www.youtube.com/", status: "signed_in", hasState: true, hasProxy: false });
    expect(identity.device.userAgent).toBe("Mozilla/5.0 (Macintosh) Chrome/155.0 Safari/537.36"); // the real browser's, unmasked of "Headless"
    // The state is in the vault, scoped to the login's sites, and nowhere a listing reaches.
    const state = JSON.parse((await ctx.services.secrets.readValue(companyId, vaultKey(identity.id, "STATE")))!);
    expect(state.cookies.map((c: { name: string }) => c.name)).toEqual(["SID"]);
    expect(state.origins).toEqual([{ origin: "https://www.youtube.com", localStorage: [{ name: "yt-remote-device-id", value: "dev-1" }] }]);
    expect(JSON.stringify(await identities())).not.toContain("session-secret-1");
    expect(JSON.stringify(await list())).not.toContain("session-secret-1");
    // Saved from the live view, it is allowed to the agent at once.
    expect((await call("browser_profiles")).result).toEqual({ profiles: [{ id: identity.id, name: "Channel", origins: ["https://www.youtube.com"], status: "signed_in" }] });
    await call("browser_end", { sessionId });

    // A new browser opened with it carries the device and the cookies in before the first page.
    chromium.state.cookies = [];
    chromium.state.commands.length = 0;
    const again = await call("browser_start", { identityId: identity.id, url: "https://www.youtube.com/" });
    expect(again.status, again.message).toBe("ok");
    const order = chromium.state.commands.map((c) => c.method);
    expect(order.indexOf("Emulation.setUserAgentOverride")).toBeGreaterThan(-1);
    expect(order.indexOf("Network.setCookies")).toBeLessThan(order.indexOf("Page.navigate"));
    expect(sent("Emulation.setUserAgentOverride")[0]!.params).toMatchObject({ userAgent: "Mozilla/5.0 (Macintosh) Chrome/155.0 Safari/537.36", acceptLanguage: "en-US" });
    // The login's own cookie, and the organization's cookie jar after it: the earlier browser's other site too.
    expect(chromium.state.cookies.map((c) => c.name)).toEqual(["SID", "other"]);
    // The site rotated the session cookie while the agent worked; closing the browser keeps the new one.
    chromium.state.cookies = [{ name: "SID", value: "session-secret-2", domain: ".youtube.com", path: "/" }];
    await call("browser_end", { sessionId: (again.result as { sessionId: string }).sessionId });
    const rotated = JSON.parse((await ctx.services.secrets.readValue(companyId, vaultKey(identity.id, "STATE")))!);
    expect(rotated.cookies[0].value).toBe("session-secret-2");
    expect((await identities())[0]!.lastSavedAt).toBeTruthy();
  });

  it("opens a login that says it needs a sign-in, and a page signed in on its site makes it hold again", async () => {
    const created = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "YouTube Channel", origins: ["https://studio.youtube.com"] });
    const identity = await created.json();
    expect(identity.status).toBe("needs_sign_in");
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: [identity.id], maxCostUsd: null });
    chromium.state.account = true;
    const opened = await call("browser_start", { identityId: identity.id });
    expect(opened.status, JSON.stringify(opened)).toBe("ok");
    expect(opened.result).toMatchObject({ url: "https://studio.youtube.com/" });
    expect((opened.result as { login?: string }).login).toBeUndefined();
    const rows = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`)).json()).items;
    expect(rows.find((r: { id: string }) => r.id === identity.id)).toMatchObject({ status: "signed_in" });
    const attention = await (await ctx.request("GET", `/api/v1/companies/${companyId}/attention`)).json();
    expect(attention.items.some((i: { kind: string; id: string }) => i.kind === "sign_in_needed" && i.id === identity.id)).toBe(false);
  });

  it("is named on the connection page, signed in through the company's sign-in task, checked, flagged for attention when it lapses, and forgotten with its secrets", async () => {
    const created = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "LinkedIn page", origins: ["https://www.linkedin.com"], proxyUrl: "http://proxy-user:proxy-pass@egress.example.net:8080" });
    expect(created.status, await created.clone().text()).toBe(201);
    const identity = await created.json();
    expect(identity).toMatchObject({ status: "needs_sign_in", hasProxy: true, hasState: false, checkUrl: "https://www.linkedin.com/" });
    expect(await ctx.services.secrets.readValue(companyId, vaultKey(identity.id, "PROXY"))).toBe("http://proxy-user:proxy-pass@egress.example.net:8080");
    // Not signed in yet: the attention feed says so. The agent's browser still opens, and it says the page asks for a sign-in.
    const attention = await (await ctx.request("GET", `/api/v1/companies/${companyId}/attention`)).json();
    expect(attention.items).toContainEqual(expect.objectContaining({ kind: "sign_in_needed", id: identity.id, title: "LinkedIn page", href: `connectors/${connection.id}` }));
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: [identity.id], maxCostUsd: null });
    chromium.state.loginWall = true;
    const opened = await call("browser_start", { identityId: identity.id });
    expect(opened.status, JSON.stringify(opened)).toBe("ok");
    expect((opened.result as { login?: string }).login).toContain("is not signed in on this page");
    await call("browser_end", { sessionId: (opened.result as { sessionId: string }).sessionId });
    chromium.state.loginWall = false;
    chromium.state.url = "about:blank";

    // Sign in: a browser on the sign-in task, already at the site, through the proxy, with no credential on the command line.
    const enabledBefore = sent("Fetch.enable").length;
    const where = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/sign-in`);
    expect(where.status, await where.clone().text()).toBe(200);
    const go = await where.json();
    expect(go.taskIdentifier).toMatch(/^[A-Z]+-\d+$/);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://egress.example.net:8080");
    expect(sent("Fetch.enable").length).toBe(enabledBefore + 1);
    const browsers = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${go.taskId}/browsers`)).json()).items;
    expect(browsers[0]).toMatchObject({ id: go.browserId, agentId: null, identityId: identity.id, status: "running" });
    chromium.state.cookies = [{ name: "li_at", value: "li-secret", domain: ".linkedin.com", path: "/" }];
    const saved = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${go.taskId}/browsers/${go.browserId}/save-login`, { identityId: identity.id });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ id: identity.id, status: "signed_in", hasState: true });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/attention`)).json()).items.some((i: { kind: string }) => i.kind === "sign_in_needed")).toBe(false);
    // A second sign-in reuses the one task.
    await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/sign-in`);
    const taskRows = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()).items.filter((t: { title: string }) => t.title === "Browser sign-ins");
    expect(taskRows).toHaveLength(1);

    // A check loads the site with the login: fine today, lapsed tomorrow.
    const killedBeforeChecks = chromium.state.killed;
    chromium.state.account = true;
    const ok = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/check`)).json();
    expect(ok).toMatchObject({ status: "signed_in" });
    chromium.state.account = false;
    const uncertain = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/check`)).json();
    expect(uncertain).toMatchObject({ status: "unknown", hasState: true });
    chromium.state.loginWall = true;
    chromium.state.url = "about:blank";
    const lapsed = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/check`)).json();
    expect(lapsed).toMatchObject({ status: "needs_sign_in" });
    expect(lapsed.statusDetail).toContain("sign-in page");
    expect(lapsed.statusDetail).not.toContain("li-secret");
    // Each check is a tab in the browser that runs the login's profile, and closes its tab. Nothing kills the browser,
    // and nothing copies the login into another profile.
    const closedTabs = () => chromium.state.commands.filter((c) => c.method === "Target.closeTarget").length;
    expect(closedTabs()).toBeGreaterThanOrEqual(2);
    expect(chromium.state.killed).toBe(killedBeforeChecks);

    // A check whose page will not load says nothing about the login: a 409 the person reads, and the status,
    // its detail and the stamp as they were. The hourly check gets the same answer as a warning, and tries again.
    chromium.state.loginWall = false;
    chromium.state.url = "about:blank";
    const before = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`)).json()).items.find((i: { id: string }) => i.id === identity.id);
    await ctx.db.update(browserIdentities).set({ status: "signed_in", statusDetail: "The page shows an account", lastCheckedAt: new Date(Date.now() - 2 * 3600_000) }).where(eq(browserIdentities.id, identity.id));
    chromium.state.navigateFails = true;
    const closedBefore = closedTabs();
    const unloadable = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}/check`);
    expect(unloadable.status).toBe(409);
    expect((await unloadable.json()).error.message).toContain("The check could not load the page: net::ERR_PROXY_CONNECTION_FAILED");
    const [kept] = await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.id, identity.id));
    expect(kept).toMatchObject({ status: "signed_in", statusDetail: "The page shows an account" });
    expect(Date.now() - kept!.lastCheckedAt!.getTime()).toBeGreaterThan(3600_000);
    expect(closedTabs()).toBe(closedBefore + 1);
    expect(before.status).toBe("needs_sign_in");
    chromium.state.navigateFails = false;

    const gone = await ctx.request("DELETE", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${identity.id}`);
    expect(gone.status).toBe(204);
    expect(await ctx.services.secrets.readValue(companyId, vaultKey(identity.id, "STATE"))).toBeNull();
    expect(await ctx.services.secrets.readValue(companyId, vaultKey(identity.id, "PROXY"))).toBeNull();
    expect(await identities()).toEqual([]);
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`)).json()).toEqual({ allowedProfileIds: [], maxCostUsd: null, view: "page" });
  });
});

/** The Browser page: every browser of the company in one list, and one a person opens for themselves. */
describe("the company's browsers", () => {
  it("lists every browser with its task, who opened it and which saved login it uses", async () => {
    const started = await call("browser_start", { url: "https://example.com/" });
    expect(started.status, started.message).toBe("ok");
    const items = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/browsers`)).json()).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ taskId: task.id, taskIdentifier: expect.stringMatching(/^[A-Z]+-\d+$/), taskTitle: "Read the example page", agentName: "Operator", identityName: null, status: "running" });
  });

  it("starts every browser with every cookie an earlier one held, on every site, and keeps a sign-out", async () => {
    const jar = async () => JSON.parse((await ctx.services.secrets.readValue(companyId, `BROWSER_CONNECTION_${connection.id.replace(/-/g, "").toUpperCase()}_COOKIES`)) ?? "[]") as Array<{ name: string; value: string }>;
    const google = { name: "SID", value: "google-secret", domain: ".google.com", path: "/", expires: 4102444800 };
    const studio = { name: "LOGIN_INFO", value: "studio-secret", domain: ".youtube.com", path: "/", expires: 4102444800 };
    const stale = { name: "old", value: "gone", domain: "example.org", path: "/", expires: 1 };

    // A person's browser, with no saved login: the person signs in to two sites. The sweep saves both while it is open.
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://accounts.google.com/" })).json();
    chromium.state.cookies = [google, studio, stale];
    await ctx.services.browsers.sweep(new Date(Date.now() + 60_000));
    expect((await jar()).map((c) => c.name).sort()).toEqual(["LOGIN_INFO", "SID", "old"]);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/control`, { action: "end" });

    // An agent's browser, with no saved login either, starts with both sites and without the cookie that expired.
    chromium.state.cookies = [];
    chromium.state.commands.length = 0;
    const { sessionId } = (await call("browser_start", { url: "https://studio.youtube.com/" })).result as { sessionId: string };
    expect(chromium.state.cookies.map((c) => c.name).sort()).toEqual(["LOGIN_INFO", "SID"]);
    const order = chromium.state.commands.map((c) => c.method);
    expect(order.indexOf("Network.setCookies")).toBeLessThan(order.indexOf("Page.navigate"));

    // The agent signs out of the studio and the site renews the Google cookie. Closing the browser keeps both.
    chromium.state.cookies = [{ ...google, value: "google-renewed" }];
    await call("browser_end", { sessionId });
    expect(await jar()).toEqual([expect.objectContaining({ name: "SID", value: "google-renewed" })]);
  });

  /** 2026-11-19: Google signed out a login copied into a new profile. A person's browser keeps its profile. */
  it("runs every browser of the connection in one kept profile, and copies no cookie into it once it has its own", async () => {
    await ctx.services.secrets.put(companyId, `BROWSER_CONNECTION_${connection.id.replace(/-/g, "").toUpperCase()}_COOKIES`, JSON.stringify([{ name: "SID", value: "older", domain: ".google.com", path: "/", expires: 4102444800 }]));
    const first = (await call("browser_start", { url: "https://studio.youtube.com/" })).result as { sessionId: string };
    // The first browser in the profile starts it from the saved cookies.
    expect(chromium.state.commands.some((c) => c.method === "Network.setCookies")).toBe(true);
    await call("browser_end", { sessionId: first.sessionId });

    chromium.state.commands.length = 0;
    await call("browser_start", { url: "https://studio.youtube.com/" });
    const [one, two] = chromium.state.launches;
    expect(two!.profileId).toBe(one!.profileId);
    expect(chromium.state.commands.some((c) => c.method === "Network.setCookies")).toBe(false);

    // A second browser open at the same time is a new tab in the browser that runs the profile, as a person's is.
    // On 2026-11-19 it got a profile of its own, and the person who had just signed in saw it signed out.
    const sibling = await createTask(ctx, companyId, { title: "Open another tab", assignee: { kind: "agent", id: agent.id } });
    const siblingRun = await startRun(ctx, companyId, agent.id, sibling.id);
    const oldKey = key;
    key = boundAgent(agent.apiKey.token, siblingRun.id);
    chromium.state.commands.length = 0;
    const third = (await call("browser_start", { url: "https://studio.youtube.com/" })).result as { sessionId: string };
    expect(chromium.state.launches).toHaveLength(2);
    expect(chromium.state.commands.some((c) => c.method === "Target.createTarget")).toBe(true);
    expect(chromium.state.commands.some((c) => c.method === "Network.setCookies")).toBe(false);

    // Closing one tab leaves the browser running for the other. The last tab ends the browser.
    const { killed, closed } = chromium.state;
    await call("browser_end", { sessionId: third.sessionId });
    expect(chromium.state.commands.some((c) => c.method === "Target.closeTarget")).toBe(true);
    expect(chromium.state).toMatchObject({ killed, closed });
    key = oldKey;
    const [second] = (await ctx.db.select({ id: browserSessions.id }).from(browserSessions).where(and(eq(browserSessions.companyId, companyId), inArray(browserSessions.status, ["starting", "running"]))));
    await call("browser_end", { sessionId: second!.id });
    expect(chromium.state).toMatchObject({ killed: killed + 1, closed: closed + 1 });
  });

  it("starts the jar from every saved login's cookies the first time, so logins made before the jar count", async () => {
    const make = async (name: string, origin: string, cookie: Record<string, unknown>) => {
      const row = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name, origins: [origin] })).json();
      await ctx.services.secrets.put(companyId, `BROWSER_IDENTITY_${row.id.replace(/-/g, "").toUpperCase()}_STATE`, JSON.stringify({ cookies: [cookie], origins: [] }));
      await ctx.db.update(browserIdentities).set({ hasState: true, lastSavedAt: new Date() }).where(eq(browserIdentities.id, row.id));
    };
    await make("Google", "https://accounts.google.com", { name: "SID", value: "g", domain: ".google.com", path: "/" });
    await make("YouTube Channel", "https://studio.youtube.com", { name: "LOGIN_INFO", value: "y", domain: ".youtube.com", path: "/" });
    await call("browser_start", { url: "https://studio.youtube.com/" });
    expect(chromium.state.cookies.map((c) => c.name).sort()).toEqual(["LOGIN_INFO", "SID"]);
  });

  it("shows and drives a popup the page opens, and goes back to the page when the popup closes", async () => {
    const { sessionId } = (await call("browser_start", { url: "https://studio.youtube.com/" })).result as { sessionId: string };
    chromium.state.commands.length = 0;
    // Studio's "Verify it's you" opens the Google sign-in in a new window.
    chromium.state.emit({ method: "Target.targetCreated", params: { targetInfo: { targetId: "popup", type: "page", openerId: "t1", url: "about:blank" } } });
    await vi.waitFor(() => expect(sent("Target.attachToTarget").map((c) => c.params.targetId)).toEqual(["popup"]));
    await vi.waitFor(() => expect(chromium.state.commands.some((c) => c.method === "Page.enable" && c.sessionId === "s-popup")).toBe(true));
    // What the agent and the person do next goes to the popup.
    await call("browser_click", { sessionId, x: 10, y: 10 });
    expect(chromium.state.commands.filter((c) => c.method === "Input.dispatchMouseEvent").every((c) => c.sessionId === "s-popup")).toBe(true);
    // The popup closes once the sign-in is done: the page that opened it is shown again.
    chromium.state.emit({ method: "Target.targetDestroyed", params: { targetId: "popup" } });
    await vi.waitFor(() => expect(sent("Target.attachToTarget").map((c) => c.params.targetId)).toEqual(["popup", "t1"]));
  });

  it("opens a person's unproxied browser separately from a saved proxy login", async () => {
    const base = `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`;
    const login = await (await ctx.request("POST", base, { name: "Proxy login", origins: ["https://example.org"], proxyUrl: "http://proxy.example.org:3128" })).json();
    const withProxy = await (await ctx.request("POST", `${base}/${login.id}/sign-in`)).json();
    const normal = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { taskId: task.id })).json();
    expect(normal.browserId).toBeTruthy();
    expect(normal.browserId).not.toBe(withProxy.browserId);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBeUndefined();
  });

  it("opens the boss's browser on the task they open it from, and moves a browser already open there", async () => {
    const first = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { taskId: task.id })).json();
    expect(first.taskId).toBe(task.id);
    const other = (await createTask(ctx, companyId, { title: "Studio reading" })) as { id: string };
    const moved = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { taskId: other.id, url: "https://www.youtube.com/" })).json();
    expect(moved).toMatchObject({ taskId: other.id, browserId: first.browserId });
    const here = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${other.id}/browsers`)).json()).items;
    expect(here.map((b: { id: string }) => b.id)).toContain(first.browserId);
    const elsewhere = await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { taskId: "01a2095e-b8c9-73a0-a895-0d980033a097" });
    expect(elsewhere.status).toBe(404);
  });

  it("opens one for the boss, on the sign-in task, with no agent behind it", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://example.com/" });
    expect(res.status, await res.clone().text()).toBe(200);
    const where = await res.json();
    expect(where.taskIdentifier).toMatch(/^[A-Z]+-\d+$/);
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://example.com/");
    const items = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/browsers`)).json()).items;
    expect(items.find((row: { id: string }) => row.id === where.browserId)).toMatchObject({ agentId: null, agentName: null, status: "running" });
  });

  it("serves the live view over one socket: frames down as bytes, the boss's keys back up the same wire", async () => {
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://example.com/" })).json();
    const path = `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}`;
    const viewer = await (await ctx.request("GET", `${path}/viewer?viewport=fit`)).json();
    // A socket, because the view it replaces was base64 inside JSON inside events, with a request per keystroke.
    expect(viewer.url).toMatch(new RegExp(`^wss?://[^/]+${path}/live\\?ticket=[0-9]{13}[.][a-f0-9]{32}[.][a-f0-9]{64}$`));
    const ticket = new URL(viewer.url).searchParams.get("ticket")!;

    const scope = { companyId, taskId: where.taskId, browserId: where.browserId };
    expect(ctx.services.browsers.acceptTicket(ticket, { ...scope, taskId: newId() })).toBe(false);
    expect(ctx.services.browsers.acceptTicket(ticket, { ...scope, companyId: newId() })).toBe(false);
    const tampered = ticket.slice(0, -1) + (ticket.endsWith("f") ? "0" : "f");
    expect(ctx.services.browsers.acceptTicket(tampered, scope)).toBe(false);
    const served = await ctx.listen();
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${new URL(served.url).port}${path}/live?ticket=${ticket}`);
      const frames: ArrayBuffer[] = [];
      socket.binaryType = "arraybuffer";
      socket.onmessage = (event) => frames.push(event.data as ArrayBuffer);
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.onerror = () => reject(new Error("the live socket was refused"));
      });
      await expect.poll(() => frames.length, { timeout: 5000 }).toBeGreaterThan(0);
      // Four bytes of page size and then the JPEG itself: no base64, nothing to parse.
      const header = new DataView(frames[0]!);
      expect(header.getUint16(0)).toBeGreaterThan(0);
      expect(new Uint8Array(frames[0]!)[4]).toBe(0xff);

      socket.send(JSON.stringify([{ type: "key", kind: "down", key: "a", code: "KeyA" }]));
      await expect.poll(() => sent("Input.dispatchKeyEvent").some((call) => call.params.key === "a"), { timeout: 5000 }).toBe(true);
      socket.close();
    } finally {
      await served.close();
    }
    await ctx.request("POST", `${path}/control`, { action: "end" });
  });

  it("refuses the live socket without the ticket the viewer was given", async () => {
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://example.com/" })).json();
    const path = `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}`;
    const served = await ctx.listen();
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${new URL(served.url).port}${path}/live?ticket=${crypto.randomUUID()}`);
      // A ticket nobody minted is no ticket: the socket is turned away at the handshake.
      await new Promise<void>((resolve) => {
        socket.onerror = () => resolve();
        socket.onopen = () => resolve();
      });
      expect(socket.readyState).not.toBe(WebSocket.OPEN);
      socket.close();
    } finally {
      await served.close();
    }
    await ctx.request("POST", `${path}/control`, { action: "end" });
  });

  it("sends the live view ten frames a second at most, newest first, however fast the page repaints", async () => {
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://example.com/" })).json();
    const frames: string[] = [];
    const stop = await ctx.services.browsers.watch(companyId, where.taskId, where.browserId, (frame) => frames.push(frame.data));
    await new Promise((resolve) => setTimeout(resolve, 150));
    frames.length = 0;
    // A page being typed into repaints about fifty times a second. Sending every frame ate the viewer's tab.
    for (let n = 0; n < 40; n++) chromium.state.emit({ method: "Page.screencastFrame", params: { data: `/9j/burst${n}`, sessionId: 7, metadata: { deviceWidth: 1280, deviceHeight: 800 } }, sessionId: "s1" });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(frames.length).toBeLessThanOrEqual(4);
    // The newest is what goes out; the ones behind it were already out of date.
    expect(frames.at(-1)).toBe("/9j/burst39");
    stop();
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/control`, { action: "end" });
  });

  it("shows a watcher that joins the page as it is, rather than waiting for a repaint that may never come", async () => {
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { url: "https://example.com/" })).json();
    const path = `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}`;
    const first = await ctx.services.browsers.watch(companyId, where.taskId, where.browserId, () => {});
    // Chromium sends a frame when the page paints. A page somebody is reading is painted and still, so the
    // second viewer used to wait on a frame that was never coming.
    const frames: Array<{ width: number }> = [];
    const stop = await ctx.services.browsers.watch(companyId, where.taskId, where.browserId, (frame) => frames.push(frame));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]!.width).toBeGreaterThan(0);
    stop();
    first();
    await ctx.request("POST", `${path}/control`, { action: "end" });
  });

  it("says where it is and goes where the boss sends it, which is what the address bar does", async () => {
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, {})).json();
    const path = `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}`;
    const page = await (await ctx.request("GET", `${path}/page`)).json();
    expect(page).toMatchObject({ url: expect.any(String), title: expect.any(String) });
    const went = await ctx.request("POST", `${path}/navigate`, { url: "https://example.com/" });
    expect(went.status, await went.clone().text()).toBe(200);
    expect(await went.json()).toMatchObject({ url: "https://example.com/", title: "Example Domain" });
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://example.com/");
    // The person's address bar is held to the same rule as the agent's tool: the public web only.
    expect((await ctx.request("POST", `${path}/navigate`, { url: "http://127.0.0.1/" })).status).toBe(400);
  });

  it("opens a blank one when no address is given, and one with a saved login at the login's site", async () => {
    const identity = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Channel", origins: ["https://studio.youtube.com"] })).json();
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, {})).status).toBe(200);
    const withLogin = await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { identityId: identity.id });
    expect(withLogin.status, await withLogin.clone().text()).toBe(200);
    // On 2026-11-25 "Open a browser" on a sign-in opened a blank page. The person saw a white box and no site.
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://studio.youtube.com/");
    const where = await withLogin.json();
    const items = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/browsers`)).json()).items;
    expect(items.find((row: { id: string }) => row.id === where.browserId)).toMatchObject({ identityId: identity.id, identityName: "Channel" });
  });

  it("provisions one browser connection for concurrent first opens on a custom team's task", async () => {
    const bare = (await createCompany(ctx, { name: "Procurement", slug: "procurement" })).id;
    const team = await createTeam(ctx, bare, { name: "Sourcing", slug: "sourcing", agentIds: [] });
    const task = await createTask(ctx, bare, { title: "Review suppliers", teamId: team.id });
    const path = `/api/v1/companies/${bare}/browsers`;
    const opens = await Promise.all([1, 2].map(() => ctx.request("POST", path, { taskId: task.id })));
    const browsers = [];
    for (const response of opens) {
      expect(response.status, await response.clone().text()).toBe(200);
      browsers.push(await response.json());
    }
    expect(browsers[0]).toMatchObject({ taskId: task.id, browserId: expect.any(String) });
    expect(browsers[1]).toEqual(browsers[0]);
    expect(await ctx.services.browsers.list(bare, task.id)).toHaveLength(1);
    const connections = await ctx.services.toolConnections.listConnections(bare);
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({ enabled: true, health: "healthy", toolCount: expect.any(Number) });
    expect(connections[0]!.toolCount).toBeGreaterThan(0);
    expect(await ctx.services.toolConnections.listApplications(bare)).toHaveLength(1);
  });

  it("rejects invalid and unauthorized first opens before creating a connection", async () => {
    const bare = (await createCompany(ctx, { name: "Research", slug: "research" })).id;
    const path = `/api/v1/companies/${bare}/browsers`;
    expect((await ctx.request("POST", path, { taskId: task.id })).status).toBe(404);
    expect((await ctx.request("POST", path, { identityId: newId() })).status).toBe(404);
    expect((await ctx.request("POST", path, {}, key)).status).toBe(403);
    expect((await ctx.request("POST", path, { url: "file:///tmp/example" })).status).toBe(400);
    expect(await ctx.services.toolConnections.listConnections(bare)).toHaveLength(0);
  });

  it("keeps first-use provisioning off when the organization disallows browsers", async () => {
    const bare = (await createCompany(ctx, { name: "Offline", slug: "offline" })).id;
    const updated = await ctx.request("PATCH", `/api/v1/companies/${bare}`, { settings: {
      disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 0 },
    } });
    expect(updated.status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/companies/${bare}/browsers`, {})).status).toBe(409);
    expect(await ctx.services.toolConnections.listConnections(bare)).toHaveLength(0);
  });

  it("respects a disabled browser connection on a personal open", async () => {
    await ctx.services.toolConnections.patchConnection(companyId, connection.id, { enabled: false });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, {});
    expect(res.status).toBe(409);
    expect((await ctx.services.toolConnections.getConnection(companyId, connection.id)).enabled).toBe(false);
  });
});

/**
 * "Sign in once" on the Chief's access card. One call, because every step under it is a page the Boss would
 * otherwise have to understand: the company's browser, a saved login, and the live view.
 */
describe("the Boss signs in to an account the team asked for", () => {
  const signIn = (company: string, id: string, body: Record<string, unknown> = {}) => ctx.request("POST", `/api/v1/companies/${company}/access-requests/${id}/sign-in`, body);
  const askFor = (company: string, account: string, origins: string[]) => ctx.services.accessRequests.raise(company, { account, purpose: `The analyst reads ${account}`, origins }, null, null);

  it("opens a team login for a taskless requesting run and reuses its sign-in task and browser", async () => {
    const team = await createTeam(ctx, companyId, { name: "Procurement", slug: "procurement", agentIds: [agent.id] });
    const source = await startRun(ctx, companyId, agent.id, null);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
    const raised = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
      account: "Supplier portal", purpose: "Read the procurement quotes", origins: ["https://supplier.example.com"],
    }, boundAgent(agent.apiKey.token, source.id));
    expect(raised.status, await raised.clone().text()).toBe(201);
    const ask = await raised.json();
    const [request] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
    expect(request).toMatchObject({ teamId: team.id, taskId: null, sourceRunId: source.id });
    const stale = await signIn(companyId, ask.id, { expectedAttemptId: newId() });
    expect(stale.status).toBe(409);
    expect(await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.teamId, team.id))).toHaveLength(0);
    const saved = await ctx.services.browsers.createIdentity(companyId, connection.id, { name: "Purchasing account", origins: ["https://supplier.example.com"] }, team.id);
    const first = await signIn(companyId, ask.id);
    expect(first.status, await first.clone().text()).toBe(200);
    const opened = await first.json();
    expect(opened.identityId).toBe(saved.id);
    const [where] = await ctx.db.select().from(tasks).where(eq(tasks.id, opened.taskId));
    expect(where).toMatchObject({ teamId: team.id, createdById: ctx.operator.id, status: "done" });
    const outstanding = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?teamId=${team.id}&status=todo&status=in_progress&status=blocked`)).json();
    expect(outstanding.items.map((item: { id: string }) => item.id)).not.toContain(opened.taskId);
    await expect(ctx.services.browsers.scopeOfPerson(companyId, opened.taskId, newId())).rejects.toThrow("Task not found");
    const [session] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.taskId, opened.taskId));
    expect(session).toMatchObject({ teamId: team.id, processProfileId: `team-${team.id}`, identityId: opened.identityId });
    const again = await signIn(companyId, ask.id);
    expect(await again.json()).toMatchObject(opened);
    expect(await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.teamId, team.id))).toHaveLength(1);
    const live = `/api/v1/companies/${companyId}/tasks/${opened.taskId}/browsers/${opened.browserId}`;
    expect((await ctx.request("GET", live + "/page")).status).toBe(200);
    expect((await ctx.request("POST", live + "/signed-in")).status).toBe(204);
    const [answered] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
    expect(answered).toMatchObject({ status: "connected", identityId: saved.id });
  });

  it("hands a browser sign-in redirect to the inbox and wakes the requesting task after sign-in", async () => {
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use", "tools:request"] });
    chromium.state.loginWall = "https://accounts.google.com/v3/signin/identifier?continue=private";
    const { result } = await call("browser_start", { url: "https://studio.youtube.com/channel/videos?view=private" });
    expect(result?.signIn).toMatchObject({ tool: "request_access", origins: ["https://studio.youtube.com"] });
    const { origins } = result!.signIn as { origins: string[] };
    const draft = { subject: "Sign in to Studio", body: "Please sign in so I can check the channel’s latest video.", deliveryKey: newId() };
    const raised = await ctx.request("POST", "/api/v1/agents/me/access-requests", { account: "Studio", purpose: "Check the latest video", origins, draft }, key);
    expect(raised.status, await raised.clone().text()).toBe(201);
    const ask = await raised.json();
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${ask.requestThreadId}`)).json();
    expect(thread).toMatchObject({ sourceTaskId: task.id, actions: expect.arrayContaining([expect.objectContaining({ key: "sign_in" })]) });
    await finishRun(ctx, runId);
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    const opened = await signIn(companyId, ask.id);
    expect(opened.status, await opened.clone().text()).toBe(200);
    const where = await opened.json();
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://studio.youtube.com/");
    const done = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    expect(done.status).toBe(204);
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id))).toContainEqual(
      expect.objectContaining({ taskId: task.id, reason: "question_answered", status: "pending", payload: expect.objectContaining({ accessRequestId: ask.id }) }));
  });

  it("directs a browser agent without access-request permission to the team lead", async () => {
    chromium.state.loginWall = true;
    const { result } = await call("browser_start", { url: "https://studio.youtube.com" });
    expect(result?.signIn).toMatchObject({ tool: "block_task", needsPerson: false, origins: ["https://studio.youtube.com"] });
  });

  it("leaves a public page with an optional sign-in link alone", async () => {
    chromium.state.signInButton = true;
    const { result } = await call("browser_start", { url: "https://example.com/?next=/login" });
    expect(result).toMatchObject({ status: "running" });
    expect(result).not.toHaveProperty("signIn");
  });

  it("opens the browser at the account's own page, names the saved login after the account, and says where the live view is", async () => {
    const ask = await askFor(companyId, "YouTube Studio", ["https://studio.youtube.com/channel/UC123", "https://accounts.google.com"]);
    const res = await signIn(companyId, ask.id);
    expect(res.status, await res.clone().text()).toBe(200);
    const where = await res.json();
    expect(where.connectionId).toBe(connection.id);
    expect(where.taskIdentifier).toMatch(/^[A-Z]+-\d+$/);

    // The login is named after the account and covers every site the asker named, not the pages they named.
    // A Google login is made at accounts.google.com, so a login saved for studio.youtube.com alone would lose it.
    const identity = (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId);
    expect(identity).toMatchObject({ name: "YouTube Studio", origins: ["https://studio.youtube.com", "https://accounts.google.com"] });
    // The browser is the person's: open, on the sign-in task, at the site, with no agent behind it.
    const browsers = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers`)).json()).items;
    expect(browsers[0]).toMatchObject({ id: where.browserId, agentId: null, identityId: where.identityId, status: "running" });
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://studio.youtube.com/");

    // The Boss signs in and keeps the login: the ask is answered by that connection, with no second step.
    chromium.state.cookies = [{ name: "SID", value: "google-secret", domain: ".google.com", path: "/" }];
    const saved = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/save-login`, { identityId: where.identityId });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const answered = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items.find((row: { id: string }) => row.id === ask.id);
    expect(answered).toMatchObject({ status: "connected", connectionId: connection.id });

    // A second ask for the same site that says nothing seen in the browser is refused while the login holds.
    await expect(askFor(companyId, "YouTube analytics", ["https://studio.youtube.com/analytics"])).rejects.toThrow('YouTube analytics is already connected. The saved login "YouTube Studio"');
    // A second ask for the same site that says what the browser showed signs in to the login that exists rather than making a second one.
    const again = await ctx.services.accessRequests.raise(companyId, { account: "YouTube analytics", purpose: "The analyst reads YouTube analytics", origins: ["https://studio.youtube.com/analytics"], seenInBrowser: "The page showed a channel with no analytics." }, null, null);
    const second = await signIn(companyId, again.id);
    expect(second.status).toBe(200);
    expect((await second.json()).identityId).toBe(where.identityId);
    expect(await ctx.services.browsers.listIdentities(companyId, connection.id)).toHaveLength(1);
  });

  /**
   * 2026-11-18: a person signed in to Google in the browser and saw no clear Save. The server then restarted, the
   * browser died, and the sign-in was lost. The ask waited on, and the team slept.
   */
  it("saves the login as the boss works, with no Save pressed, and leaves the ask until the boss says that the boss signed in", async () => {
    const ask = await askFor(companyId, "Google", ["https://accounts.google.com"]);
    const where = await (await signIn(companyId, ask.id)).json();
    const statusOf = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items.find((row: { id: string }) => row.id === ask.id).status;
    const login = async () => (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId)!;

    // Still on the sign-in page: the login is saved, and nothing is answered.
    chromium.state.url = "https://accounts.google.com/signin";
    await ctx.services.browsers.sweep(new Date(Date.now() + 60_000));
    expect(await statusOf()).toBe("pending");
    expect(await login()).toMatchObject({ hasState: true, status: "needs_sign_in" });

    // Signed in: the page moved on. The next sweep saves the session, and a check confirms it. The ask still waits.
    chromium.state.cookies = [{ name: "SID", value: "google-secret", domain: ".google.com", path: "/" }];
    chromium.state.url = "https://myaccount.google.com/";
    chromium.state.account = true;
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${where.identityId}`, { checkUrl: "https://myaccount.google.com/" });
    await ctx.db.update(browserIdentities).set({ lastSavedAt: new Date(Date.now() - 60_000) }).where(eq(browserIdentities.id, where.identityId));
    await ctx.services.browsers.sweep(new Date(Date.now() + 120_000));
    expect(await login()).toMatchObject({ hasState: true, status: "signed_in" });
    expect(await statusOf()).toBe("pending");

    // "I have signed in" answers the ask.
    const done = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    expect(done.status).toBe(204);
    expect(await statusOf()).toBe("connected");
  });

  /** A connect task asks for the suggested tool. The person picks another tool, and the web sends its sign-in page. */
  it("opens and saves the login on the picked tool's site only, when the ask names another tool's site", async () => {
    const ask = await askFor(companyId, "Slack", ["https://suggested.example"]);
    const where = await (await signIn(companyId, ask.id, { url: "https://picked.example/login" })).json();
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://picked.example/");
    const identity = (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId);
    expect(identity).toMatchObject({ origins: ["https://picked.example"], checkUrl: "https://picked.example/" });
  });

  it("keeps all asked sites, with the given site first, when the given site is one the ask names", async () => {
    const ask = await askFor(companyId, "YouTube Studio", ["https://studio.youtube.com", "https://accounts.google.com"]);
    const where = await (await signIn(companyId, ask.id, { url: "https://accounts.google.com/signin" })).json();
    expect(sent("Page.navigate").at(-1)!.params.url).toBe("https://accounts.google.com/");
    const identity = (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId);
    expect(identity).toMatchObject({ origins: ["https://accounts.google.com", "https://studio.youtube.com"] });
  });

  /**
   * The connect screen reads this, every few seconds, to see the sign-in land.
   *
   * Before it, the person signed in, the product showed nothing, and the only way to say so was a button on a
   * different task. `judge` already knew the answer; the page endpoint never reported it.
   */
  it("says whether the boss is signed in on the page the browser is showing", async () => {
    const ask = await askFor(companyId, "LinkedIn", ["https://www.linkedin.com/feed"]);
    const where = await (await signIn(companyId, ask.id)).json();
    const read = () => ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/page`).then((r) => r.json());

    // A sign-in page is not a session, however long the person sits on it.
    chromium.state.url = "https://www.linkedin.com/login";
    expect(await read()).toMatchObject({ signedIn: false, signedInDetail: "Landed on a sign-in page: www.linkedin.com" });

    // Signed in: the page shows an account.
    chromium.state.url = "https://www.linkedin.com/feed";
    chromium.state.account = true;
    expect(await read()).toMatchObject({ signedIn: true });

    // A browser that is nowhere is neither, and says nothing rather than guessing.
    chromium.state.url = "about:blank";
    expect(await read()).toMatchObject({ url: "about:blank", signedIn: false, signedInDetail: "" });
  });

  /**
   * 2026-11-24: the sign-in browser said "You are signed in to YouTube Channel. You are done." over a blank page.
   * The person typed youtube.com, and the page showed a Sign in button. The login was marked signed in earlier, and
   * the sign-in browser never looked again once it was.
   */
  it("marks a login signed in no more when the boss's sign-in browser shows its site asking for a sign-in", async () => {
    const ask = await askFor(companyId, "YouTube Channel", ["https://studio.youtube.com"]);
    const where = await (await signIn(companyId, ask.id)).json();
    const read = () => ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/page`).then((r) => r.json());
    const login = async () => (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId)!;
    const sweepAfterSave = async (at: number) => {
      await ctx.db.update(browserIdentities).set({ lastSavedAt: new Date(at - 60_000) }).where(eq(browserIdentities.id, where.identityId));
      await ctx.services.browsers.sweep(new Date(at));
    };

    // A page with no account on it is not signed in, and it marks nothing signed in.
    chromium.state.url = "https://studio.youtube.com/";
    expect(await read()).toMatchObject({ signedIn: false, signedInDetail: "The page shows nothing of an account" });
    expect(await login()).toMatchObject({ status: "needs_sign_in" });

    // The stale mark of 2026-11-23: the login says signed in, and the page shows the site's Sign in button.
    await ctx.db.update(browserIdentities).set({ status: "signed_in", statusDetail: "A browser of this connection showed the site signed in" }).where(eq(browserIdentities.id, where.identityId));
    chromium.state.url = "https://www.youtube.com/";
    chromium.state.signInButton = true;
    expect(await read()).toMatchObject({ signedIn: false, signedInDetail: "The page offers a sign-in and nothing of an account" });
    await sweepAfterSave(Date.now() + 60_000);
    expect(await login()).toMatchObject({ status: "needs_sign_in", statusDetail: "The sign-in browser shows the site asking for a sign-in" });

    // A blank page says nothing either way: a signed-in login stays signed in.
    await ctx.db.update(browserIdentities).set({ status: "signed_in", statusDetail: "The page shows an account" }).where(eq(browserIdentities.id, where.identityId));
    chromium.state.signInButton = false;
    chromium.state.url = "about:blank";
    await sweepAfterSave(Date.now() + 120_000);
    expect(await login()).toMatchObject({ status: "signed_in" });

    // Another site asking for a sign-in is not this login's site.
    chromium.state.url = "https://www.linkedin.com/";
    chromium.state.signInButton = true;
    await sweepAfterSave(Date.now() + 180_000);
    expect(await login()).toMatchObject({ status: "signed_in" });

    // Google's sign-in page on the way back to the login's site is this login asking.
    chromium.state.url = `https://accounts.google.com/v3/signin/identifier?continue=${encodeURIComponent("https://studio.youtube.com/")}`;
    await sweepAfterSave(Date.now() + 240_000);
    expect(await login()).toMatchObject({ status: "needs_sign_in", statusDetail: "The sign-in browser shows the site asking for a sign-in" });
  });

  it("opens the company's browser first when it has none, so the Boss never meets a connector page", async () => {
    const bare = (await createCompany(ctx, { name: "No Browser Co", slug: "no-browser-co" })).id;
    expect((await (await ctx.request("GET", `/api/v1/companies/${bare}/tool-connections`)).json()).items).toHaveLength(0);
    const ask = await askFor(bare, "LinkedIn", ["https://www.linkedin.com/feed"]);
    const res = await signIn(bare, ask.id);
    expect(res.status, await res.clone().text()).toBe(200);
    const where = await res.json();
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${bare}/tool-connections`)).json()).items as ToolConnection[];
    expect(connections.map((row) => row.id)).toEqual([where.connectionId]);
    expect(connections[0]).toMatchObject({ applicationKey: "flywheel_browser", config: { url: "flywheel://browser" } });
  });

  it("asks which page to sign in on when the ask names none, and takes the one the Boss gives", async () => {
    const ask = await askFor(companyId, "Stripe", []);
    const refused = await signIn(companyId, ask.id);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toContain("which page you sign in on");
    const res = await signIn(companyId, ask.id, { url: "https://dashboard.stripe.com/login" });
    expect(res.status, await res.clone().text()).toBe(200);
    const where = await res.json();
    const identity = (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId);
    expect(identity).toMatchObject({ name: "Stripe", origins: ["https://dashboard.stripe.com"] });
  });

  it("refuses an ask that was already answered: there is nothing left to sign in to", async () => {
    const ask = await askFor(companyId, "Ahrefs", ["https://app.ahrefs.com"]);
    await ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${ask.id}/decide`, { status: "declined" });
    const res = await signIn(companyId, ask.id);
    expect(res.status).toBe(409);
  });

  /**
   * P2.5: the ask keeps the saved login it opened.
   *
   * It wrote the id nowhere before, so a second visit derived the login again by overlapping origins. A person
   * who changed the sites of that login got a second login, and the cookies stayed on the first one.
   */
  it("remembers which saved login the ask opened, and opens that one again after its sites change", async () => {
    const ask = await askFor(companyId, "Notion", ["https://www.notion.so/login"]);
    const first = await (await signIn(companyId, ask.id)).json();
    const [row] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
    expect(row!.identityId).toBe(first.identityId);

    // The sites change, so nothing overlaps the ask any more. The id still names the login.
    const moved = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${first.identityId}`, { origins: ["https://notion.site"] });
    expect(moved.status, await moved.clone().text()).toBe(200);
    const second = await signIn(companyId, ask.id);
    expect(second.status, await second.clone().text()).toBe(200);
    expect((await second.json()).identityId).toBe(first.identityId);
    expect(await ctx.services.browsers.listIdentities(companyId, connection.id)).toHaveLength(1);
  });

  /**
   * P2.5, Task 3.19: saving the login closes the connect task.
   *
   * The install writes a connect task and this ask together. The person signs in once. A confirm after that
   * asks the same question twice.
   */
  /**
   * 2026-11-24: the person signed in and could not tell what to do next. Save login sat at the bottom of the
   * panel, off the screen, and it did not close the browser. Now one button at the top says "I have signed in".
   */
  it("I have signed in: the server takes the word of the person whatever the open page shows, answers the ask and keeps the login, with the browser open", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Connect YouTube" });
    const connectTask = (await res.json()) as { id: string };
    const ask = (await ctx.db.transaction((tx) => ctx.services.accessRequests.raiseWithin(tx, companyId, { account: "YouTube", purpose: "The Publisher uploads the videos", origins: ["https://studio.youtube.com"] }, null, { taskId: connectTask.id })))!;
    const where = await (await signIn(companyId, ask.id)).json();
    const confirm = () => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    const askStatus = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items.find((row: { id: string }) => row.id === ask.id).status;
    const browserStatus = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers`)).json()).items.find((row: { id: string }) => row.id === where.browserId).status;

    // 2026-11-30: the person signed in and pressed the button, and the server answered that the page showed no account and kept the ask.
    // The page here still shows a Sign in button, on a site that the login does not hold. The person said they signed in, so the login
    // holds and the ask and its task are answered. The agent checks in the browser afterwards. The browser stays open.
    chromium.state.url = "https://www.youtube.com/";
    chromium.state.signInButton = true;
    chromium.state.cookies = [{ name: "SID", value: "yt-secret", domain: ".youtube.com", path: "/" }];
    const done = await confirm();
    expect(done.status, await done.clone().text()).toBe(204);
    expect(await done.text()).toBe("");
    expect(await askStatus()).toBe("connected");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${connectTask.id}`)).json()).status).toBe("done");
    expect(await browserStatus()).toBe("running");
    const login = (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId)!;
    expect(login).toMatchObject({ status: "signed_in", hasState: true });

    // An agent's browser opened later carries the login in before its first page, with this browser closed.
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/control`, { action: "end" });
    chromium.state.cookies = [];
    chromium.state.commands.length = 0;
    const later = await call("browser_start", { identityId: where.identityId, url: "https://studio.youtube.com/" });
    expect(later.status, later.message).toBe("ok");
    const order = chromium.state.commands.map((c) => c.method);
    expect(order.indexOf("Network.setCookies")).toBeLessThan(order.indexOf("Page.navigate"));
    expect(chromium.state.cookies.map((c) => c.value)).toContain("yt-secret");
  });

  /**
   * 2026-11-30: the lead asked for "YouTube sign-in that manages the channel @generatedgeniusai" with the tool youtube
   * and the site studio.youtube.com. The web sent the sign-in page of YouTube, accounts.google.com. The person signed
   * in and pressed I have signed in two times. The request stayed in Waiting on you.
   */
  it("I have signed in answers a request for a tool when the person signed in on the sign-in page of that tool", async () => {
    const account = "YouTube sign-in that manages the channel @generatedgeniusai";
    const ask = await ctx.services.accessRequests.raise(companyId, { account, purpose: "The Publisher uploads the videos", origins: ["https://studio.youtube.com"], identity: "youtube" }, { kind: "agent", id: agent.id }, null);
    const where = await (await signIn(companyId, ask.id, { url: "https://accounts.google.com" })).json();
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${where.identityId}`, { name: "Google" });
    const login = async () => (await ctx.services.browsers.listIdentities(companyId, connection.id)).find((row) => row.id === where.identityId)!;
    expect(await login()).toMatchObject({ name: "Google", origins: ["https://accounts.google.com"] });
    const [row] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
    expect(row).toMatchObject({ status: "pending", identityId: where.identityId, identity: "youtube", origins: ["https://studio.youtube.com"], taskId: null });

    chromium.state.url = "https://myaccount.google.com/";
    chromium.state.account = true;
    chromium.state.cookies = [{ name: "SID", value: "google-secret", domain: ".google.com", path: "/" }];
    const done = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    expect(done.status).toBe(204);
    expect(await login()).toMatchObject({ status: "signed_in", hasState: true, statusDetail: "The boss said that they signed in" });
    expect((await ctx.services.waysToConnect.waysFor(companyId, "youtube")).ways).toContainEqual({ kind: "connected", through: "browser", connectionId: connection.id });

    const [after] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
    expect(after).toMatchObject({ status: "connected", connectionId: connection.id });
    const waiting = await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).text();
    expect(waiting).not.toContain(account);
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).text();
    expect(inbox).not.toContain(account);
  });

  /**
   * 2026-11-30: a saved Google login was signed in at accounts.google.com. The lead asked for the YouTube channel
   * @generatedgeniusai. The login could not reach that channel. The server said the account was connected, and
   * refused each further ask.
   */
  it("refuses the ask, takes it with what the browser showed, keeps it on each read and check, closes it when the boss says that the boss signed in, and takes a new ask when the sign-in still does not reach the account", async () => {
    const account = "YouTube sign-in that manages the channel @generatedgeniusai";
    const youtube = { account, purpose: "The Publisher uploads the videos.", origins: ["https://studio.youtube.com"], identity: "youtube" };
    const seen = "I opened https://studio.youtube.com with the saved login Google. The page showed the channel @christopherlatimer. Switch account listed no @generatedgeniusai.";
    const savedAt = new Date("2026-11-30T19:13:10.000Z");
    const google = { id: newId(), connectionId: connection.id, origins: ["https://accounts.google.com"] };
    await ctx.db.insert(browserIdentities).values({ ...google, companyId, name: "Google", checkUrl: "https://accounts.google.com/", device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" }, hasState: true, status: "signed_in", lastSavedAt: savedAt, lastCheckedAt: savedAt });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use", "tools:request"] });
    const rowOf = async (id: string) => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, id)))[0]!;
    const wakes = async () => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id))).map((wake) => [wake.reason, wake.taskId, wake.payload]);

    // The lead asks and says nothing seen. The server refuses, and tells the lead to look and to ask again.
    const refused = await ctx.request("POST", "/api/v1/agents/me/access-requests", youtube, key);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe(
      `${account} is already connected. The saved login "Google" on the connection "${connection.name}" signs in at https://accounts.google.com. The last sign-in was saved at 2026-11-30T19:13:10.000Z. Open the browser with that saved login and look at which account the page shows. One sign-in can reach more than one account, channel or workspace, so switch on the site to the one the work needs when the site lets you. If the sign-in reaches what the work needs, do the work. If it cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed. That request goes to the boss.`,
    );
    expect(await ctx.db.select().from(accessRequests).where(eq(accessRequests.companyId, companyId))).toHaveLength(0);

    // The lead looked, and asks again with what the page showed. The request goes to the boss.
    const taken = await ctx.request("POST", "/api/v1/agents/me/access-requests", { ...youtube, seenInBrowser: seen }, key);
    expect(taken.status, await taken.clone().text()).toBe(201);
    const ask = await taken.json();
    expect(ask).toMatchObject({ status: "pending", seenInBrowser: seen });
    expect((await (await ctx.request("GET", "/api/v1/agents/me/access-requests", undefined, key)).json()).items[0]).toMatchObject({ id: ask.id, status: "pending" });
    await finishRun(ctx, runId);
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));

    // Each page reads the request and leaves it, and so does a check of the saved login. The saved login holds, and proves nothing.
    const waiting = await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).json();
    expect(waiting.groups.flatMap((group: { signIns: unknown[] }) => group.signIns)).toEqual([expect.objectContaining({ id: ask.id, account, purpose: youtube.purpose, seenInBrowser: seen })]);
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).text()).toContain(account);
    const listed = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items.find((row: { id: string }) => row.id === ask.id);
    expect(listed).toMatchObject({ status: "pending", seenInBrowser: seen });
    expect(listed.ways.ways).toContainEqual({ kind: "browser", signInUrl: "https://accounts.google.com" });
    chromium.state.account = true;
    const checked = await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${google.id}/check`);
    expect(checked.status, await checked.clone().text()).toBe(200);
    expect(await rowOf(ask.id)).toMatchObject({ status: "pending", identityId: null, connectionId: null });
    expect(await wakes()).toEqual([]);

    // The boss opens the saved login from the Connectors page, signs in to the account of the channel, and presses
    // "I have signed in". The request closes, with no "Sign in" on the request.
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${google.id}/sign-in`)).json();
    await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`);
    expect(await rowOf(ask.id)).toMatchObject({ status: "pending" });
    chromium.state.url = "https://myaccount.google.com/";
    chromium.state.cookies = [{ name: "SID", value: "google-secret", domain: ".google.com", path: "/" }];
    const done = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    expect(done.status).toBe(204);
    expect(await rowOf(ask.id)).toMatchObject({ status: "connected", connectionId: connection.id, decidedByKind: "user", decidedById: ctx.operator.id });
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).text()).not.toContain(account);

    // The lead is woken one time, on its task. A second press and a read wake nobody.
    const once = [["question_answered", task.id, { accessRequestId: ask.id }]];
    expect(await wakes()).toEqual(once);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/signed-in`);
    await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`);
    expect(await wakes()).toEqual(once);

    // The run of the lead reads the answer, and that it checks the browser before it relies on the sign-in.
    expect(await ctx.runtime.tick()).toMatchObject({ admitted: 1 });
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === task.id)!.prompt;
    expect(sectionNamed(prompt, "## What the boss answered")).toContain(
      [
        `You asked the boss for the account ${JSON.stringify(account)}.`,
        `The account is connected through the browser. The saved login "Google" on the connection "${connection.name}" signs in at https://accounts.google.com.`,
        `When you asked, you said what the browser showed: ${JSON.stringify(seen)}`,
        "Open the browser with that saved login. Check that the page shows the account that the work needs before you rely on it. If the sign-in cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed.",
      ].join("\n"),
    );

    // The lead looks again. The sign-in still does not reach the channel, so it asks again with what it saw. A new request waits.
    const next = await startRun(ctx, companyId, agent.id, task.id);
    const stillWrong = "I opened https://studio.youtube.com again. The page still showed the channel @christopherlatimer.";
    const again = await ctx.request("POST", "/api/v1/agents/me/access-requests", { ...youtube, seenInBrowser: stillWrong }, boundAgent(agent.apiKey.token, next.id));
    expect(again.status, await again.clone().text()).toBe(201);
    const second = await again.json();
    expect(second.id).not.toBe(ask.id);
    await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`);
    expect(await rowOf(second.id)).toMatchObject({ status: "pending", seenInBrowser: stillWrong });
    expect(await rowOf(ask.id)).toMatchObject({ status: "connected" });
  });

  it("closes the connect task the ask names, and closes a declined one as skipped", async () => {
    const connectTask = async (title: string) => {
      const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: `Connect ${title}` });
      expect(res.status, await res.clone().text()).toBe(201);
      return (await res.json()) as { id: string };
    };
    const askWithTask = async (account: string, origins: string[], taskId: string) =>
      ctx.db.transaction((tx) => ctx.services.accessRequests.raiseWithin(tx, companyId, { account, purpose: `The team needs ${account}`, origins }, null, { taskId }));
    const taskOf = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { status: string; resolution: string | null };

    const connectIt = await connectTask("Figma");
    const ask = (await askWithTask("Figma", ["https://www.figma.com/login"], connectIt.id))!;
    expect(ask.taskId).toBe(connectIt.id);

    const where = await (await signIn(companyId, ask.id)).json();
    chromium.state.cookies = [{ name: "figma.st", value: "figma-secret", domain: ".figma.com", path: "/" }];
    const saved = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/save-login`, { identityId: where.identityId });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await taskOf(connectIt.id)).toMatchObject({ status: "done", resolution: "Connected Figma." });

    // A decline closes the task too: the team carries on without the account, and the task says so.
    const declined = await connectTask("Linear");
    const second = (await askWithTask("Linear", ["https://linear.app/login"], declined.id))!;
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${second.id}/decide`, { status: "declined" })).status).toBe(200);
    expect(await taskOf(declined.id)).toMatchObject({ status: "done", resolution: "Skipped. Linear is not connected." });
  });

  /**
   * 2026-11-25: the Publisher asked for the sign-in as a question on MYORGA-1022. The person signed in on that task
   * and pressed I have signed in. Nothing answered the question, so the task stayed blocked.
   */
  it("I have signed in on a task answers the question the task waits on", async () => {
    const identity = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Channel", origins: ["https://studio.youtube.com"] })).json();
    const free = { id: "signin", prompt: "Please sign in to the channel.", selectionMode: "single" as const, required: true, options: [], allowOther: true };
    const asked = await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "questions", title: "Studio is signed out", payload: { questions: [free] } });
    const where = await (await ctx.request("POST", `/api/v1/companies/${companyId}/browsers`, { taskId: task.id, identityId: identity.id })).json();
    expect(where.taskId).toBe(task.id);
    const statusOf = async () => (await ctx.services.interactions.list(companyId, task.id)).items.find((row) => row.id === asked.id)!;

    // The page is one that Google left the person on, with no account on it. The person says they signed in, and the question is answered.
    chromium.state.url = "https://accounts.google.com/v3/signin/accountchooser";
    const done = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${where.browserId}/signed-in`);
    expect(done.status).toBe(204);
    const answered = await statusOf();
    expect(answered.status).toBe("answered");
    expect(JSON.stringify(answered.result)).toContain("I signed in to Channel in this task's Browser tab.");
  });
});

/** D6: the company's proxy is the door every self-hosted browser leaves by, unless a saved login has its own. */
describe("the company's egress proxy", () => {
  const EGRESS = "http://egress-user:egress-pass@gateway.example.net:3128";
  const identitiesPath = () => `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`;
  const setEgress = async (proxyUrl: string | null) => {
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/browser-egress`, { proxyUrl });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  it("is applied to every browser the company opens, a saved login's own proxy wins, and none is applied once it is cleared", async () => {
    await setEgress(EGRESS);
    // The agent's browser: the proxy's address on the launch, its credentials answered over CDP and nowhere else.
    const first = await call("browser_start", { url: "https://example.com/" });
    expect(first.status, first.message).toBe("ok");
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://gateway.example.net:3128");
    expect(JSON.stringify(chromium.state.launches)).not.toContain("egress-pass");
    expect(sent("Fetch.enable")).toHaveLength(1);
    await call("browser_end", { sessionId: first.result!.sessionId as string });

    // A login with a proxy of its own keeps it: the site tied that login to that address.
    const own = await (await ctx.request("POST", identitiesPath(), { name: "LinkedIn page", origins: ["https://www.linkedin.com"], proxyUrl: "http://proxy-user:proxy-pass@egress.example.net:8080" })).json();
    // The device probe the creation opened has no login yet, so it left through the company's.
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://gateway.example.net:3128");
    const ownSignIn = await ctx.request("POST", `${identitiesPath()}/${own.id}/sign-in`);
    // The body is read once. A read of a clone, and later of the answer itself, failed once in the full suite with
    // "Body has already been read".
    const ownWhere = (await ownSignIn.json()) as { taskId: string; browserId: string };
    expect(ownSignIn.status, JSON.stringify(ownWhere)).toBe(200);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://egress.example.net:8080");

    // A login with none takes the company's, for the sign-in and for the check alike.
    const plain = await (await ctx.request("POST", identitiesPath(), { name: "Channel", origins: ["https://www.youtube.com"] })).json();
    const plainSignIn = await ctx.request("POST", `${identitiesPath()}/${plain.id}/sign-in`);
    const plainWhere = (await plainSignIn.json()) as { taskId: string; browserId: string };
    expect(plainSignIn.status, JSON.stringify(plainWhere)).toBe(200);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://gateway.example.net:3128");
    await ctx.request("POST", `${identitiesPath()}/${plain.id}/check`);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://gateway.example.net:3128");

    // Cleared: the next browser leaves by no door in particular, and the login's own is still its own. A running
    // browser keeps the door it started with, so the sign-in browsers close first.
    for (const where of [ownWhere, plainWhere]) {
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${where.taskId}/browsers/${where.browserId}/control`, { action: "end" });
    }
    await setEgress(null);
    await ctx.request("POST", `${identitiesPath()}/${plain.id}/check`);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBeUndefined();
    const checked = await ctx.request("POST", `${identitiesPath()}/${own.id}/check`);
    expect(checked.status, await checked.text()).toBe(200);
    expect(chromium.state.launches.at(-1)!.proxyServer).toBe("http://egress.example.net:8080");
  });
});

/** D7: a self-hosted browser's minutes go to the ledger at the company's price, whole minutes at a time, once. */
describe("the meter", () => {
  const row = async (id: string) => (await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, id)))[0]!;
  const events = async () => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/cost-events`)).json()).items as Array<Record<string, unknown>>);
  const due = (id: string) => ctx.db.update(browserSessions).set({ nextPollAt: new Date(Date.now() - 1000) }).where(eq(browserSessions.id, id));
  const setPrice = async (pricePerMinuteCents: number) => {
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}`, { settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents } } });
    expect(res.status, await res.clone().text()).toBe(200);
  };

  it("books whole minutes at the company's price, once, nothing at price zero, and the last partial minute as a whole one at close", async () => {
    const { sessionId } = (await call("browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    // The clock starts when the row went running, which was just now.
    const flipped = await row(sessionId);
    expect(flipped.billedThroughAt).not.toBeNull();
    expect(Math.abs(flipped.billedThroughAt!.getTime() - Date.now())).toBeLessThan(5_000);
    // Open and running three minutes and twenty seconds ago: both clocks set back, because the row's are the
    // only clocks the meter reads, and a sweep on the real clock then sees a browser that has been open that long.
    const opened = new Date(Date.now() - 200_000);
    await ctx.db.update(browserSessions).set({ createdAt: opened, billedThroughAt: opened }).where(eq(browserSessions.id, sessionId));
    await due(sessionId);
    // The open-source default: price zero books nothing, and the clock does not move.
    await ctx.services.browsers.sweep();
    expect(await events()).toEqual([]);
    expect((await row(sessionId)).billedThroughAt!.getTime()).toBe(opened.getTime());

    await setPrice(5);
    await due(sessionId);
    await ctx.services.browsers.sweep();
    const booked = await events();
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({ provider: "self_hosted_browser", model: "chromium", costCents: 15, agentId: agent.id, taskId: task.id, status: "reported" });
    const after = await row(sessionId);
    // Forward by exactly the three minutes, not to now: the twenty seconds are still on the clock.
    expect(after.billedThroughAt!.getTime()).toBe(after.createdAt.getTime() + 180_000);
    expect(after.status).toBe("running");

    // A second sweep on the same minutes books nothing: twenty seconds is not a minute.
    await due(sessionId);
    await ctx.services.browsers.sweep();
    expect(await events()).toHaveLength(1);
    expect((await row(sessionId)).billedThroughAt!.getTime()).toBe(after.billedThroughAt!.getTime());

    // Close: the twenty seconds are a whole minute, under the next key.
    const ended = await call("browser_end", { sessionId });
    expect(ended.status, ended.message).toBe("ok");
    const all = await events();
    expect(all).toHaveLength(2);
    expect(all.reduce((sum, e) => sum + (e.costCents as number), 0)).toBe(20);
    const closed = await row(sessionId);
    expect(closed.status).toBe("closed");
    expect(closed.billedThroughAt!.getTime()).toBe(closed.createdAt.getTime() + 240_000);
    // The keys are the session and the minute's ordinal from the open, so the same minutes carry the same key
    // on every replica and a sweep that runs twice for them books nothing twice.
    const keys = (await ctx.db.select({ key: costEvents.idempotencyKey }).from(costEvents).where(eq(costEvents.companyId, companyId))).map((k) => k.key).sort();
    expect(keys).toEqual([`browser:${sessionId}:0`, `browser:${sessionId}:3`]);
    // Nothing more once closed, whatever the sweep does.
    await due(sessionId);
    await ctx.services.browsers.sweep();
    expect(await events()).toHaveLength(2);
    expect(JSON.stringify(await (await ctx.request("GET", `/api/v1/companies/${companyId}/costs/breakdown?by=provider`)).json())).toContain("self_hosted_browser");
  });

  it("counts from the moment the row went running, not from its insert, and a row that never got there books nothing", async () => {
    await setPrice(5);
    const { sessionId } = (await call("browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    // Inserted ten minutes ago (a pod that took its time), running for three: three minutes are the browser's.
    await ctx.db.update(browserSessions).set({ createdAt: new Date(Date.now() - 600_000), billedThroughAt: new Date(Date.now() - 180_000) }).where(eq(browserSessions.id, sessionId));
    await due(sessionId);
    await ctx.services.browsers.sweep();
    const booked = await events();
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({ costCents: 15 });
    await call("browser_end", { sessionId });

    // A launch the sweep gave up on: the row sat `starting` past the grace and is closed as gone, and nothing
    // of that time is booked, closing or not.
    let release!: () => void;
    chromium.state.holdLaunch = new Promise<void>((resolve) => (release = resolve));
    const starting = call("browser_start", { url: "https://example.com/" });
    while (chromium.state.launches.length < 2) await new Promise((r) => setTimeout(r, 5));
    const stuck = (await ctx.db.select().from(browserSessions).where(eq(browserSessions.status, "starting")))[0]!;
    expect(stuck.billedThroughAt).toBeNull();
    await ctx.db.update(browserSessions).set({ createdAt: new Date(Date.now() - 20 * 60_000) }).where(eq(browserSessions.id, stuck.id));
    await ctx.services.browsers.sweep(new Date(Date.now() + 11 * 60_000));
    expect((await row(stuck.id)).status).toBe("closed");
    expect((await events()).filter((e) => String(e.idempotencyKey).startsWith(`browser:${stuck.id}:`))).toEqual([]);
    release();
    await starting;
  });

  it("books the boss's own sign-in browser to nobody: no agent, no responsible user, never the company's id in a user's column", async () => {
    await setPrice(5);
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Channel", origins: ["https://www.youtube.com"] })).json();
    const go = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities/${created.id}/sign-in`)).json();
    const [session] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.taskId, go.taskId));
    expect(session!.agentId).toBeNull();
    await ctx.db.update(browserSessions).set({ billedThroughAt: new Date(Date.now() - 120_000) }).where(eq(browserSessions.id, session!.id));
    await due(session!.id);
    await ctx.services.browsers.sweep();
    const [event] = await ctx.db.select().from(costEvents).where(eq(costEvents.companyId, companyId));
    expect(event).toMatchObject({ agentId: null, responsibleUserId: null });
    expect(Number(event!.costCents)).toBe(10);
  });
});

/** D7: the hourly phase checks each allowed login a day after its last check, a few per company at a time. */
describe("the scheduled check of saved logins", () => {
  const identitiesPath = () => `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`;
  const make = async (name: string, origin: string) => (await (await ctx.request("POST", identitiesPath(), { name, origins: [origin] })).json()) as { id: string };
  const allow = (ids: string[]) => ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: ids, maxCostUsd: null });
  const stamp = (id: string, agoMs: number) => ctx.db.update(browserIdentities).set({ lastCheckedAt: new Date(Date.now() - agoMs) }).where(eq(browserIdentities.id, id));
  const checkedAt = async () => Object.fromEntries((await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.companyId, companyId))).map((r) => [r.id, r.lastCheckedAt?.getTime() ?? null]));
  const HOUR = 3600_000;

  it("checks a login last checked a day ago and one never checked, leaves one checked two hours ago and one the connection does not allow, on throwaway leases it releases", async () => {
    const stale = await make("Stale", "https://www.youtube.com");
    const fresh = await make("Fresh", "https://www.linkedin.com");
    const never = await make("Never", "https://example.org");
    const unlisted = await make("Unlisted", "https://example.net");
    await allow([stale.id, fresh.id, never.id]);
    await stamp(stale.id, 25 * HOUR);
    await stamp(fresh.id, 2 * HOUR);
    await stamp(unlisted.id, 48 * HOUR);
    // The four device probes the creations opened are not what this test counts.
    chromium.state.launches.length = 0;
    chromium.state.killed = 0;
    const leasesBefore = (await ctx.db.select().from(environmentLeases)).length;

    expect(await ctx.services.browsers.checkDueIdentities()).toBe(2);
    const stamped = await checkedAt();
    expect(Date.now() - stamped[stale.id]!).toBeLessThan(HOUR);
    expect(Date.now() - stamped[never.id]!).toBeLessThan(HOUR);
    expect(Date.now() - stamped[fresh.id]!).toBeGreaterThan(HOUR);
    expect(Date.now() - stamped[unlisted.id]!).toBeGreaterThan(24 * HOUR);
    // Two throwaway browsers, each closed again, each under a lease of its own that is released and names no session.
    expect(chromium.state.launches).toHaveLength(2);
    expect(chromium.state.killed).toBe(2);
    const leases = await ctx.db.select().from(environmentLeases);
    expect(leases.length - leasesBefore).toBe(2);
    expect(leases.every((l) => l.status === "released" && l.browserSessionId === null)).toBe(true);
    expect(await list()).toHaveLength(0);
    // Nothing is due for a day now: the next hour's run opens nothing.
    expect(await ctx.services.browsers.checkDueIdentities()).toBe(0);
    expect(chromium.state.launches).toHaveLength(2);
  });

  it("spreads the work: at most five per company per run, oldest first, the rest an hour later", async () => {
    const made: string[] = [];
    for (let i = 0; i < 7; i += 1) made.push((await make(`Login ${i}`, `https://site${i}.example.com`)).id);
    await allow(made);
    for (let i = 0; i < 7; i += 1) await stamp(made[i]!, (30 + i) * HOUR);
    chromium.state.launches.length = 0;
    expect(await ctx.services.browsers.checkDueIdentities()).toBe(5);
    expect(chromium.state.launches).toHaveLength(5);
    const first = await checkedAt();
    // The five least recently checked went first; the two freshest of the stale wait an hour.
    expect(made.filter((id) => Date.now() - first[id]! > HOUR)).toEqual([made[0], made[1]]);
    expect(await ctx.services.browsers.checkDueIdentities()).toBe(2);
    expect(Object.values(await checkedAt()).every((at) => Date.now() - at! < HOUR)).toBe(true);
    expect(await ctx.services.browsers.checkDueIdentities()).toBe(0);
  });
});

describe("the boss watches and takes over", () => {
  it("gets the live view as frames from this server, sends their own clicks and keys, and the idle clock follows", async () => {
    const { sessionId } = (await call("browser_start", { url: "https://example.com/" })).result as { sessionId: string };
    const row = (await list())[0]!;
    const viewer = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewer`)).json();
    // The live view is a socket on this server, with a ticket for the one browser it names.
    expect(viewer.url).toMatch(new RegExp(`^wss?://[^/]+/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/live\\?ticket=[0-9]{13}[.][a-f0-9]{32}[.][a-f0-9]{64}$`));

    const frames: ArrayBuffer[] = [];
    const seen = await ctx.services.browsers.watch(companyId, task.id, row.id, (frame) => frames.push(Buffer.from(frame.data, "base64").buffer as ArrayBuffer));
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The page as it is comes first, so a viewer that joins a still page is not left looking at nothing.
    expect(frames.length).toBeGreaterThan(0);
    seen();
    expect(sent("Page.startScreencast")).toHaveLength(1);

    const input = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/input`, { events: [{ type: "mouse", kind: "down", x: 10, y: 20 }, { type: "mouse", kind: "up", x: 10, y: 20 }, { type: "key", kind: "down", key: "a", code: "KeyA" }, { type: "text", text: "bc" }, { type: "wheel", x: 5, y: 5, deltaX: 0, deltaY: 120 }] });
    expect(input.status).toBe(204);
    expect(sent("Input.dispatchMouseEvent").filter((c) => c.params.type === "mousePressed").at(-1)!.params).toMatchObject({ x: 10, y: 20, button: "left" });
    expect(sent("Input.dispatchKeyEvent").at(-1)!.params).toMatchObject({ type: "keyDown", key: "a", text: "a" });
    expect(sent("Input.insertText").at(-1)!.params).toEqual({ text: "bc" });

    const resized = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewport`, { preset: "phone" });
    expect(resized.status).toBe(200);
    expect(sent("Emulation.setDeviceMetricsOverride").at(-1)!.params).toMatchObject({ width: 390, height: 844, mobile: true });

    await ctx.services.browsers.sweep(new Date(Date.now() + 11 * 60_000));
    expect((await list()).find((b) => b.sessionId === sessionId)).toMatchObject({ status: "running" });
    const [held] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, sessionId));
    expect(held!.handoffAt).toBeInstanceOf(Date);
    await ctx.services.browsers.closeAll();
    expect(host.get(sessionId)).toBeNull();
    const afterRestart = await ctx.services.browsers.page(companyId, task.id, row.id);
    expect(afterRestart.url).toBe("https://example.com/");
    expect(host.endpointOf(sessionId)?.targetId).toBe("t1");
    await ctx.services.browsers.control(companyId, task.id, row.id, "end");
    expect((await list()).find(b => b.sessionId === sessionId)?.status).toBe("closed");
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

/**
 * Part E, Task E5. On 2026-11-21 a server crash left an agent's Chromium running on a connection's profile, and the
 * new server lost track of it. 35 starts failed with "Chromium exited with 21", and the Producer asked the person to
 * close a browser they had not opened. On 2026-11-19 and 2026-11-21 agents at the limit asked the person to close one.
 */
describe("a browser the agents cannot start", () => {
  const settings = (maxOpen: number) => ({ disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen } });
  const setCap = async (maxOpen: number) => expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}`, { settings: settings(maxOpen) })).status).toBe(200);
  const ask = () => ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "questions", title: "Close a browser?", payload: { questions: [{ id: "q1", prompt: "Please close one open browser or raise the limit.", options: [{ id: "a", label: "Done" }, { id: "b", label: "Raise the limit" }] }] } }, key);
  /**
   * The browser was last used fifteen minutes ago, and it opened before that. A tab last watched it fifteen minutes ago.
   * With `runEnded`, it belongs to a task where the agent has no live run. Answers the browser's task.
   */
  const age = async (sessionId: string, { runEnded = true, watchedAt = new Date(Date.now() - 15 * 60_000) as Date | null } = {}) => {
    const long = new Date(Date.now() - 15 * 60_000);
    const earlier = runEnded ? ((await createTask(ctx, companyId, { title: "Read an older page", assignee: { kind: "agent", id: agent.id } })) as { id: string }).id : task.id;
    await ctx.db.update(browserSessions).set({ taskId: earlier, processProfileId: "another-team-profile", createdAt: long, updatedAt: long, idleDeadline: new Date(Date.now() - 5 * 60_000), watchedAt }).where(eq(browserSessions.id, sessionId));
    return earlier;
  };
  const isOpen = async (sessionId: string) => (await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, sessionId)))[0]!.status;

  it("finishes an admitted slow launch without returning a terminal tool timeout", async () => {
    let release!: () => void;
    chromium.state.holdLaunch = new Promise(resolve => { release = resolve; });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const starting = call("browser_start");
      await vi.waitFor(() => expect(chromium.state.launches).toHaveLength(1), { timeout: 10_000 });
      await vi.advanceTimersByTimeAsync(31_000);
      // Dialing the browser is already under its launcher's deadline. A failed tool response here would
      // leave Chromium starting after the caller was told the request had ended.
      await new Promise<void>(resolve => setImmediate(resolve));
      release();
      const response = await starting;
      expect(response.status, response.message).toBe("ok");
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it("reserves the final process slot once when two profiles start concurrently", async () => {
    await setCap(1);
    const base = `/api/v1/companies/${companyId}/tool-connections/${connection.id}`;
    const identity = await (await ctx.request("POST", `${base}/browser-identities`, { name: "Proxy login", origins: ["https://example.org"], proxyUrl: "http://proxy.example.org:3128" })).json();
    expect((await ctx.request("PUT", `${base}/browser-settings`, { allowedProfileIds: [identity.id], maxCostUsd: null })).status).toBe(200);
    const contender = await createTask(ctx, companyId, { title: "Use the proxy login", assignee: { kind: "agent", id: agent.id } });
    const contenderRun = await startRun(ctx, companyId, agent.id, contender.id);
    const contenderKey = boundAgent(agent.apiKey.token, contenderRun.id);
    const launches = chromium.state.launches.length;
    const attempts = await Promise.all([call("browser_start"), call("browser_start", { identityId: identity.id }, contenderKey)]);
    expect(attempts.map(attempt => attempt.status).sort()).toEqual(["ok", "waiting"]);
    expect(chromium.state.launches.length - launches).toBe(1);
    const live = await ctx.db.select().from(browserSessions).where(and(eq(browserSessions.companyId, companyId), inArray(browserSessions.status, ["running", "starting"])));
    expect(live).toHaveLength(1);
  });

  it("reserves a process for a device probe and lets a waiting task use the released slot", async () => {
    await setCap(1);
    let release!: () => void;
    chromium.state.holdLaunch = new Promise(resolve => { release = resolve; });
    const probing = ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`, { name: "Probe", origins: ["https://example.org"] });
    try {
      while (!chromium.state.launches.length) await new Promise(resolve => setTimeout(resolve, 10));
      expect(await call("browser_start")).toMatchObject({ status: "waiting", result: { reason: "browser_capacity" } });
      expect(chromium.state.launches).toHaveLength(1);
    } finally {
      release();
    }
    expect((await probing).status).toBe(201);
    expect((await call("browser_start")).status).toBe("ok");
    expect(chromium.state.launches).toHaveLength(2);
  });

  it("reclaims a pending probe reservation left by a crashed worker", async () => {
    await setCap(1);
    const placement = await ctx.services.environments.acquireForBrowser({ companyId, agentId: null, taskId: null, browserSessionId: null });
    await ctx.db.update(environmentLeases).set({ browserProbeProfileId: "abandoned-probe", expiresAt: new Date(0) }).where(eq(environmentLeases.id, placement.lease.id));
    expect(await call("browser_start")).toMatchObject({ status: "waiting" });
    await ctx.services.environments.reapLeases(new Date());
    await ctx.services.browsers.sweep();
    expect((await call("browser_start")).status).toBe("ok");
  });

  it("returns the same durable wait on two starts and wakes the task once after a missed release", async () => {
    await setCap(1);
    const holder = await createTask(ctx, companyId, { title: "Other team's existing browser" });
    const sessionId = newId();
    await ctx.db.insert(browserSessions).values({ id: sessionId, companyId, taskId: holder.id, connectionId: connection.id,
      provider: "self_hosted", status: "running", keepOpen: true, watchedAt: new Date() });
    const [first, again] = await Promise.all([call("browser_start"), call("browser_start")]);
    expect(first).toMatchObject({ status: "waiting", result: { reason: "browser_capacity", waitId: expect.any(String) } });
    expect(again.result).toEqual(first.result);
    expect(chromium.state.launches).toHaveLength(0);
    const [waitingTask] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(waitingTask!.blockedReasonCode).toBe("browser_capacity");
    await ctx.db.update(browserSessions).set({ status: "closed" }).where(eq(browserSessions.id, sessionId));
    await ctx.services.browsers.sweep();
    await ctx.services.browsers.sweep();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(wakes.filter(w => w.payload.browserCapacityWaitId === first.result!.waitId)).toHaveLength(1);
    const expired = new Date(Date.now() + 6 * 60_000);
    await ctx.services.browsers.sweep(expired);
    expect(await ctx.db.select().from(browserCapacityWaits)).toHaveLength(1);
    const [queued] = wakes.filter(w => w.payload.browserCapacityWaitId === first.result!.waitId);
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.id, queued!.id));
    await ctx.services.browsers.sweep(expired);
    await ctx.services.browsers.sweep(expired);
    const repaired = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(repaired.filter(w => w.payload.browserCapacityWaitId === first.result!.waitId)).toHaveLength(1);
    expect((await call("browser_start")).status).toBe("ok");
    const [resumed] = await ctx.db.select().from(runs).where(eq(runs.id, runId));
    expect(resumed!.marks.browserCapacityWaitId).toBeUndefined();
    const afterRetry = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(afterRetry.some(w => w.payload.browserCapacityWaitId === first.result!.waitId && ["pending", "deferred"].includes(w.status))).toBe(false);
    expect(await ctx.db.select().from(browserCapacityWaits)).toHaveLength(0);
  });

  it("admits just one distinct waiting profile when one process slot opens", async () => {
    await setCap(1);
    const holder = await createTask(ctx, companyId, { title: "Existing browser" });
    const heldId = newId();
    await ctx.db.insert(browserSessions).values({ id: heldId, companyId, taskId: holder.id, connectionId: connection.id,
      provider: "self_hosted", status: "running", keepOpen: true });
    const first = await call("browser_start");
    expect(first.status).toBe("waiting");

    const secondAgent = await hireAgent(ctx, companyId, { role: "engineer", name: "Another team member" });
    const team = await createTeam(ctx, companyId, { name: "Editorial", slug: "editorial", agentIds: [secondAgent.id] });
    const fn = await createBusinessFunction(ctx, companyId, { name: "Review", slug: "review", teamId: team.id });
    const secondTask = await createTask(ctx, companyId, { title: "Team review", businessFunctionId: fn.id, assignee: { kind: "agent", id: secondAgent.id } });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${secondAgent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
    await aProfile(ctx, companyId, { key: "editorial", name: "Editorial", defaultAction: "allow" }, { bindTo: secondAgent.id });
    const secondRun = await startRun(ctx, companyId, secondAgent.id, secondTask.id);
    const second = await (await ctx.request("POST", "/api/v1/agents/me/tools/flywheel_browser__browser_start/call", { arguments: {} }, boundAgent(secondAgent.apiKey.token, secondRun.id))).json();
    expect(second.status).toBe("waiting");
    await ctx.db.update(browserSessions).set({ status: "closed" }).where(eq(browserSessions.id, heldId));
    await Promise.all([ctx.services.browsers.sweep(), ctx.services.browsers.sweep()]);
    const queue = await ctx.db.select().from(browserCapacityWaits);
    expect(queue.filter(w => w.reservedUntil).map(w => w.id)).toEqual([first.result!.waitId]);
    expect(queue.filter(w => !w.reservedUntil).map(w => w.id)).toEqual([second.result.waitId]);
  });

  async function strandAtLimit() {
    const fault = { kind: "browser_limit" as const, at: new Date().toISOString(), error: "limit reached", path: null };
    await finishRun(ctx, runId, { outcome: "no_progress" });
    await ctx.db.update(runs).set({ marks: { runtimeFault: fault } }).where(eq(runs.id, runId));
    await ctx.db.insert(toolInvocations).values({ id: newId(), companyId, taskId: task.id, agentId: agent.id, runId, connectionId: connection.id,
      status: "failed", argumentsHash: "old-call", argumentsSummary: { keys: ["url"], bytes: 32 }, errorCode: "timeout", toolName: "flywheel_browser__browser_start" });
    await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, runId, cause: "stranded", params: {} });
  }

  it("repairs only a matching stranded run and enqueues a single read-only verification", async () => {
    await strandAtLimit();
    await ctx.runtime.supervisor.sweep();
    await ctx.runtime.supervisor.sweep();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(wakes.filter(w => w.payload.browserVerificationOnly === true)).toHaveLength(1);
  });

  it("can repair a browser wait while task activity holds a foreign-key lock on the company", async () => {
    await strandAtLimit();
    const blocker = await findOpenBlocker(ctx.db, companyId, task.id);
    let repair: Promise<boolean> | undefined;
    try {
      await ctx.db.transaction(async tx => {
        await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).for("key share");
        repair = repairStrandedBrowser(ctx.db, ctx.services.wakes, blocker!);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const waiting = new Promise<string>(resolve => { timer = setTimeout(() => resolve("waiting for the company"), 3000); });
          expect(await Promise.race([repair, waiting])).toBe(true);
        } finally {
          clearTimeout(timer);
        }
      });
    } finally {
      await repair;
    }
  });

  it("preserves a human sign-in request on a stranded run with an otherwise repairable browser fault", async () => {
    await strandAtLimit();
    await ctx.db.insert(accessRequests).values({ id: newId(), companyId, account: "Studio", purpose: "Sign in", sourceRunId: runId });
    await ctx.runtime.supervisor.sweep();
    expect(await ctx.db.select().from(browserCapacityWaits)).toHaveLength(0);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(wakes.some(w => w.payload.browserVerificationOnly)).toBe(false);
    const [stalled] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(stalled!.blockedReasonCode).toBe("stranded");
  });

  it.each(["tool permission", "agent claim"] as const)("cancels a wait after the %s for browser_start is withdrawn", async gate => {
    await setCap(1);
    const holder = await createTask(ctx, companyId, { title: "Still browsing" });
    await ctx.db.insert(browserSessions).values({ id: newId(), companyId, taskId: holder.id, connectionId: connection.id,
      provider: "self_hosted", status: "running", keepOpen: true });
    expect((await call("browser_start")).status).toBe("waiting");
    if (gate === "agent claim") await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { revokedClaims: ["tools:use"] });
    else await ctx.services.toolPermissions.setPermission(ctx.db, { companyId, businessFunctionId: null, connectionId: connection.id, toolName: "browser_start", permission: "off", setBy: { kind: "person", id: ctx.operator.id } });
    await ctx.services.browsers.sweep();
    expect(await ctx.db.select().from(browserCapacityWaits)).toHaveLength(0);
  });

  it("removes a cancelled wait without booking a browser or waking the task", async () => {
    await setCap(1);
    const holder = await createTask(ctx, companyId, { title: "A kept browser" });
    await ctx.db.insert(browserSessions).values({ id: newId(), companyId, taskId: holder.id, connectionId: connection.id,
      provider: "self_hosted", status: "running", keepOpen: true });
    const response = await call("browser_start");
    expect(response.status).toBe("waiting");
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id));
    await ctx.services.browsers.sweep();
    expect(await ctx.db.select().from(browserCapacityWaits)).toHaveLength(0);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(wakes.filter(w => w.payload.browserCapacityWaitId === response.result!.waitId)).toHaveLength(0);
  });

  it("at the limit, closes a browser nobody uses and no tab watches, then starts", async () => {
    await setCap(1);
    const first = await call("browser_start", { url: "https://example.com/" });
    expect(first.status, first.message).toBe("ok");
    await age(first.result!.sessionId as string);
    const second = await call("browser_start", { url: "https://example.com/" });
    expect(second.status, second.message).toBe("ok");
    const [closed] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, first.result!.sessionId as string));
    expect(closed).toMatchObject({ status: "closed", error: "Closed to make room for another browser" });
  });

  it("keeps every tab when an idle process also holds a human handoff", async () => {
    await setCap(1);
    const first = await call("browser_start");
    const idleId = first.result!.sessionId as string;
    const previousTask = await age(idleId);
    const handoffId = newId();
    await ctx.db.insert(browserSessions).values({
      id: handoffId, companyId, taskId: previousTask, agentId: agent.id, connectionId: connection.id,
      processProfileId: "another-team-profile", provider: "self_hosted", status: "running", handoffAt: new Date(),
    });
    expect(await call("browser_start")).toMatchObject({ status: "waiting", result: { reason: "browser_capacity" } });
    expect(await isOpen(idleId)).toBe("running");
    expect(await isOpen(handoffId)).toBe("running");
    expect(sent("Target.closeTarget")).toHaveLength(0);
    expect(chromium.state.killed).toBe(0);
  });

  it("at the limit, never closes the browser of a live run, however long since its last call", async () => {
    await setCap(1);
    const first = await call("browser_start", { url: "https://example.com/" });
    await age(first.result!.sessionId as string, { runEnded: false });
    const refused = await call("browser_start", { url: "https://example.com/" });
    expect(refused).toMatchObject({ status: "waiting", result: { reason: "browser_capacity" } });
    expect(await isOpen(first.result!.sessionId as string)).toBe("running");
  });

  it("at the limit, counts a browser with no stored watch time as watched for ten minutes after the server starts", async () => {
    // Evaluate the grace window relative to this service's startup, independent of suite duration.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(startupTime + 5 * 60_000);
    try {
      await setCap(1);
      const first = await call("browser_start", { url: "https://example.com/" });
      await age(first.result!.sessionId as string, { watchedAt: null });
      const refused = await call("browser_start", { url: "https://example.com/" });
      expect(refused).toMatchObject({ status: "waiting", result: { reason: "browser_capacity" } });
      expect(await isOpen(first.result!.sessionId as string)).toBe("running");
    } finally { vi.useRealTimers(); }
  });

  it("at the limit with a watched browser, says the server starts it when one closes, and the run cannot ask the boss", async () => {
    await setCap(1);
    const first = await call("browser_start", { url: "https://example.com/" });
    const watched = (await list())[0]!;
    const earlier = await age(first.result!.sessionId as string);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${earlier}/browsers/${watched.id}/presence`)).status).toBe(200);
    // The watch is on the row, so a restarted server and every replica see it.
    expect((await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, first.result!.sessionId as string)))[0]!.watchedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    const refused = await call("browser_start", { url: "https://example.com/" });
    expect(refused).toMatchObject({ status: "waiting", result: { reason: "browser_capacity" } });

  });

  it("names what holds the profile, and the agent never reads the exit code", async () => {
    chromium.state.profileInUse = true;
    const refused = await call("browser_start", { url: "https://example.com/" });
    expect(refused).toMatchObject({ status: "failed", message: expect.stringContaining(PROFILE_HELD) });
    expect(refused.message).not.toMatch(/\b21\b/);
    expect((await ask()).status).toBe(409);
  });

  it("says the boss has the browser open when the boss's watched browser holds the profile", async () => {
    // The person's sign-in browser runs on this connection, in a process this server does not hold, and a tab watches it.
    const sessionId = newId();
    await ctx.db.insert(browserSessions).values({ id: sessionId, companyId, taskId: task.id, agentId: null, connectionId: connection.id, identityId: null, provider: "self_hosted", providerSessionId: null, status: "running", idleDeadline: null, nextPollAt: new Date(Date.now() + 3_600_000) });
    // With no watch time on the row, the profile is not said to be the person's.
    chromium.state.profileInUse = true;
    expect((await call("browser_start", { url: "https://example.com/" })).message).toContain(PROFILE_HELD);
    chromium.state.profileInUse = false;
    const instanceId = newId();
    await ctx.db.insert(browserInstances).values({ id: instanceId, companyId, sessionId, providerBrowserId: `local:${sessionId}`, status: "active", expiresAt: null });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${instanceId}/presence`)).status).toBe(200);
    chromium.state.profileInUse = true;
    const refused = await call("browser_start", { url: "https://example.com/" });
    expect(refused).toMatchObject({ status: "failed", message: expect.stringContaining(PERSON_HOLDS_PROFILE) });
  });

  it("checks a row marked no longer running against its process, on the session's own folders", async () => {
    const started = await call("browser_start", { url: "https://example.com/" });
    const sessionId = started.result!.sessionId as string;
    // The server lost its handle, as a new server has none for the old one's browser.
    await host.get(sessionId)!.close();
    await ctx.db.update(browserSessions).set({ endpointRef: null }).where(eq(browserSessions.id, sessionId));
    const status = await call("browser_status", { sessionId });
    expect(status.status).toBe("failed");
    expect(chromium.state.reaps).toContainEqual({ profileIds: [chromium.state.launches.at(-1)!.profileId], sessionIds: [sessionId] });
  });

  it("looks for left-over browsers that started before this server, at start", async () => {
    await ctx.services.browsers.reapLeftovers(1_000);
    expect(chromium.state.reaps).toContainEqual({ startedBefore: 1_000 });
  });
});

it("guards a configured delivery form in a conversation browser while allowing research in the same account", async () => {
  const team = await createTeam(ctx, companyId, { name: "Client service", slug: "service", leadAgentId: agent.id, agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Reports", slug: "reports",
    deliverableTypes: [{ key: "report", label: "Report", isDeliverable: true, fields: [] }] });
  const typeId = fn.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, typeId, [{ key: "write", ownerAgentId: agent.id }, { key: "deliver", ownerAgentId: agent.id }]);
  const [stage] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.key, "deliver")));
  const identityId = newId(), origin = "https://example.com";
  await ctx.db.insert(browserIdentities).values({ id: identityId, companyId, teamId: team.id, connectionId: connection.id, origins: [origin],
    name: "Client portal", checkUrl: origin, status: "signed_in", hasState: true, device: { userAgent: "Chrome", width: 1280, height: 720, timezone: "UTC", locale: "en" } });
  const alias = newId();
  await ctx.db.insert(browserIdentities).values({ id: alias, companyId, teamId: team.id, connectionId: connection.id, origins: [origin],
    name: "Same team browser profile", checkUrl: origin, status: "signed_in", hasState: true, device: { userAgent: "Chrome", width: 1280, height: 720, timezone: "UTC", locale: "en" } });
  await ctx.db.insert(browserSettings).values({ companyId, connectionId: connection.id, allowedProfileIds: [identityId, alias] })
    .onConflictDoUpdate({ target: browserSettings.connectionId, set: { allowedProfileIds: [identityId, alias] } });
  await installEvidencePolicy(ctx.db, { companyId, businessFunctionId: fn.id, typeId, stageId: stage!.id, expectedVersion: 0,
    reason: "Only the approved report may be sent to the portal.", key: "client-receipt", definition: {
      fields: [{ name: "status", kind: "text" }], identityFields: ["status"], acceptedValues: { status: "draft" }, reporter: "stage_owner", requireApproval: true,
      delivery: { operation: "upload_draft", destination: origin, account: "account-74", browser: { identityId, formUrl: origin + "/reports/new",
        bodyField: "Body", submitButton: "Save draft", accountMarker: "74", statusMarker: "draft", receiptPathPrefix: "/drafts/",
        accountSelector: "#account", statusSelector: "#status", savedBodySelector: "#body" } },
    } });
  for (const args of [{ identityId }, { identityId: alias }, {}]) {
    const opened = await call("browser_start", { url: origin + "/reports/new", ...args });
    expect(opened.status, opened.message).toBe("ok");
    const sessionId = opened.result!.sessionId;
    const before = sent("Input.dispatchMouseEvent").length;
    expect((await call("browser_click", { sessionId, ref: "e1" })).message).toContain("browser_deliver_revision");
    expect((await call("browser_upload", { sessionId, paths: ["/unrelated"] })).message).toContain("browser_deliver_revision");
    expect(sent("Input.dispatchMouseEvent")).toHaveLength(before);
    expect((await call("browser_navigate", { sessionId, url: origin + "/analytics" })).status).toBe("ok");
    expect((await call("browser_click", { sessionId, ref: "e1" })).status).toBe("ok");
    await call("browser_end", { sessionId });
  }
});

it.each([
  ["supplier", "https://example.com", "https://example.com/ledger", "https://example.com/ledger"],
  ["googleanalytics", "https://analytics.google.com", "articles.example", "https://analytics.google.com/analytics/web/#/a123p456/reports/explorer?r=all-pages-and-screens"],
])("lets a taskless access verifier inspect %s after the source task finishes", async (service, origin, resourceId, reportUrl) => {
  const identity = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-identities`,
    { name: "Supplier ledger", origins: [origin] })).json();
  await ctx.db.insert(browserSettings).values({ companyId, connectionId: connection.id, allowedProfileIds: [identity.id] })
    .onConflictDoUpdate({ target: browserSettings.connectionId, set: { allowedProfileIds: [identity.id] } });
  await ctx.db.update(browserIdentities).set({ status: service === "googleanalytics" ? "unknown" : "signed_in", hasState: true }).where(eq(browserIdentities.id, identity.id));
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use", "tools:request"] });
  const ask = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", { identity: service, account: "Supplier ledger",
    origins: [], purpose: "Read balances", target: { ...(service === "supplier" && { serviceOrigin: origin }), name: "Ledger", resourceId, operation: "read", requiredAccount: { identityId: identity.id } },
    draft: { subject: "Ledger access", body: "Can I read balances?", deliveryKey: newId() } }, key)).json();
  const path = `/api/v1/companies/${companyId}/mailbox/conversations/${ask.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, task.id));
  expect((await ctx.request("POST", path + "/reply", { expectedAttemptId: currentAttemptId, deliveryKey: newId(), body: "Use the existing login" })).status).toBe(200);
  const [wake] = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, agent.id), eq(agentWakeupRequests.reason, "question_answered")));
  const check = await startRun(ctx, companyId, agent.id, null);
  const verifier = boundAgent(agent.apiKey.token, check.id);
  expect((await call("browser_start", { identityId: identity.id, url: origin }, verifier)).status).toBe("failed");
  await ctx.db.update(runs).set({ wakeId: wake!.id }).where(eq(runs.id, check.id));
  expect((await call("browser_start", { identityId: newId(), url: origin }, verifier)).status).toBe("failed");
  const opened = await call("browser_start", { url: origin }, verifier);
  expect(opened.status, opened.message).toBe("ok");
  const sessionId = opened.result!.sessionId;
  expect((await call("browser_status", { sessionId })).status).toBe("denied");
  expect((await call("browser_navigate", { sessionId, url: "https://other.example/" }, verifier)).status).toBe("failed");
  expect((await call("browser_upload", { sessionId, paths: ["/other"] }, verifier)).status).toBe("failed");
  expect((await call("browser_navigate", { sessionId, url: reportUrl }, verifier)).status).toBe("ok");
  const read = await call("browser_read", { sessionId, resourceId }, verifier);
  expect(read.status, read.message).toBe("ok");
  const [settled] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, ask.id));
  expect(settled).toMatchObject({ status: "connected", lastCheck: { identityId: identity.id, observed: resourceId } });
  expect((await call("browser_end", { sessionId }, verifier)).status).toBe("ok");
  expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.status).toBe("done");
});
