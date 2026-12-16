import { spawn } from "node:child_process";
import { accessSync, constants, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Where a Chromium is, and how one is started for a browser session.
 *
 * Found in this order: `FLYWHEEL_CHROMIUM_PATH`; the browsers this instance downloaded into its own data dir
 * (`flywheel browser install`, which `onboard` and `update` also run, downloads Chrome for Testing there);
 * a Chrome for Testing in the user's puppeteer cache; the system's Chrome or Chromium; a name on PATH. The
 * server looks once, when it starts. The CLI calls `findChromium` too, so it finds what the server finds. Each
 * session is its own process with its own user-data-dir, headless, with remote debugging on an ephemeral
 * loopback port that nothing but this server reaches.
 */
export interface ChromiumLaunch {
  wsUrl: string;
  pid: number;
  /** Ends the process. A real Chromium gets time to write its profile before it is killed. */
  kill(): void | Promise<void>;
}
/** How long Chromium gets to shut down and write its cookies before SIGKILL. */
export const CHROMIUM_EXIT_GRACE_MS = 10_000;
/**
 * `onSpawn` is called with the pid as soon as the process exists, before Chromium is ready. Part E, Task E5: a reap
 * that runs while a browser starts must know the pid is this server's own.
 */
export type ChromiumLauncher = (options: { userDataDir: string; width: number; height: number; proxyServer?: string | undefined; onSpawn?: ((pid: number) => void) | undefined }) => Promise<ChromiumLaunch>;

const exists = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
const forTesting = (root: string): string[] => {
  const found: string[] = [];
  try {
    for (const platform of readdirSync(join(root, "chrome"))) {
      const dir = join(root, "chrome", platform);
      for (const build of readdirSync(dir)) {
        found.push(join(dir, build, "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"));
        found.push(join(dir, build, "chrome"));
        found.push(join(dir, build, "chrome.exe"));
      }
    }
  } catch {
    // No cache here.
  }
  return found;
};

export function findChromium(env: NodeJS.ProcessEnv = process.env, dataDir?: string): string | null {
  const candidates = [
    env.FLYWHEEL_CHROMIUM_PATH,
    ...(dataDir ? forTesting(join(dataDir, "browsers")) : []),
    ...forTesting(join(homedir(), ".cache", "puppeteer")),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ].filter((c): c is string => Boolean(c));
  for (const candidate of candidates) if (exists(candidate)) return candidate;
  for (const name of ["google-chrome", "chromium", "chromium-browser", "chrome"]) {
    for (const dir of (env.PATH ?? "").split(":")) if (dir && exists(join(dir, name))) return join(dir, name);
  }
  return null;
}

/**
 * The flags every Chromium this product starts gets, wherever it starts: here, or on an SSH host through
 * `environments/ssh-browser.ts`. One list, so a flag added for a reason reaches both. `userDataDir` is given
 * verbatim: a remote script passes a shell variable here and quotes the rest itself.
 */
export function chromiumArgs(options: { userDataDir: string; width: number; height: number; proxyServer?: string | undefined; remoteDebuggingPort: number; noSandbox?: boolean | undefined }): string[] {
  return [
    "--headless=new",
    /*
     * Only where Chrome cannot use its sandbox: the server runs as root, or the kernel refuses the user namespace.
     * `flywheel browser install` finds that and sets FLYWHEEL_CHROMIUM_NO_SANDBOX. Only the local launcher passes it.
     */
    ...(options.noSandbox ? ["--no-sandbox"] : []),
    /*
     * One device pixel per page pixel.
     *
     * Without this the browser inherits the display it was started from, and on a 2x screen a window asked for
     * at 1280x800 is a page of 640x400: a small window the agent reads and the person watches, in half the
     * space they asked for. The frames are the same size either way, so this costs nothing and the view is the
     * size it says it is.
     */
    "--force-device-scale-factor=1",
    /*
     * No `navigator.webdriver`.
     *
     * Chromium sets it as soon as a debugging client attaches, and a site that reads it refuses to let a person
     * sign in: Google answers "this browser or app may not be secure" and stops there. A person signing in to
     * their own account in a browser they opened is not what that flag is for.
     */
    "--disable-blink-features=AutomationControlled",
    // The proxy's address only; its credentials are answered over CDP when the proxy challenges.
    ...(options.proxyServer ? [`--proxy-server=${options.proxyServer}`] : []),
    `--remote-debugging-port=${options.remoteDebuggingPort}`,
    `--user-data-dir=${options.userDataDir}`,
    `--window-size=${options.width},${options.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-breakpad",
    "--disable-component-update",
    "--disable-features=Translate,MediaRouter",
    "--password-store=basic",
    "--use-mock-keychain",
    "--mute-audio",
    "--hide-crash-restore-bubble",
    "about:blank",
  ];
}

/** What Chromium prints on stderr once its socket is open; the id after `/devtools/browser/` is the session's. */
export const DEVTOOLS_LISTENING = /DevTools listening on (ws:\/\/\S+)/;

export function createChromiumLauncher(binary: string, options: { noSandbox?: boolean | undefined } = {}): ChromiumLauncher {
  return ({ userDataDir, width, height, proxyServer, onSpawn }) =>
    new Promise<ChromiumLaunch>((resolve, reject) => {
      // Port 0: an ephemeral loopback port, read back from the line below, that nothing but this server reaches.
      const child = spawn(binary, chromiumArgs({ userDataDir, width, height, proxyServer, remoteDebuggingPort: 0, noSandbox: options.noSandbox }), { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, HOME: process.env.HOME ?? "/" } });
      if (child.pid) onSpawn?.(child.pid);
      let stderr = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        reject(new Error("Chromium did not start within twenty seconds"));
      }, 20_000);
      child.stderr?.on("data", (chunk: Buffer) => {
        if (settled) return;
        stderr += chunk.toString("utf8");
        const match = stderr.match(DEVTOOLS_LISTENING);
        if (match) {
          settled = true;
          clearTimeout(timer);
          /*
           * SIGTERM first. Chromium shuts down cleanly on it and writes its cookie file. On 2026-11-25 a SIGKILL right
           * after Browser.close lost a person's Google sign-in: the kept profile kept the cookies of the day before.
           */
          const kill = () =>
            new Promise<void>((done) => {
              if (child.exitCode !== null || child.signalCode !== null) return done();
              const late = setTimeout(() => child.kill("SIGKILL"), CHROMIUM_EXIT_GRACE_MS);
              child.once("exit", () => {
                clearTimeout(late);
                done();
              });
              child.kill("SIGTERM");
            });
          resolve({ wsUrl: match[1]!, pid: child.pid ?? 0, kill });
        }
      });
      child.on("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Chromium exited with ${code ?? "a signal"} before it was ready`));
      });
      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Chromium could not be started: ${err.message}`));
      });
    });
}
