import type * as filesystem from "node:fs";
import type * as asyncFilesystem from "node:fs/promises";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookupHarnessRelease } from "../../src/services/harness-release";

const fixture = vi.hoisted(() => ({ image: false, root: "" }));
vi.mock("node:fs", async (load) => ({
  ...await load<typeof filesystem>(),
  existsSync: (file: string) => file === "/opt/flywheel/harness-release.json" && fixture.image,
}));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof asyncFilesystem>();
  const local = (file: string) => file.startsWith("/opt/") ? join(fixture.root, file) : file;
  return { ...fs, readFile: (file: string, encoding: BufferEncoding) => fs.readFile(local(file), encoding),
    realpath: (file: string) => fs.realpath(local(file)) };
});

const pkg = "@example/worker";
const publishedDigest = "sha256:" + "f".repeat(64);
const arch = process.arch === "x64" ? "amd64" : process.arch;

async function install(version = "1.2.9") {
  const binDir = fixture.image ? "/opt/harness/node_modules/.bin" : join(fixture.root, "bin");
  const root = fixture.image ? join(fixture.root, "/opt/harness/node_modules") : join(fixture.root, "lib/node_modules");
  const localBin = fixture.image ? join(fixture.root, binDir) : binDir;
  const dir = join(root, pkg);
  await mkdir(dir, { recursive: true });
  await mkdir(localBin, { recursive: true });
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: pkg, version, bin: { worker: "cli.js" } }));
  await writeFile(join(dir, "cli.js"), "");
  await symlink(join(dir, "cli.js"), join(localBin, "worker"));
  return { path: join(binDir, "worker"), packageName: pkg, version: "worker-cli " + version, env: {} };
}

function releaseIndex(imageVersion: string, harnessVersion: string, variant = "runtime", reportDigest = publishedDigest) {
  const report = { version: imageVersion, variant, platforms: { [arch]: { digest: reportDigest, harnesses: { [pkg]: harnessVersion } } } };
  return Response.json({ annotations: { "ai.hindsight.flywheel.harnesses": JSON.stringify(report) },
    manifests: [{ digest: publishedDigest, platform: { architecture: arch, os: "linux" } }] });
}

async function installedImage(targetHarness: string, targetDigest?: string) {
  fixture.image = true;
  await mkdir(join(fixture.root, "/opt/flywheel"), { recursive: true });
  await writeFile(join(fixture.root, "/opt/flywheel/harness-release.json"), JSON.stringify({ version: "0.4.0-next.9", variant: "runtime" }));
  const input = await install();
  const fetcher = vi.fn(async (url: string) => {
    if (url.startsWith("https://ghcr.io/token?")) return Response.json({ token: "anonymous" });
    if (url.endsWith("/0.4.0-next.9-runtime")) return releaseIndex("0.4.0-next.9", "1.2.9");
    if (url.endsWith("/next-runtime")) return releaseIndex("0.4.0-next.10", targetHarness, "runtime", targetDigest);
    if (url.startsWith("https://registry.npmjs.org/")) return Response.json({ name: pkg, version: "1.3.0" });
    throw Error("unexpected lookup");
  });
  vi.stubGlobal("fetch", fetcher);
  return { ...input, env: { FLYWHEEL_DEPLOYED_IMAGE: "ghcr.io/hindsightai/flywheel:next-runtime" } };
}

