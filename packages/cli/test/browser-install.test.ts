import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { findChromium } from "../../../apps/server/src/services/chromium";
import { tempHome, type Exec, type ExecResult } from "./helpers";
import { browsersDir, ensureBrowser, findBrowser } from "../src/browser-install";
import { defaultConfig, readEnvFile, writeConfig } from "../src/config";
import { instancePaths, type InstancePaths } from "../src/home";

const { home, cleanup } = tempHome();
after(cleanup);

const LDD_MISSING = ["\tlinux-vdso.so.1 (0x00007ffd)", "\tlibnss3.so => not found", "\tlibatk-1.0.so.0 => not found", "\tlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x00007f)"].join("\n");
const LDD_CLEAN = ["\tlinux-vdso.so.1 (0x00007ffd)", "\tlibnss3.so => /lib/x86_64-linux-gnu/libnss3.so (0x00007f)"].join("\n");

function setup(id: string): InstancePaths {
  const paths = instancePaths(home, id);
  writeConfig(paths, defaultConfig(id));
  return paths;
}

/**
 * Writes an executable where `install` from @puppeteer/browsers puts Chrome for Testing on Linux:
 * `chrome/linux-<build>/chrome-linux64/chrome`, with the `deb.deps` file that ships next to it.
 */
function fakeDownload(calls: string[]) {
  return async (cacheDir: string) => {
    calls.push(cacheDir);
    const binary = join(cacheDir, "chrome", "linux-158.0.8127.36", "chrome-linux64", "chrome");
    mkdirSync(dirname(binary), { recursive: true });
    writeFileSync(binary, "#!/bin/sh\n");
    chmodSync(binary, 0o755);
    writeFileSync(join(dirname(binary), "deb.deps"), "ca-certificates\nlibnss3 (>= 2:3.35)\nlibgtk-3-0 (>= 3.9.10) | libgtk-4-1\n");
    return binary;
  };
}

/** Answers each process by its command line. `ldd` answers from `ldd` in turn, so a second call can differ. */
function scripted(table: Record<string, Partial<ExecResult>>, o: { ldd?: string[] } = {}) {
  const calls: string[] = [];
  const ldd = [...(o.ldd ?? [])];
  const exec: Exec = async (file, args) => {
    const key = [file, ...args].join(" ");
    calls.push(key);
    if (file === "ldd") return { code: 0, stdout: (ldd.length > 1 ? ldd.shift() : ldd[0]) ?? "", stderr: "" };
    const match = Object.entries(table).find(([k]) => key.startsWith(k));
    if (!match) return { code: 127, stdout: "", stderr: `${file}: not found` };
    return { code: 0, stdout: "", stderr: "", ...match[1] };
  };
  return { exec, calls };
}

test("a browser the server already finds is named, and nothing is downloaded or installed", async () => {
  const paths = setup("found");
  const downloads: string[] = [];
  const { exec, calls } = scripted({ "/usr/bin/google-chrome": {} });
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", find: () => "/usr/bin/google-chrome", download: fakeDownload(downloads) });
  assert.deepEqual(result, { outcome: "found", path: "/usr/bin/google-chrome" });
  assert.deepEqual(lines, ["Agents use the browser at /usr/bin/google-chrome. Nothing to install."]);
  assert.deepEqual(downloads, []);
  assert.deepEqual(calls, ["/usr/bin/google-chrome --headless=new --disable-gpu --dump-dom about:blank"], "on Linux it checks only the sandbox");
  assert.deepEqual(readEnvFile(paths.envFile), {});

  // On macOS a found browser is not even started.
  const mac = scripted({});
  await ensureBrowser(paths, { exec: mac.exec, say: () => {}, env: {}, platform: "darwin", find: () => "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  assert.deepEqual(mac.calls, []);
});

test("a relay in the instance .env is the browser, so nothing is installed", async () => {
  const paths = setup("relay");
  writeFileSync(paths.envFile, "HOS_BROWSER_RELAY_URL=http://127.0.0.1:9222\n");
  const downloads: string[] = [];
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec: scripted({}).exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, find: () => null, download: fakeDownload(downloads) });
  assert.equal(result.outcome, "found");
  assert.deepEqual(lines, ["Agents use the browser relay at http://127.0.0.1:9222. Nothing to install."]);
  assert.deepEqual(downloads, []);
});

