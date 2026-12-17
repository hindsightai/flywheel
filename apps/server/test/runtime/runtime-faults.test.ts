import { runtimeFaultOf } from "../../src/runtime/runtime-faults";

const at = new Date("2026-11-21T21:50:00Z");

describe("runtimeFaultOf", () => {
  it("reads a sandbox that could not start a command, as the harness's parser names it", () => {
    const fault = runtimeFaultOf("system", { subtype: "sandbox_failed", id: "c1", message: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" }, at);
    expect(fault).toEqual({ kind: "shell_start", path: null, error: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted", at: at.toISOString() });
  });

  it("reads a write the harness could not make, with its path", () => {
    const fault = runtimeFaultOf("system", { subtype: "write_failed", path: "/srv/workspaces/a/_shared/.write-test", message: "Failed to write file /srv/workspaces/a/_shared/.write-test: permission denied" }, at);
    expect(fault).toMatchObject({ kind: "file_write", path: "/srv/workspaces/a/_shared/.write-test" });
  });

  it("reads an error item of the harness", () => {
    expect(runtimeFaultOf("system", { subtype: "item.error", message: "Failed to write file /w/a.txt: Operation not permitted" }, at)).toMatchObject({ kind: "file_write", path: "/w/a.txt" });
  });

  it("never reads a tool result, whatever text it holds", () => {
    expect(runtimeFaultOf("tool_result", { id: "c1", content: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted", isError: true }, at)).toBeNull();
    expect(runtimeFaultOf("tool_result", { content: [{ type: "text", text: "Failed to write file /srv/a: permission denied" }], isError: true }, at)).toBeNull();
  });

  it("keeps no NUL byte in the error or the path", () => {
    const fault = runtimeFaultOf("system", { subtype: "write_failed", path: "/w/a\u0000b", message: "Failed to write file /w/a\u0000b" }, at);
    expect(fault).toMatchObject({ path: "/w/ab", error: "Failed to write file /w/ab" });
    expect(runtimeFaultOf("stderr", { text: "bwrap: \u0000No permissions to create new namespace" }, at)?.error).toBe("bwrap: No permissions to create new namespace");
  });

  it("reads the fault from stderr too", () => {
    expect(runtimeFaultOf("stderr", { text: "bwrap: No permissions to create new namespace" }, at)?.kind).toBe("shell_start");
  });

  it("does not read the agent's own words as a fault", () => {
    expect(runtimeFaultOf("assistant", { text: "The shell said bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" }, at)).toBeNull();
  });

  it("does not read an ordinary failed command as a fault", () => {
    expect(runtimeFaultOf("tool_result", { content: "npm ERR! missing script: build", isError: true }, at)).toBeNull();
  });
});
