import { shownUrl } from "../config";
import { readAccessToken } from "../commands/access-token";
import type { Check } from "./types";

/**
 * Whether the web app asks for an access token. With no token, anyone who reaches the address can use Flywheel as
 * the Boss. That includes an agent's shell and the agent's browser, which run on this computer.
 */
export const accessCheck: Check = async (ctx, state) => {
  const config = state.config;
  if (!config) return [];
  if (readAccessToken(ctx.paths) || ctx.env.FLYWHEEL_ACCESS_TOKEN?.trim()) return [{ name: "Access token", status: "pass", message: `Asked for at ${shownUrl(config)}` }];
  const reach = config.publicUrl ? `Anyone who reaches ${config.publicUrl}` : "Any program on this computer, including an agent's shell or browser,";
  return [{ name: "Access token", status: "warn", message: `Not asked for. ${reach} can use Flywheel as you`, fix: "Run `flywheel access-token`, then restart" }];
};
