"use client";

import { useTranslations } from "next-intl";
import type { WaitingQuestion } from "@hindsight-os/shared";
import { Badge, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";

/**
 * One question the team holds for the person.
 *
 * `day-zero.html#queue` draws it beside the work items: the kind, the sentence the agent wrote, who asked,
 * and one link. The person answers on the task, where the question card already lives.
 */
export function WaitingQuestionCard({ slug, question, functionName }: { slug: string; question: WaitingQuestion; functionName: string | null }) {
  const t = useTranslations("waiting");
  const href = `/c/${slug}/tasks/${question.taskIdentifier}`;
  // The function's name follows the agent on this line, so the label leaves the team out.
  const label = useAgentLabel(useCompany().id);
  const agentName = question.agentId ? label({ id: question.agentId, name: question.agentName }) : null;
  return (
    <article data-testid="waiting-question" className="relative flex flex-col gap-2 rounded-lg border border-warning/40 bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-[13px] font-medium text-foreground">
          {/* The title link covers the card, so one press anywhere on it opens the task. */}
          <Link href={href} className="after:absolute after:inset-0 hover:underline">
            {question.title}
          </Link>
        </h3>
        <Badge variant="warning">{question.kind === "blocked" ? t("verbStuck") : t("verbDecide")}</Badge>
      </div>
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {question.agentId && agentName ? <Identity id={question.agentId} name={agentName} size="xs" /> : null}
        <span className="truncate">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} · <RelativeTime at={question.since} />
        </span>
      </p>
      <p className="truncate text-[12px] text-muted-foreground">{t("onTask", { identifier: question.taskIdentifier, title: question.taskTitle })}</p>
    </article>
  );
}
