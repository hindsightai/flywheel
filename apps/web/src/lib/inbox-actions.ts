import type { AccessRequest, ConversationList, MailboxRow } from "@hindsightai/shared";

export function inMailboxTeam(row: MailboxRow, team?: string | null) {
  return !team || (row.source.kind === "harness" ? !row.source.teams.length || row.source.teams.includes(team) : row.teamSlug === team);
}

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
  const awaitingAgent = new Set(accesses.filter(ask => ask.verifying || ask.replyReceived).map(ask => ask.requestThreadId));
  for (const row of rows) if (row.access && (row.access.verifying || row.access.replyReceived)) awaitingAgent.add(row.access.requestThreadId ?? conversationIdForRow(row, aliases) ?? undefined);
  const required = new Set(items.filter(item => {
    if (team && item.teamSlug !== team) return false;
    const decisions = item.kind === "request" ? [item] : item.decisions ?? [];
    return decisions.some(decision => decision.needsAction && !awaitingAgent.has(decision.id));
  }).map(item => item.id));
  for (const row of rows) {
    const id = conversationIdForRow(row, aliases);
    if ((!id || !mapped.has(id)) && inMailboxTeam(row, team) && row.view === "required" && !row.access?.verifying && !row.access?.replyReceived) {
      required.add(row.key);
    }
  }
  return required;
}
