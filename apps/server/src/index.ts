import { serve } from "@hono/node-server";
import { pathToFileURL } from "node:url";
import { describeError } from "@hindsight-os/shared";
import { createDatabase } from "@hindsight-os/db";
import { createFakeHindsight, health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { createApp } from "./app";
import { localOperatorResolver } from "./auth/current-user";
import { loadConfig, ConfigError } from "./config";
import { createDb } from "./db/client";
import { createLogger } from "./log";

export function main() {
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
  // Phase 6 replaces this with the real client over the sibling Hindsight checkout.
  const hindsight = createFakeHindsight();
  log.warn("Hindsight bank provisioning is simulated in memory until phase 6 ships the real client; no banks are created in Hindsight");
  const app = createApp({
    config,
    deps: {
      log,
      db: database,
      hindsight,
      currentUser: localOperatorResolver(database),
      pingPostgres: () => db.ping(),
      pingHindsight: () => hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }),
    },
  });

  const server = serve({ fetch: app.fetch, port: config.serverPort }, (info) => {
    log.info(`hindsight-os server listening on http://localhost:${info.port}`, { port: info.port });
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const force = setTimeout(() => process.exit(1), 5000);
    force.unref();
    try {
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
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
