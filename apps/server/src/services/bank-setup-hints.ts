import { and, desc, eq, sql } from "drizzle-orm";
import { requestThreadAttempts, requestThreadMessages, type Executor } from "@hindsight-os/db";

/** Prefill from the owner's own reply. The operator reviews the destination and key before any authenticated check. */
export async function bankSetupHints(db: Executor, companyId: string, threadId: string, bankId: string, attemptId?: string) {
  const [grant] = attemptId ? await db.select({ fingerprint: requestThreadMessages.requestFingerprint }).from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .where(and(eq(requestThreadAttempts.id, attemptId), eq(requestThreadAttempts.threadId, threadId), eq(requestThreadMessages.companyId, companyId),
      sql`${requestThreadAttempts.actions} @> '[{"key":"grant_bank_read"}]'::jsonb`)) : [];
  const suppliedMessage = grant?.fingerprint?.split(":")[2];
  const messages = await db.select({ id: requestThreadMessages.id, body: requestThreadMessages.body }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.threadId, threadId),
      suppliedMessage ? eq(requestThreadMessages.id, suppliedMessage) : undefined,
      sql`${requestThreadMessages.sender}->>'kind' = 'user'`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(30);
  for (const message of messages) {
    const escaped = bankId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`(?<![\\w:.-])${escaped}(?![\\w:-]|\\.[\\w])`).test(message.body)) continue;
    const urls = new Set(Array.from(message.body.matchAll(/https?:\/\/[^\s<>`"')\]]+/gi), m => m[0].replace(/[.,;]+$/, "")));
    const keys = new Set(message.body.match(/\b[A-Z][A-Z0-9_]*_(?:KEY|TOKEN)\b/g));
    if (urls.size !== 1) return;
    const url = URL.parse([...urls][0]!);
    // Only prefill a plain service origin. URLs with credentials, signed paths, or query tokens may be private.
    if (!url || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return;
    return { sourceMessageId: message.id, endpoint: url.origin, ...(keys.size === 1 && { secretKey: [...keys][0]! }) };
  }
}
