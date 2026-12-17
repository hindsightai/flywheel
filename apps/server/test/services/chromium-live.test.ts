import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "../../src/log";
import { createLocalChromiumLauncher, type BrowserLauncher } from "../../src/services/browser-launcher";
import { createLocalBrowserHost, type LocalBrowserHost } from "../../src/services/browser-local";
import { connectCdp } from "../../src/services/cdp";
import { createChromiumLauncher, findChromium } from "../../src/services/chromium";

/**
 * The real thing: a Chromium on this machine, started, driven and watched the way the product does it. Opt in
 * with FLYWHEEL_LIVE_CHROMIUM=1; everything else about the self-hosted browser is covered over a fake in
 * routes/browsers-local.test.ts. The page comes from a loopback server of the suite's own; nothing goes out.
 */
const binary = findChromium();
const enabled = process.env.FLYWHEEL_LIVE_CHROMIUM === "1" && binary !== null;
const PAGE = `<!doctype html><title>Renewal</title><h1>Renewal</h1><label>Domain <input id="d" aria-label="Domain"></label><button onclick="document.title='clicked:'+document.getElementById('d').value">Renew</button><p>Renew a domain for a year.</p>`;

let dataDir = "";
let host: LocalBrowserHost | null = null;
let launcher: BrowserLauncher;
let server: Server | null = null;
let url = "";

beforeAll(async () => {
  if (!enabled) return;
  dataDir = mkdtempSync(join(tmpdir(), "flywheel-chromium-live-"));
  launcher = createLocalChromiumLauncher({ chromium: createChromiumLauncher(binary!), dataDir });
  host = createLocalBrowserHost({ log: createLogger("error"), launcher, connect: connectCdp, allowPrivateUrls: true });
  server = createServer((req, res) => {
    // `/` sets a session cookie the way a sign-in would; `/whoami` shows the cookies the browser sent back.
    if (req.url === "/opener") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Opener</title><button onclick="window.open('/signin', 'signin', 'width=500,height=600')">Next</button>`);
      return;
    }
    if (req.url === "/signin") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Sign in</title><button onclick="window.close()">Done</button>`);
      return;
    }
    if (req.url === "/whoami") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Who</title><p id="c">cookies: ${req.headers.cookie ?? "(none)"}</p>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=live-secret-7; Path=/; HttpOnly" });
    res.end(PAGE);
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  url = `http://127.0.0.1:${address.port}/`;
});
afterAll(async () => {
  await host?.closeAll();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!enabled)("a Chromium this instance runs", () => {
  it("follows a popup the page opens, and comes back to the page when the popup closes", async () => {
    const session = await host!.open("live-popup", { width: 1024, height: 700, launcher });
    const page = await session.navigate(`${url}opener`);
    const next = page.tree.match(/button "Next" \[ref=(e\d+)\]/)![1]!;
    await session.click({ ref: next });
    const deadline = Date.now() + 10_000;
    let seen = await session.snapshot();
    while (seen.title !== "Sign in" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      seen = await session.snapshot();
    }
    expect(seen.title).toBe("Sign in");
    // The sign-in closes its own window when it is done.
    await session.click({ ref: seen.tree.match(/button "Done" \[ref=(e\d+)\]/)![1]! }).catch(() => seen);
    let back = await session.snapshot().catch(() => seen);
    const until = Date.now() + 10_000;
    while (back.title !== "Opener" && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 200));
      back = await session.snapshot().catch(() => back);
    }
    expect(back.title).toBe("Opener");
    await session.close();
  }, 30_000);

  it("opens a page, reads it as a tree, types and clicks by ref, screencasts, screenshots, and closes", async () => {
    const session = await host!.open("live-1", { width: 1024, height: 700, launcher });
    const frames: Array<{ width: number; height: number; data: string }> = [];
    const stop = session.watch((frame) => frames.push(frame));
    const page = await session.navigate(url);
    expect(page.title).toBe("Renewal");
    expect(page.tree).toContain('heading "Renewal"');
    expect(page.tree).toMatch(/textbox "Domain" \[ref=e\d+\]/);
    expect(page.tree).toMatch(/button "Renew" \[ref=e\d+\]/);
    const box = page.tree.match(/textbox "Domain" \[ref=(e\d+)\]/)![1]!;
    const button = page.tree.match(/button "Renew" \[ref=(e\d+)\]/)![1]!;
    await session.type("example.com", { ref: box });
    const after = await session.click({ ref: button });
    expect(after.title).toBe("clicked:example.com");
    expect(await session.text()).toContain("Renew a domain for a year.");
    const shot = await session.screenshot();
    expect(shot.mimeType).toBe("image/jpeg");
    expect(shot.data.startsWith("/9j/")).toBe(true);
    await session.resize(390, 844, true);
    await session.input([{ type: "mouse", kind: "move", x: 10, y: 10 }, { type: "key", kind: "down", key: "Tab", code: "Tab" }, { type: "key", kind: "up", key: "Tab", code: "Tab" }]);
    // The screencast delivered at least one frame of the page while somebody watched.
    const deadline = Date.now() + 10_000;
    while (frames.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]!.data.startsWith("/9j/")).toBe(true);
    stop();
    // The login the page set is exported, HttpOnly cookie included, and a fresh browser opened with it is signed in.
    const origin = new URL(url).origin;
    const state = await session.exportState([origin]);
    expect(state.cookies.map((c) => [c.name, c.value, c.httpOnly])).toEqual([["sid", "live-secret-7", true]]);
    const agent = await session.userAgent();
    expect(agent).toContain("Chrome/");
    expect(agent).not.toContain("Headless");
    await session.close();
    expect(host!.get("live-1")).toBeNull();

    const second = await host!.open("live-2", { width: 1024, height: 700, launcher, identity: { device: { userAgent: agent, width: 1024, height: 700, timezone: "Europe/Berlin", locale: "de-DE" }, state } });
    const who = await second.navigate(`${origin}/whoami`);
    expect(who.title).toBe("Who");
    expect(await second.text()).toContain("cookies: sid=live-secret-7");
    await second.close();
  }, 120_000);
});
