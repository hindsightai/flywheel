import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import semver from "semver";
import { z } from "zod";
import { boundedResponse } from "../mcp/destination";

export interface InstallerCommand { file: string; args: string[] }

interface ReleaseInput {
  onInstaller?: (command: InstallerCommand) => void;
  packageName: string;
  path: string;
  version: string;
  env: NodeJS.ProcessEnv;
}

/** Installer checks only need deployment identity, release-channel settings and installation paths. */
export function releaseEnvironment(packageName: string, parent = process.env): NodeJS.ProcessEnv {
  const channel = "FLYWHEEL_HARNESS_RELEASE_CHANNEL_" + packageName.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_/, "");
  const names = ["HOME", "XDG_DATA_HOME", "CLAUDE_CONFIG_DIR", "DISABLE_UPDATES", "FLYWHEEL_DEPLOYED_IMAGE",
    "KUBERNETES_SERVICE_HOST", "container", "npm_config_tag", "NPM_CONFIG_TAG", channel];
  return Object.fromEntries(names.filter(name => parent[name] !== undefined).map(name => [name, parent[name]]));
}

export interface HarnessReleaseResult {
  state: "current" | "available" | "waiting_for_image" | "unknown";
  source: string;
  availableVersion?: string;
  instructions?: string;
  installedImageVersion?: string;
  imageVersion?: string;
}

const repository = "hindsightai/flywheel";
const imageMarker = "/opt/flywheel/harness-release.json";
const imageAnnotation = "ai.hindsight.flywheel.harnesses";
const version = z.string().max(128).refine(value => semver.valid(value) === value);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const variant = z.enum(["runtime", "all"]);
const imageIdentity = z.object({ version, variant });
const reports = z.object({
  version, variant,
  platforms: z.record(z.string(), z.object({ digest, harnesses: z.record(z.string(), version) })),
});
const packageManifest = z.object({
  name: z.string(), version, bin: z.union([z.string(), z.record(z.string(), z.string())]),
});

