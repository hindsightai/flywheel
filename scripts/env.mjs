// Environment handling shared by dev.mjs and db.mjs, so the two can never disagree about defaults.
import { existsSync, readFileSync } from "node:fs";

/**
 * Minimal .env loader: KEY=value lines only, no quotes, no inline comments, no `export`.
 * Values already present win. hindsight-dev.sh sources the same file with bash, so keep
 * .env to that simple dialect.
 */
export function loadDotEnv(file = ".env", env = process.env) {
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2];
  }
  return env;
}

/** Defaults for every HOS_* variable the scripts need. HOS_DATABASE_URL follows HOS_PG_PORT and HOS_API_URL follows HOS_SERVER_PORT unless set explicitly. */
export function withDefaults(env = process.env) {
  const pgPort = env.HOS_PG_PORT ?? "5440";
  const serverPort = env.HOS_SERVER_PORT ?? "4800";
  return {
    HOS_SERVER_PORT: serverPort,
    HOS_WEB_PORT: "3200",
    HOS_PG_PORT: pgPort,
    HOS_DATABASE_URL: `postgresql://hos:hos@localhost:${pgPort}/hindsight_os`,
    HOS_HINDSIGHT_URL: "http://localhost:8888",
    // The web app's next.config.ts rewrites /api/* here (same-origin for the browser, no CORS).
    HOS_API_URL: `http://localhost:${serverPort}`,
    ...env,
  };
}
