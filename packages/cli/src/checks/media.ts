import { existsSync } from "node:fs";
import { join } from "node:path";
import { mediaEnv, mediaPaths } from "../../../../apps/server/src/runtime/media-env";
import { readEnvFile } from "../config";
import { GEMINI_KEY } from "../image-setup";
import { findMedia, MEDIA_INSTALL_COMMAND } from "../media-install";
import type { Check, CheckResult } from "./types";

/** The commands an agent runs first, each with arguments that make it answer in seconds. */
export const MEDIA_COMMANDS: readonly { name: string; path: (tools: string, bin: string) => string; args: string[] }[] = [
  { name: "build.sh", path: (tools) => join(tools, "video-engine", "build.sh"), args: ["--help"] },
  { name: "qc", path: (tools) => join(tools, "bin", "qc"), args: ["--help"] },
  { name: "flywheel-say", path: (_tools, bin) => join(bin, "flywheel-say"), args: ["--list-voices"] },
];

/**
 * The tools agents use to make videos. One line for each missing part, with the command that installs it. One
 * line when every part is there. Then one line for each of build.sh, qc and flywheel-say: whether it runs. Then one line
 * that says whether agents can make images on this machine.
 */
export const mediaCheck: Check = async (ctx, state) => {
  if (!state.config) return [];
  const items = await findMedia(ctx.paths, { exec: ctx.exec, env: ctx.env, platform: ctx.platform ?? process.platform, root: ctx.root ?? process.getuid?.() === 0, toolkit: ctx.mediaToolkit });
  const missing = items.filter((item) => !item.present);
  const out: CheckResult[] =
    missing.length === 0
      ? [{ name: "Media", status: "pass", message: items.map((item) => item.label).join(", ") }]
      : missing.map((item) => ({
          name: "Media",
          status: "warn" as const,
          message: `Not installed: ${item.label}`,
          fix: item.fix === MEDIA_INSTALL_COMMAND ? `Run \`${MEDIA_INSTALL_COMMAND}\`` : `Run \`${item.fix}\`, or \`${MEDIA_INSTALL_COMMAND}\``,
        }));
  const media = mediaPaths(ctx.paths.root);
  const env = { ...ctx.env, ...mediaEnv(ctx.paths.root, ctx.env.PATH) };
  for (const command of MEDIA_COMMANDS) {
    const path = command.path(media.tools, media.bin);
    if (!existsSync(path)) continue;
    const r = await ctx.exec(path, command.args, { env, timeoutMs: 120_000 });
    const why = (r.stderr.trim() || r.stdout.trim()).split("\n").pop() || "no output";
    out.push(r.code === 0 ? { name: `Media ${command.name}`, status: "pass", message: "It runs" } : { name: `Media ${command.name}`, status: "fail", message: `It does not run: ${why}`, fix: `Run \`${MEDIA_INSTALL_COMMAND}\`` });
  }
  const images = await imagesCheck(ctx, join(media.tools, "bin", "imagegen"), env);
  if (images) out.push(images);
  return out;
};

/**
 * `imagegen status`, with the Gemini key of the instance .env as a run has it. It prints one line for each backend and
 * exits 2 unless every backend is ready, so the lines decide: one backend is enough. On 2026-11-20 no backend was ready on a machine whose team had made 11 videos, and nothing said so.
 * A key in an organization's secrets reaches that organization's runs too, but this check cannot read it.
 */
async function imagesCheck(ctx: Parameters<Check>[0], imagegen: string, env: NodeJS.ProcessEnv): Promise<CheckResult | null> {
  if (!existsSync(imagegen)) return null;
  const key = env[GEMINI_KEY] ?? readEnvFile(ctx.paths.envFile)[GEMINI_KEY];
  const r = await ctx.exec(imagegen, ["status"], { env: { ...env, ...(key ? { [GEMINI_KEY]: key } : {}) }, timeoutMs: 60_000 });
  const found = r.stdout.trim().split("\n").filter((line) => /^(luna|gemini):/.test(line));
  const lines = found.join("; ") || r.stderr.trim().split("\n").pop() || "no output";
  const ready = found.filter((line) => !line.includes("not ready"));
  if (r.code === 0 || ready.length > 0) return { name: "Media images", status: "pass", message: `Agents can make images: ${ready.join("; ") || lines}` };
  return {
    name: "Media images",
    status: "warn",
    message: `No image backend is ready on this machine, so agents cannot make images: ${lines}`,
    fix: `Run \`flywheel onboard\` and choose how agents make images, or add ${GEMINI_KEY} to an organization's secrets`,
  };
}
