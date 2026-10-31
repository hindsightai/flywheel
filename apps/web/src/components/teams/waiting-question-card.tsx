"use client";

import { useTranslations } from "next-intl";
import type { WaitingQuestion } from "@hindsight-os/shared";
import { Badge, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";

/**
 * One question the team holds for the person.
 *
 * `day-zero.html#queue` draws it beside the work items: the kind, the sentence the agent wrote, who asked,
 * and one link. The person answers on the task, where the question card already lives. An approval opens on its own
 * page, where the person decides it.
 */
export function WaitingQuestionCard({ slug, question, functionName }: { slug: string; question: WaitingQuestion; functionName: string | null }) {
  const t = useTranslations("waiting");
  const href = question.kind === "approval" ? `/c/${slug}/approvals/${question.id}` : `/c/${slug}/tasks/${question.taskIdentifier}`;
  // The function's name follows the agent on this line, so the label leaves the team out.
  const label = useAgentLabel(useCompany().id);
  const agentName = question.agentId ? label({ id: question.agentId, name: question.agentName }) : null;
  return (
    <article data-testid="waiting-question" className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-warning/40 bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        {/*
          P3: an agent writes the question as Markdown, and a blocked agent can write 20 lines. The card shows the
          first three lines, rendered, and the task holds the rest.
        */}
        <div data-testid="question-title" className="line-clamp-3 min-w-0 break-words text-[13px] font-medium text-foreground">
          <Markdown className="gap-1 text-[13px] leading-[19px]">{question.title}</Markdown>
        </div>
        <Badge variant="warning" className="shrink-0">
          {question.kind === "blocked" ? t("verbStuck") : t("verbDecide")}
        </Badge>
      </div>
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {question.agentId && agentName ? <Identity id={question.agentId} name={agentName} size="xs" /> : null}
        <span className="truncate">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} · <RelativeTime at={question.since} />
        </span>
      </p>
      {/* The task link covers the card, so one press anywhere on it opens the task. The title is Markdown and holds no link. */}
      <p className="truncate text-[12px] text-muted-foreground">
        <Link href={href} className="after:absolute after:inset-0 hover:underline">
          {t("onTask", { identifier: question.taskIdentifier, title: question.taskTitle })}
        </Link>
      </p>
    </article>
  );
}
