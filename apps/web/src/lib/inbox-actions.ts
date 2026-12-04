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
  const required = new Set(items
    .filter((item) => (!team || item.teamSlug === team) && item.kind === "request" && item.needsAction)
    .map((item) => item.id));
  for (const row of rows) {
    const id = conversationIdForRow(row, aliases);
    if (id && mapped.has(id)) {
      if (row.access?.verifying) required.delete(id);
    } else if ((!team || row.teamSlug === team) && row.view === "required" && !row.access?.verifying) {
      required.add(row.key);
    }
  }
  for (const ask of accesses) {
    if (ask.verifying && ask.requestThreadId) required.delete(ask.requestThreadId);
  }
  return required;
}
