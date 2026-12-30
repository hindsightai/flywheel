import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

interface ClaudeAccount { email: string; organizationId: string; revision: string }
const cache = new Map<string, { stamp: string; account: ClaudeAccount | null }>();

/** The selected OAuth account is present even with macOS Keychain. Ordinary turns also
 * write this file, so model observation identity uses only its account and entitlement fields. */
export function readClaudeAccount(file: string): ClaudeAccount | null {
  try {
    const st = statSync(file, { bigint: true });
    if (!st.isFile() || st.size > 8_000_000n) return null;
    const stamp = `${st.ino}:${st.ctimeNs}:${st.size}`;
    const cached = cache.get(file);
    if (cached?.stamp === stamp) return cached.account;
    const selected = JSON.parse(readFileSync(file, "utf8")).oauthAccount;
    let account: ClaudeAccount | null = null;
    if (typeof selected?.emailAddress === "string" && selected.emailAddress && typeof selected.organizationUuid === "string" && selected.organizationUuid) {
      const revision = createHash("sha256").update(JSON.stringify([
        selected.accountUuid, selected.emailAddress, selected.organizationUuid, selected.seatTier, selected.billingType,
        selected.organizationRateLimitTier, selected.userRateLimitTier,
      ])).digest("hex");
      account = { email: selected.emailAddress, organizationId: selected.organizationUuid, revision };
    }
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(file, { stamp, account });
    return account;
  } catch { return null; }
}
