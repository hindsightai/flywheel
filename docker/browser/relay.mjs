// The relay inside the flywheel-browser image: Chromium behind a token, one process per session.
//
// The control plane never reaches Chromium directly. It asks this relay for a session over HTTP (behind the relay
// token it was deployed with) and gets back a DevTools address on the relay plus a per-session token; the WebSocket
// upgrade at that address is piped as raw TCP to the Chromium that session owns, which listens only on the
// container's loopback. The same file runs as a Kubernetes pod and as a compose service beside the control plane,
// so it depends on nothing but Node's builtins and reads its configuration from the environment.
import { spawn as spawnChild } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

/** A session id or a profile id becomes a directory name, so it is one path segment of plain characters. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const STDERR_TAIL = 2000;
const START_TIMEOUT_MS = 20_000;
/** A session is asked to stop before it is killed, so a profile's state on disk is written out. */
const TERM_GRACE_MS = 5_000;
/** The part boundary of a desktop frame stream; a JPEG never contains it, because it is not bytes a JPEG has. */
const FRAME_BOUNDARY = "hindsight-frame";
/**
 * The most bytes a watcher's response may hold unsent before frames are dropped rather than queued. A frame of
 * the display is tens to a few hundred kilobytes; a watcher on a slow link is shown the newest picture late
 * rather than every picture later and later, and the relay's memory stays the size of one frame per watcher.
 */
