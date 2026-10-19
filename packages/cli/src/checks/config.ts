import { ConfigFileError, readConfig } from "../config";
import { describeDatabase } from "./shared";
import type { Check } from "./types";

/**
 * The check every other check depends on. It is the only one that reads config.json, and when there is nothing to
 * read it is the only line printed about this instance: seven more lines saying "there is no configuration" would
 * bury the one sentence that matters.
 */
export const configCheck: Check = async (ctx, state) => {
  try {
    state.config = readConfig(ctx.paths);
  } catch (err) {
    state.config = null;
    if (err instanceof ConfigFileError) {
      state.configError = err.issues.join("; ");
      return [{ name: "Configuration", status: "fail", message: `${ctx.paths.config} cannot be used — ${state.configError}`, fix: `Fix those fields, or delete ${ctx.paths.config} and run \`hindsight-os onboard\` again` }];
    }
    throw err;
  }
  if (!state.config) {
    return [{ name: "Configuration", status: "fail", message: `No configuration for instance ${ctx.paths.instanceId}`, fix: "Run `hindsight-os onboard`" }];
  }
  const config = state.config;
  const database = config.database.mode === "embedded" ? `database on :${config.database.port}` : `database at ${describeDatabase(config.database.url)}`;
  return [{ name: "Configuration", status: "pass", message: `${ctx.paths.config} · web :${config.web.port} · api :${config.server.port} · ${database}` }];
};