async function fetchReleaseResponse(url: string, signal: AbortSignal, headers: Record<string, string> = {}) {
  const response = await fetch(url, { signal, headers, redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Release registry unavailable");
  }
  return boundedResponse(response);
}

async function fetchMetadata(url: string, signal: AbortSignal, headers: Record<string, string> = {}) {
  const response = await fetchReleaseResponse(url, signal, headers);
  return { body: await response.json() as unknown, digest: response.headers.get("docker-content-digest") };
}

async function upstream(input: ReleaseInput, tag: string, signal: AbortSignal): Promise<string> {
  const { body } = await fetchMetadata(`https://registry.npmjs.org/${encodeURIComponent(input.packageName)}/${tag}`, signal);
  const release = z.object({
    name: z.literal(input.packageName), version, engines: z.object({ node: z.string().optional() }).optional(),
    os: z.array(z.string()).optional(), cpu: z.array(z.string()).optional(),
  }).parse(body);
  const supports = (rules: string[] | undefined, value: string) => !rules || (
    !rules.includes(`!${value}`) && (!rules.some(rule => !rule.startsWith("!")) || rules.includes(value) || rules.includes("any")));
  if (!supports(release.os, process.platform) || !supports(release.cpu, process.arch)) throw new Error("Incompatible platform");
  if (release.engines?.node && !semver.satisfies(process.version, release.engines.node)) throw new Error("Incompatible Node version");
  return release.version;
}

/** Match a published package's actual bin entry, including npm's symlink, against the observed version. */
async function packageOwns(input: ReleaseInput, root: string, installed: string): Promise<boolean> {
  try {
    const pkg = packageManifest.parse(JSON.parse(await readFile(join(root, "package.json"), "utf8")));
    const name = basename(input.path);
    const entry = typeof pkg.bin === "string" ? (name === basename(pkg.name) ? pkg.bin : undefined) : pkg.bin[name];
    return pkg.name === input.packageName && pkg.version === installed && !!entry
      && await realpath(join(root, entry)) === await realpath(input.path);
  } catch {
    return false;
  }
}

async function smallText(path: string, limit: number) {
  const file = await stat(path);
  if (!file.isFile() || file.size > limit) throw new Error("Unsupported installer file");
  return readFile(path, "utf8");
}

function quoted(path: string) {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

async function claudeInstaller(input: ReleaseInput, installed: string, signal: AbortSignal): Promise<HarnessReleaseResult | null> {
  const home = input.env.HOME ?? homedir();
  const local = join(home, ".claude/local");
  const launcher = join(local, "claude");
  if (input.path === launcher) {
    const entry = join(local, "node_modules/.bin/claude");
    const target = await realpath(launcher);
    // Legacy migrate-installer writes this two-line wrapper. Also accept a direct npm bin link.
    const owns = await packageOwns({ ...input, path: entry }, join(local, "node_modules", input.packageName), installed);
    if (!owns || (target !== await realpath(entry)
      && (await smallText(launcher, 2048)).trim() !== `#!/bin/bash\nexec "${entry}" "$@"`)) return { state: "unknown", source: "Unverified local launcher" };
    const tag = npmChannel(input, installed);
    if (!tag) return { state: "unknown", source: "Local npm install" };
    return npmRelease(input, installed, tag, signal, ["--prefix", local], `npm install --prefix ${quoted(local)}`, `Local npm (${tag})`);
  }
  if (input.path !== join(home, ".local/bin/claude")) return null;
  const versions = join(input.env.XDG_DATA_HOME ?? join(home, ".local/share"), "claude/versions");
  const canonical = await realpath(input.path);
  const versionDir = await realpath(versions).catch(() => "");
  if (!versionDir || canonical !== join(versionDir, installed)) return null;
  const source = "Claude native installer";
  const configDir = input.env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
  const settingsFile = join(configDir, "settings.json");
  const settings = z.object({
    autoUpdatesChannel: z.enum(["latest", "stable"]).optional(), minimumVersion: version.optional(),
    maximumVersion: version.optional(), env: z.record(z.string(), z.unknown()).optional(),
  }).parse(await smallText(settingsFile, 1_000_000).then(JSON.parse).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }));
  // A deployment with centrally managed limits owns its updates.
  const managedRoot = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";
  if (input.env.DISABLE_UPDATES === "1" || settings.env?.DISABLE_UPDATES === "1" || settings.maximumVersion ||
    existsSync(join(managedRoot, "managed-settings.json")) || existsSync(join(managedRoot, "managed-settings.d")) ||
    existsSync(join(configDir, "remote-settings.json"))) return { state: "unknown", source: "Managed Claude native installation" };
  const channel = settings.autoUpdatesChannel ?? "latest";
  const releases = "https://downloads.claude.ai/claude-code-releases";
  const response = await fetchReleaseResponse(`${releases}/${channel}`, signal);
  const latest = version.parse((await response.text()).trim());
  const { body } = await fetchMetadata(`${releases}/${latest}/manifest.json`, signal);
  const manifest = z.object({ version: z.literal(latest), platforms: z.record(z.string(), z.object({ binary: z.string() })) }).parse(body);
  let platform = `${process.platform}-${process.arch}`;
  if (process.platform === "linux" && !("glibcVersionRuntime" in (process.report.getReport() as { header: object }).header)) platform += "-musl";
  if (!manifest.platforms[platform] || (settings.minimumVersion && semver.lt(latest, settings.minimumVersion))) return { state: "unknown", source };
  const meta = { source: `${source} (${channel})`, availableVersion: latest };
  if (semver.gt(latest, installed)) input.onInstaller?.({ file: input.path, args: ["update"] });
  return semver.gt(latest, installed) ? { ...meta, state: "available", instructions: `${quoted(input.path)} update` }
    : { ...meta, state: "current" };
}

function npmChannel(input: ReleaseInput, installed: string) {
  const key = input.packageName.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_/, "");
  const tag = input.env[`FLYWHEEL_HARNESS_RELEASE_CHANNEL_${key}`] ?? input.env.npm_config_tag ?? input.env.NPM_CONFIG_TAG
    ?? (semver.prerelease(installed) ? undefined : "latest");
  return tag && /^[a-z][a-z0-9-]{0,63}$/.test(tag) ? tag : null;
}

