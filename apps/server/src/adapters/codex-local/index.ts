import { detectCli } from "../../runtime/detect";
import type { AdapterModule } from "../contract";
import { failed, summarizeChecks } from "../contract";
import { resolveOnPath } from "../process";

const BINARY = "codex";

/** Skeleton: detection, configuration, and the setup check. `execute` (JSONL parsing, the MCP overrides, resume) arrives in Task 14. */
export function createCodexLocalAdapter(): AdapterModule {
  return {
    kind: "codex_local",
    label: "Codex",
    description: "Runs the Codex CLI already signed in on this machine.",
    binary: BINARY,
    install: "npm install -g @openai/codex",
    apiKeyEnv: "OPENAI_API_KEY",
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
      return failed("configuration", "The Codex harness arrives in Task 14");
    },
    async testEnvironment() {
      const path = resolveOnPath(BINARY);
      return summarizeChecks("codex_local", [
        path ? { code: "binary_found", level: "info", message: `Found ${path}` } : { code: "binary_missing", level: "error", message: `${BINARY} is not on PATH`, hint: "Install it with: npm install -g @openai/codex" },
      ]);
    },
  };
}
