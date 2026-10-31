"use client";

import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { agentActionSentenceKey, type AgentAction } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import messages from "@/messages/en.json";

const STATUS_CODE = /^status_(\d+)$/;
const KNOWN_REFUSALS = new Set(Object.keys(messages.audit.refusedFor));
/** Stands in for the task in the sentence, so the identifier can become a link where the sentence puts it. */
const TASK_MARK = "\u0000";

/**
 * One agent action as a sentence: "Producer reassigned MYORGA-79". A refusal says what the agent tried and why it was
 * refused. A shape the map does not know reads as the shape, in small type.
 */
export function AgentActionSentence({ action, agent, slug }: { action: AgentAction; agent: string; slug: string }) {
  const t = useTranslations("audit");
  const key = agentActionSentenceKey(action.action);
  if (!key) {
    return (
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 text-[13px] text-foreground">{agent}</span>
        <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{action.action}</span>
      </span>
    );
  }
  const refused = action.result !== "allowed";
  const identifier = action.taskIdentifier;
  const parts = t(`sentence.${key}.${refused ? "tried" : "done"}`, { agent, task: TASK_MARK }).split(TASK_MARK);
  const task = identifier ? (
    <Link href={`/c/${slug}/tasks/${identifier}`} className="font-mono text-[12px] text-primary hover:underline">
      {identifier}
    </Link>
  ) : (
    t("aTask")
  );
  const reason = KNOWN_REFUSALS.has(action.result) ? t(`refusedFor.${action.result}`) : t("refusedStatus", { status: STATUS_CODE.exec(action.result)?.[1] ?? String(action.status) });
  return (
    <span data-testid="agent-action-sentence" className="min-w-0 flex-1 truncate text-[13px] text-foreground">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? task : null}
          {part}
        </Fragment>
      ))}
      {refused ? t("refusal", { reason }) : null}
    </span>
  );
}