const STREAM_BUFFER_MAX = 512 * 1024;
/** ffmpeg is asked to stop and then, if it is still grabbing after this, killed: a stuck grab must not outlive its watcher. */
const FFMPEG_TERM_GRACE_MS = 3_000;
/** The most input events one POST may carry; the same cap the control plane's own route has. */
const INPUT_BATCH_MAX = 200;
/** One notch of a wheel, in the pixels browsers report per notch; a bigger delta is more notches, up to a few. */
const WHEEL_NOTCH_PX = 100;
const WHEEL_NOTCHES_MAX = 10;

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const sameSecret = (given, expected) => {
  const a = Buffer.from(given ?? "", "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * The flags the control plane uses for a local Chromium (services/chromium.ts), plus the two a container needs.
 * In full mode (D8) there is no `--headless`: Chromium draws a real window on the virtual display it inherits
 * through DISPLAY, at the top left so the display's origin is the window's.
 */
export function chromiumArgs({ userDataDir, width, height, proxyServer, extraArgs = [], headless = true }) {
  return [
    ...(headless ? ["--headless=new"] : ["--window-position=0,0"]),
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
    /*
     * No `navigator.webdriver`.
     *
     * Chromium raises it as soon as a debugging client attaches, and a site that reads it refuses the person
     * using the browser: Google answers "this browser or app may not be secure" and stops. Somebody signing in
     * to their own account in a window they opened is not what that flag was meant to catch.
     */
    "--disable-blink-features=AutomationControlled",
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
 * The X keysyms for the key names the control plane's input events carry (the web's `KeyboardEvent.key`), for
 * `xdotool keydown`/`keyup`. A single letter or digit is its own keysym; punctuation has names; anything not
 * here (a dead key, an IME key) is not replayed rather than guessed at. Nothing in this table starts with a dash,
 * and nothing outside it reaches xdotool, which is what keeps a key name from being read as an option. The
 * table has no prototype, so a key named "constructor" or "__proto__" finds nothing rather than a function.
 */
const KEYSYMS = Object.assign(Object.create(null), {
  Enter: "Return",
  Backspace: "BackSpace",
  Tab: "Tab",
  Escape: "Escape",
  Delete: "Delete",
  Insert: "Insert",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Home: "Home",
  End: "End",
  PageUp: "Prior",
  PageDown: "Next",
  Shift: "Shift_L",
  Control: "Control_L",
  Alt: "Alt_L",
  Meta: "Super_L",
  CapsLock: "Caps_Lock",
  ContextMenu: "Menu",
  " ": "space",
  "-": "minus",
  "=": "equal",
  ",": "comma",
  ".": "period",
  "/": "slash",
  ";": "semicolon",
  "'": "apostrophe",
  "[": "bracketleft",
  "]": "bracketright",
  "\\": "backslash",
  "`": "grave",
});
const keysymOf = (key) => (Object.hasOwn(KEYSYMS, key) ? KEYSYMS[key] : /^(?:[A-Za-z0-9]|F(?:[1-9]|1[0-2]))$/.test(key) ? key : null);
const MOUSE_BUTTONS = Object.assign(Object.create(null), { left: 1, middle: 2, right: 3 });
const MOUSE_KINDS = new Set(["move", "down", "up"]);
const KEY_KINDS = new Set(["down", "up"]);
const finite = (n) => typeof n === "number" && Number.isFinite(n);

/**
 * Why one of the control plane's input events is not one the display can replay, as a sentence, or null for
 * one that is. The control plane validates the same shapes at its own route; this is the relay refusing to
 * trust that, because what reaches xdotool is an argv.
 */
export function invalidInputEvent(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return "an event is an object";
  switch (e.type) {
    case "mouse":
      if (!MOUSE_KINDS.has(e.kind)) return "a mouse event's kind is move, down or up";
      if (!finite(e.x) || !finite(e.y)) return "a mouse event's x and y are finite numbers";
      if (e.button !== undefined && !Object.hasOwn(MOUSE_BUTTONS, e.button)) return "a mouse event's button is left, right or middle";
      return null;
    case "wheel":
      if (!finite(e.x) || !finite(e.y) || !finite(e.deltaX) || !finite(e.deltaY)) return "a wheel event's x, y, deltaX and deltaY are finite numbers";
      return null;
    case "key":
      if (!KEY_KINDS.has(e.kind)) return "a key event's kind is down or up";
      if (typeof e.key !== "string" || typeof e.code !== "string") return "a key event's key and code are strings";
      if (e.modifiers !== undefined && !Number.isInteger(e.modifiers)) return "a key event's modifiers is an integer";
      return null;
    case "text":
      if (typeof e.text !== "string") return "a text event's text is a string";
      return null;
    default:
      return "an event's type is mouse, wheel, key or text";
  }
}
/** The modifier bits the control plane's events carry (CDP's): alt 1, ctrl 2, meta 4, shift 8. Shift is in the key itself. */
const HOLDS_SHORTCUT = 1 | 2 | 4;
/** A whole, non-negative pixel coordinate: xdotool reads a negative number as an option. */
const px = (n) => String(Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));

/**
 * The xdotool invocations that replay a batch of the control plane's input events on the display, each an argv
 * (without the binary). Mouse and key commands chain into one invocation, which xdotool allows and which keeps a
 * click from being two process starts; `type` has to stand alone because it consumes every argument after it,
 * and its text always follows `--` so text beginning with a dash is typed rather than read as an option. A
 * printable key with no shortcut modifier is typed rather than pressed by keysym, so the character is what
 * arrives whatever the layout; its release is still sent, which is harmless for a key xdotool never held.
 * Text that follows text with nothing between is one `type`, so a pasted paragraph is one process, not one per
 * event.
 */
export function xdotoolCommands(events) {
  const commands = [];
  let chain = [];
  const flush = () => {
    if (chain.length) commands.push(chain);
    chain = [];
  };
  const type = (text) => {
    flush();
    const last = commands.at(-1);
    if (last?.[0] === "type") last[last.length - 1] += text;
    else commands.push(["type", "--delay", "0", "--", text]);
  };
  for (const e of events) {
    if (e.type === "mouse") {
      chain.push("mousemove", px(e.x), px(e.y));
      if (e.kind !== "move") chain.push(e.kind === "down" ? "mousedown" : "mouseup", String(MOUSE_BUTTONS[e.button] ?? 1));
    } else if (e.type === "wheel") {
      chain.push("mousemove", px(e.x), px(e.y));
      for (const [delta, up, down] of [
        [e.deltaY, 4, 5],
        [e.deltaX, 6, 7],
      ]) {
        if (!delta) continue;
        const notches = Math.max(1, Math.min(WHEEL_NOTCHES_MAX, Math.round(Math.abs(delta) / WHEEL_NOTCH_PX)));
        chain.push("click", "--repeat", String(notches), "--delay", "0", String(delta > 0 ? down : up));
      }
    } else if (e.type === "key") {
      const shortcut = ((e.modifiers ?? 0) & HOLDS_SHORTCUT) !== 0;
      if (e.kind === "down" && e.key.length === 1 && !shortcut) {
        type(e.key);
        continue;
      }
      const keysym = keysymOf(e.key);
      if (keysym) chain.push(e.kind === "down" ? "keydown" : "keyup", keysym);
    } else if (e.type === "text") {
      type(e.text);
    }
  }
  flush();
  return commands;
}

/**
 * Splits a byte stream of back-to-back JPEGs (what `ffmpeg -f image2pipe -vcodec mjpeg` writes) into whole
 * images, by walking the marker segments rather than searching for an end-of-image: an EOI's bytes can occur
 * inside an embedded thumbnail, never inside scan data, so the walk is what tells a frame's end from a look-alike.
 * Bytes before a start-of-image are dropped, so a stream joined mid-frame recovers at the next frame.
 */
export function createJpegSplitter(onFrame) {
  let buf = Buffer.alloc(0);
  // Index just past the first whole JPEG at the start of `buf`, or -1 while it is still arriving.
  const endOfFirst = () => {
    let pos = 2;
    for (;;) {
      if (pos + 2 > buf.length) return -1;
      if (buf[pos] !== 0xff) throw new Error("not a JPEG marker");
      const marker = buf[pos + 1];
      if (marker === 0xd9) return pos + 2;
      // Standalone markers carry no length: restart markers, TEM, and a fill byte before a marker.
      if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
        pos += marker === 0xff ? 1 : 2;
        continue;
      }
      if (pos + 4 > buf.length) return -1;
      pos += 2 + buf.readUInt16BE(pos + 2);
      if (marker !== 0xda) continue;
      // Start of scan: entropy-coded data follows until a marker that is neither a stuffed 0xFF00 nor a restart.
      for (;;) {
        const ff = buf.indexOf(0xff, pos);
        if (ff === -1 || ff + 1 >= buf.length) return -1;
        const next = buf[ff + 1];
        if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) {
          pos = ff;
          break;
        }
        pos = ff + 2;
      }
    }
  };
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      const soi = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (soi === -1) {
        // Keep a trailing 0xFF: the 0xD8 may be the next chunk's first byte.
        buf = buf.length && buf[buf.length - 1] === 0xff ? buf.subarray(buf.length - 1) : Buffer.alloc(0);
        return;
      }
      if (soi > 0) buf = buf.subarray(soi);
      let end;
      try {
        end = endOfFirst();
      } catch {
        // Not the structure of a JPEG past its start: skip this start and look for the next.
        buf = buf.subarray(2);
        continue;
      }
      if (end === -1) return;
      onFrame(buf.subarray(0, end));
      buf = buf.subarray(end);
    }
  };
}

