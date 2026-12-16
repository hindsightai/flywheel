import { existsSync } from "node:fs";
import { join } from "node:path";
import { databaseUrl } from "../config";
import { describeDatabase, startCommand } from "./shared";
import type { Check } from "./types";

/** The control plane's own database: the embedded cluster this instance owns, or one the operator pointed it at. */
export const postgresCheck: Check = async (ctx, state) => {
  const config = state.config;
  if (!config) return [];
  const url = databaseUrl(config);
  if (config.database.mode === "external") {
    const where = describeDatabase(config.database.url);
    if (await ctx.pgReady(url)) return [{ name: "Database", status: "pass", message: `Answering at ${where}` }];
    return [{ name: "Database", status: "fail", message: `Nothing answers at ${where}`, fix: "Start that database, or set FLYWHEEL_DATABASE_URL to one that is running" }];
  }
  if (await ctx.pgReady(url)) return [{ name: "Database", status: "pass", message: `Answering on :${config.database.port}` }];
  if (!existsSync(join(ctx.paths.postgres, "PG_VERSION"))) {
    return [{ name: "Database", status: "warn", message: `Not created yet; the first start creates it in ${ctx.paths.postgres}`, fix: await startCommand(state) }];
  }
  return [{ name: "Database", status: "fail", message: `Not running on :${config.database.port}`, fix: await startCommand(state) }];
};
