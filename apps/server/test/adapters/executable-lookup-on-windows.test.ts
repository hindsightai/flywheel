/**
 * Issue #33: on Windows the server could not find the Claude Code executable.
 *
 * Windows stores an executable with an extension. The native installer writes `claude.exe`, and a package installed
 * with npm writes a `claude.cmd` shim. `resolveOnPath` looked for a file named exactly `claude` and found nothing, so
 * the harness list said Claude Code was not installed.
 *
 * The test runs on every operating system. It writes real files on the disk of this machine, then gives the lookup
 * those same files written the way Windows writes them: a `\` between the parts, and a PATH separated with `;`. One
 * mock lets `node:fs` read a name that holds `\`. The lookup itself is told which operating system it runs for, so
 * the same test covers Windows and this machine.
 */
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as NodeFs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { resolveExecutable, resolveOnPath } from "../../src/adapters/process";
import { resolveClaudeBinary } from "../../src/adapters/claude-local/args";

/**
 * The disk of this machine cannot open a path that holds `\`. Each call turns one back into `/`. Windows also matches
 * file names without regard to case, so `claude.EXE` from PATHEXT opens `claude.exe`. A Linux disk is case-sensitive,
 * so the name is matched against the folder the way Windows would.
 */
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  const onDisk = (path: string): string => {
    const slashed = path.replaceAll("\\", "/");
    const cut = slashed.lastIndexOf("/");
    const dir = slashed.slice(0, cut);
    const name = slashed.slice(cut + 1).toLowerCase();
    try {
      const entry = actual.readdirSync(dir).find((one) => one.toLowerCase() === name);
      return entry ? `${dir}/${entry}` : slashed;
    } catch {
      return slashed;
    }
  };
  return {
    ...actual,
    accessSync: (path: string, mode?: number) => actual.accessSync(onDisk(path), mode),
    statSync: (path: string) => actual.statSync(onDisk(path)),
    readdirSync: (path: string) => actual.readdirSync(onDisk(path)),
  };
});

/** A folder on the PATH, written the way Windows writes it. */
const windowsPath = (dir: string): string => dir.replaceAll("/", "\\");

/** One executable in a folder, written and marked the way this machine marks one. */
function writeExecutable(dir: string, name: string): string {
  const file = join(dir, name);
  writeFileSync(file, "#!/bin/sh\n");
  chmodSync(file, 0o755);
  return file;
}

describe("finding an executable on Windows", () => {
  it("finds claude.exe when PATHEXT names .EXE", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-claude-"));
    writeExecutable(dir, "claude.exe");
    const env = { PATH: windowsPath(dir), PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(resolveOnPath("claude", env, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
  });

  it("finds codex.cmd when PATHEXT names .CMD", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-codex-"));
    writeExecutable(dir, "codex.cmd");
    const env = { PATH: windowsPath(dir), PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(resolveOnPath("codex", env, "win32")).toBe(windowsPath(join(dir, "codex.cmd")));
  });

  it("skips the extensionless shell script that npm writes next to claude.cmd", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-npm-"));
    writeExecutable(dir, "claude");
    writeExecutable(dir, "claude.cmd");
    writeExecutable(dir, "claude.ps1");
    const env = { PATH: windowsPath(dir), PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(resolveOnPath("claude", env, "win32")).toBe(windowsPath(join(dir, "claude.cmd")));
  });

  it("does not find a file with no PATHEXT extension", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-bare-"));
    writeExecutable(dir, "tool");
    expect(resolveOnPath("tool", { PATH: windowsPath(dir), PATHEXT: ".BAT;.CMD" }, "win32")).toBeNull();
  });

  it("takes a name that already ends in a PATHEXT extension as written", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-written-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath("claude.exe", { PATH: windowsPath(dir), PATHEXT: ".EXE" }, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
  });

  it("tries the extensions in the order PATHEXT gives", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-order-"));
    writeExecutable(dir, "gadget.bat");
    writeExecutable(dir, "gadget.cmd");
    const path = { PATH: windowsPath(dir) };
    expect(resolveOnPath("gadget", { ...path, PATHEXT: ".CMD;.BAT" }, "win32")).toBe(windowsPath(join(dir, "gadget.cmd")));
    expect(resolveOnPath("gadget", { ...path, PATHEXT: ".BAT;.CMD" }, "win32")).toBe(windowsPath(join(dir, "gadget.bat")));
  });

  it("falls back to the extensions Windows uses when PATHEXT is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-no-pathtext-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath("claude", { PATH: windowsPath(dir) }, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
  });

  it("reads an extension PATHEXT writes without a dot", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-no-dot-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath("claude", { PATH: windowsPath(dir), PATHEXT: "EXE" }, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
  });

  it("adds the extensions to a path that names no extension", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-absolute-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath(windowsPath(join(dir, "claude")), { PATH: "", PATHEXT: ".EXE" }, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
  });

  it("finds nothing when no extension of PATHEXT matches", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-absent-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath("claude", { PATH: windowsPath(dir), PATHEXT: ".BAT" }, "win32")).toBeNull();
  });

  it("resolves one file through the extensions, which is how the local install is found", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-local-"));
    writeExecutable(dir, "claude.exe");
    const file = windowsPath(join(dir, "claude"));
    expect(resolveExecutable(file, { PATHEXT: ".EXE" }, "win32")).toBe(windowsPath(join(dir, "claude.exe")));
    expect(resolveExecutable(windowsPath(join(dir, "absent")), { PATHEXT: ".EXE" }, "win32")).toBeNull();
  });
});

describe("the lookup of this machine is unchanged", () => {
  it("finds a file named exactly claude and never adds an extension", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-posix-"));
    writeExecutable(dir, "claude");
    writeExecutable(dir, "claude.exe");
    const env = { PATH: dir, PATHEXT: ".EXE;.CMD" };
    expect(resolveOnPath("claude", env, "darwin")).toBe(join(dir, "claude"));
    expect(resolveOnPath("claude", env, "linux")).toBe(join(dir, "claude"));
  });

  it("does not find claude.exe on this machine, because PATHEXT belongs to Windows", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-posix-only-"));
    writeExecutable(dir, "claude.exe");
    expect(resolveOnPath("claude", { PATH: dir, PATHEXT: ".EXE" }, "darwin")).toBeNull();
  });
});

describe("the local Claude Code install on Windows", () => {
  it("finds ~/.claude/local/claude.exe", () => {
    const home = mkdtempSync(join(tmpdir(), "flywheel-home-"));
    mkdirSync(join(home, ".claude", "local"), { recursive: true });
    writeExecutable(join(home, ".claude", "local"), "claude.exe");
    const found = resolveClaudeBinary({}, { home, env: { PATH: "/nonexistent", PATHEXT: ".EXE;.CMD" }, platform: "win32" });
    expect(found?.replaceAll("\\", "/")).toBe(join(home, ".claude", "local", "claude.exe"));
  });

  it("still takes the install on PATH when the local folder holds no executable", () => {
    const home = mkdtempSync(join(tmpdir(), "flywheel-home-empty-"));
    const dir = mkdtempSync(join(tmpdir(), "flywheel-path-"));
    writeExecutable(dir, "claude.exe");
    const found = resolveClaudeBinary({}, { home, env: { PATH: dir, PATHEXT: ".EXE;.CMD" }, platform: "win32" });
    expect(found?.replaceAll("\\", "/")).toBe(join(dir, "claude.exe"));
  });
});