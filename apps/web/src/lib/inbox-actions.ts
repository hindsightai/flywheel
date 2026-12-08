import type { AccessRequest, ConversationList, MailboxRow } from "@hindsight-os/shared";

export function conversationIdForRow(row: MailboxRow, aliases: Record<string, string>) {
  return aliases[row.key] ?? (row.access && (aliases[`access_request:${row.access.id}`] ?? row.access.requestThreadId));
}

/** Count each conversation once, including required legacy rows that have no conversation yet. */
export function inboxActionIds(
  team: string | null | undefined,
  conversations: ConversationList | undefined,
  rows: readonly MailboxRow[],
  accesses: readonly AccessRequest[],
) {
  const items = conversations?.items ?? [];
  const aliases = conversations?.aliases ?? {};
  const mapped = new Set(items.map((item) => item.id));
  const verifying = new Set(accesses.filter(ask => ask.verifying).map(ask => ask.requestThreadId));
  for (const row of rows) if (row.access?.verifying) verifying.add(row.access.requestThreadId ?? conversationIdForRow(row, aliases) ?? undefined);
  const required = new Set(items.filter(item => {
    if (team && item.teamSlug !== team) return false;
    const decisions = item.kind === "request" ? [item] : item.decisions ?? [];
    return decisions.some(decision => decision.needsAction && !verifying.has(decision.id));
  }).map(item => item.id));
  for (const row of rows) {
    const id = conversationIdForRow(row, aliases);
    if ((!id || !mapped.has(id)) && (!team || row.teamSlug === team) && row.view === "required" && !row.access?.verifying) {
      required.add(row.key);
    }
  }
  return required;
}
