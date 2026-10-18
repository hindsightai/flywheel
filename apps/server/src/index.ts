import { serve } from "@hono/node-server";
import { health as hindsightHealth } from "@hindsight-os/hindsight-client";
import { createApp } from "./app";
import { loadConfig, ConfigError } from "./config";
import { createDb } from "./db/client";

function main() {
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

  const db = createDb(config.databaseUrl);
  const app = createApp({
    config,
    deps: {
      pingPostgres: () => db.ping(),
      pingHindsight: () => hindsightHealth(config.hindsightUrl, { timeoutMs: 2000 }),
    },
  });

  const server = serve({ fetch: app.fetch, port: config.serverPort }, (info) => {
    console.log(`hindsight-os server listening on http://localhost:${info.port}`);
  });

  const shutdown = async () => {
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main();