test("with no browser, Chrome for Testing downloads into <instance>/browsers, where the server's findChromium finds it", async () => {
  const paths = setup("download");
  const downloads: string[] = [];
  const { exec, calls } = scripted({ [join(browsersDir(paths), "chrome")]: {} });
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "darwin", find: () => null, download: fakeDownload(downloads) });
  const binary = join(paths.root, "browsers", "chrome", "linux-158.0.8127.36", "chrome-linux64", "chrome");
  assert.deepEqual(downloads, [join(paths.root, "browsers")]);
  assert.deepEqual(result, { outcome: "installed", path: binary });
  assert.ok(calls.includes(`${binary} --headless=new --disable-gpu --dump-dom about:blank`), calls.join("\n"));
  assert.ok(!calls.some((c) => c.startsWith("ldd")), "ldd runs on Linux only");
  assert.match(lines.join("\n"), /Downloading Chrome for Testing into .*browsers/);
  assert.match(lines.join("\n"), /Chrome starts with its sandbox\./);
  // The server looks in the same place, with the instance root as its data dir (HOS_INSTANCE_DIR).
  assert.equal(findChromium({ PATH: "" }, paths.root), binary);
  assert.deepEqual(findBrowser(paths, {}), { kind: "chromium", path: binary, downloaded: true });

  // A second run finds the download and checks it again. It downloads nothing.
  const again = await ensureBrowser(paths, { exec, say: () => {}, env: {}, platform: "darwin", download: fakeDownload(downloads) });
  assert.equal(again.outcome, "installed");
  assert.equal(downloads.length, 1);
});

test("on Linux as root, missing libraries are installed with apt-get satisfy from Chrome's deb.deps", async () => {
  const paths = setup("libs-root");
  const { exec, calls } = scripted({ "apt-get --version": {}, env: {}, [join(browsersDir(paths), "chrome")]: {} }, { ldd: [LDD_MISSING, LDD_CLEAN] });
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: true, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed", lines.join("\n"));
  const satisfy = "env DEBIAN_FRONTEND=noninteractive apt-get satisfy -y --no-install-recommends ca-certificates, libnss3 (>= 2:3.35), libgtk-3-0 (>= 3.9.10) | libgtk-4-1";
  assert.ok(calls.includes(satisfy), calls.join("\n"));
  assert.ok(!calls.some((c) => c.startsWith("sudo")), "root needs no sudo");
  assert.match(lines.join("\n"), /Chrome needs 2 shared libraries that this machine does not have: libnss3\.so, libatk-1\.0\.so\.0\./);
  assert.match(lines.join("\n"), /The shared libraries are installed\./);
});

