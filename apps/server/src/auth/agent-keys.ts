import { createHash, randomBytes } from "node:crypto";

export const AGENT_KEY_PREFIX = "hos_ak_";
/** The prefix plus the first eight hex characters: enough to tell keys apart in a list, useless to an attacker. */
export const AGENT_KEY_PREFIX_LENGTH = AGENT_KEY_PREFIX.length + 8;

export interface GeneratedAgentKey {
  token: string;
  prefix: string;
  hash: string;
}

/** Paperclip's shape (`pcp_` + 48 hex, sha256 hex, unsalted so the hash is a lookup key), under the product's prefix. */
export function generateAgentKey(): GeneratedAgentKey {
  const token = `${AGENT_KEY_PREFIX}${randomBytes(24).toString("hex")}`;
  return { token, prefix: token.slice(0, AGENT_KEY_PREFIX_LENGTH), hash: hashAgentKey(token) };
}

export function hashAgentKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function parseBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