async function npmRelease(input: ReleaseInput, installed: string, tag: string, signal: AbortSignal, flags: string[], command: string, source: string): Promise<HarnessReleaseResult> {
  const latest = await upstream(input, tag, signal);
  if (!semver.gt(latest, installed)) return { state: "current", source, availableVersion: latest };
  input.onInstaller?.({ file: "npm", args: ["install", ...flags, input.packageName + "@" + latest] });
  return { state: "available", source, availableVersion: latest, instructions: `${command} ${input.packageName}@${tag}` };
}

async function windowsNpmRelease(input: ReleaseInput, installed: string, signal: AbortSignal): Promise<HarnessReleaseResult> {
  const unknown = { state: "unknown" as const, source: "Unverified Windows launcher" };
  const prefix = dirname(input.path);
  const pkgDir = join(prefix, "node_modules", input.packageName);
  const name = basename(input.path).slice(0, -4);
  try {
    const pkg = packageManifest.parse(JSON.parse(await smallText(join(pkgDir, "package.json"), 256_000)));
    const entry = typeof pkg.bin === "string" ? (name === basename(pkg.name) ? pkg.bin : undefined) : pkg.bin[name];
    if (!entry || pkg.name !== input.packageName || pkg.version !== installed) return unknown;
    const entryPath = join(pkgDir, entry);
    if (!(await stat(entryPath)).isFile()) return unknown;
    const target = relative(prefix, entryPath).replaceAll("/", "\\");
    const shim = (await smallText(input.path, 8192)).replaceAll("\r\n", "\n").trim();
    const lines = shim.split("\n").map(line => line.trim().replace(/ +/g, " ")).filter(Boolean);
    const header = ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0"];
    if (header.some((line, index) => line !== lines[index])) return unknown;
    const commands = lines.slice(header.length);
    const native = [`"%dp0%\\${target}" %*`];
    const node = ['IF EXIST "%dp0%\\node.exe" (', 'SET "_prog=%dp0%\\node.exe"', ') ELSE (', 'SET "_prog=node"',
      "SET PATHEXT=%PATHEXT:;.JS;=;%", ")", `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" "%dp0%\\${target}" %*`];
    if (![native, node].some(template => template.length === commands.length && template.every((line, i) => commands[i] === line))) return unknown;
  } catch { return unknown; }
  const tag = npmChannel(input, installed);
  if (!tag) return { state: "unknown", source: "Global npm install" };
  const command = `npm install --global --prefix '${prefix.replaceAll("'", "''")}'`;
  return npmRelease(input, installed, tag, signal, ["--global", "--prefix", prefix], command, `npm (${tag}, PowerShell)`);
}

async function imageReport(tag: string, token: string, signal: AbortSignal) {
  const { body, digest: indexDigest } = await fetchMetadata(`https://ghcr.io/v2/${repository}/manifests/${tag}`, signal, {
    Accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json",
    Authorization: `Bearer ${token}`,
  });
  const index = z.object({
    annotations: z.record(z.string(), z.string()),
    manifests: z.array(z.object({ digest, platform: z.object({ os: z.string(), architecture: z.string() }).optional() })),
  }).parse(body);
  const report = reports.parse(JSON.parse(index.annotations[imageAnnotation] ?? "null"));
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  const platform = report.platforms[arch];
  if (!platform || !index.manifests.some(m => m.platform?.os === "linux" && m.platform.architecture === arch && m.digest === platform.digest)) {
    throw new Error("Image has no verified harness manifest for this platform");
  }
  return { version: report.version, variant: report.variant, indexDigest, ...platform };
}

