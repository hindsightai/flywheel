"use client";

import { useTranslations } from "next-intl";
import type { TaskWorkProduct, WaitingQuestion, WaitingRule } from "@hindsight-os/shared";
import { Badge, cn, Identity, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";
import { TypeChip, workProductPath } from "@/components/work-products/part-of-chip";

/**
 * Where a request opens. A request on a step of a work product opens the work product page: the deliverable and
 * the decision bar are at its top. Any other request opens its task, where the request sits at the top.
 */
export const waitingHref = (
  slug: string,
  request: Pick<WaitingQuestion, "taskIdentifier">,
  workProduct: Pick<TaskWorkProduct, "id"> | null = null,
): string => (workProduct ? workProductPath(slug, workProduct.id) : `/c/${slug}/tasks/${request.taskIdentifier}`);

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
 * task title, in three lines at most. The whole row opens the task, or the work product the task is a step of.
 *
 * Task 9: the dashboard draws `short` rows. They leave out the request's own words. `oldest` marks the request that
 * waited longest.
 *
 * Spec 2026-11-03, section 4: a request on a step of a work product names the work product first, then the request,
 * then the type, the stage, the agent and the wait. The person decides on the work product, not on the step.
 */
export function WaitingCard({
  slug,
  request,
  functionName,
  className,
  short = false,
  oldest = false,
  workProduct = null,
}: {
  slug: string;
  request: WaitingQuestion;
  functionName: string | null;
  className?: string;
  short?: boolean;
  oldest?: boolean;
  /** The work product the request's task is a step of. Null for a one-off task. */
  workProduct?: TaskWorkProduct | null;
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
          {/* The link covers the row, so one press anywhere on it opens the work product, or the task. */}
          <Link
            href={waitingHref(slug, request, workProduct)}
            className="after:absolute after:inset-0 hover:underline"
          >
            {workProduct ? workProduct.title : request.taskTitle}
          </Link>
        </h3>
        <VerbLabel verb={request.verb} />
      </div>
      {workProduct ? (
        <>
          <div data-testid="question-title" className="line-clamp-3 min-w-0 break-words text-[12.5px] text-foreground">
            <Markdown className="gap-1 text-[12.5px] leading-[17px]">{request.title}</Markdown>
          </div>
          <p data-testid="waiting-work-product" className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
            <TypeChip label={workProduct.typeLabel} />
            <span className="truncate">
              {workProduct.stageName ? `${t("inStage", { stage: workProduct.stageName })} · ` : null}
              {agentName ?? t("anAgent")} · <RelativeTime at={request.since} prefix={t("waiting")} />
            </span>
          </p>
          {oldest ? <OldestMark /> : null}
        </>
      ) : null}
      {/* P3: an agent writes the request as Markdown, and a blocked agent can write 20 lines. The row shows three. */}
      {workProduct ? null : !short && request.title.trim() !== request.taskTitle.trim() ? (
        <div
          data-testid="question-title"
          className="line-clamp-3 min-w-0 break-words text-[12px] text-muted-foreground"
        >
          <Markdown className="gap-1 text-[12px] leading-[17px]">
            {request.title}
          </Markdown>
        </div>
      ) : null}
      {workProduct ? null : (
        <>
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
        </>
      )}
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