describe("declared harness release discovery", () => {
  beforeEach(async () => { fixture.root = await mkdtemp(join(tmpdir(), "harness-release-")); fixture.image = false; });
  afterEach(async () => { vi.unstubAllGlobals(); await rm(fixture.root, { recursive: true, force: true }); });

  it("identifies a custom npm harness by its package and executable, and checks its configured channel", async () => {
    const input = await install("1.3.0-beta.9");
    const fetcher = vi.fn(async () => Response.json({ name: pkg, version: "1.3.0-beta.10" }));
    vi.stubGlobal("fetch", fetcher);
    expect((await lookupHarnessRelease(input)).state).toBe("unknown");
    expect(fetcher).not.toHaveBeenCalled();
    const onInstaller = vi.fn();
    const result = await lookupHarnessRelease({ ...input, onInstaller, env: { FLYWHEEL_HARNESS_RELEASE_CHANNEL_EXAMPLE_WORKER: "beta" } });
    expect(onInstaller).toHaveBeenCalledWith({ file: "npm", args: ["install", "--global", "--prefix", fixture.root, "@example/worker@1.3.0-beta.10"] });
    expect(result).toMatchObject({ state: "available", source: "npm (beta)", availableVersion: "1.3.0-beta.10" });
    expect(result.instructions).toContain("@example/worker@beta");
    expect(fetcher).toHaveBeenCalledWith("https://registry.npmjs.org/%40example%2Fworker/beta", expect.objectContaining({ redirect: "error" }));
  });

  it("does not offer a downgrade, or mark failed and incompatible checks current", async () => {
    const input = await install();
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ name: pkg, version: "1.2.8" }))
      .mockResolvedValueOnce(Response.json({ name: pkg, version: "2.0.0", engines: { node: ">999" } }))
      .mockRejectedValueOnce(new Error("network offline"));
    vi.stubGlobal("fetch", fetcher);
    expect((await lookupHarnessRelease(input)).state).toBe("current");
    await expect(lookupHarnessRelease(input)).rejects.toThrow("Could not check harness release metadata");
    await expect(lookupHarnessRelease(input)).rejects.toThrow("Could not check harness release metadata");
  });

  it("does not infer the installer from a matching filename or offer global npm commands in a custom image", async () => {
    const input = await install();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect((await lookupHarnessRelease({ ...input, path: join(fixture.root, "worker") })).state).toBe("unknown");
    expect((await lookupHarnessRelease({ ...input, env: { KUBERNETES_SERVICE_HOST: "cluster" } })).state).toBe("unknown");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("checks Anthropic's selected native channel and the matching platform manifest", async () => {
    const home = fixture.root;
    const versions = join(home, ".local/share/claude/versions");
    const bin = join(home, ".local/bin");
    await Promise.all([mkdir(versions, { recursive: true }), mkdir(bin, { recursive: true }), mkdir(join(home, ".claude"))]);
    await writeFile(join(versions, "2.1.100"), "");
    await symlink(join(versions, "2.1.100"), join(bin, "claude"));
    await writeFile(join(home, ".claude/settings.json"), JSON.stringify({ autoUpdatesChannel: "stable" }));
    const fetcher = vi.fn(async (url: string) => {
      if (url === "https://downloads.claude.ai/claude-code-releases/stable") return new Response("2.1.200");
      if (url === "https://downloads.claude.ai/claude-code-releases/2.1.200/manifest.json")
        return Response.json({ version: "2.1.200", platforms: { [process.platform + "-" + process.arch]: { binary: "claude" },
          [process.platform + "-" + process.arch + "-musl"]: { binary: "claude" } } });
      throw Error("unexpected lookup");
    });
    vi.stubGlobal("fetch", fetcher);
    const onInstaller = vi.fn();
    const result = await lookupHarnessRelease({ onInstaller, path: join(bin, "claude"), version: "2.1.100 (Claude Code)", packageName: "@anthropic-ai/claude-code", env: { HOME: home } });
    expect(result).toMatchObject({ state: "available", availableVersion: "2.1.200", source: "Claude native installer (stable)" });
    expect(result.instructions).toContain(" update");
    expect(onInstaller).toHaveBeenCalledWith({ file: join(bin, "claude"), args: ["update"] });
  });

  it("verifies the preferred Claude local wrapper and names its own npm prefix", async () => {
    const home = fixture.root;
    const prefix = join(home, ".claude/local");
    const pkgDir = join(prefix, "node_modules/@anthropic-ai/claude-code");
    const bin = join(prefix, "node_modules/.bin");
    await Promise.all([mkdir(pkgDir, { recursive: true }), mkdir(bin, { recursive: true })]);
    await writeFile(join(pkgDir, "package.json"), JSON.stringify({ name: "@anthropic-ai/claude-code", version: "2.1.100", bin: { claude: "cli" } }));
    await writeFile(join(pkgDir, "cli"), "");
    await symlink(join(pkgDir, "cli"), join(bin, "claude"));
    await writeFile(join(prefix, "claude"), `#!/bin/bash\nexec "${bin}/claude" "$@"`);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ name: "@anthropic-ai/claude-code", version: "2.1.200" })));
    const input = { path: join(prefix, "claude"), version: "2.1.100", packageName: "@anthropic-ai/claude-code", env: { HOME: home } };
    expect(await lookupHarnessRelease(input)).toMatchObject({ state: "available", instructions: `npm install --prefix '${prefix}' @anthropic-ai/claude-code@latest` });
    await writeFile(input.path, "#!/bin/bash\nexec /usr/local/bin/claude \"$@\"");
    expect((await lookupHarnessRelease(input)).state).toBe("unknown");
  });

  it("verifies a Windows npm native shim and rejects a modified launcher", async () => {
    const dir = join(fixture.root, "node_modules", pkg);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: pkg, version: "1.2.9", bin: { worker: "worker.exe" } }));
    await writeFile(join(dir, "worker.exe"), "");
    const path = join(fixture.root, "worker.cmd");
    const header = ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0"];
    const run = '"%dp0%\\node_modules\\@example\\worker\\worker.exe"   %*';
    await writeFile(path, [...header, run].join("\r\n"));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ name: pkg, version: "1.3.0" })));
    const input = { path, packageName: pkg, version: "1.2.9", env: {} };
    expect(await lookupHarnessRelease(input)).toMatchObject({ state: "available", source: "npm (latest, PowerShell)" });
    await writeFile(path, [...header, "other-program", run].join("\r\n"));
    expect((await lookupHarnessRelease(input)).state).toBe("unknown");
  });

  it("returns the verified upgrade for the same variant, platform and Flywheel channel", async () => {
    const result = await lookupHarnessRelease(await installedImage("1.2.10"));
    expect(result).toMatchObject({ state: "available", installedImageVersion: "0.4.0-next.9", imageVersion: "0.4.0-next.10", availableVersion: "1.2.10" });
    expect(result.instructions).toContain("ghcr.io/hindsightai/flywheel:0.4.0-next.10-runtime");
  });

  it("distinguishes an upstream release that is still waiting for an image", async () => {
    const result = await lookupHarnessRelease(await installedImage("1.2.9"));
    expect(result).toMatchObject({ state: "waiting_for_image", availableVersion: "1.3.0" });
    expect(result.instructions).toBeUndefined();
  });

  it("rejects a custom image inheriting the marker and an unrecognized image digest", async () => {
    const input = await installedImage("1.2.10");
    for (const ref of ["registry.example/flywheel:next-runtime", "ghcr.io/hindsightai/flywheel@sha256:" + "a".repeat(64)]) {
      expect((await lookupHarnessRelease({ ...input, env: { FLYWHEEL_DEPLOYED_IMAGE: ref } })).state).toBe("unknown");
    }
  });

  it("rejects a report bound to a different platform digest", async () => {
    await expect(lookupHarnessRelease(await installedImage("1.2.10", "sha256:" + "0".repeat(64)))).rejects.toThrow("Could not check harness release metadata");
  });
});
