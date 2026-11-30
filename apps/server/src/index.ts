import { serve } from "@hono/node-server";
import { pathToFileURL } from "node:url";
import { describeError } from "@hindsight-os/shared";
import { createDatabase } from "@hindsight-os/db";
import { createFakeHindsight, createRealHindsight, health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { createAdapterRegistry } from "./adapters/registry";
import { createApp, createServices } from "./app";
import { identityResolver, localOperator } from "./auth/current-user";
import { loadConfig, ConfigError } from "./config";
import { createDb } from "./db/client";
import { migrateOnBoot } from "./db/migrate-on-boot";
import { createLogger } from "./log";
import { hindsightPing } from "./routes/health";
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
  for (const slot of loadedSlots.loaded) log.info(`the ${slot} slot comes from HOS_${slot}_EXTENSION=${process.env[`HOS_${slot}_EXTENSION`]}`);
  // The code and the database agree before the first query; see migrate-on-boot.ts for the day they did not.
  // The default identity has one person, and the start adds that person to a database with none. An identity
  // extension gives its own people, so the start adds nobody then.
  try {
    await migrateOnBoot({ database, sql: db.sql, log, dir: process.env.HOS_MIGRATIONS_DIR, seedPerson: !loadedSlots.loaded.has("IDENTITY") });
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
    log.warn("HOS_HINDSIGHT_MODE=fake: the banks are simulated in memory; no bank is created in Hindsight");
  } else {
    void hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }).then((probe) => {
      if (probe.ok) log.info(`Hindsight reachable at ${config.hindsightUrl}`, { latencyMs: probe.latencyMs });
      else log.warn(`Hindsight unreachable at ${config.hindsightUrl} (${probe.error}); a team create answers 502 until it is up; run \`hindsight-os doctor\``);
    });
  }
  // Built once: the fake harness exists outside production (and whenever HOS_FAKE_ADAPTER=1 asks for it).
  const registry = createAdapterRegistry({ includeFake: config.fakeAdapter || process.env.NODE_ENV !== "production", preferFake: config.fakeAdapter });
  const deps = {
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
  // Every enabled plugin's worker comes up at boot, not in `createServices`: the harness decides when.
  void services.plugins.startEnabled().catch((err) => log.error("could not start plugins", { error: describeError(err) }));

  // Every company needs somewhere for its agents to run. New ones get it in their create transaction; this is the
  // one-off for the companies that existed before P4a, and it is idempotent, so it costs one query per company.
  // Boot, not `createServices`: the test harness builds services against a database it empties between tests.
  void services.environments
    .ensureLocalForAllCompanies()
    .catch((err) => log.error("could not give every company a local environment", { error: describeError(err) }));

  // An install opens on an organization that already exists. Nothing used to make one, so a fresh install had
  // nowhere to go and sent the person to a sign-in form instead.
  void services.companies
    .ensureFirst()
    .catch((err) => log.error("could not make the first organization", { error: describeError(err) }));

  // The first boot of a version records it as seen when nothing was, so a new install shows no news of an upgrade.
  void services.instance.recordVersionOnBoot().catch((err) => log.error("could not record the running version", { error: describeError(err) }));

  // A move recounts the count measures of its function. Work that moved before that rule has no reading, so the
  // boot counts every count measure once. A restart with no change on the same day writes nothing.
  void services.facts.recountOnBoot().catch((err) => log.error("could not recount the count measures", { error: describeError(err) }));

  // Plan 2026-11-24, Part C: every business function with a lead gets "Plan the schedule". A function made before
  // this version gets it now. The first run is the next 07:00 of the function, so the step fires nothing.
  void services.keptRoutines.ensureAll().catch((err) => log.error("could not create the kept routines", { error: describeError(err) }));

  // Task A7: a catalog row that an old version stored has no annotations. The boot refreshes each connection with
  // such a row once, then reads each waiting tool call again through `holdNowWithin`. It runs in the background
  // with a time cap. A refresh writes `{}` for a tool with no annotations, so the next boot opens no session.
  void services.toolCatalogStart.run().catch((err) => log.error("could not read the tool catalogs and the waiting calls again", { error: describeError(err) }));

  // Loopback unless HOS_SERVER_HOST says otherwise: everything that talks to this API — the web app, the CLI, the
  // coding agents it spawns — runs on this machine, so there is nothing to gain from answering the network and a
  // company's data and its agents' keys to lose.
  // Part E, Task E5: a Chromium an older server left running holds its profile's lock. Each one on the instance's own
  // browser folders that started before this server is killed, before HTTP listens and before the scheduler starts.
  const bootedAt = Date.now() - Math.ceil(process.uptime() * 1000);
  await app.browsers.reapLeftovers(bootedAt).catch((err: unknown) => log.error("left-over browsers could not be killed", { error: describeError(err) }));
  // Every agent reads its methods from skills. An organization made before this version gets its built-in rows
  // here, and each unchanged copy takes the shipped text, before HTTP listens and before the scheduler starts a run.
  await services.skills.bringUpToShippedAll().catch((err: unknown) => log.error("could not bring the skills up to the shipped version", { error: describeError(err) }));
  // A team made before a lead skill shipped has a lead with no such skill. The lead gets it here, before a run starts.
  await services.skills.giveLeadSkillsAll().catch((err: unknown) => log.error("could not give the leads the skills of a lead", { error: describeError(err) }));
  // A function installed before its catalog entry gave skills to its steps has stages with no skill. Each such stage gets its skill here.
  await services.skills.giveStageSkillsAll().catch((err: unknown) => log.error("could not give the stages the skills of their steps", { error: describeError(err) }));
  // An organization made before the default rules gets them here. The prompt no longer holds their text.
  await ensureDefaultRulesOfEveryOrganization(database, services.rules, log);
  const server = serve({ fetch: app.fetch, port: config.serverPort, hostname: config.serverHost }, (info) => {
    log.info(`hindsight-os server listening on http://${info.address}:${info.port}`, { port: info.port, host: config.serverHost });
  });
  // The live browser view is a socket on this same server; anything else asking to upgrade is turned away.
  server.on("upgrade", (request, socket, head) => {
    if (app.live.upgrade(request, socket, head)) return;
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });
  if (config.runtime === "on") {
    // Runs this process left running when it last died are failed as `orphaned` (retried once) before anything new is claimed.
    void app.runtime.recovery
      .reconcileOrphans()
      .catch((err) => log.error("orphan reconciliation failed", { error: describeError(err) }))
      .then(() => {
        app.runtime.start();
        log.info("runtime scheduler started", { tickMs: config.runtimeTickMs });
      });
  } else {
    log.warn("HOS_RUNTIME=off: the scheduler is not running; assigned agents will not wake");
  }

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const force = setTimeout(() => process.exit(1), 5000);
    force.unref();
    try {
      app.runtime.stop();
      // Each agent runs in its own process group and outlives the server unless the server ends it. The runs go
      // first, because an agent uses the tool servers and the browsers that close below.
      const stopped = await app.runtime.executor.stopForShutdown({ termMs: 2500, killMs: 1000 });
      if (stopped > 0) log.info("the shutdown ended the runs in flight; the next start retries each one", { runs: stopped });
      // Every local tool server this process started is this process's responsibility: stop them before the
      // socket closes, so a restart never leaves an orphaned child holding a credential on its environment.
      await app.toolRuntime.stopAll().catch(() => undefined);
      // And every browser it opened: closed through the service so each one's lease is released now, not found
      // by the next process's reaper behind a row its sweep had to mark closed first.
      await app.browsers.closeAll().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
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
