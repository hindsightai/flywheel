import { readFileSync, statSync } from "node:fs";
import type { Check } from "./types";

/**
 * The instance key that every company sign-in is encrypted with at rest. Its contents are never printed, here or
 * anywhere else; the check reports only whether it is the right shape and whether anyone else on the machine can read it.
 */
export const secretsCheck: Check = async (ctx, state) => {
  if (!state.config) return [];
  const file = ctx.paths.secretsKey;
  let mode: number;
  let body: string;
  try {
    mode = statSync(file).mode & 0o777;
    body = readFileSync(file, "utf8").trim();
  } catch {
    return [{ name: "Secrets key", status: "fail", message: `Missing from ${file}`, fix: "Run `hindsight-os onboard`; it generates one" }];
  }
  if (!/^[0-9a-f]{64}$/.test(body)) {
    return [{ name: "Secrets key", status: "fail", message: `${file} is not a key this can use`, fix: `Delete ${file} and run \`hindsight-os onboard\`; sign-ins stored before it have to be entered again` }];
  }
  if (mode !== 0o600) {
    return [{ name: "Secrets key", status: "fail", message: `${file} can be read by other accounts on this computer`, fix: `Run \`chmod 600 ${file}\`` }];
  }
  return [{ name: "Secrets key", status: "pass", message: "Present, readable only by you" }];
};
