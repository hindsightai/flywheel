import { existsSync, readFileSync } from "node:fs";

// The sealed format lives with the column it protects (packages/db/src/secret-box.ts): the server writes and reads
// company secrets, and the CLI's supervisor opens the memory service's sign-in from the same rows.
export { createSecretBox, type SecretBox } from "@hindsightai/db";

/**
 * FLYWHEEL_SECRETS_KEY (hex) wins; else the key file the CLI generated. Null when neither is configured, and null when the
 * file is not there yet (a server started before `onboard` finished): secret writes then answer 503 instead of crashing.
 */
export function loadInstanceKey(config: { secretsKey: string | undefined; secretsKeyFile: string | undefined }): string | null {
  const raw = config.secretsKey ?? (config.secretsKeyFile && existsSync(config.secretsKeyFile) ? readFileSync(config.secretsKeyFile, "utf8").trim() : null);
  if (raw === null) return null;
  if (!/^[0-9a-f]{64}$/.test(raw)) throw new Error("The secrets key must be 64 hex characters");
  return raw;
}
