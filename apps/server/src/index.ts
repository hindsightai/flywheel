import { serve } from "@hono/node-server";
import { pathToFileURL } from "node:url";
import { describeError } from "@hindsight-os/shared";
import { health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { createApp } from "./app";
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
  const app = createApp({
    config,
    deps: {
      log,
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
