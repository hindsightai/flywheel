import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import pc from "picocolors";
import { readConfig, readEnvFile, writeConfig, type InstanceConfig } from "./config";
import { registerBrowserInstallCommand } from "./browser-install";
import { realExec, type Exec } from "./exec";
import { writeEnvValue } from "./harness-setup";
import { currentPaths, type InstancePaths } from "./home";
import { VERSION } from "./version";

/**
 * The browser relay in a container, from the image that each release publishes. It runs what the `browser` service in
 * docker/compose.yaml runs: the full mode, the relay token, the `/data` volume, the shipped seccomp profile, and port
 * 9222 on loopback. `update` moves it to the new release's image.
 */

const REPOSITORY = "ghcr.io/vectorize-io/flywheel-browser";
export const BROWSER_PORT = 9222;
/** The container name in docker/compose.yaml. VMs that followed the older README run it. */
const COMPOSE_CONTAINER = "flywheel-browser";
export const BROWSER_RELAY_URL = `http://127.0.0.1:${BROWSER_PORT}`;

/** The full image of a release: a virtual display and a Chromium with no `--headless`. */
export function browserImage(version: string): string {
  return `${REPOSITORY}:${version}-full`;
}

export function browserContainer(config: InstanceConfig): string {
  return `flywheel-${config.instanceId}-browser`;
}

/** The volume for the browser profiles. It stays when the container is replaced. */
export function browserVolume(config: InstanceConfig): string {
  return `flywheel-${config.instanceId}-browser-data`;
}

/**
 * The seccomp profile next to this file. The build copies it into `dist`. In the workspace it is in docker/browser.
 * `dir` names another installed version's `dist`, and that version's profile wins when it has one.
 */
export function seccompProfile(dir?: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [...(dir ? [join(dir, "seccomp.json")] : []), join(here, "seccomp.json"), join(here, "..", "..", "..", "docker", "browser", "seccomp.json")];
  const found = candidates.find((file) => existsSync(file));
  if (!found) throw new Error(`The browser's seccomp profile is missing. Looked in ${candidates.join(" and ")}. Install Flywheel again.`);
  return found;
}

function lastLine(r: { stdout: string; stderr: string }): string {
  return (r.stderr.trim() || r.stdout.trim()).split("\n").pop() ?? "unknown error";
}

/** Downloads the image. On a failure it names the login, because a private image needs one. */
export async function pullBrowserImage(exec: Exec, image: string): Promise<void> {
  const r = await exec("docker", ["pull", image], { timeoutMs: 30 * 60_000 });
  if (r.code !== 0) {
    throw new Error(`Docker could not download ${image}: ${lastLine(r)}. Log in with \`docker login ghcr.io\` and a token with the read:packages scope. Nothing changed.`);
  }
}

/**
 * Removes the browser container, then starts one from `image`. The token goes in the environment of `docker`, so it
 * is not on the command line, which `ps` shows to every user.
 */
export async function runBrowserContainer(exec: Exec, config: InstanceConfig, image: string, o: { token: string; seccomp: string }): Promise<void> {
  const name = browserContainer(config);
  await exec("docker", ["rm", "-f", name], { timeoutMs: 60_000 });
  const args = [
    "run",
    "-d",
    "--name",
    name,
    "--restart",
    "unless-stopped",
    "-p",
    `127.0.0.1:${BROWSER_PORT}:9222`,
    "-v",
    `${browserVolume(config)}:/data`,
    "--security-opt",
    `seccomp=${o.seccomp}`,
    "-e",
    "FLYWHEEL_RELAY_TOKEN",
    "-e",
    "FLYWHEEL_BROWSER_MODE=full",
    image,
  ];
  const r = await exec("docker", args, { timeoutMs: 120_000, env: { ...process.env, FLYWHEEL_RELAY_TOKEN: o.token } });
  if (r.code !== 0) throw new Error(`Docker could not start ${image}: ${lastLine(r)}`);
}

/** The relay token in the instance `.env`. Null when `browser start` never ran. */
export function relayToken(paths: InstancePaths): string | null {
  return readEnvFile(paths.envFile).FLYWHEEL_BROWSER_RELAY_TOKEN?.trim() || null;
}

/**
 * `flywheel browser start`: pulls this release's image and starts the container. It writes the relay's address
 * and token to the instance `.env`, and records the image in `config.json`. A second start keeps the token.
 */
export async function startBrowser(paths: InstancePaths, deps: { exec?: Exec | undefined; say?: ((line: string) => void) | undefined; version?: string | undefined } = {}): Promise<void> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const config = readConfig(paths);
  if (!config) throw new Error(`There is no ${paths.config}. Run \`flywheel onboard\` first.`);
  if ((await exec("docker", ["--version"])).code !== 0) throw new Error("Docker is not installed. Install Docker, then run this command again.");
  if ((await exec("docker", ["info", "--format", "{{.ServerVersion}}"], { timeoutMs: 30_000 })).code !== 0) {
    throw new Error("Docker is installed, but its daemon does not run. Start Docker, then run this command again.");
  }
  // The browser that docker/compose.yaml started holds the same port.
  if ((await exec("docker", ["ps", "-q", "-f", `name=^${COMPOSE_CONTAINER}$`])).stdout.trim()) {
    throw new Error(`The browser from docker compose still runs as ${COMPOSE_CONTAINER} on port ${BROWSER_PORT}. Remove it with \`docker rm -f ${COMPOSE_CONTAINER}\`, then run this command again. The new browser does not get its sign-ins.`);
  }
  const image = browserImage(deps.version ?? VERSION);
  say(`Downloading ${image}`);
  await pullBrowserImage(exec, image);
  const token = relayToken(paths) ?? randomBytes(32).toString("hex");
  say(`Starting the browser on ${BROWSER_RELAY_URL}`);
  await runBrowserContainer(exec, config, image, { token, seccomp: seccompProfile() });
  writeEnvValue(paths.envFile, "FLYWHEEL_BROWSER_RELAY_URL", BROWSER_RELAY_URL);
  writeEnvValue(paths.envFile, "FLYWHEEL_BROWSER_RELAY_TOKEN", token);
  writeConfig(paths, { ...config, browser: { image } });
  say(`The browser runs. ${paths.envFile} holds its address and token.`);
  say(`Run ${pc.cyan("flywheel service restart")} so the server reads them.`);
}

export function registerBrowserCommand(program: Command): void {
  const browser = program.command("browser").description("The browser that agents use: Chrome on this machine, or the relay in a container");
  registerBrowserInstallCommand(browser, program);
  browser
    .command("start")
    .description("Download this release's browser image and start it in Docker on 127.0.0.1:9222")
    .action(async () => {
      await startBrowser(currentPaths(program.opts<{ instance?: string }>().instance));
    });
}
