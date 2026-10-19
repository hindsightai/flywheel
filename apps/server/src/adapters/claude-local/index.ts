import { detectCli } from "../../runtime/detect";
import type { AdapterModule } from "../contract";
import { failed, summarizeChecks } from "../contract";
import { resolveOnPath } from "../process";

const BINARY = "claude";

/** Skeleton: detection, configuration, and the setup check. `execute` (stream-json parsing, the MCP server, resume) arrives in Task 13. */
export function createClaudeLocalAdapter(): AdapterModule {
  return {
    kind: "claude_local",
    label: "Claude Code",
    description: "Runs the Claude Code CLI already signed in on this machine.",
    binary: BINARY,
    install: "npm install -g @anthropic-ai/claude-code",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    detect: () => detectCli(BINARY),
    isConfigured() {
      return resolveOnPath(BINARY) !== null;
    },
    getConfigSchema() {
      return [];
    },
    async detectModel() {
      return null;
    },
    async execute() {
      return failed("configuration", "The Claude Code harness arrives in Task 13");
    },
    async testEnvironment() {
      const path = resolveOnPath(BINARY);
      return summarizeChecks("claude_local", [
        path ? { code: "binary_found", level: "info", message: `Found ${path}` } : { code: "binary_missing", level: "error", message: `${BINARY} is not on PATH`, hint: "Install it with: npm install -g @anthropic-ai/claude-code" },
      ]);
    },
  };
}
