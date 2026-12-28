import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Command } from "commander";
import { ACCESS_HEADER } from "@hindsightai/shared";
import pc from "picocolors";
import { readConfig, readEnvFile, shownUrl, type InstanceConfig } from "../config";
import { writeEnvValue } from "../harness-setup";
import { currentPaths, type InstancePaths } from "../home";

/** The variable in the instance .env that the server and the web app read. */
export const ACCESS_TOKEN_KEY = "FLYWHEEL_ACCESS_TOKEN";

/** 32 random bytes in base64url: 43 characters. */
export function generateAccessToken(): string {
  return randomBytes(32).toString("base64url");
}

export function readAccessToken(paths: InstancePaths): string | null {
  return readEnvFile(paths.envFile)[ACCESS_TOKEN_KEY]?.trim() || null;
}

export function writeAccessToken(paths: InstancePaths, token: string): void {
  writeEnvValue(paths.envFile, ACCESS_TOKEN_KEY, token);
}

export function removeAccessToken(paths: InstancePaths): void {
  if (!existsSync(paths.envFile)) return;
  const kept = readFileSync(paths.envFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => !new RegExp(`^\\s*${ACCESS_TOKEN_KEY}\\s*=`).test(line));
  writeFileSync(paths.envFile, kept.join("\n"), { mode: 0o600 });
}

/**
 * The headers a call from this computer to the instance's own API needs. The API asks a call over loopback for the
 * token too, because an agent's shell and the agent's browser also call over loopback.
 */
export function accessHeaders(paths: InstancePaths, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const token = readAccessToken(paths) ?? env[ACCESS_TOKEN_KEY]?.trim();
  return token ? { [ACCESS_HEADER]: token } : {};
}

type FetchLike = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; redirect?: "manual"; signal?: AbortSignal }) => Promise<Response>;

/** The instance's own API on this computer. An update can move it to another port, so any port counts. */
function isLocalApi(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

/** Adds the access token to each call to the instance's own API, and to no other address. */
export function withAccessToken<F extends FetchLike>(paths: InstancePaths, fetch: F): F {
  return (async (url, init) => (isLocalApi(url) ? fetch(url, { ...init, headers: { ...init?.headers, ...accessHeaders(paths) } }) : fetch(url, init))) as F;
}

/** The link a person opens once. The web app keeps a cookie and removes the token from the address. */
export function accessLink(config: InstanceConfig, token: string): string {
  return `${shownUrl(config).replace(/\/+$/, "")}/?token=${token}`;
}

const RESTART = `Restart Flywheel to use it: ${pc.cyan("flywheel service restart")}. A restart stops the runs that are in progress.`;

export function registerAccessTokenCommand(program: Command): void {
  program
    .command("access-token")
    .description("Make the web app ask for a token, and show the link to share")
    .option("--new", "replace the token; links with the old one stop working", false)
    .option("--off", "stop asking for a token", false)
    .action((opts: { new: boolean; off: boolean }) => {
      const paths = currentPaths(program.opts<{ instance?: string }>().instance);
      const config = readConfig(paths);
      if (!config) throw new Error(`This instance is not set up. Run ${pc.cyan("flywheel onboard")} first.`);
      if (opts.off) {
        if (!readAccessToken(paths)) return console.log("This instance does not ask for an access token.");
        removeAccessToken(paths);
        console.log(`Removed the access token. Anyone who reaches ${shownUrl(config)} can use Flywheel as you. So can any program on this computer, including an agent's shell or browser.`);
        return console.log(RESTART);
      }
      const existing = opts.new ? null : readAccessToken(paths);
      const token = existing ?? generateAccessToken();
      if (!existing) writeAccessToken(paths, token);
      console.log(existing ? "This instance asks for an access token. Share this link:" : "Made an access token. Share this link:");
      console.log(`  ${pc.cyan(accessLink(config, token))}`);
      console.log(pc.dim("Each person opens it once per browser. Anyone with the link can use Flywheel as you."));
      if (!existing) console.log(RESTART);
    });
}
