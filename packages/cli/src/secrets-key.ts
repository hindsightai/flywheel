import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { InstancePaths } from "./home";

/** The instance key that encrypts company secrets at rest (apps/server/src/crypto/secret-box.ts). Generated once; never rotated by P1. */
export function ensureSecretsKey(paths: InstancePaths): { created: boolean; path: string } {
  if (existsSync(paths.secretsKey)) return { created: false, path: paths.secretsKey };
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  writeFileSync(paths.secretsKey, `${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  return { created: true, path: paths.secretsKey };
}
