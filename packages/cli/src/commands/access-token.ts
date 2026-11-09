import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Command } from "commander";
import pc from "picocolors";
import { readConfig, readEnvFile, shownUrl, type InstanceConfig } from "../config";
import { writeEnvValue } from "../harness-setup";
import { currentPaths, type InstancePaths } from "../home";

/** The variable in the instance .env that the server and the web app read. */
export const ACCESS_TOKEN_KEY = "HOS_ACCESS_TOKEN";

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

/** The link a person opens once. The web app keeps a cookie and removes the token from the address. */
export function accessLink(config: InstanceConfig, token: string): string {
  return `${shownUrl(config).replace(/\/+$/, "")}/?token=${token}`;
}

const RESTART = `Restart Hindsight OS to use it: ${pc.cyan("hindsight-os service restart")}. A restart stops the runs that are in progress.`;

export function registerAccessTokenCommand(program: Command): void {
  program
    .command("access-token")
    .description("Make the web app ask for a token, and show the link to share")
    .option("--new", "replace the token; links with the old one stop working", false)
    .option("--off", "stop asking for a token", false)
    .action((opts: { new: boolean; off: boolean }) => {
      const paths = currentPaths(program.opts<{ instance?: string }>().instance);
      const config = readConfig(paths);
      if (!config) throw new Error(`This instance is not set up. Run ${pc.cyan("hindsight-os onboard")} first.`);
      if (opts.off) {
        if (!readAccessToken(paths)) return console.log("This instance does not ask for an access token.");
        removeAccessToken(paths);
        console.log(`Removed the access token. Anyone who reaches ${shownUrl(config)} can use Hindsight OS.`);
        return console.log(RESTART);
      }
      const existing = opts.new ? null : readAccessToken(paths);
      const token = existing ?? generateAccessToken();
      if (!existing) writeAccessToken(paths, token);
      console.log(existing ? "This instance asks for an access token. Share this link:" : "Made an access token. Share this link:");
      console.log(`  ${pc.cyan(accessLink(config, token))}`);
      console.log(pc.dim("Each person opens it once per browser. Anyone with the link can use Hindsight OS as you."));
      if (!existing) console.log(RESTART);
    });
}
