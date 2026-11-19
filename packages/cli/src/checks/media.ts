import { existsSync } from "node:fs";
import { join } from "node:path";
import { mediaEnv, mediaPaths } from "../../../../apps/server/src/runtime/media-env";
import { findMedia, MEDIA_INSTALL_COMMAND } from "../media-install";
import type { Check, CheckResult } from "./types";

/** The commands an agent runs first, each with arguments that make it answer in seconds. */
export const MEDIA_COMMANDS: readonly { name: string; path: (tools: string, bin: string) => string; args: string[] }[] = [
  { name: "build.sh", path: (tools) => join(tools, "video-engine", "build.sh"), args: ["--help"] },
  { name: "qc", path: (tools) => join(tools, "bin", "qc"), args: ["--help"] },
  { name: "hos-say", path: (_tools, bin) => join(bin, "hos-say"), args: ["--list-voices"] },
];

/**
 * The tools agents use to make videos. One line for each missing part, with the command that installs it. One
 * line when every part is there. Then one line for each of build.sh, qc and hos-say: whether it runs.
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
  return out;
};
