import { and, eq } from "drizzle-orm";
import { browserIdentities, browserSettings, businessFunctions, newId, tasks } from "@hindsight-os/db";
import { LOCAL_BROWSER_IDENTITY, LOCAL_BROWSER_TOOL_NAMES, type AgentTool, type ToolConnection } from "@hindsight-os/shared";
import { createLogger } from "../../src/log";
import type { BrowserLauncher } from "../../src/services/browser-launcher";
import { createLocalBrowserHost } from "../../src/services/browser-local";
import { sectionNamed } from "../runtime/prompt/base";
import { boundAgent, createCompany, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * 2026-11-30: the lead of an install of today said that a public page showed nothing without a browser. It asked
 * the boss for a new sign-in and never opened the browser. This suite shows what the install gives that lead.
 *
 * The suite opens no browser. The launcher answers an endpoint, and no test connects to it.
 */
let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  const launcher: BrowserLauncher = { kind: "local", launch: async () => ({ endpoint: { launcher: "local" as const, wsUrl: "ws://127.0.0.1:1/devtools/browser/fake", portable: false }, kill: async () => undefined }) };
  const connect = async () => {
    throw new Error("No browser opens in this suite");
  };
  ctx = await createTestContext({}, { databaseSuffix: "installbrowser", browserLocal: createLocalBrowserHost({ log: createLogger("error"), launcher, connect }) });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

/** The browser of this instance, connected as the Connectors page connects it, with a Google login that is signed in. */
async function aBrowserWithAGoogleLogin(): Promise<{ connectionId: string; identityId: string }> {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  const items = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[];
  const connectionId = items.find((row) => row.applicationKey === "hindsight_browser")!.id;
  const identityId = newId();
  await ctx.db.insert(browserIdentities).values({
    id: identityId,
    companyId,
    connectionId,
    name: "Google",
    origins: ["https://accounts.google.com"],
    checkUrl: "https://accounts.google.com/",
    device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
    hasState: true,
    status: "signed_in",
    statusDetail: "The boss signed in, and the page showed an account",
    lastSavedAt: new Date(),
    lastCheckedAt: new Date(),
  });
  // A sign-in that the person saves puts the saved login on this list.
  await ctx.db.insert(browserSettings).values({ connectionId, companyId, allowedProfileIds: [identityId], maxCostUsd: null });
  return { connectionId, identityId };
}

/** The YouTube entry, installed. The lead and its first task. */
async function theLeadOfAnInstall() {
  const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const [fn] = await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
  const lead = fn!.leadAgentId!;
  const [first] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeId, lead)));
  return { lead, taskId: first!.id };
}

describe("the lead of an install in an organization that has a browser with a saved login", () => {
  it("has each tool of the browser in its tool list, with the claims that list a tool and call a tool", async () => {
    await aBrowserWithAGoogleLogin();
    const { lead, taskId } = await theLeadOfAnInstall();
    const key = await ctx.services.keys.issueForAgent(companyId, lead, "test", "standing");
    const run = await startRun(ctx, companyId, lead, taskId);
    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, boundAgent(key.token, run.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const names = ((await res.json()) as { items: AgentTool[] }).items.map((tool) => tool.name);
    expect(names.sort()).toEqual(LOCAL_BROWSER_TOOL_NAMES.map((name) => `hindsight_browser__${name}`).sort());
    expect((await ctx.services.trust.get(companyId, lead)).effectiveClaims).toEqual(expect.arrayContaining(["tools:read", "tools:use"]));
  });

  it("reads the saved login with its id, its sites and its state from browser_profiles", async () => {
    const { identityId } = await aBrowserWithAGoogleLogin();
    const { lead, taskId } = await theLeadOfAnInstall();
    const key = await ctx.services.keys.issueForAgent(companyId, lead, "test", "standing");
    const run = await startRun(ctx, companyId, lead, taskId);
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/hindsight_browser__browser_profiles/call", { arguments: {} }, boundAgent(key.token, run.id));
    expect(await res.json()).toMatchObject({ status: "ok", result: { profiles: [{ id: identityId, name: "Google", origins: ["https://accounts.google.com"], status: "signed_in" }] } });
  });

  it("reads in the prompt of its first run that YouTube is reachable through the signed-in browser", async () => {
    await aBrowserWithAGoogleLogin();
    const { lead } = await theLeadOfAnInstall();
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_AGENT_ID === lead);
    expect(call, "a run of the lead").toBeDefined();
    expect(call!.env.HOS_AGENT_CLAIMS!.split(",")).toEqual(expect.arrayContaining(["tools:read", "tools:use"]));
    const section = sectionNamed(call!.prompt, "## Tools you can reach");
    expect(section).toContain("- Hindsight Browser: through the signed-in browser.");
    expect(section).toContain("- YouTube: video hosting, through the signed-in browser.");
  });
});