async function imageRelease(input: ReleaseInput, installed: string, signal: AbortSignal): Promise<HarnessReleaseResult> {
  const source = "Flywheel image manifest";
  const identity = imageIdentity.parse(JSON.parse(await readFile(imageMarker, "utf8")));
  const unknown = { state: "unknown" as const, source, installedImageVersion: identity.version };
  // A derived image can inherit the marker. Verify the image ref selected by the deployment as well.
  const ref = input.env.FLYWHEEL_DEPLOYED_IMAGE ?? "";
  const official = /^ghcr\.io\/hindsightai\/flywheel(?::([a-z0-9.-]+))?(?:@(sha256:[a-f0-9]{64}))?$/.exec(ref);
  if (!official || (!official[1] && !official[2])) return { state: "unknown", source: "Unverified deployment image" };
  const suffix = identity.variant === "runtime" ? "-runtime" : "";
  const channel = semver.prerelease(identity.version) ? "next" : "latest";
  if (official[1] && official[1] !== identity.version + suffix && official[1] !== channel + suffix) return unknown;
  if (!await packageOwns(input, join("/opt/harness/node_modules", input.packageName), installed)) return unknown;
  const { token } = z.object({ token: z.string().min(1) }).parse((await fetchMetadata(
    `https://ghcr.io/token?service=ghcr.io&scope=repository:${repository}:pull`, signal)).body);
  const [current, target] = await Promise.all([
    imageReport(identity.version + suffix, token, signal), imageReport(channel + suffix, token, signal),
  ]);
  if (official[2] && official[2] !== current.indexDigest && official[2] !== current.digest) return unknown;
  const included = target.harnesses[input.packageName];
  if (current.version !== identity.version || current.variant !== identity.variant || current.harnesses[input.packageName] !== installed
    || target.variant !== identity.variant || !included || (!!semver.prerelease(target.version) !== (channel === "next"))) {
    throw new Error("Published image metadata does not match the installation");
  }
  const metadata = { source, installedImageVersion: identity.version, imageVersion: target.version };
  if (semver.gt(target.version, identity.version) && semver.gt(included, installed)) {
    const image = `ghcr.io/${repository}:${target.version}${suffix}`;
    const instructions = identity.variant === "runtime"
      ? `Set your deployment image to ${image}. For Helm, see https://github.com/hindsightai/flywheel/blob/develop/flywheel-docs/docs/self-hosting/kubernetes.md#upgrade`
      : `Deploy ${image} with your existing data volume. Follow https://github.com/hindsightai/flywheel/blob/develop/flywheel-docs/docs/self-hosting/docker.md#upgrade-the-image`;
    return { ...metadata, state: "available", availableVersion: included, instructions };
  }
  const latest = await upstream(input, "latest", signal);
  if (semver.gt(latest, installed)) return { ...metadata, state: "waiting_for_image", availableVersion: latest };
  return { ...metadata, state: "current", availableVersion: installed };
}

export async function lookupHarnessRelease(input: ReleaseInput): Promise<HarnessReleaseResult> {
  let source = "Unknown installer";
  try {
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(input.packageName)) return { state: "unknown", source };
    const matches = input.version.match(/(?<![\w.-])v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?![\w.-])/g);
    const installed = matches?.length === 1 && semver.valid(matches[0]);
    if (!installed) return { state: "unknown", source };
    const signal = AbortSignal.timeout(8_000);
    if (existsSync(imageMarker)) {
      source = "Flywheel image manifest";
      return await imageRelease(input, installed, signal);
    }
    if (existsSync("/.dockerenv") || existsSync("/run/.containerenv") || input.env.FLYWHEEL_DEPLOYED_IMAGE || input.env.KUBERNETES_SERVICE_HOST || input.env.container) {
      return { state: "unknown", source: "Unidentified container image" };
    }
    if (input.packageName === "@anthropic-ai/claude-code") {
      const result = await claudeInstaller(input, installed, signal);
      if (result) return result;
    }
    if (/\.cmd$/i.test(input.path)) return await windowsNpmRelease(input, installed, signal);
    const binDir = dirname(input.path);
    const prefix = dirname(binDir);
    if (basename(binDir) !== "bin" || !await packageOwns(input, join(prefix, "lib/node_modules", input.packageName), installed)) return { state: "unknown", source };
    const tag = npmChannel(input, installed);
    if (!tag) return { state: "unknown", source: "Global npm install" };
    return await npmRelease(input, installed, tag, signal, ["--global", "--prefix", prefix], `npm install --global --prefix ${quoted(prefix)}`, `npm (${tag})`);
  } catch {
    throw new Error("Could not check harness release metadata");
  }
}
