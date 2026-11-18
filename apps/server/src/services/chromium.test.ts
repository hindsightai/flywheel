import { describe, expect, it } from "vitest";
import { remoteBrowserScript } from "../environments/ssh-browser";
import { chromiumArgs } from "./chromium";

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
