import { spawn as nodeSpawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { createServer } from "node:net";
import type { Readable, Writable } from "node:stream";
import type { BrowserLauncher, BrowserLaunchOptions, LaunchedBrowser } from "../services/browser-launcher";
import { chromiumArgs, DEVTOOLS_LISTENING } from "../services/chromium";
import { shellQuote } from "./shell";
import { readSshTarget, SSH_BASE_ARGS, sshClientEnvironment, sshPrivateKeyOf, stageSshKey } from "./ssh";

/**
 * A browser on the machine an `ssh` environment names (D2): one long-lived `ssh` per session that starts a
 * headless Chromium there and tunnels its DevTools port back to a loopback port here. The host attaches to that
 * loopback port exactly as it attaches to a Chromium on this machine, and the endpoint says `portable: false`
 * for the same reason: the tunnel's near end is this process.
 *
 * **Why the ports are chosen here and not read back.** A Chromium on this machine says which ephemeral port it
 * took on its first stderr line, and the launcher reads it. Over ssh the forward (`-L`) must exist before the
 * connection is made, which is before Chromium has said anything — so the remote port is picked at random in
 * the high range and told to Chromium, and the local port is one this process found free a moment earlier.
 * The race on the remote side is real and small; a collision shows as Chromium failing to bind, which is a
 * readable stderr line and a retry away.
 *
 * **Why the remote command is held by stdin.** Without a tty, sshd does not signal the remote command when the
 * client goes away; it closes the channel. So the script reads its stdin until it ends and kills Chromium then:
 * `kill()` here ends ssh, ssh's end closes the remote stdin, and the remote Chromium dies with the session it
 * belonged to. The `pkill` in the trap is the backstop for a Chromium that outlived its parent shell.
 *
 * The private key is handled as `ssh.ts` handles it — staged by `stageSshKey`, passed as `-i <path>`, never an
 * argument — and removed when the ssh process exits, whatever ended it.
 */
export interface SshChild {
  pid?: number | undefined;
  stdin: Writable | null;
  stderr: Readable | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}

/** Narrower than `child_process.spawn` so a test's fake is a small object and not a `ChildProcess`. */
export type SshSpawn = (command: string, args: string[], options: { env: Record<string, string>; stdio: ["pipe", "pipe", "pipe"] }) => SshChild;

export interface SshBrowserLauncherInput {
  config: Record<string, unknown>;
  /** Resolved by the service from the config's vault keys, held in memory, and never written anywhere but the key file. */
  credentials: Record<string, string>;
  /** Injected by the tests, so nothing in CI opens a connection to a host nobody owns. */
  spawn?: SshSpawn | undefined;
  /** Where Chromium is on the remote host, when the operator said; otherwise the usual names are tried on its PATH. */
  chromiumPath?: string | undefined;
}

/** How long the remote Chromium gets to say where it listens: the ssh connect, plus a cold start on a slow box. */
const READY_TIMEOUT_MS = 30_000;
/** After SIGTERM to ssh, how long before SIGKILL; a hung tunnel must not hold a session's close. */
const KILL_GRACE_MS = 5_000;
/** The names a Chromium answers to on a Linux or macOS PATH, in the order a packager is likely to have used. */
const CHROMIUM_NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"];
/** Where kept profiles live on the remote host, under the login's home: the same layout as this instance's data dir. */
const REMOTE_PROFILES_DIR = '"$HOME"/.flywheel/browsers/profiles';

/** A loopback port nothing is on right now; the listener is closed before ssh takes it, so the gap is the race. */
function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error("No free loopback port was found for the browser tunnel"))));
    });
  });
}

/**
 * The script the remote shell runs. Everything is quoted through `shellQuote` except the two places a shell
 * variable is wanted (`$B`, the binary found; `$D`, the user-data-dir made). `set -e` is deliberately absent:
 * the script's last line is `wait`, and a Chromium that exits non-zero must still reach the trap.
 */