test("apt-get update runs when satisfy fails, then satisfy runs again", async () => {
  const paths = setup("libs-update");
  let satisfies = 0;
  const base = scripted({ "apt-get --version": {}, "sudo -n true": {}, [join(browsersDir(paths), "chrome")]: {} }, { ldd: [LDD_MISSING, LDD_CLEAN] });
  const exec: Exec = async (file, args, o) => {
    if (args.includes("satisfy") && (satisfies += 1) === 1) {
      base.calls.push([file, ...args].join(" "));
      return { code: 100, stdout: "", stderr: "E: Unable to locate package libnss3" };
    }
    if (file === "sudo" && args.includes("apt-get")) {
      base.calls.push([file, ...args].join(" "));
      return { code: 0, stdout: "", stderr: "" };
    }
    return base.exec(file, args, o);
  };
  const result = await ensureBrowser(paths, { exec, say: () => {}, env: {}, platform: "linux", root: false, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed");
  const apt = base.calls.filter((c) => c.includes("apt-get") && !c.endsWith("--version"));
  assert.equal(apt.length, 3, apt.join("\n"));
  assert.match(apt[0]!, /^sudo -n env DEBIAN_FRONTEND=noninteractive apt-get satisfy /);
  assert.equal(apt[1], "sudo -n env DEBIAN_FRONTEND=noninteractive apt-get update");
  assert.match(apt[2]!, /^sudo -n env DEBIAN_FRONTEND=noninteractive apt-get satisfy /);
});

test("not root and no passwordless sudo: it prints the one command to run, installs nothing, and does not throw", async () => {
  const paths = setup("libs-no-sudo");
  const { exec, calls } = scripted({ "apt-get --version": {}, "sudo -n true": { code: 1, stderr: "sudo: a password is required" } }, { ldd: [LDD_MISSING] });
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: false, interactive: false, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "incomplete");
  assert.ok(!calls.some((c) => c.includes("satisfy")), calls.join("\n"));
  const text = lines.join("\n");
  assert.match(text, /Installing them needs root, and sudo asks for a password that only a person can type\./);
  assert.ok(
    text.includes('sudo apt-get update && sudo apt-get satisfy -y --no-install-recommends "ca-certificates, libnss3 (>= 2:3.35), libgtk-3-0 (>= 3.9.10) | libgtk-4-1"'),
    text,
  );
  assert.match(text, /hindsight-os browser install/);
});

test("with dnf, the Fedora packages are installed", async () => {
  const paths = setup("libs-dnf");
  const { exec, calls } = scripted({ "dnf --version": {}, "dnf install": {}, [join(browsersDir(paths), "chrome")]: {} }, { ldd: [LDD_MISSING, LDD_CLEAN] });
  const result = await ensureBrowser(paths, { exec, say: () => {}, env: {}, platform: "linux", root: true, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed");
  assert.ok(calls.some((c) => c.startsWith("dnf install -y nss atk at-spi2-atk cups-libs")), calls.join("\n"));
});

test("a failed download says what failed and names the command to run later, and does not throw", async () => {
  const paths = setup("download-fails");
  const lines: string[] = [];
  const result = await ensureBrowser(paths, {
    exec: scripted({}).exec,
    say: (l) => lines.push(stripVTControlCharacters(l)),
    env: {},
    platform: "linux",
    find: () => null,
    download: async () => {
      throw new Error("getaddrinfo ENOTFOUND storage.googleapis.com");
    },
  });
  assert.deepEqual(result, { outcome: "failed" });
  const text = lines.join("\n");
  assert.match(text, /Could not download Chrome for Testing: getaddrinfo ENOTFOUND storage\.googleapis\.com\./);
  assert.match(text, /Agents have no browser until you run .*hindsight-os browser install/);
});

test("on Linux, a failed download installs the system's Chromium package, and agents use it", async () => {
  const paths = setup("system-chromium");
  const lines: string[] = [];
  let installed = false;
  const { exec, calls } = scripted({ "apt-get --version": {}, "env DEBIAN_FRONTEND=noninteractive apt-get install": {}, "/usr/bin/chromium --headless=new": {} });
  const result = await ensureBrowser(paths, {
    exec: async (file, args, o) => {
      const r = await exec(file, args, o);
      if (args.includes("chromium") && args.includes("install")) installed = true;
      return r;
    },
    say: (l) => lines.push(stripVTControlCharacters(l)),
    env: {},
    platform: "linux",
    root: true,
    find: () => (installed ? "/usr/bin/chromium" : null),
    download: async () => {
      throw new Error("Chrome for Testing has no build for linux on arm64");
    },
  });
  assert.deepEqual(result, { outcome: "installed", path: "/usr/bin/chromium" });
  assert.ok(calls.includes("env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends chromium"), calls.join("\n"));
  const text = lines.join("\n");
  assert.match(text, /Installing the system's Chromium package\./);
  assert.match(text, /Agents use the browser at \/usr\/bin\/chromium\./);
});

/** The downloaded binary of `fakeDownload` in an instance. */
const binaryOf = (paths: InstancePaths) => join(browsersDir(paths), "chrome", "linux-158.0.8127.36", "chrome-linux64", "chrome");
const sandboxed = (key: string) => key.includes("--headless=new") && !key.includes("--no-sandbox");

/**
 * Chrome that starts with `--no-sandbox` always, and with its sandbox only once `sandboxWorks()` is true. Other
 * commands answer from `table`, as in `scripted`.
 */
function sandboxExec(paths: InstancePaths, table: Record<string, Partial<ExecResult>>, sandboxWorks: () => boolean) {
  const base = scripted(table, { ldd: [LDD_CLEAN] });
  const binary = binaryOf(paths);
  const exec: Exec = async (file, args, o) => {
    const key = [file, ...args].join(" ");
    if (file !== binary) return base.exec(file, args, o);
    base.calls.push(key);
    if (!sandboxed(key) || sandboxWorks()) return { code: 0, stdout: "<html></html>", stderr: "" };
    return { code: 133, stdout: "", stderr: "FATAL:zygote_host_impl_linux.cc No usable sandbox!" };
  };
  return { exec, calls: base.calls };
}

test("as root, Chrome runs without its sandbox: HOS_CHROMIUM_NO_SANDBOX=1 goes into .env, and the person reads why", async () => {
  const paths = setup("sandbox-root");
  const { exec, calls } = sandboxExec(paths, { "sysctl -n kernel.apparmor_restrict_unprivileged_userns": { stdout: "1\n" } }, () => false);
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: true, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed");
  assert.equal(readEnvFile(paths.envFile).HOS_CHROMIUM_NO_SANDBOX, "1");
  assert.ok(!calls.some((c) => c.includes("apparmor")), "a profile does not help root");
  const text = lines.join("\n");
  assert.match(text, /Agents' browser runs without Chrome's sandbox on this machine\. Hindsight OS runs as root, and Chrome refuses its sandbox for root\. To keep the sandbox, run Hindsight OS as a user that is not root\./);
  assert.match(text, /now holds HOS_CHROMIUM_NO_SANDBOX=1, so the server starts Chrome with --no-sandbox\./);
});

test("under AppArmor, a profile for the downloaded Chrome is installed with sudo -n, and the sandbox works again", async () => {
  const paths = setup("sandbox-apparmor");
  let loaded = false;
  const { exec, calls } = sandboxExec(
    paths,
    { "sysctl -n kernel.apparmor_restrict_unprivileged_userns": { stdout: "1\n" }, "sudo -n true": {}, "sudo -n install": {}, "sudo -n apparmor_parser": {} },
    () => loaded,
  );
  const watching: Exec = async (file, args, o) => {
    if (args.includes("apparmor_parser")) loaded = true;
    return exec(file, args, o);
  };
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec: watching, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: false, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed", lines.join("\n"));
  const local = join(browsersDir(paths), "hindsight-os-chrome.apparmor");
  assert.ok(calls.includes(`sudo -n install -m 644 ${local} /etc/apparmor.d/hindsight-os-chrome`), calls.join("\n"));
  assert.ok(calls.includes("sudo -n apparmor_parser -r /etc/apparmor.d/hindsight-os-chrome"));
  assert.equal(
    readFileSync(local, "utf8"),
    `abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile hindsight-os-chrome "${binaryOf(paths)}" flags=(unconfined) {\n  userns,\n\n  include if exists <local/hindsight-os-chrome>\n}\n`,
  );
  assert.equal(readEnvFile(paths.envFile).HOS_CHROMIUM_NO_SANDBOX, undefined);
  const text = lines.join("\n");
  assert.match(text, /AppArmor on this machine stops programs from making user namespaces/);
  assert.match(text, /The AppArmor profile is loaded\./);
  assert.match(text, /Chrome starts with its sandbox\./);
});

test("under AppArmor with no root, it prints the profile commands and runs Chrome without its sandbox", async () => {
  const paths = setup("sandbox-apparmor-no-root");
  const { exec, calls } = sandboxExec(paths, { "sysctl -n kernel.apparmor_restrict_unprivileged_userns": { stdout: "1\n" }, "sudo -n true": { code: 1 } }, () => false);
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: false, interactive: false, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed");
  assert.ok(!calls.some((c) => c.includes("apparmor_parser")));
  const local = join(browsersDir(paths), "hindsight-os-chrome.apparmor");
  const text = lines.join("\n");
  assert.ok(text.includes(`To keep Chrome's sandbox, run these commands, then hindsight-os browser install: sudo install -m 644 ${local} /etc/apparmor.d/hindsight-os-chrome && sudo apparmor_parser -r /etc/apparmor.d/hindsight-os-chrome`), text);
  assert.match(text, /Agents' browser runs without Chrome's sandbox on this machine\. AppArmor on this machine stops Chrome's sandbox\./);
  assert.equal(readEnvFile(paths.envFile).HOS_CHROMIUM_NO_SANDBOX, "1");
});

test("a sandbox that fails for another reason runs Chrome without it, and a later run that finds it works removes the variable", async () => {
  const paths = setup("sandbox-other");
  let works = false;
  const { exec } = sandboxExec(paths, { "sysctl -n kernel.apparmor_restrict_unprivileged_userns": { stdout: "0\n" } }, () => works);
  const lines: string[] = [];
  await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: false, find: () => null, download: fakeDownload([]) });
  assert.equal(readEnvFile(paths.envFile).HOS_CHROMIUM_NO_SANDBOX, "1");
  assert.match(lines.join("\n"), /Chrome cannot start its sandbox on this machine: FATAL:zygote_host_impl_linux\.cc No usable sandbox!\./);

  works = true;
  const later: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => later.push(l), env: {}, platform: "linux", root: false, download: fakeDownload([]) });
  assert.equal(result.outcome, "installed");
  assert.equal(readEnvFile(paths.envFile).HOS_CHROMIUM_NO_SANDBOX, undefined);
  assert.match(later.join("\n"), /Chrome's sandbox works now, so HOS_CHROMIUM_NO_SANDBOX is gone from .*\.env\./);
});

test("a Chrome that does not start even without its sandbox is reported, and nothing is written", async () => {
  const paths = setup("no-start");
  const binary = binaryOf(paths);
  const { exec } = scripted({ [binary]: { code: 127, stderr: "error while loading shared libraries: libgbm.so.1" } }, { ldd: [LDD_CLEAN] });
  const lines: string[] = [];
  const result = await ensureBrowser(paths, { exec, say: (l) => lines.push(stripVTControlCharacters(l)), env: {}, platform: "linux", root: true, find: () => null, download: fakeDownload([]) });
  assert.equal(result.outcome, "incomplete");
  assert.match(lines.join("\n"), /but it did not start: error while loading shared libraries: libgbm\.so\.1\./);
  assert.deepEqual(readEnvFile(paths.envFile), {});
});
