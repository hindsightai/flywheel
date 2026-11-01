"use client";

import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { agentActionSentenceKey, agentActionTool, type AgentAction, type AgentActionOnBehalfOf } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { useUserDirectory } from "@/lib/api/people";
import { useMe } from "@/lib/api/me";
import messages from "@/messages/en.json";

const STATUS_CODE = /^status_(\d+)$/;
const KNOWN_REFUSALS = new Set(Object.keys(messages.audit.refusedFor));
/** Stands in for the task in the sentence, so the identifier can become a link where the sentence puts it. */
const TASK_MARK = "\u0000";

/** The sentence in parts around the task, and the refusal that follows it. Null for a shape the map does not know. */
function useSentenceParts() {
  const t = useTranslations("audit");
  return (action: AgentAction, agent: string): { parts: string[]; refusal: string | null } | null => {
    const key = agentActionSentenceKey(action.action);
    if (!key) return null;
    const refused = action.result !== "allowed";
    const parts = t(`sentence.${key}.${refused ? "tried" : "done"}`, { agent, task: TASK_MARK, tool: agentActionTool(action.action) ?? "" }).split(TASK_MARK);
    if (!refused) return { parts, refusal: null };
    const reason = KNOWN_REFUSALS.has(action.result) ? t(`refusedFor.${action.result}`) : t("refusedStatus", { status: STATUS_CODE.exec(action.result)?.[1] ?? String(action.status) });
    return { parts, refusal: t("refusal", { reason }) };
  };
}

/** The sentence as plain text, for the CSV. A shape the map does not know reads as the shape. */
export function useAgentActionText() {
  const t = useTranslations("audit");
  const sentence = useSentenceParts();
  return (action: AgentAction, agent: string): string => {
    const found = sentence(action, agent);
    if (!found) return `${agent} ${action.action}`;
    return `${found.parts.join(action.taskIdentifier ?? t("aTask"))}${found.refusal ?? ""}`;
  };
}

/**
 * Who a row acted for, in words: "You", another person's name, a routine, a catalog entry, or the clock.
 * The directory loads only when a row names a person other than the viewer.
 */
export function useOnBehalfOf(companyId: string, rows: readonly AgentAction[]) {
  const t = useTranslations("audit.behalf");
  const tt = useTranslations("tasks");
  const me = useMe();
  const meId = me.data?.user.id;
  const others = rows.some((row) => row.onBehalfOf?.kind === "person" && meId !== undefined && row.onBehalfOf.by.id !== meId);
  const directory = useUserDirectory(companyId, { enabled: others });
  return (behalf: AgentActionOnBehalfOf | null): string | null => {
    if (!behalf) return null;
    if (behalf.kind === "clock") return t("clock");
    if (behalf.kind === "routine") return t("routine", { name: behalf.routine.name });
    if (behalf.kind === "entry") return t("entry", { name: behalf.solution.name });
    if (behalf.by.kind !== "user") return null;
    if (behalf.by.id === meId) return t("you");
    return directory.data?.items.find((entry) => entry.userId === behalf.by.id)?.displayName ?? tt("someone");
  };
}

/**
 * One agent action as a sentence: "Producer reassigned MYORGA-79". A refusal says what the agent tried and why it was
 * refused. A shape the map does not know reads as the shape, in small type.
 */
export function AgentActionSentence({ action, agent, slug }: { action: AgentAction; agent: string; slug: string }) {
  const t = useTranslations("audit");
  const sentence = useSentenceParts()(action, agent);
  if (!sentence) {
    return (
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 text-[13px] text-foreground">{agent}</span>
        <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{action.action}</span>
      </span>
    );
  }
  const identifier = action.taskIdentifier;
  const task = identifier ? (
    <Link href={`/c/${slug}/tasks/${identifier}`} className="font-mono text-[12px] text-primary hover:underline">
      {identifier}
    </Link>
  ) : (
    t("aTask")
  );
  return (
    <span data-testid="agent-action-sentence" className="min-w-0 truncate text-[13px] text-foreground">
      {sentence.parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? task : null}
          {part}
        </Fragment>
      ))}
      {sentence.refusal}
    </span>
  );
}
