import { detectCli } from "./detect";

describe("detectCli", () => {
  it("answers ready with the path when the probe resolves the binary, and missing when it does not, never touching the machine's PATH", async () => {
    const seen: string[] = [];
    const found = { resolve: (binary: string) => (seen.push(binary), `/opt/bin/${binary}`) };
    expect(await detectCli("claude", found)).toEqual({ status: "ready", path: "/opt/bin/claude", version: null, account: null });
    expect(await detectCli("codex", { resolve: () => null })).toEqual({ status: "missing", path: null, version: null, account: null });
    expect(seen).toEqual(["claude"]);
  });
});
