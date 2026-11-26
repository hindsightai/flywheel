import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CODING_HARNESS_KINDS } from "@hindsight-os/shared";
import { probeTimedOut } from "../../src/adapters/contract";
import { createAdapterRegistry } from "../../src/adapters/registry";
import { makeContext } from "../../src/adapters/test-support";

describe("detection detail", () => {
  /**
   * Both local CLIs report a sign-in probe that ran out of time with this one helper, and both of their answers are
   * read in two places: the onboarding wizard, where there is no agent yet, and an agent's own page. So the sentence
   * carries only what detection knows, and `detailCode` is what lets each reader add the step that is true for it.
   */
  it("says what is unknown and points nowhere, leaving the next step to whoever reads it", () => {
    expect(probeTimedOut(15_000)).toEqual({ detail: "Installed, but the sign-in check did not answer within 15 s.", detailCode: "probe_timeout" });
    expect(probeTimedOut(15_000).detail).not.toMatch(/agent|page/i);
  });
});

describe("skill files", () => {
  const modules = createAdapterRegistry({ includeFake: true, detect: false }).list();
  const flag = (kind: string) => modules.find((m) => m.kind === kind)?.skillFiles;

  it("claude_local and codex_local read skill files; process and http do not", () => {
    expect(flag("claude_local")).toBe(true);
    expect(flag("codex_local")).toBe(true);
    expect(flag("process")).toBe(false);
    expect(flag("http")).toBe(false);
  });
});

describe("coding harnesses", () => {
  const modules = createAdapterRegistry({ includeFake: true, detect: false }).list();

  it("lists every real module that can code, and only those", () => {
    const coding = modules.filter((m) => m.coding && m.kind !== "fake").map((m) => m.kind);
    expect([...coding].sort()).toEqual([...CODING_HARNESS_KINDS].sort());
  });

  it("has a coding module for every kind in the list", () => {
    for (const kind of CODING_HARNESS_KINDS) expect(modules.find((m) => m.kind === kind)?.coding).toBe(true);
  });

  it("keeps the fake harness out of the list, because it is a test harness", () => {
    expect(CODING_HARNESS_KINDS).not.toContain("fake");
  });
});

/**
 * Every adapter that claims `coding` passes the same checks. Each one needs a fake binary that records its arguments
 * and its working directory. An adapter with no entry here fails the suite, so nobody can claim `coding` without it.
 */
const FAKE_BINARIES: Record<string, string> = {
  claude_local: fileURLToPath(new URL("./claude-local/__fixtures__/fake-claude.mjs", import.meta.url)),
};
const SHELL_TOOLS = ["Bash", "Shell", "shell"];

describe("the coding contract", () => {
  const coding = createAdapterRegistry({ includeFake: true, detect: false }).list().filter((m) => m.coding && m.kind !== "fake");

  for (const adapter of coding) {
    describe(adapter.kind, () => {
      const run = async (config: Record<string, unknown>) => {
        const binary = FAKE_BINARIES[adapter.kind];
        expect(binary, `${adapter.kind} needs a fake binary in FAKE_BINARIES`).toBeDefined();
        const record = join(mkdtempSync(join(tmpdir(), "coding-contract-")), "record.json");
        const ctx = makeContext({ config: { command: binary, ...config }, env: { FAKE_CLAUDE_RECORD: record } });
        await adapter.execute(ctx);
        const seen = JSON.parse(readFileSync(record, "utf8")) as { argv: string[]; cwd: string };
        return { ctx, seen };
      };

      it("runs in the directory the run was given", async () => {
        const { ctx, seen } = await run({ codeAccess: true });
        expect(realpathSync(seen.cwd)).toBe(realpathSync(ctx.defaultCwd));
      });

      it("gives no shell tool when codeAccess is off", async () => {
        const { seen } = await run({});
        const tools = seen.argv[seen.argv.indexOf("--allowedTools") + 1]!.split(",");
        for (const shell of SHELL_TOOLS) expect(tools).not.toContain(shell);
      });

      it("gives a shell tool when codeAccess is on", async () => {
        const { seen } = await run({ codeAccess: true });
        const tools = seen.argv[seen.argv.indexOf("--allowedTools") + 1]!.split(",");
        expect(tools.some((tool) => SHELL_TOOLS.includes(tool))).toBe(true);
      });
    });
  }
});
