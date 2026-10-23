// The relay inside the hindsight-browser image: Chromium behind a token, one process per session.
//
// The control plane never reaches Chromium directly. It asks this relay for a session over HTTP (behind the relay
// token it was deployed with) and gets back a DevTools address on the relay plus a per-session token; the WebSocket
// upgrade at that address is piped as raw TCP to the Chromium that session owns, which listens only on the
// container's loopback. The same file runs as a Kubernetes pod and as a compose service beside the control plane,
// so it depends on nothing but Node's builtins and reads its configuration from the environment.
import { spawn as spawnChild } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** A session id or a profile id becomes a directory name, so it is one path segment of plain characters. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const STDERR_TAIL = 2000;
const START_TIMEOUT_MS = 20_000;
/** A session is asked to stop before it is killed, so a profile's state on disk is written out. */
const TERM_GRACE_MS = 5_000;

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const sameSecret = (given, expected) => {
  const a = Buffer.from(given ?? "", "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The flags the control plane uses for a local Chromium (services/chromium.ts), plus the two a container needs. */
export function chromiumArgs({ userDataDir, width, height, proxyServer, extraArgs = [] }) {
  return [
    "--headless=new",
    // The proxy's address only; its credentials are answered over CDP when the proxy challenges.
    ...(proxyServer ? [`--proxy-server=${proxyServer}`] : []),
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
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
    // A container's /dev/shm is 64 MB by default and there is no GPU; without these Chromium crashes on big pages.
    "--disable-dev-shm-usage",
    "--disable-gpu",
    ...extraArgs,
    "about:blank",
  ];
}

const readBody = (req, limit = 64 * 1024) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

/**
 * Start Chromium and wait for its DevTools address on stderr. Resolves with the child and the loopback URL;
 * rejects with the stderr tail when Chromium exits or stays silent past the budget.
 */
const launch = ({ spawn, binary, args, env, startTimeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], env });
    let stderr = "";
    let settled = false;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      reject(new Error(`${message}\n${stderr.slice(-STDERR_TAIL)}`.trim()));
    };
    const timer = setTimeout(() => fail(`Chromium did not start within ${Math.round(startTimeoutMs / 1000)} seconds`), startTimeoutMs);
    child.stderr?.on("data", (chunk) => {
      if (settled) {
        return;
      }
      stderr += chunk.toString("utf8");
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, devtoolsUrl: match[1] });
      }
    });
    child.on("exit", (code) => fail(`Chromium exited with ${code ?? "a signal"} before it was ready`));
    child.on("error", (err) => fail(`Chromium could not be started: ${err.message}`));
  });

/**
 * The relay. `spawn` is injectable so the test runs it against a fake Chromium; `log` takes one line.
 * `listen()` answers the bound port (0 asks the OS), `close()` ends every session and the server.
 */
