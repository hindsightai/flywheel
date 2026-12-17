import { mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ProviderLease } from "../environments/contract";
import type { ChromiumLauncher } from "./chromium";
import { killLeftovers, listProcesses, ownBrowserFolderOf, type KillProcess, type ListProcesses } from "./chromium-leftovers";

/**
 * Where a browser process is started, said once. A launcher answers an endpoint the host attaches to over CDP
 * and a way to end the process; the host never learns whether that is a Chromium on this machine, one behind
 * the relay in the browser image, one on an SSH host with its port tunnelled, or one a sandbox provider ran.
 *
 * The endpoint is what a session row keeps: a replica that did not launch the browser rebuilds a handle from it
 * through `reattach`, which only launchers whose endpoints reach past this process provide. A loopback Chromium
 * says `portable: false`, and the row says so too.
 */
export type BrowserLauncherKind = "local" | "relay" | "ssh" | "sandbox";

export interface BrowserLaunchOptions {
  sessionId: string;
  width: number;
  height: number;
  /** The proxy's address only; its credentials are answered over CDP when the proxy challenges. */
  proxyServer?: string | undefined;
  /** A kept profile to open the browser with; without one the browser's state is thrown away with it. */
  profileId?: string | undefined;
}

export interface BrowserEndpoint {
  launcher: BrowserLauncherKind;
  wsUrl: string;
  /** The per-session token the relay checks on upgrade. */
  token?: string | undefined;
  relayUrl?: string | undefined;
  relaySessionId?: string | undefined;
  /**
   * The relay's own bearer token, where it is minted per browser rather than configured per instance (a
   * Kubernetes pod's). It is how a replica that did not launch the browser ends the relay session; it lives
   * in the vault with the rest of the endpoint and is never logged, never on a row, never in a sentence.
   */
  relayToken?: string | undefined;
  /**
   * The DevTools target of the page `open` made. Chromium starts with an `about:blank` tab beside it, so a replica
   * that attached to "the first page" could land on the wrong one; the id names the page everybody is looking at.
   */
  targetId?: string | undefined;
  /**
   * True when the browser runs in the full image (D8): the relay answered `mode: "full"`, so it can stream the
   * whole display at `GET /sessions/:id/desktop/frames` and replay input at `POST …/desktop/input`. Absent for
   * a headless relay, a loopback Chromium, an SSH host: the page view is all there is.
   */
  desktop?: boolean | undefined;
  /** true when another API replica could attach to wsUrl */
  portable: boolean;
}

export interface LaunchedBrowser {
  warmProfile?: boolean;
  endpoint: BrowserEndpoint;
  kill(): Promise<void>;
  /** What a sandbox provider made for this browser, for the session's lease row (D3); nothing else sets it. */
  lease?: ProviderLease | undefined;
}

export interface BrowserLauncher {
  kind: BrowserLauncherKind;
  launch(options: BrowserLaunchOptions): Promise<LaunchedBrowser>;
  /** Rebuild a handle from a stored endpoint, for a replica that did not launch it. Absent for launchers whose endpoints are not portable. */
  reattach?(endpoint: BrowserEndpoint): LaunchedBrowser;
  /** The kept profiles where this launcher's browsers run, by id. Absent where a launcher keeps none. */
  profiles?(): Promise<string[]>;
  /**
   * Part E, Task E5: kill each Chromium on this launcher's own folders that it did not launch, as a crashed server
   * leaves one. `only` narrows it to the folders of these profiles and sessions. Answers how many it killed. Absent
   * where a launcher's browsers do not run on this machine.
   */
  reapLeftovers?(only?: { profileIds?: readonly string[]; sessionIds?: readonly string[]; exemptProfileIds?: readonly string[]; startedBefore?: number }): Promise<number>;
  /** Kill any Chromium left on one kept profile and delete the profile's folder. Absent where a launcher keeps none here. */
  removeProfile?(profileId: string): Promise<void>;
}