/**
 * Writes frames to a watcher's response as multipart parts, without ever queueing behind the watcher. A frame
 * that arrives while the response is waiting to drain, or already holds more than `bufferMax` unsent, is not
 * written but kept as the newest; when the socket drains, the newest is what goes out. A watcher who stops
 * reading therefore costs one frame of memory, not one ffmpeg's output, and sees the present when they return.
 */
export function createFrameWriter(res, { boundary = FRAME_BOUNDARY, bufferMax = STREAM_BUFFER_MAX } = {}) {
  let newest = null;
  let ended = false;
  const write = (frame) => {
    if (ended) return;
    if (res.writableNeedDrain || res.writableLength > bufferMax) {
      newest = frame;
      return;
    }
    newest = null;
    // The part is three writes rather than one copy of the frame; nothing checks the buffer between them,
    // because a part that is half written is worse than one more frame in the buffer.
    res.write(`--${boundary}\r\ncontent-type: image/jpeg\r\ncontent-length: ${frame.length}\r\n\r\n`);
    res.write(frame);
    res.write("\r\n");
  };
  res.on("drain", () => {
    if (newest === null) return;
    const frame = newest;
    newest = null;
    write(frame);
  });
  return {
    write,
    end: () => {
      ended = true;
      newest = null;
    },
  };
}

