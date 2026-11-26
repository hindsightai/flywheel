import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { remoteBrowserScript } from "../../src/environments/ssh-browser";
import { chromiumArgs, createChromiumLauncher } from "../../src/services/chromium";

const base = { userDataDir: "/tmp/profile", width: 1280, height: 800, remoteDebuggingPort: 0 };

describe("chromiumArgs", () => {
  it("keeps Chrome's sandbox unless the local launcher asks for --no-sandbox", () => {
    expect(chromiumArgs(base)).not.toContain("--no-sandbox");
    expect(chromiumArgs({ ...base, noSandbox: false })).not.toContain("--no-sandbox");
    expect(chromiumArgs({ ...base, noSandbox: true })).toContain("--no-sandbox");
  });

  it("never gives a browser on an ssh host --no-sandbox", () => {
    expect(remoteBrowserScript({ candidates: ["/usr/bin/chromium"], remotePort: 9333, width: 1280, height: 800 })).not.toContain("--no-sandbox");
  });
});

/**
 * 2026-11-25: a SIGKILL right after Browser.close lost a person's Google sign-in. Chromium writes its cookie file when
 * it shuts down, so the kill now asks it to stop and waits for it.
 */
describe("the kill of a Chromium", () => {
  it("sends SIGTERM and waits for the process to write its profile and exit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chromium-kill-"));
    try {
      const binary = join(dir, "fake-chromium");
      const written = join(dir, "cookies-written");
      // The fake prints the line Chromium prints, and on SIGTERM takes a moment to write a file before it exits.
      writeFileSync(binary, `#!/bin/sh\ntrap 'sleep 0.3; touch "${written}"; exit 0' TERM\necho "DevTools listening on ws://127.0.0.1:1/devtools/browser/x" >&2\nwhile true; do sleep 0.05; done\n`);
      chmodSync(binary, 0o755);
      const launched = await createChromiumLauncher(binary)({ userDataDir: join(dir, "profile"), width: 800, height: 600 });
      await launched.kill();
      expect(existsSync(written)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
