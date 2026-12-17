import { serve } from "@hono/node-server";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { describeError } from "@hindsightai/shared";
import { startWorker, startDistributedScheduler, assertDistributedUpgradeDrained } from "./runtime/distributed";
import { createDatabase, pendingMigrations } from "@hindsightai/db";
import { createFakeHindsight, createRealHindsight, health as hindsightHealth } from "@hindsightai/hindsight-client";
import { createAdapterRegistry } from "./adapters/registry";
import { createApp, createServices } from "./app";
import { identityResolver, localOperator } from "./auth/current-user";
import { loadConfig, ConfigError } from "./config";
import { createDb } from "./db/client";
import { migrateOnBoot } from "./db/migrate-on-boot";
import { createLogger } from "./log";
import { hindsightPing } from "./routes/health";
import { reconcileAccessRequestsOnBoot } from "./services/access-request-reconciliation";
import { repairLegacyReviewReplies } from "./services/legacy-review-replies";
import { ensureDefaultRulesOfEveryOrganization } from "./services/guardrail-rules";
import { defaultSlots } from "./slots/defaults";
import { loadSlots, SlotLoadError } from "./slots/loader";

export async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const role = config.processRole ?? "all";
  const log = createLogger(config.logLevel);
  const db = createDb(config.databaseUrl);
  const database = createDatabase(db.sql);
  // Task 7.1: the slots load before anything touches the database, so a wrong variable stops boot at once.
  let loadedSlots;
  try {
    loadedSlots = await loadSlots({
      env: process.env,
      context: { db: database, log },
      defaults: defaultSlots({ hindsightUrl: config.hindsightUrl, hindsightApiKey: config.hindsightApiKey, operator: localOperator(database) }),
    });
  } catch (err) {
    if (err instanceof SlotLoadError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  for (const slot of loadedSlots.loaded) log.info(`the ${slot} slot comes from FLYWHEEL_${slot}_EXTENSION=${process.env[`FLYWHEEL_${slot}_EXTENSION`]}`);
  // The code and the database agree before the first query; see migrate-on-boot.ts for the day they did not.
  // The default identity has one person, and the start adds that person to a database with none. An identity
  // extension gives its own people, so the start adds nobody then.
  try {
    if (role === "all" || role === "migrate") {
      await migrateOnBoot({ database, sql: db.sql, log, dir: process.env.FLYWHEEL_MIGRATIONS_DIR, seedPerson: !loadedSlots.loaded.has("IDENTITY") });
    } else if ((await pendingMigrations(database, { dir: process.env.FLYWHEEL_MIGRATIONS_DIR })).length) {
      throw new Error("Pending database migrations. Run the migrate role before starting replicas.");
    }
  } catch (err) {
    log.error("the database could not be migrated; refusing to start against a schema the code does not match", { error: describeError(err) });
    process.exit(1);
  }
  // Spec §7: provisioning is real unless asked otherwise. While Hindsight is down the real client answers 502
  // hindsight_unavailable and the shell shows the banner; nothing is simulated behind the operator's back.
  const hindsight =
    config.hindsightMode === "fake"
      ? createFakeHindsight()
      : createRealHindsight({ baseUrl: config.hindsightUrl, apiKey: config.hindsightApiKey });
  if (config.hindsightMode === "fake") {
    log.warn("FLYWHEEL_HINDSIGHT_MODE=fake: the banks are simulated in memory; no bank is created in Hindsight");
  } else {
    void hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }).then((probe) => {
      if (probe.ok) log.info(`Hindsight reachable at ${config.hindsightUrl}`, { latencyMs: probe.latencyMs });
      else log.warn(`Hindsight unreachable at ${config.hindsightUrl} (${probe.error}); a team create answers 502 until it is up; run \`flywheel doctor\``);
    });
  }
  // Built once: the fake harness exists outside production (and whenever FLYWHEEL_FAKE_ADAPTER=1 asks for it).
  const registry = createAdapterRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production", preferFake: config.fakeAdapter });
  const guard = role === "api" ? createDb(config.databaseUrl, { maxConnections: 3 }) : undefined;
  const deps = {
    runGuardDb: guard ? createDatabase(guard.sql) : undefined,
    log,
    db: database,
    sql: db.sql,
    hindsight,
    /*
     * The IDENTITY slot. Its default returns the seeded person, the Boss, with no credential. Open source has no
     * registration and no sign-in. A deployment that needs sign-in names its own IDENTITY slot.
     */
    currentUser: identityResolver(loadedSlots.slots.IDENTITY),
    slots: loadedSlots.slots,
    provides: loadedSlots.provides,
    registry,
    pingPostgres: () => db.ping(),
    pingHindsight: hindsightPing(config, hindsightHealth),
  };
  const services = createServices({ config, deps });
  // Every agent reads its methods from the shipped skills, and a new organization gets them when it is made.
  try {
    log.info("the shipped skills are read", { skills: services.skills.readCatalogAtStart() });
  } catch (err) {
    log.error("the shipped skills cannot be read; refusing to start", { error: describeError(err) });
    process.exit(1);
  }
  const app = createApp({ config, deps, services });
  if (role === "migrate") await assertDistributedUpgradeDrained(database);
  if (role === "all" || role === "migrate") {
    // The migration job finishes every bootstrap step before its rollout can proceed.
    // Single-host startup keeps the original best-effort background backfills.
    const bootstrap = async (label: string, work: () => Promise<unknown>, background = false) => {
      if (role === "migrate") { await work(); return; }
      const task = work().catch((err) => log.error(label, { error: describeError(err) }));
      if (!background) await task;
    };
    await bootstrap("could not repair answered access requests", async () => {
      const counts = await reconcileAccessRequestsOnBoot(database, services.requestThreadMutations.reconcileAccessRequests);
      if (counts.inspected) log.info("Inspected pending access requests", counts);
    });
    const reviewRepairs = await repairLegacyReviewReplies(database, services.interactions);
    if (reviewRepairs.repaired) log.info("Closed legacy approvals awaiting an agent response", { count: reviewRepairs.repaired });
    if (reviewRepairs.ambiguous.length) log.warn("Could not match historical replies to their decisions", { threadIds: reviewRepairs.ambiguous });
    await bootstrap("could not make the first organization", () => services.companies.ensureFirst(), true);
    await bootstrap("could not create local environments", () => services.environments.ensureLocalForAllCompanies(), true);
    await bootstrap("could not record the running version", () => services.instance.recordVersionOnBoot(), true);
    await bootstrap("could not upgrade catalog metrics", () => services.solutions.upgradeInstalledMetrics());
    await bootstrap("could not recount the count measures", () => services.facts.recountOnBoot(), true);
    await bootstrap("could not create the kept routines", () => services.keptRoutines.ensureAll(), true);
    await bootstrap("could not update the shipped skills", () => services.skills.bringUpToShippedAll());
    await bootstrap("could not give the leads their skills", () => services.skills.giveLeadSkillsAll());
    await bootstrap("could not give the stages their skills", () => services.skills.giveStageSkillsAll());
    await bootstrap("could not update the catalog stage overviews", () => services.solutions.upgradeStageOverviews());
    await ensureDefaultRulesOfEveryOrganization(database, services.rules, log);
  }
  if (role === "migrate") {
    await db.close();
    log.info("Database migration and bootstrap completed");
    return;
  }
  if (role === "all") {
    void services.plugins.startEnabled().catch((err) => log.error("could not start plugins", { error: describeError(err) }));
    void services.toolCatalogStart.run().catch((err) => log.error("could not refresh tool catalogs", { error: describeError(err) }));
    const bootedAt = Date.now() - Math.ceil(process.uptime() * 1000);
    await app.browsers.reapLeftovers(bootedAt).catch((err) => log.error("left-over browsers could not be killed", { error: describeError(err) }));
  }
  const publicApi = role === "api" || role === "all";
  const expireMcpDrafts = () => services.customMcp.expire().catch(() => log.error("Could not expire custom MCP setup drafts"));
  if (publicApi) void expireMcpDrafts();
  const draftCleanup = publicApi ? setInterval(expireMcpDrafts, 60_000).unref() : null;
  const server = serve({ fetch: publicApi ? app.fetch : (request) => {
    if (request.method === "GET" && new URL(request.url).pathname === "/api/v1/health") return app.fetch(request);
    return new Response(null, { status: 404 });
  }, port: config.serverPort, hostname: config.serverHost }, (info) => {
    log.info(`flywheel server listening on http://${info.address}:${info.port}`, { port: info.port, host: config.serverHost });
  });
  // The live browser view is a socket on this same server; anything else asking to upgrade is turned away.
  server.on("upgrade", (request, socket, head) => {
    if (publicApi && app.live.upgrade(request, socket, head)) return;
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });
  let closing = false;
  let stopRole: (() => void | Promise<void>) | undefined;
  if (config.runtime === "on" && role === "worker") {
    stopRole = startWorker(database, app.runtime, log, config.workerLeaseMs ?? 30_000, () => process.kill(process.pid, "SIGTERM"));
  } else if (config.runtime === "on" && role === "scheduler") {
    stopRole = startDistributedScheduler(db.sql, database, app.runtime, log, config.runtimeTickMs);
  } else if (config.runtime === "on" && role === "all") {
    await once(server, "listening");
    // Runs this process left running when it last died are failed as `orphaned` (retried once) before anything new is claimed.
    void app.runtime.recovery
      .reconcileOrphans()
      .catch((err) => log.error("orphan reconciliation failed", { error: describeError(err) }))
      .then(() => {
        if (closing) return;
        app.runtime.start();
        log.info("runtime scheduler started", { tickMs: config.runtimeTickMs });
      });
  } else if (config.runtime === "off") {
    log.warn("FLYWHEEL_RUNTIME=off: the scheduler is not running; assigned agents will not wake");
  }

  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const force = setTimeout(() => process.exit(1), 5000);
    force.unref();
    try {
      await stopRole?.();
      if (draftCleanup) clearInterval(draftCleanup);
      app.runtime.stop();
      await Promise.all([services.slackInboxWorker.stopDelivery(), services.workMemoryDelivery.stopDelivery(), services.feedbackDecisions.stopDelivery()]);
      // Each agent runs in its own process group and outlives the server unless the server ends it. The runs go
      // first, because an agent uses the tool servers and the browsers that close below.
      const stopped = await app.runtime.executor.stopForShutdown({ termMs: 2500, killMs: 1000 });
      if (stopped > 0) log.info("Shutdown ended live harnesses", { runs: stopped, role });
      // Every local tool server this process started is this process's responsibility: stop them before the
      // socket closes, so a restart never leaves an orphaned child holding a credential on its environment.
      await app.toolRuntime.stopAll().catch(() => undefined);
      // And every browser it opened: closed through the service so each one's lease is released now, not found
      // by the next process's reaper behind a row its sweep had to mark closed first.
      if (role === "all") await app.browsers.closeAll().catch(() => undefined);
      else app.browsers.detachAll();
      await services.organizationEvents.stop();
      await app.runtime.bus.stop().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await guard?.close();
      await db.close();
    } catch (err) {
      log.error("Shutdown failed", { error: describeError(err) });
      process.exitCode = 1;
    } finally {
      clearTimeout(force);
      process.exit(process.exitCode ?? 0);
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// Only boot when run directly, so tests and tooling can import this module.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
