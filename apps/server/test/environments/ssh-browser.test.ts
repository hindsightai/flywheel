import { EventEmitter } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { createSshBrowserLauncher, remoteBrowserScript, type SshChild, type SshSpawn } from "../../src/environments/ssh-browser";

/**
 * Nothing in this suite opens a connection: the launcher is built around a spawner, and the tests inject one
 * whose child is an emitter with a stderr the test writes the remote Chromium's line into.
 */
function fakeSsh() {
  const calls: Array<{ command: string; args: string[]; env: Record<string, string> }> = [];
  const children: Array<FakeChild> = [];
  const spawn: SshSpawn = (command, args, options) => {
    calls.push({ command, args, env: options.env });
    const child = new FakeChild();
    children.push(child);
    return child;
  };
  return { calls, children, spawn };
}

class FakeChild extends EventEmitter implements SshChild {
  pid = 4242;
  stdin = new PassThrough();
  stderr = new PassThrough();
  signals: NodeJS.Signals[] = [];
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    // ssh dies promptly on SIGTERM; the exit event is what the launcher waits on.
    setImmediate(() => this.emit("exit", null, signal));
    return true;
  }
  /** What the remote Chromium prints once its socket is open, forwarded through ssh's stderr. */
  ready(remotePort: number, id = "0b1c2d3e-aaaa-bbbb-cccc-ddddeeeeffff"): void {
    this.stderr.write(`\nDevTools listening on ws://127.0.0.1:${remotePort}/devtools/browser/${id}\n`);
  }
}

const remotePortOf = (args: string[]): number => Number(args[args.indexOf("-L") + 1]!.split(":").at(-1));
const localPortOf = (args: string[]): number => Number(args[args.indexOf("-L") + 1]!.split(":")[1]);