export function createRelay({
  port = 9222,
  host = "0.0.0.0",
  token,
  chromiumPath = "/usr/bin/chromium",
  dataDir = "/data",
  spawn = spawnChild,
  idleMs = 900_000,
  startTimeoutMs = START_TIMEOUT_MS,
  extraArgs = [],
  env = process.env,
  log = (line) => console.error(line),
}) {
  if (!token) throw new Error("the relay needs a token");
  const sessions = new Map();

  const authorized = (req) => {
    const header = req.headers.authorization ?? "";
    return header.startsWith("Bearer ") && sameSecret(header.slice("Bearer ".length), token);
  };

  const stop = async (session) => {
    // A DELETE or a shutdown can land while Chromium is still starting; the launch is waited for so the process
    // it is about to hand back is the one that gets killed, rather than a null that throws and a Chromium that lives on.
    if (session.launching) await session.launching.catch(() => {});
    const { child } = session;
    if (session.exited || !child) return;
    await new Promise((resolve) => {
      const hard = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }, TERM_GRACE_MS);
      hard.unref?.();
      child.once("exit", () => {
        clearTimeout(hard);
        resolve();
      });
      try {
        child.kill("SIGTERM");
      } catch {
        clearTimeout(hard);
        resolve();
      }
    });
  };

  const remove = async (session, why) => {
    if (!sessions.delete(session.id)) return;
    clearTimeout(session.idleTimer);
    for (const socket of session.sockets) socket.destroy();
    log(`session ${session.id} closed: ${why}`);
    await stop(session);
    // A profile is the point of a profile; a throwaway session's directory is not.
    if (!session.isProfile) await rm(session.userDataDir, { recursive: true, force: true }).catch(() => {});
  };

  const renewIdle = (session) => {
    clearTimeout(session.idleTimer);
    if (session.sockets.size > 0) return;
    session.idleTimer = setTimeout(() => void remove(session, `idle for ${idleMs} ms`), idleMs);
    session.idleTimer.unref?.();
  };

  const createSession = async (req, res) => {
    let body;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch (err) {
      json(res, 400, { error: `the body is not JSON: ${err.message}` });
      return;
    }
    const id = body.id ?? randomUUID();
    const { width, height, proxyServer, profileId } = body;
    if (typeof id !== "string" || !SAFE_ID.test(id)) {
      json(res, 400, { error: "id must be one path segment of letters, digits, dots, dashes or underscores" });
      return;
    }
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      json(res, 400, { error: "width and height are positive integers" });
      return;
    }
    if (profileId !== undefined && (typeof profileId !== "string" || !SAFE_ID.test(profileId))) {
      json(res, 400, { error: "profileId must be one path segment of letters, digits, dots, dashes or underscores" });
      return;
    }
    if (proxyServer !== undefined && typeof proxyServer !== "string") {
      json(res, 400, { error: "proxyServer is a string" });
      return;
    }
    if (sessions.has(id)) {
      json(res, 409, { error: `session ${id} already exists` });
      return;
    }
    const isProfile = profileId !== undefined;
    const userDataDir = isProfile ? join(dataDir, "profiles", profileId) : join(dataDir, "sessions", id);
    // The row is in the map before Chromium starts so a second POST with the same id is a 409, not a second Chromium.
    const session = {
      id,
      startedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      token: randomBytes(24).toString("base64url"),
      isProfile,
      userDataDir,
      sockets: new Set(),
      child: null,
      devtoolsUrl: null,
      exited: false,
      idleTimer: undefined,
      launching: null,
    };
    sessions.set(id, session);
    try {
      session.launching = (async () => {
        await mkdir(userDataDir, { recursive: true });
        const { child, devtoolsUrl } = await launch({
          spawn,
          binary: chromiumPath,
          args: chromiumArgs({ userDataDir, width, height, proxyServer, extraArgs }),
          env: { ...env, HOME: env.HOME ?? "/" },
          startTimeoutMs,
        });
        session.child = child;
        session.devtoolsUrl = devtoolsUrl;
        child.on("exit", () => {
          session.exited = true;
          void remove(session, "Chromium exited");
        });
      })();
      await session.launching;
      session.launching = null;
      // Removed while it was starting: the process is already being stopped by whoever removed it.
      if (!sessions.has(id)) {
        json(res, 409, { error: "the session was ended while it was starting" });
        return;
      }
    } catch (err) {
      session.launching = null;
      sessions.delete(id);
      if (!isProfile) await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
      log(`session ${id} did not start: ${err.message.split("\n")[0]}`);
      json(res, 503, { error: err.message });
      return;
    }
    renewIdle(session);
    const scheme = req.headers["x-forwarded-proto"] === "https" ? "wss" : "ws";
    const hostHeader = req.headers.host ?? `127.0.0.1:${server.address()?.port ?? port}`;
    log(`session ${id} started${isProfile ? ` on profile ${profileId}` : ""}`);
    json(res, 201, { id, wsUrl: `${scheme}://${hostHeader}/sessions/${id}/devtools`, token: session.token });
  };

  const server = createServer((req, res) => {
    // A throw anywhere below is a 500 with a sentence, never an unhandled rejection that takes the relay down.
    handle(req, res).catch((err) => {
      log(`request failed: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      if (!res.headersSent) json(res, 500, { error: "the relay could not handle that request" });
      else res.end();
    });
  });
  const handle = async (req, res) => {
    const url = new URL(req.url ?? "/", "http://relay");
    if (req.method === "GET" && url.pathname === "/healthz") {
      json(res, 200, { ok: true, sessions: sessions.size });
      return;
    }
    if (!authorized(req)) {
      json(res, 401, { error: "the relay token is missing or wrong" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/sessions") {
      await createSession(req, res);
      return;
    }
    if (req.method === "GET" && url.pathname === "/profiles") {
      // The profiles are directories on this relay's disk and nowhere else, so the control plane asks here.
      // A relay that has kept none yet has no directory, and that is an empty list.
      const entries = await readdir(join(dataDir, "profiles"), { withFileTypes: true }).catch(() => []);
      json(res, 200, { profiles: entries.filter((e) => e.isDirectory()).map((e) => e.name).sort() });
      return;
    }
    const match = url.pathname.match(/^\/sessions\/([^/]+)$/);
    if (req.method === "DELETE" && match) {
      const session = sessions.get(match[1]);
      if (!session) {
        json(res, 404, { error: `no session ${match[1]}` });
        return;
      }
      await remove(session, "deleted");
      res.writeHead(204);
      res.end();
      return;
    }
    json(res, 404, { error: "no such route" });
  };

  // The DevTools socket. Chromium's own WebSocket server does the handshake; the relay rewrites the request line
  // and Host so Chromium sees the path it printed, then moves bytes. No WebSocket framing is parsed here.
  server.on("upgrade", (req, socket, head) => {
    const refuse = (status, text, body) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n${JSON.stringify(body)}`);
      socket.destroy();
    };
    const url = new URL(req.url ?? "/", "http://relay");
    // The token is a path segment, not a query string: proxies and ingresses log query strings by default.
    const match = url.pathname.match(/^\/sessions\/([^/]+)\/devtools(?:\/([^/]+))?$/);
    const session = match ? sessions.get(match[1]) : undefined;
    if (!session || !session.devtoolsUrl) {
      refuse(404, "Not Found", { error: "no such session" });
      return;
    }
    // A missing token is a wrong token, not a missing route.
    if (!sameSecret(match[2] ?? "", session.token)) {
      refuse(401, "Unauthorized", { error: "the session token is missing or wrong" });
      return;
    }
    const target = new URL(session.devtoolsUrl);
    const upstream = connect({ host: target.hostname, port: Number(target.port) });
    const lines = [`GET ${target.pathname}${target.search} HTTP/1.1`, `Host: ${target.host}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      // Host is Chromium's. Origin is dropped because Chromium refuses browsers' origins it was not told about,
      // and the session token, not an origin, is what admits a client here. Authorization never reaches Chromium.
      if (name === "host" || name === "origin" || name === "authorization") continue;
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    }
    let attached = false;
    const detach = () => {
      if (!attached) return;
      attached = false;
      session.sockets.delete(socket);
      session.lastSeenAt = new Date().toISOString();
      renewIdle(session);
    };
    upstream.once("connect", () => {
      attached = true;
      session.sockets.add(socket);
      session.lastSeenAt = new Date().toISOString();
      clearTimeout(session.idleTimer);
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", (err) => {
      if (!attached) refuse(502, "Bad Gateway", { error: `Chromium's DevTools socket refused: ${err.message}` });
      socket.destroy();
    });
    socket.on("error", () => upstream.destroy());
    upstream.on("close", () => {
      detach();
      socket.destroy();
    });
    socket.on("close", () => {
      detach();
      upstream.destroy();
    });
  });

  return {
    listen: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          resolve({ port: server.address().port });
        });
      }),
    close: async () => {
      await Promise.all([...sessions.values()].map((session) => remove(session, "relay closing")));
      await new Promise((resolve) => server.close(() => resolve()));
    },
    sessions: () => [...sessions.values()].map(({ id, startedAt, lastSeenAt }) => ({ id, startedAt, lastSeenAt })),
  };
}

