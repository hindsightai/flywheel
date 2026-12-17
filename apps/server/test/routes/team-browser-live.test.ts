import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_BROWSER_IDENTITY, type ToolConnection } from "@hindsightai/shared";
import { eq, sql } from "drizzle-orm";
import { agentWakeupRequests, browserSessions } from "@hindsightai/db";
import { expect, it } from "vitest";
import { createLogger } from "../../src/log";
import { createLocalChromiumLauncher } from "../../src/services/browser-launcher";
import { createLocalBrowserHost } from "../../src/services/browser-local";
import { connectCdp } from "../../src/services/cdp";
import { createChromiumLauncher, findChromium } from "../../src/services/chromium";
import { aProfile, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext } from "../support/harness";

const binary = findChromium();

it.skipIf(process.env.FLYWHEEL_LIVE_CHROMIUM !== "1" || !binary).each(["new", "upgraded"] as const)("three Video tasks share one signed-in Chromium on a %s installation", async install => {
  const dataDir = await mkdtemp(join(tmpdir(), "flywheel-team-browser-"));
  const chromium = createChromiumLauncher(binary!);
  let launches = 0;
  const launcher = createLocalChromiumLauncher({ dataDir, chromium: async options => {
    launches++;
    return chromium(options);
  } });
  const host = createLocalBrowserHost({ log: createLogger("error"), launcher, connect: connectCdp, allowPrivateUrls: true });
  const site = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    if (req.url === "/login") {
      res.setHeader("Set-Cookie", "account=video; HttpOnly; Path=/; Max-Age=3600");
      res.end("<title>Video sign-in</title><script>localStorage.setItem('channel','Video')</script>");
    } else {
      const signedIn = req.headers.cookie === "account=video";
      res.end(`<title>Checking</title><script>document.title = ${signedIn} && localStorage.getItem('channel') === 'Video' ? 'Video channel' : 'Signed out'</script>`);
    }
  });
  await new Promise<void>(resolve => site.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const ctx = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "team_browser_live", browserLocal: host });
  const restartedHost = createLocalBrowserHost({ log: createLogger("error"), launcher, connect: connectCdp, allowPrivateUrls: true });
  const restarted = install === "upgraded"
    ? await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "team_browser_live", browserLocal: restartedHost })
    : null;
  try {
    const company = await createCompany(ctx);
    const base = `/api/v1/companies/${company.id}`;
    expect((await ctx.request("POST", `${base}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" })).status).toBe(200);
    const connections = (await (await ctx.request("GET", `${base}/tool-connections`)).json()).items as ToolConnection[];
    const connection = connections.find(c => c.applicationKey === "flywheel_browser")!;
    await ctx.request("POST", `${base}/tool-connections/${connection.id}/grants`, { kind: "organization" });
    async function makeTeam(name: string) {
      const agent = await hireAgent(ctx, company.id, { role: "engineer", name });
      await ctx.request("PATCH", `${base}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
      await aProfile(ctx, company.id, { key: name, name, defaultAction: "allow" }, { bindTo: agent.id });
      const team = await createTeam(ctx, company.id, { name, slug: name, agentIds: [agent.id] });
      const fn = await createBusinessFunction(ctx, company.id, { name, slug: name, teamId: team.id });
      return async (title: string) => {
        const task = await createTask(ctx, company.id, { title, businessFunctionId: fn.id, assignee: { kind: "agent", id: agent.id } });
        const run = await startRun(ctx, company.id, agent.id, task.id);
        const key = boundAgent(agent.apiKey.token, run.id);
        const call = async (tool: string, args: Record<string, unknown> = {}) => (await ctx.request(
          "POST", `/api/v1/agents/me/tools/flywheel_browser__${tool}/call`, { arguments: args }, key,
        )).json();
        return {
          taskId: task.id as string,
          async start(): Promise<string> {
            const result = await call("browser_start");
            expect(result, JSON.stringify(result)).toMatchObject({ status: "ok" });
            return result.result.sessionId;
          },
          async wait(): Promise<string> {
            const result = await call("browser_start");
            expect(result).toMatchObject({ status: "waiting", result: { reason: "browser_capacity", waitId: expect.any(String) } });
            return result.result.waitId;
          },
          async end(sessionId: string) {
            expect(await call("browser_end", { sessionId })).toMatchObject({ status: "ok" });
          },
        };
      };
    }
    const video = await makeTeam("video");
    if (install === "upgraded") {
      // Sign in on the pre-upgrade connection directory, shut Chrome down, then apply the real adoption SQL.
      const old = await host.open("legacy", { width: 1024, height: 700, launcher, profileId: `connection-${connection.id}` });
      await old.navigate(`${url}/login`);
      await old.close();
      launches = 0;
      await ctx.db.execute(sql`ALTER TABLE flywheel.browser_settings DROP COLUMN profile_mappings`);
      const migration = await readFile(new URL("../../../../packages/db/migrations/0165_team_browser_profiles.sql", import.meta.url), "utf8");
      for (let pass = 0; pass < 2; pass++) await ctx.db.transaction(async tx => {
        for (const statement of migration.split("--> statement-breakpoint")) await tx.execute(sql.raw(statement));
      });
    }
    const starts = [];
    for (const title of ["Read Studio", "Review video", "Check channel"]) starts.push(await video(title));
    const sessions = await Promise.all(starts.map(task => task.start()));
    expect(launches).toBe(1);
    const targets = sessions.map(id => host.endpointOf(id)?.targetId);
    expect(targets.every(Boolean)).toBe(true);
    expect(new Set(targets).size).toBe(3);
    if (install === "upgraded") expect((await host.get(sessions[0]!)!.navigate(url)).title).toBe("Video channel");
    await host.get(sessions[0]!)!.navigate(`${url}/login`);
    expect((await host.get(sessions[1]!)!.navigate(url)).title).toBe("Video channel");
    expect((await host.get(sessions[0]!)!.snapshot()).title).toBe("Video sign-in");
    const other = await (await makeTeam("editorial"))("Read channel");
    const otherId = await other.start();
    expect(launches).toBe(2);
    expect((await host.get(otherId)!.navigate(url)).title).toBe("Signed out");
    const queued = await (await makeTeam("research"))("Review the sources");
    const [waitId, duplicate] = await Promise.all([queued.wait(), queued.wait()]);
    expect(duplicate).toBe(waitId);
    const recoveryWakes = async () => (await ctx.db.select().from(agentWakeupRequests)
      .where(eq(agentWakeupRequests.taskId, queued.taskId))).filter(wake => wake.payload.browserCapacityWaitId === waitId);
    expect(await recoveryWakes()).toHaveLength(0);
    if (restarted) {
      const sessionId = sessions[0]!;
      const [row] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, sessionId));
      await ctx.services.browsers.input(company.id, row!.taskId, sessionId, [{ type: "mouse", kind: "move", x: 15, y: 15 }]);
      // A live local browser inherited on upgrade has its endpoint in the vault but no recorded host.
      await ctx.db.update(browserSessions).set({ processHost: null }).where(eq(browserSessions.id, sessionId));
      expect((await restarted.services.browsers.page(company.id, row!.taskId, sessionId)).title).toBe("Video sign-in");
      await starts[0]!.end(sessionId);
      expect((await restarted.services.browsers.page(company.id, row!.taskId, sessionId)).title).toBe("Video sign-in");
      await restarted.services.browsers.control(company.id, row!.taskId, sessionId, "end");
    } else {
      await starts[0]!.end(sessions[0]!);
    }
    expect((await host.get(sessions[1]!)!.snapshot()).title).toBe("Video channel");
    expect(await recoveryWakes()).toHaveLength(0);
    for (const index of [1, 2]) await starts[index]!.end(sessions[index]!);
    await ctx.services.browsers.sweep();
    expect(await recoveryWakes()).toHaveLength(1);
    const admitted = await queued.start();
    expect((await host.get(admitted)!.navigate(url)).title).toBe("Signed out");
    await queued.end(admitted);
    const reopened = await starts[0]!.start();
    expect((await host.get(reopened)!.navigate(url)).title).toBe("Video channel");
  } finally {
    await restartedHost.closeAll();
    await restarted?.close();
    await host.closeAll();
    await ctx.close();
    await new Promise<void>(resolve => site.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}, 120_000);