/** Wait for a condition instead of sleeping a guessed number of milliseconds. A fixed sleep is a race the full suite loses. */
async function until(predicate: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("a browser on an ssh host", () => {
  it("holds one ssh per session with a loopback forward to the remote DevTools port, and the DevTools line is the endpoint", async () => {
    const s = fakeSsh();
    const launcher = createSshBrowserLauncher({ config: { host: "build.internal", user: "flywheel", port: 2222 }, credentials: {}, spawn: s.spawn });
    expect(launcher.kind).toBe("ssh");
    const launching = launcher.launch({ sessionId: "sess-1", width: 1280, height: 800 });
    await new Promise((r) => setImmediate(r));
    const call = s.calls[0]!;
    expect(call.command).toBe("ssh");
    const remotePort = remotePortOf(call.args);
    const localPort = localPortOf(call.args);
    expect(remotePort).toBeGreaterThanOrEqual(20_000);
    expect(localPort).toBeGreaterThan(0);
    expect(call.args.slice(0, -1)).toEqual([
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=accept-new",
      "-o", "ConnectTimeout=10",
      "-o", "ExitOnForwardFailure=yes",
      "-o", "PermitLocalCommand=no",
      "-p", "2222",
      "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
      "flywheel@build.internal",
      "--",
    ]);
    // The remote script starts a headless Chromium on the port we chose, with the flags every Chromium gets.
    const script = call.args.at(-1)!;
    expect(script).toContain(`'--remote-debugging-port=${remotePort}'`);
    expect(script).toContain("'--headless=new'");
    expect(script).toContain("'--window-size=1280,800'");
    expect(script).toContain("'--no-first-run'");
    // Only the ssh client's own environment crosses into the client process: no database URL, no FLYWHEEL_* of ours.
    expect(Object.keys(call.env).every((k) => ["PATH", "HOME", "USER", "LOGNAME", "SSH_AUTH_SOCK", "TMPDIR", "LANG", "LC_ALL", "TERM"].includes(k))).toBe(true);

    s.children[0]!.ready(remotePort, "abc-123");
    const launched = await launching;
    expect(launched.endpoint).toEqual({ launcher: "ssh", wsUrl: `ws://127.0.0.1:${localPort}/devtools/browser/abc-123`, portable: false });
    await launched.kill();
  });

  it("writes the private key to a 0600 file, passes its path and never its value, and removes it when ssh exits", async () => {
    let seen: { mode: number; content: string } | null = null;
    const s = fakeSsh();
    const spawn: SshSpawn = (command, args, options) => {
      const child = s.spawn(command, args, options);
      const path = args[args.indexOf("-i") + 1]!;
      void stat(path).then(async (st) => {
        seen = { mode: st.mode & 0o777, content: await readFile(path, "utf8") };
      });
      return child;
    };
    const launcher = createSshBrowserLauncher({ config: { host: "h", user: "u", privateKey: { secretKey: "BUILD_BOX_KEY" } }, credentials: { BUILD_BOX_KEY: "-----BEGIN OPENSSH PRIVATE KEY-----" }, spawn });
    const launching = launcher.launch({ sessionId: "sess-2", width: 800, height: 600 });
    // Wait for the spawn and the key read, rather than guessing at 20ms: under a full-suite load this test
    // reached the assertion before ssh had been spawned and read `calls[0]` of an empty array.
    await until(() => s.calls.length > 0 && seen !== null);
    const args = s.calls[0]!.args;
    expect(args.join(" ")).not.toContain("BEGIN OPENSSH");
    expect(seen).toEqual({ mode: 0o600, content: "-----BEGIN OPENSSH PRIVATE KEY-----\n" });
    const keyPath = args[args.indexOf("-i") + 1]!;
    s.children[0]!.ready(remotePortOf(args));
    const launched = await launching;
    await launched.kill();
    // Gone with the process, not left in the temp directory. Waited for, for the same reason as above.
    await until(async () => {
      try {
        await stat(keyPath);
        return false;
      } catch {
        return true;
      }
    });
  });

  it("kill ends the ssh process with SIGTERM, which is what ends the remote Chromium", async () => {
    const s = fakeSsh();
    const launcher = createSshBrowserLauncher({ config: { host: "h", user: "u" }, credentials: {}, spawn: s.spawn });
    const launching = launcher.launch({ sessionId: "sess-3", width: 800, height: 600 });
    await new Promise((r) => setImmediate(r));
    const child = s.children[0]!;
    child.ready(remotePortOf(s.calls[0]!.args));
    const launched = await launching;
    await launched.kill();
    expect(child.signals).toEqual(["SIGTERM"]);
    // Twice is harmless: the second finds nothing to do.
    await launched.kill();
    expect(child.signals).toEqual(["SIGTERM"]);
  });

  it("an ssh that exits before Chromium speaks is a readable failure carrying ssh's own words", async () => {
    const s = fakeSsh();
    const launcher = createSshBrowserLauncher({ config: { host: "h", user: "u" }, credentials: {}, spawn: s.spawn });
    const launching = launcher.launch({ sessionId: "sess-4", width: 800, height: 600 });
    await new Promise((r) => setImmediate(r));
    const child = s.children[0]!;
    child.stderr.write("Permission denied (publickey).\n");
    await new Promise((r) => setImmediate(r));
    child.emit("exit", 255, null);
    await expect(launching).rejects.toThrow("The browser on h exited with 255 before it was ready: Permission denied (publickey).");
  });

  it("the remote script finds a Chromium, kills it when stdin closes, and cleans up a throwaway profile", () => {
    const script = remoteBrowserScript({ candidates: ["google-chrome", "chromium"], remotePort: 41234, width: 1280, height: 800 });
    expect(script).toContain(`for c in 'google-chrome' 'chromium'; do if command -v "$c"`);
    expect(script).toContain("D=$(mktemp -d)");
    // Anchored to the binary: the shell running the script carries the same port in its own argv.
    expect(script).toContain('pkill -f "^$B .*--remote-debugging-port=41234" 2>/dev/null');
    expect(script).toContain('rm -rf "$D"');
    expect(script).toContain('( cat >/dev/null; kill "$P" 2>/dev/null ) &');
    expect(script).toContain('--user-data-dir="$D"');
    expect(script).not.toContain("set -e");
  });

  it("a kept profile lives under the login's home and is not removed; a proxy and a path the operator set are honoured", () => {
    const script = remoteBrowserScript({ candidates: ["/opt/chrome/chrome"], remotePort: 41234, width: 1280, height: 800, proxyServer: "http://proxy.test:3128", profileId: "linkedin/main" });
    expect(script).toContain(`for c in '/opt/chrome/chrome'; do`);
    expect(script).toContain(`D="$HOME"/.flywheel/browsers/profiles/'linkedin_main' && mkdir -p "$D"`);
    expect(script).not.toContain("rm -rf");
    expect(script).not.toContain("cat >/dev/null");
    expect(script).toContain("'--proxy-server=http://proxy.test:3128'");
  });

  it("a prompt-shaped profile id cannot become a second command", () => {
    const script = remoteBrowserScript({ candidates: ["chromium"], remotePort: 1, width: 1, height: 1, profileId: "x'; rm -rf / #" });
    expect(script).toContain("profiles/'x___rm_-rf____' && mkdir -p");
    expect(script).not.toContain("rm -rf /");
  });
});
