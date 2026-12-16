import { describe, expect, it } from "vitest";
import { agentMcpSpec } from "../../src/adapters/mcp-config";

describe("agentMcpSpec", () => {
  it("runs an installed bundle through Node, because the bundle has no execute bit", () => {
    const spec = agentMcpSpec({ FLYWHEEL_API_KEY: "k" }, "/home/me/lib/dist/agent-mcp.js");
    expect(spec.command).toBe(process.execPath);
    expect(spec.args).toEqual(["/home/me/lib/dist/agent-mcp.js"]);
  });

  it("runs the workspace script through Node when no bundle is set", () => {
    const spec = agentMcpSpec({});
    expect(spec.command).toBe(process.execPath);
    expect(spec.args[0]).toMatch(/flywheel-agent-mcp\.mjs$/);
  });
});