async function main() {
  const env = process.env;
  if (!env.HOS_RELAY_TOKEN) {
    console.error("HOS_RELAY_TOKEN is not set; the relay refuses to start without a token.");
    process.exit(1);
  }
  const relay = createRelay({
    port: Number(env.HOS_RELAY_PORT ?? 9222),
    token: env.HOS_RELAY_TOKEN,
    chromiumPath: env.HOS_CHROMIUM_PATH ?? "/usr/bin/chromium",
    dataDir: env.HOS_BROWSER_DATA_DIR ?? "/data",
    idleMs: Number(env.HOS_RELAY_IDLE_MS ?? 900_000),
    // Only for hosts whose kernel and runtime forbid both of Chromium's sandboxes; the image runs unprivileged
    // so the default stays the sandbox.
    extraArgs: env.HOS_CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
    // Chromium reads its token-free environment; the relay token stays with this process.
    env: Object.fromEntries(Object.entries(env).filter(([key]) => key !== "HOS_RELAY_TOKEN")),
  });
  const { port } = await relay.listen();
  console.error(`hindsight-browser relay listening on ${port}`);
  // Node as PID 1 gets no default signal dispositions, so a stop from Docker or Kubernetes reaches the sessions here.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.once(signal, () => {
      console.error(`${signal}: closing every session`);
      relay.close().then(() => process.exit(0), () => process.exit(1));
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