/** Runs a command to completion; rejects with its stderr tail when it exits non-zero or cannot start. */
const run = (spawn, binary, args, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"], env });
    let stderr = "";
    child.stderr?.on("data", (chunk) => (stderr += chunk.toString("utf8")));
    child.on("error", (err) => reject(new Error(`${binary} could not be started: ${err.message}`)));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${binary} exited with ${code ?? "a signal"}: ${stderr.slice(-STDERR_TAIL).trim()}`))));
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
 * The relay. `spawn` is injectable so the test runs it against a fake Chromium (and, in full mode, a fake ffmpeg
 * and xdotool); `log` takes one line. `listen()` answers the bound port (0 asks the OS), `close()` ends every
 * session and the server.
 *
 * `mode` is `page` (headless Chromium, the page view over CDP) or `full` (D8: a windowed Chromium on the
 * virtual display at `display`, whose whole screen the desktop routes stream and drive). `displaySize` is the
 * Xvfb screen the entrypoint started, which is what ffmpeg grabs.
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
  mode = "page",
  display = ":99",
  displaySize = "1600x1000",
  ffmpegPath = "ffmpeg",
  xdotoolPath = "xdotool",
  ffmpegTermGraceMs = FFMPEG_TERM_GRACE_MS,
  /** Where noVNC answers inside this container; the entrypoint starts it on the same port. */
  vncWebPort = Number(process.env.FLYWHEEL_VNC_WEB_PORT ?? 6080),
}) {
  if (!token) throw new Error("the relay needs a token");
  if (mode !== "page" && mode !== "full") throw new Error(`the relay's mode is page or full, not ${mode}`);
  const [displayWidth, displayHeight] = displaySize.split("x").map(Number);
  if (mode === "full" && !(Number.isInteger(displayWidth) && Number.isInteger(displayHeight) && displayWidth > 0 && displayHeight > 0)) throw new Error(`the display size is WxH in pixels, not ${displaySize}`);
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
    // Headless Chromium can exit normally on SIGTERM before its cookie backend flushes.
    // A kept profile must first take Chrome's own graceful shutdown path.
    if (session.isProfile && session.devtoolsUrl) {
      await new Promise(resolve => {
        const socket = new WebSocket(session.devtoolsUrl);
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          child.off("exit", finish);
          socket.close();
          resolve();
        };
        const timer = setTimeout(finish, TERM_GRACE_MS);
        child.once("exit", finish);
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
        socket.onerror = finish;
      });
      if (session.exited || child.exitCode != null) return;
    }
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
    for (const stream of session.streams) stream.destroy();
    log(`session ${session.id} closed: ${why}`);
    await stop(session);
    if (session.uploadRoot) await rm(await session.uploadRoot, { recursive: true, force: true }).catch(() => {});
    // A profile is the point of a profile; a throwaway session's directory is not.
    if (!session.isProfile) await rm(session.userDataDir, { recursive: true, force: true }).catch(() => {});
  };

  const renewIdle = (session) => {
    clearTimeout(session.idleTimer);
    // A DevTools socket or a desktop frame stream: either is somebody there.
    if (session.sockets.size > 0 || session.streams.size > 0) return;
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
    // One display, one window on it: a second full-mode session would draw over the first and both would be
    // streamed as one picture. A pod is one browser anyway; a compose relay in full mode is told.
    if (mode === "full" && sessions.size > 0) {
      json(res, 409, { error: "the full browser image runs one session at a time: its display is one window" });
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
      streams: new Set(),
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
          args: chromiumArgs({ userDataDir, width, height, proxyServer, extraArgs, headless: mode !== "full" }),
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
    // `mode` tells the control plane whether the desktop routes exist here, which is what its endpoint's
    // `desktop` flag is.
    json(res, 201, { id, wsUrl: `${scheme}://${hostHeader}/sessions/${id}/devtools`, token: session.token, mode });
  };

  /**
   * The whole display as a stream of JPEG parts (D8): one ffmpeg per watcher, grabbing the X display at a few
   * frames a second, its output split into images and written as `multipart/x-mixed-replace` through a writer
   * that drops frames the watcher is not keeping up with. Ended with the response: a watcher who leaves takes
   * their ffmpeg with them.
   */
  const streamDesktop = (session, res) => {
    const child = spawn(ffmpegPath, ["-loglevel", "error", "-f", "x11grab", "-framerate", "5", "-video_size", `${displayWidth}x${displayHeight}`, "-i", display, "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "6", "-"], { stdio: ["ignore", "pipe", "pipe"], env });
    let stderr = "";
    let ended = false;
    let exited = false;
    res.writeHead(200, { "content-type": `multipart/x-mixed-replace; boundary=${FRAME_BOUNDARY}`, "cache-control": "no-store" });
    // Out now, not with the first frame: the watcher's request resolves on the headers, and a display that has
    // nothing to show yet is still a stream that opened.
    res.flushHeaders();
    const frames = createFrameWriter(res);
    const split = createJpegSplitter(frames.write);
    child.stdout?.on("data", split);
    child.stderr?.on("data", (chunk) => (stderr += chunk.toString("utf8")));
    const finish = (why) => {
      if (ended) return;
      ended = true;
      frames.end();
      session.streams.delete(res);
      renewIdle(session);
      if (!exited) {
        // ffmpeg stops on SIGTERM once it has flushed; one wedged on a display that went away does not, and
        // would keep grabbing for nobody.
        const hard = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Already gone.
          }
        }, ffmpegTermGraceMs);
        hard.unref?.();
        child.once("exit", () => clearTimeout(hard));
        try {
          child.kill("SIGTERM");
        } catch {
          clearTimeout(hard);
        }
      }
      if (why) log(`session ${session.id} desktop stream ended: ${why}`);
      res.end();
    };
    child.on("exit", (code) => {
      exited = true;
      finish(code === 0 || code === null ? "" : `ffmpeg exited with ${code}: ${stderr.slice(-STDERR_TAIL).trim()}`);
    });
    child.on("error", (err) => finish(`ffmpeg could not be started: ${err.message}`));
    res.on("close", () => finish(""));
    session.streams.add(res);
    clearTimeout(session.idleTimer);
    session.lastSeenAt = new Date().toISOString();
  };

  /** The person's mouse and keyboard on the display (D8), replayed with xdotool in the order they came. */
  const replayDesktopInput = async (session, req, res) => {
    let body;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch (err) {
      json(res, 400, { error: `the body is not JSON: ${err.message}` });
      return;
    }
    const events = Array.isArray(body) ? body : body?.events;
    if (!Array.isArray(events) || events.length === 0 || events.length > INPUT_BATCH_MAX) {
      json(res, 400, { error: `events is an array of 1 to ${INPUT_BATCH_MAX} mouse, wheel, key or text events` });
      return;
    }
    // Nothing of a batch runs until all of it has been read: a batch that is half replayed leaves a key held.
    for (const [index, e] of events.entries()) {
      const why = invalidInputEvent(e);
      if (why) {
        json(res, 400, { error: `Event ${index} cannot be replayed: ${why}` });
        return;
      }
    }
    for (const argv of xdotoolCommands(events)) await run(spawn, xdotoolPath, argv, env);
    session.lastSeenAt = new Date().toISOString();
    res.writeHead(204);
    res.end();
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
      json(res, 200, { ok: true, sessions: sessions.size, mode });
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
    const upload = url.pathname.match(/^\/sessions\/([^/]+)\/uploads$/);
    if (upload && req.method === "POST") {
      const session = sessions.get(upload[1]);
      if (!session?.devtoolsUrl) return json(res, 404, { error: "No live browser session" });
      const name = url.searchParams.get("filename") ?? "";
      const digest = req.headers["x-content-sha256"];
      const size = Number(req.headers["content-length"]);
      const limit = 250 * 1024 * 1024;
      if (!name || name === "." || name === ".." || name !== basename(name) || name.includes("\\") || Array.from(name).some(char => char.charCodeAt(0) < 32) || Buffer.byteLength(name) > 255 ||
          typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) || !Number.isSafeInteger(size) || size < 0 || size > limit) {
        return json(res, 400, { error: "A filename, supported byte length and SHA-256 digest are required" });
      }
      session.uploaded ??= new Map();
      const key = JSON.stringify([name, digest]);
      const existing = session.uploaded.get(key);
      if (existing) return json(res, 200, { path: existing });
      session.uploadBytes ??= 0;
      if (size + session.uploadBytes > 2 * limit || session.uploaded.size >= 64) return json(res, 413, { error: "This browser session's staging area is full" });
      session.uploadBytes += size;
      let dir;
      let stored = false;
      try {
        session.uploadRoot ??= mkdtemp(join(tmpdir(), "flywheel-browser-uploads-"));
        dir = await mkdtemp(join(await session.uploadRoot, "file-"));
        const path = join(dir, name);
        const file = await open(path, "wx", 0o600);
        const hash = createHash("sha256");
        let received = 0;
        try {
          for await (const chunk of req) {
            received += chunk.length;
            if (received > size) break;
            hash.update(chunk);
            await file.writeFile(chunk);
          }
        } finally { await file.close(); }
        if (received !== size || hash.digest("hex") !== digest) return json(res, 422, { error: "File integrity check failed" });
        if (sessions.get(session.id) !== session) return json(res, 410, { error: "Browser session ended" });
        session.uploaded.set(key, path);
        stored = true;
        return json(res, 201, { path });
      } finally {
        if (!stored) {
          session.uploadBytes -= size;
          if (dir) await rm(dir, { recursive: true, force: true });
        }
      }
    }
    const desktop = url.pathname.match(/^\/sessions\/([^/]+)\/desktop\/(frames|input)$/);
    if (desktop && ((desktop[2] === "frames" && req.method === "GET") || (desktop[2] === "input" && req.method === "POST"))) {
      if (mode !== "full") {
        json(res, 409, { error: "This relay runs the page view only; the full browser view needs the full browser image (FLYWHEEL_BROWSER_MODE=full)" });
        return;
      }
      const session = sessions.get(desktop[1]);
      if (!session || !session.devtoolsUrl) {
        json(res, 404, { error: `no session ${desktop[1]}` });
        return;
      }
      if (desktop[2] === "frames") streamDesktop(session, res);
      else await replayDesktopInput(session, req, res);
      return;
    }
    /*
     * The browser as a page a person opens.
     *
     * noVNC is served inside this container; everything under `window/` is handed to it untouched, and the
     * socket it opens is proxied the same way the DevTools socket is. The person's browser never reaches this
     * container directly: the control plane serves this from its own origin, so there is nothing to forward and
     * no port to know.
     */
    const window = url.pathname.match(/^\/sessions\/([^/]+)\/window(?:\/(.*))?$/);
    if (window && req.method === "GET") {
      if (mode !== "full") {
        json(res, 409, { error: "This relay runs the page view only; a browser to use needs the full browser image (FLYWHEEL_BROWSER_MODE=full)" });
        return;
      }
      if (!sessions.get(window[1])) {
        json(res, 404, { error: `no session ${window[1]}` });
        return;
      }
      await proxyWindow(window[2] ?? "", url.search, req, res);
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
  /** Hands a request under `window/` to noVNC, which serves it from this container's loopback. */
  const proxyWindow = (rest, search, req, res) =>
    new Promise((resolve) => {
      const path = `/${rest === "" ? "vnc.html?autoconnect=1&resize=remote&reconnect=1&path=websockify" : rest}${rest === "" ? "" : search}`;
      const upstream = request({ host: "127.0.0.1", port: vncWebPort, path, method: "GET", headers: { ...req.headers, host: `127.0.0.1:${vncWebPort}` } }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
        answer.on("end", resolve);
      });
      upstream.on("error", (err) => {
        json(res, 502, { error: `the browser's screen could not be reached: ${err.message}` });
        resolve();
      });
      upstream.end();
    });

  server.on("upgrade", (req, socket, head) => {
    const refuse = (status, text, body) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n${JSON.stringify(body)}`);
      socket.destroy();
    };
    const url = new URL(req.url ?? "/", "http://relay");
    // noVNC's own socket, proxied to websockify on this container's loopback. Admitted by the relay token on
    // the request, because what opens it is the control plane, not a browser.
    const screen = url.pathname.match(/^\/sessions\/([^/]+)\/window\/websockify$/);
    if (screen) {
      if (!authorized(req) || !sessions.get(screen[1])) {
        refuse(401, "Unauthorized", { error: "the relay token is missing or wrong" });
        return;
      }
      const upstream = connect({ host: "127.0.0.1", port: vncWebPort });
      const lines = [`GET /websockify HTTP/1.1`, `Host: 127.0.0.1:${vncWebPort}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        if (name === "host" || name === "authorization") continue;
        lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.once("connect", () => {
        upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (head.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
      upstream.on("close", () => socket.destroy());
      socket.on("close", () => upstream.destroy());
      return;
    }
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
  if (!env.FLYWHEEL_RELAY_TOKEN) {
    console.error("FLYWHEEL_RELAY_TOKEN is not set; the relay refuses to start without a token.");
    process.exit(1);
  }
  const relay = createRelay({
    host: env.FLYWHEEL_RELAY_HOST ?? "0.0.0.0",
    port: Number(env.FLYWHEEL_RELAY_PORT ?? 9222),
    token: env.FLYWHEEL_RELAY_TOKEN,
    chromiumPath: env.FLYWHEEL_CHROMIUM_PATH ?? "/usr/bin/chromium",
    dataDir: env.FLYWHEEL_BROWSER_DATA_DIR ?? "/data",
    idleMs: Number(env.FLYWHEEL_RELAY_IDLE_MS ?? 900_000),
    // Only for hosts whose kernel and runtime forbid both of Chromium's sandboxes; the image runs unprivileged
    // so the default stays the sandbox.
    extraArgs: env.FLYWHEEL_CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
    // Chromium reads its token-free environment; the relay token stays with this process.
    env: Object.fromEntries(Object.entries(env).filter(([key]) => key !== "FLYWHEEL_RELAY_TOKEN")),
    // The entrypoint started the display at this size and exported DISPLAY before this process began (D8).
    mode: env.FLYWHEEL_BROWSER_MODE === "full" ? "full" : "page",
    display: env.DISPLAY ?? ":99",
    displaySize: env.FLYWHEEL_DISPLAY_SIZE ?? "1600x1000",
  });
  const { port } = await relay.listen();
  console.error(`flywheel-browser relay listening on ${port} (${env.FLYWHEEL_BROWSER_MODE === "full" ? "full" : "page"} mode)`);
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
