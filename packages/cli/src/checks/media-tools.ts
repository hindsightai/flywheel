import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mediaEnv, mediaPaths } from "../../../../apps/server/src/runtime/media-env";
import type { Check, CheckResult } from "./types";

/**
 * The media tools whose tests `bin/tools-test` runs. media-db is left out: Hindsight OS keeps that data in its own
 * database.
 */
export const MEDIA_TOOL_SUITES = ["video-engine", "qc", "pixel-art", "project-backup", "video-dispatch", "plan-day", "clip", "export"] as const;

/** The platform tools, each with the test file in its own folder. Null when a tool has no tests. */
export const PLATFORM_TOOL_TESTS: Record<string, string | null> = { tts: "test_tts", imagegen: "test_imagegen", heavy: null };

const SUITE_MS = 30 * 60_000;
const lastLines = (text: string) => text.trim().split("\n").filter(Boolean).slice(-3).join(" ").slice(0, 400) || "no output";
/** The lines in which tools-test names each suite it ran and how it ended. */
const suiteLines = (text: string) => text.split("\n").filter((line) => /^tools-test: .* (passed|FAILED)/.test(line)).join("; ") || lastLines(text);

/**
 * Runs the tests of each media tool with the media install, as an agent's run has it, and renders the video engine's
 * hello example. It runs only when it is named (`hindsight-os doctor media-tools`), because the tests take minutes.
 */
export const mediaToolsCheck: Check = async (ctx, state) => {
  if (!state.config) return [];
  const media = mediaPaths(ctx.paths.root);
  const env = { ...ctx.env, ...mediaEnv(ctx.paths.root, ctx.env.PATH) };
  const python = existsSync(join(media.bin, "python3")) ? join(media.bin, "python3") : "python3";
  const out: CheckResult[] = [];

  if (!existsSync(join(media.tools, "bin", "tools-test"))) {
    out.push({ name: "Media tools", status: "warn", message: `There is no media tools checkout at ${media.tools}, so their tests cannot run` });
  } else {
    for (const suite of MEDIA_TOOL_SUITES) {
      const r = await ctx.exec(python, [join(media.tools, "bin", "tools-test"), suite], { env, cwd: media.tools, timeoutMs: SUITE_MS });
      const summary = suiteLines(r.stderr || r.stdout);
      out.push(r.code === 0 ? { name: `Media tool ${suite}`, status: "pass", message: summary } : { name: `Media tool ${suite}`, status: "fail", message: `Its tests failed: ${summary}`, fix: `Run \`${python} ${join(media.tools, "bin", "tools-test")} ${suite}\` and read the output` });
    }
    out.push(await helloExample(ctx.exec, media.tools, env));
  }

  for (const [tool, test] of Object.entries(PLATFORM_TOOL_TESTS)) {
    const dir = join(media.platformTools, tool);
    if (!existsSync(dir)) {
      out.push({ name: `Platform tool ${tool}`, status: "warn", message: `There is no ${dir}, so its tests cannot run` });
      continue;
    }
    if (!test) {
      out.push({ name: `Platform tool ${tool}`, status: "warn", message: "It has no tests to run" });
      continue;
    }
    const r = await ctx.exec(python, ["-m", "unittest", test], { env, cwd: dir, timeoutMs: SUITE_MS });
    const summary = lastLines(r.stderr || r.stdout);
    out.push(r.code === 0 ? { name: `Platform tool ${tool}`, status: "pass", message: summary } : { name: `Platform tool ${tool}`, status: "fail", message: `Its tests failed: ${summary}` });
  }
  return out;
};

/**
 * Renders `video-engine/examples/hello` as a draft with no narration, which needs no key, and looks for the mp4. Two
 * workers: each worker is a Chromium, and eight of them crashed in 4 GB of memory.
 */
async function helloExample(exec: Parameters<Check>[0]["exec"], tools: string, env: NodeJS.ProcessEnv): Promise<CheckResult> {
  const example = join(tools, "video-engine", "examples", "hello");
  if (!existsSync(example)) return { name: "Video engine hello example", status: "warn", message: `There is no ${example}` };
  const dir = mkdtempSync(join(tmpdir(), "hos-hello-"));
  try {
    const project = join(dir, "hello");
    cpSync(example, project, { recursive: true });
    const r = await exec(join(tools, "video-engine", "build.sh"), [project, "--no-voice", "--draft", "--workers", "2"], { env, cwd: join(tools, "video-engine"), timeoutMs: SUITE_MS });
    const videos = existsSync(join(project, "out")) ? readdirSync(join(project, "out")).filter((f) => f.endsWith(".mp4")) : [];
    if (r.code === 0 && videos.length > 0) return { name: "Video engine hello example", status: "pass", message: `It rendered ${videos.join(", ")} with no narration` };
    return { name: "Video engine hello example", status: "fail", message: `It did not render: ${lastLines(r.stderr || r.stdout)}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
