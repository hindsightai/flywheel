import { findBrowser, INSTALL_COMMAND, missingLibraries, NO_SANDBOX_ENV, serverEnv } from "../browser-install";
import type { Check } from "./types";

/**
 * The browser agents use. It asks what the server asks when it starts: the relay, else the Chromium that
 * `findChromium` finds. On Linux it also lists the shared libraries that Chrome cannot load. It says whether the
 * server starts Chrome with its sandbox.
 */
export const browserCheck: Check = async (ctx, state) => {
  if (!state.config) return [];
  const env = serverEnv(ctx.paths, ctx.env);
  const found = findBrowser(ctx.paths, env, ctx.findChromium);
  if (!found) {
    return [{ name: "Browser", status: "warn", message: "No browser found, so agents cannot open web pages", fix: `Run \`${INSTALL_COMMAND}\`` }];
  }
  if (found.kind === "relay") return [{ name: "Browser", status: "pass", message: `The relay at ${found.url}` }];
  if ((ctx.platform ?? process.platform) === "linux") {
    const missing = await missingLibraries(ctx.exec, found.path);
    if (missing.length > 0) {
      return [{ name: "Browser", status: "warn", message: `${found.path} cannot load ${missing.join(", ")}`, fix: `Run \`${INSTALL_COMMAND}\`; it installs them` }];
    }
  }
  const mode = env[NO_SANDBOX_ENV] === "1" ? `without Chrome's sandbox (${NO_SANDBOX_ENV}=1)` : "with Chrome's sandbox";
  return [{ name: "Browser", status: "pass", message: `${found.path}, ${mode}` }];
};
