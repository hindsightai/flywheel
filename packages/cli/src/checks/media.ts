import { findMedia, MEDIA_INSTALL_COMMAND } from "../media-install";
import type { Check } from "./types";

/**
 * The tools agents use to make videos. One line for each missing part, with the command that installs it. One
 * line when every part is there.
 */
export const mediaCheck: Check = async (ctx, state) => {
  if (!state.config) return [];
  const items = await findMedia(ctx.paths, { exec: ctx.exec, env: ctx.env, platform: ctx.platform ?? process.platform, root: ctx.root ?? process.getuid?.() === 0 });
  const missing = items.filter((item) => !item.present);
  if (missing.length === 0) return [{ name: "Media", status: "pass", message: items.map((item) => item.label).join(", ") }];
  return missing.map((item) => ({
    name: "Media",
    status: "warn" as const,
    message: `Not installed: ${item.label}`,
    fix: item.fix === MEDIA_INSTALL_COMMAND ? `Run \`${MEDIA_INSTALL_COMMAND}\`` : `Run \`${item.fix}\`, or \`${MEDIA_INSTALL_COMMAND}\``,
  }));
};
