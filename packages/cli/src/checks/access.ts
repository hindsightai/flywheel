import { shownUrl } from "../config";
import { readAccessToken } from "../commands/access-token";
import type { Check } from "./types";

/** Whether the web app asks for an access token. An instance with a public address and no token is open to anyone. */
export const accessCheck: Check = async (ctx, state) => {
  const config = state.config;
  if (!config) return [];
  if (readAccessToken(ctx.paths) || ctx.env.HOS_ACCESS_TOKEN?.trim()) return [{ name: "Access token", status: "pass", message: `Asked for at ${shownUrl(config)}` }];
  if (!config.publicUrl) return [{ name: "Access token", status: "pass", message: "Not asked for. This instance has no public address" }];
  return [{ name: "Access token", status: "warn", message: `Not asked for. Anyone who reaches ${config.publicUrl} can use Hindsight OS`, fix: "Run `hindsight-os access-token`, then restart" }];
};