export function remoteBrowserScript(input: { candidates: string[]; remotePort: number; width: number; height: number; proxyServer?: string | undefined; profileId?: string | undefined }): string {
  const args = chromiumArgs({ userDataDir: "$D", width: input.width, height: input.height, proxyServer: input.proxyServer, remoteDebuggingPort: input.remotePort })
    .map((arg) => (arg === "--user-data-dir=$D" ? '--user-data-dir="$D"' : shellQuote(arg)))
    .join(" ");
  const profile = input.profileId ? input.profileId.replace(/[^A-Za-z0-9_-]/g, "_") : null;
  const dataDir = profile === null ? "D=$(mktemp -d)" : `D=${REMOTE_PROFILES_DIR}/${shellQuote(profile)} && mkdir -p "$D"`;
  const cleanDir = profile === null ? ' rm -rf "$D";' : "";
  return [
    "B=''",
    `for c in ${input.candidates.map(shellQuote).join(" ")}; do if command -v "$c" >/dev/null 2>&1; then B="$c"; break; fi; done`,
    `[ -n "$B" ] || { echo ${shellQuote("No Chromium was found on the remote host; set FLYWHEEL_CHROMIUM_PATH in the environment's variables")} >&2; exit 127; }`,
    dataDir,
    ...(profile ? ['[ ! -f "$D/Local State" ] || echo FLYWHEEL_BROWSER_PROFILE_WARM >&2'] : []),
    // The port is an integer this process chose, so it needs no quoting — and the trap body is itself single-quoted.
    // The backstop pattern is anchored to the binary so it never matches the shell running this script, whose own
    // argv carries the same port.
    `trap 'kill "$P" 2>/dev/null; pkill -f "^$B .*--remote-debugging-port=${input.remotePort}" 2>/dev/null;${cleanDir} exit' EXIT HUP INT TERM`,
    `"$B" ${args} &`,
    "P=$!",
    ...(profile === null ? ['( cat >/dev/null; kill "$P" 2>/dev/null ) &'] : []),
    'wait "$P"',
  ].join("\n");
}

export function createSshBrowserLauncher(input: SshBrowserLauncherInput): BrowserLauncher {
  const spawn: SshSpawn = input.spawn ?? ((command, args, options) => nodeSpawn(command, args, { ...options, detached: true }));
  const { host, user, port } = readSshTarget(input.config);
  const privateKey = sshPrivateKeyOf(input.config, input.credentials);
  const candidates = input.chromiumPath ? [input.chromiumPath] : CHROMIUM_NAMES;

  async function launch(options: BrowserLaunchOptions): Promise<LaunchedBrowser> {
    const localPort = await freeLocalPort();
    const remotePort = randomInt(20_000, 60_000);
    const staged = privateKey === null ? null : await stageSshKey(privateKey);
    const args = [
      ...SSH_BASE_ARGS,
      // A forward that cannot bind is a session that cannot be reached: better an exit now than a Chromium
      // nobody attaches to.
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "PermitLocalCommand=no",
    ];
    if (staged !== null) args.push("-i", staged.keyPath);
    args.push("-p", String(port), "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, `${user}@${host}`, "--", remoteBrowserScript({ candidates, remotePort, width: options.width, height: options.height, proxyServer: options.proxyServer, profileId: options.profileId }));

    let child: SshChild;
    try {
      child = spawn("ssh", args, { env: sshClientEnvironment(), stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      await staged?.remove();
      throw err;
    }
    let exited = false;
    const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child.on("exit", (code, signal) => {
        exited = true;
        // Whatever ended ssh, the key has no business staying on disk past it.
        void staged?.remove().catch(() => undefined);
        resolve({ code, signal });
      });
    });

    let warmProfile = false;
    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderr = "";
      let settled = false;
      const settle = (outcome: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        outcome();
      };
      const timer = setTimeout(() => settle(() => {
        child.kill("SIGKILL");
        reject(new Error(`The browser on ${host} did not start within thirty seconds${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ""}`));
      }), READY_TIMEOUT_MS);
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
        warmProfile = stderr.includes("FLYWHEEL_BROWSER_PROFILE_WARM");
        const match = stderr.match(DEVTOOLS_LISTENING);
        if (match) settle(() => resolve(match[1]!));
      });
      child.on("error", (err) => {
        // ENOENT and EACCES fire `error` without `exit`, and the key must not outlive the attempt.
        void staged?.remove().catch(() => undefined);
        settle(() => reject(new Error(`ssh could not be started: ${err.message}`)));
      });
      void exit.then(({ code, signal }) => settle(() => reject(new Error(`The browser on ${host} exited with ${code ?? signal ?? "a signal"} before it was ready${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ""}`))));
    });

    // The remote line names the remote port; the socket is reached at the tunnel's near end, under the same path.
    await staged?.remove();
    const remote = new URL(wsUrl);
    const endpoint = { launcher: "ssh" as const, wsUrl: `ws://127.0.0.1:${localPort}${remote.pathname}`, portable: false };
    return {
      endpoint,
      warmProfile,
      async kill() {
        if (exited) return;
        child.kill("SIGTERM");
        const grace = setTimeout(() => {
          if (!exited) child.kill("SIGKILL");
        }, KILL_GRACE_MS);
        await exit;
        clearTimeout(grace);
      },
    };
  }

  return { kind: "ssh", launch };
}