/**
 * Chromium exits with 21 when another process holds its profile. Reconciliation owns cleanup. A racing
 * launch must never kill the process that already owns the directory.
 */
export class ProfileInUseError extends Error {
  constructor() {
    super("Another process holds this browser profile.");
    this.name = "ProfileInUseError";
  }
}

const isProfileInUse = (err: unknown): boolean => err instanceof Error && /exited with 21\b/.test(err.message);

/** Sessions' user-data-dirs are thrown away with the session; profiles' are kept, named by the profile. */
export function localBrowserDirs(dataDir: string): { profilesDir: string; sessionsDir: string } {
  return { profilesDir: join(dataDir, "browsers", "profiles"), sessionsDir: join(dataDir, "browsers", "sessions") };
}

export function createLocalChromiumLauncher({ chromium, dataDir, processes, kill }: { chromium: ChromiumLauncher; dataDir: string; processes?: ListProcesses; kill?: KillProcess }): BrowserLauncher {
  const { profilesDir, sessionsDir } = localBrowserDirs(dataDir);
  const profileDir = (profileId: string) => join(profilesDir, profileId.replace(/[^A-Za-z0-9_-]/g, "_"));
  /**
   * The Chromium processes this launcher started, from the moment each was spawned, so a browser that is still starting
   * is never reclaimed. The reaper also checks the parent of every candidate.
   */
  const ownPids = new Set<number>();
  const reap = (only?: readonly string[], startedBefore?: number, exempt?: readonly string[]) =>
    killLeftovers({ browsersDir: join(dataDir, "browsers"), ownPids, orphanOnly: true, ...(exempt ? { exempt } : {}), ...(only ? { only } : {}), ...(startedBefore !== undefined ? { startedBefore } : {}), ...(processes ? { list: processes } : {}), ...(kill ? { kill } : {}) });
  return {
    kind: "local",
    async launch(options) {
      const userDataDir = options.profileId ? profileDir(options.profileId) : join(sessionsDir, options.sessionId);
      await mkdir(userDataDir, { recursive: true });
      const spawned: number[] = [];
      const start = () =>
        chromium({
          userDataDir,
          width: options.width,
          height: options.height,
          proxyServer: options.proxyServer,
          onSpawn: (pid) => {
            ownPids.add(pid);
            spawned.push(pid);
          },
        });
      /** A start that failed lets go of the pids it spawned, since those processes have exited or were killed. */
      const release = () => {
        for (const pid of spawned.splice(0)) ownPids.delete(pid);
      };
      let process;
      try {
        process = await start();
      } catch (err) {
        release();
        throw isProfileInUse(err) ? new ProfileInUseError() : err;
      }
      const pid = process.pid;
      ownPids.add(pid);
      const launched = process;
      return {
        // The debugging socket is loopback only: nothing but this process reaches it.
        endpoint: { launcher: "local", wsUrl: launched.wsUrl, portable: false },
        async kill() {
          await launched.kill();
          ownPids.delete(pid);
          if (!options.profileId) await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
        },
      };
    },
    async removeProfile(profileId) {
      const dir = profileDir(profileId);
      await reap([dir]);
      const active = await (processes ?? listProcesses)();
      if (active.some(line => ownBrowserFolderOf(line, join(dataDir, "browsers")) === resolve(dir))) throw new ProfileInUseError();
      await rm(dir, { recursive: true, force: true });
    },
    async reapLeftovers(only) {
      const dirs = only?.profileIds || only?.sessionIds ? [...(only.profileIds ?? []).map(profileDir), ...(only.sessionIds ?? []).map((id) => join(sessionsDir, id))] : undefined;
      if (dirs && dirs.length === 0) return 0;
      return (await reap(dirs, only?.startedBefore, only?.exemptProfileIds?.map(profileDir))).length;
    },
    async profiles() {
      try {
        return (await readdir(profilesDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
      } catch {
        // No profile has been kept yet, so the directory is not there; that is an empty list, not a failure.
        return [];
      }
    },
  };
}

/**
 * Narrower than `typeof fetch` for the reason `KubeFetch` is: the launcher only ever calls it with a string it
 * built, and a recording fake in a test is written against this shape.
 */
export type RelayFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The relay in the browser image (D1): `POST /sessions` starts a Chromium and answers where its socket is
 * reachable and the token that socket checks; `DELETE /sessions/:id` ends it. Every request carries the relay's
 * own bearer token, which is never part of an error or a log line. `GET /profiles` lists the profiles kept on
 * the relay's disk, which is the only place a relay-run browser's profile can be.
 */
export function createRelayLauncher({ url, token, fetchImpl }: { url: string; token: string; fetchImpl?: RelayFetch | undefined }): BrowserLauncher {
  const base = url.replace(/\/+$/, "");
  const send = fetchImpl ?? fetch;
  const request: RelayFetch = (target, init) => send(target, { ...init, signal: AbortSignal.timeout(30_000) });
  const headers = (extra: Record<string, string> = {}) => ({ ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra });
  const failure = async (doing: string, res: Response): Promise<Error> => {
    const body = await res.text().catch(() => "");
    // A relay that echoed its request headers would otherwise put the token in a sentence the operator reads.
    const shown = (token ? body.split(token).join("[relay token]") : body).slice(0, 200);
    // The status rides along, so a refusal the person can act on is not answered as an internal error.
    return Object.assign(new Error(`The browser relay answered ${res.status} to ${doing}${shown ? `: ${shown}` : ""}`), { status: res.status });
  };
  const end = async (id: string): Promise<void> => {
    const res = await request(`${base}/sessions/${encodeURIComponent(id)}`, { method: "DELETE", headers: headers() });
    // Already gone is the outcome wanted.
    if (!res.ok && res.status !== 404) throw await failure("ending the browser", res);
  };
  const handle = (endpoint: BrowserEndpoint, id: string): LaunchedBrowser => ({ endpoint, kill: () => end(id) });
  return {
    kind: "relay",
    async launch(options) {
      const discard = async (err: unknown): Promise<never> => {
        // The relay may already have started the caller-assigned session before its response was lost.
        await end(options.sessionId).catch(() => undefined);
        throw err;
      };
      const res = await request(`${base}/sessions`, {
        method: "POST",
        headers: headers({ "content-type": "application/json" }),
        body: JSON.stringify({ id: options.sessionId, width: options.width, height: options.height, ...(options.proxyServer ? { proxyServer: options.proxyServer } : {}), ...(options.profileId ? { profileId: options.profileId } : {}) }),
      }).catch(discard);
      if (!res.ok) throw await failure("starting a browser", res);
      const session = (await res.json().catch(discard)) as { id: string; wsUrl: string; token: string; mode?: string | undefined };
      return handle({ launcher: "relay", wsUrl: session.wsUrl, token: session.token, relayUrl: base, relaySessionId: session.id, ...(session.mode === "full" ? { desktop: true } : {}), portable: true }, session.id);
    },
    reattach(endpoint) {
      if (!endpoint.relaySessionId) throw new Error("That browser endpoint names no relay session to attach to");
      return handle(endpoint, endpoint.relaySessionId);
    },
    async profiles() {
      const res = await request(`${base}/profiles`, { method: "GET", headers: headers() });
      if (!res.ok) throw await failure("listing its profiles", res);
      const body = (await res.json()) as { profiles?: unknown };
      return Array.isArray(body.profiles) ? body.profiles.filter((p): p is string => typeof p === "string") : [];
    },
  };
}

/**
 * The address to open the socket at. The relay checks the session's token on upgrade and it rides the path, not
 * the query string: a query string is what proxies and ingresses write to their access logs by default.
 */
export function relayWsUrl(endpoint: BrowserEndpoint): string {
  if (!endpoint.token) return endpoint.wsUrl;
  const target = new URL(endpoint.wsUrl);
  target.pathname = `${target.pathname.replace(/\/+$/, "")}/${encodeURIComponent(endpoint.token)}`;
  return target.toString();
}
