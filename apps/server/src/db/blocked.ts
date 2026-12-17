import { BlockedReasonCode, type BlockedReason, type BlockedReasonParams } from "@hindsightai/shared";

export function toBlockedReason(code: string | null, params: BlockedReasonParams | null, since: Date | null): BlockedReason | null {
  if (!code || !since) return null;
  const parsed = BlockedReasonCode.safeParse(code);
  if (!parsed.success) return null;
  return { code: parsed.data, params: params ?? {}, since: since.toISOString() };
}
