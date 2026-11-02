"use client";

import { useTranslations } from "next-intl";
import type { WaitingQuestion, WaitingRule } from "@hindsight-os/shared";
import { Badge, cn, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";

/** Where a request opens: its task. The request sits at the top of the task page. */
export const waitingHref = (
  slug: string,
  request: Pick<WaitingQuestion, "taskIdentifier">,
): string => `/c/${slug}/tasks/${request.taskIdentifier}`;

/** The verb label of a request, as the mock draws it: APPROVE or ANSWER. */
export function VerbLabel({ verb }: { verb: WaitingQuestion["verb"] }) {
  const t = useTranslations("waiting");
  return (
    <Badge
      data-testid="waiting-verb"
      variant={verb === "approve" ? "success" : "default"}
      className="shrink-0 uppercase tracking-[0.09em]"
    >
      {verb === "approve" ? t("verbApprove") : t("verbAnswer")}
    </Badge>
  );
}

/**
 * One request that waits on you, as one row.
 *
 * UX spec section 5.4: the row carries the verb, the task, the function and the age. The request's own words follow the
 * task title, in three lines at most. The whole row opens the task.
 *
 * Task 9: the dashboard draws `short` rows. They leave out the request's own words. `oldest` marks the request that
 * waited longest.
 */
export function WaitingCard({
  slug,
  request,
  functionName,
  className,
  short = false,
  oldest = false,
}: {
  slug: string;
  request: WaitingQuestion;
  functionName: string | null;
  className?: string;
  short?: boolean;
  oldest?: boolean;
}) {
  const t = useTranslations("waiting");
  const label = useAgentLabel(useCompany().id);
  const agentName = request.agentId
    ? label({ id: request.agentId, name: request.agentName })
    : null;
  return (
    <article
      data-testid="waiting-card"
      data-verb={request.verb}
      className={cn(
        "relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/30",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 break-words text-[13px] font-medium text-foreground">
          {/* The task link covers the row, so one press anywhere on it opens the task. */}
          <Link
            href={waitingHref(slug, request)}
            className="after:absolute after:inset-0 hover:underline"
          >
            {request.taskTitle}
          </Link>
        </h3>
        <VerbLabel verb={request.verb} />
      </div>
      {/* P3: an agent writes the request as Markdown, and a blocked agent can write 20 lines. The row shows three. */}
      {!short && request.title.trim() !== request.taskTitle.trim() ? (
        <div
          data-testid="question-title"
          className="line-clamp-3 min-w-0 break-words text-[12px] text-muted-foreground"
        >
          <Markdown className="gap-1 text-[12px] leading-[17px]">
            {request.title}
          </Markdown>
        </div>
      ) : null}
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {request.agentId && agentName ? (
          <Identity id={request.agentId} name={agentName} size="xs" />
        ) : null}
        <span className="truncate">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} ·{" "}
          {request.taskIdentifier} ·{" "}
          <RelativeTime at={request.since} prefix={t("waiting")} />
        </span>
      </p>
      {oldest ? <OldestMark /> : null}
    </article>
  );
}

/**
 * One rule an agent proposed, which waits for you.
 *
 * Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. The card shows the
 * rule, the agent's reason and who proposed it. The person accepts or removes it in the Rules block of the team's
 * settings page, so the card links there.
 */
export function WaitingRuleCard({
  slug,
  rule,
  functionName,
  short = false,
  oldest = false,
}: {
  slug: string;
  rule: WaitingRule;
  functionName: string | null;
  short?: boolean;
  oldest?: boolean;
}) {
  const t = useTranslations("waiting");
  const label = useAgentLabel(useCompany().id);
  const agentName = rule.agentId
    ? label({ id: rule.agentId, name: rule.agentName })
    : null;
  const href = rule.teamSlug
    ? `/c/${slug}/teams/${rule.teamSlug}/settings#rules`
    : `/c/${slug}/teams`;
  return (
    <article
      data-testid="waiting-rule"
      className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-warning/40 bg-card p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-3 min-w-0 break-words text-[13px] font-medium text-foreground">
          {rule.text}
        </p>
        <Badge variant="warning" className="shrink-0">
          {t("verbRule")}
        </Badge>
      </div>
      {!short && rule.reason ? (
        <p className="line-clamp-3 break-words text-[12px] text-muted-foreground">
          {rule.reason}
        </p>
      ) : null}
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {rule.agentId && agentName ? (
          <Identity id={rule.agentId} name={agentName} size="xs" />
        ) : null}
        <span className="truncate">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} ·{" "}
          <RelativeTime at={rule.since} />
        </span>
      </p>
      <p className="truncate text-[12px] text-muted-foreground">
        <Link
          href={href}
          className="after:absolute after:inset-0 hover:underline"
        >
          {t("decideRule")}
        </Link>
      </p>
      {oldest ? <OldestMark /> : null}
    </article>
  );
}

/** The mark on the request that waited longest, as the mock draws it. */
function OldestMark() {
  const t = useTranslations("teams");
  return (
    <Badge
      variant="warning"
      data-testid="waiting-oldest"
      className="self-start"
    >
      {t("oldest")}
    </Badge>
  );
}
