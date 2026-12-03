import type { Inbox, InboxDecision, Mailbox, MailboxRow, WaitingQueue } from "@hindsight-os/shared";

function decisionKey(decision: InboxDecision): string {
  switch (decision.kind) {
    case "question": return decision.interaction.id;
    case "promotion": return decision.promotion.kind + ":" + decision.promotion.id;
    case "budget_incident": return decision.incident.id;
    case "access_request": return decision.request.id;
    case "secret_proposal": return decision.proposal.id;
  }
}

export function projectMailbox(inbox: Inbox, waiting: WaitingQueue): Mailbox {
  const rows: MailboxRow[] = [];
  const setup = new Map<string, MailboxRow>();
  for (const decision of inbox.decisions) {
    if (decision.kind === "access_request") continue;
    const warning = decision.kind === "budget_incident" && decision.incident.thresholdKind === "warn";
    const row: MailboxRow = { key: decision.kind + ":" + decisionKey(decision), view: warning ? "updates" : "required", since: decision.since, source: {kind:"decision", decision}, access:null };
    if (decision.kind === "question" && decision.interaction.payload.setup === true) setup.set(decision.task.id, row);
    rows.push(row);
  }
  for (const decision of inbox.decisions) {
    if (decision.kind !== "access_request") continue;
    const row = setup.get(decision.request.taskId ?? "");
    if (row && !row.access) row.access = decision.request;
    else rows.push({key: "access_request:" + decision.request.id, view: "required", since:decision.since, source:{kind:"decision",decision}, access:decision.request});
  }
  for (const item of inbox.items) {
    if (item.reason === "waiting") continue;
    rows.push({key:"task:"+item.task.id, view:"required", since:item.waitingSince ?? item.task.updatedAt, source:{kind:"task",item},access:null});
  }
  for (const group of waiting.groups) for (const rule of group.rules) rows.push({key:"rule:"+rule.id, view:"required",since:rule.since,source:{kind:"rule",rule},access:null});
  rows.sort((a,b)=>a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
  return { rows, needsActionCount: rows.filter(row=>row.view==="required").length };
}
