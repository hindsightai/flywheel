import { toolDisplayName, type ApprovalSubject } from "@hindsight-os/shared";

/**
 * The act an approval commits the company to, in one sentence: the verb, the thing, and the time.
 *
 * Paperclip asks "Publish "Carnegie Gave Away Libraries." at Wed, 2026-10-28, 08:00 CT?" above the agent's
 * evidence. This product rendered the thing being approved and left the operator to work out what pressing
 * Approve would do. A post card showed a body, an account chip and "Goes out Oct 22", and never the verb.
 *
 * The sentence is built from the typed subject, never from the requester's `title`, because the title is prose an
 * agent wrote and the subject is what the server will act on.
 *
 * Returns the message key and its values, so the copy stays in `en.json` and this stays testable. `null` means
 * there is nothing honest to say, because the subject is unrenderable.
 */
export interface ApprovalAct {
  key: string;
  values: Record<string, string | number>;
}

/** The first line of a body, short enough to sit inside a sentence. Longer bodies end in an ellipsis. */
export function excerpt(body: string, limit = 60): string {
  const firstLine = body.trim().split("\n")[0]?.trim() ?? "";
  if (firstLine.length <= limit) return firstLine;
  return `${firstLine.slice(0, limit).trimEnd()}…`;
}

export function approvalAct(subject: ApprovalSubject, formatAt: (iso: string) => string): ApprovalAct | null {
  switch (subject.kind) {
    case "post":
      return subject.scheduledAt === null
        ? { key: "act.postNow", values: { excerpt: excerpt(subject.body), account: subject.account } }
        : { key: "act.postAt", values: { excerpt: excerpt(subject.body), account: subject.account, at: formatAt(subject.scheduledAt) } };
    case "plan":
      return subject.previousBody === null ? { key: "act.plan", values: {} } : { key: "act.planRevision", values: { n: subject.revisionNumber } };
    case "document":
      return { key: subject.previousBody === null ? "act.document" : "act.documentRevision", values: { title: subject.title } };
    case "task_action":
      return { key: "act.taskAction", values: { action: subject.action, identifier: subject.taskIdentifier } };
    case "hire":
      return { key: "act.hire", values: { name: subject.name, title: subject.title } };
    case "tool_call":
      // A destructive call gets its own sentence, because "cannot be undone" is the whole of what the operator
      // needs and a badge in a card is not a sentence.
      return { key: subject.riskLevel === "destructive" ? "act.toolCallDestructive" : "act.toolCall", values: { tool: subject.label ?? toolDisplayName(subject.toolName), connection: subject.connectionName } };
    case "unrenderable":
      return null;
  }
}
