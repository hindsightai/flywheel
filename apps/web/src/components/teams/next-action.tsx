"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskWorkProduct, WaitingGroup, WaitingQuestion, WaitingRule, WaitingSignIn } from "@hindsightai/shared";
import { Button } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useWaitingWords, waitingAction, waitingHref, waitingRuleHref, waitingSignInHref } from "@/components/teams/waiting-card";
import { useApprovedInARow } from "@/components/teams/stop-asking";

/** One thing that waits on the person: a request on a task, a rule an agent proposed, or a sign-in an agent asked for. */
export type WaitingRow =
  | { kind: "request"; id: string; since: string; request: WaitingQuestion; functionName: string | null }
  | { kind: "rule"; id: string; since: string; rule: WaitingRule; functionName: string | null }
  | { kind: "signIn"; id: string; since: string; signIn: WaitingSignIn; functionName: string | null };

/** Every request, proposed rule and sign-in of the groups, oldest first. The count of the queue counts the same rows. */
export function waitingRows(groups: readonly WaitingGroup[]): WaitingRow[] {
  return groups
    .flatMap((group) => [
      ...group.questions.map((request) => ({ kind: "request" as const, id: request.id, since: request.since, request, functionName: group.businessFunctionName })),
      ...group.rules.map((rule) => ({ kind: "rule" as const, id: rule.id, since: rule.since, rule, functionName: group.businessFunctionName })),
      ...group.signIns.map((signIn) => ({ kind: "signIn" as const, id: signIn.id, since: signIn.since, signIn, functionName: group.businessFunctionName })),
    ])
    .sort((a, b) => a.since.localeCompare(b.since));
}

/** How long something has waited, in minutes, hours or days. */
export function ageText(t: ReturnType<typeof useTranslations<"teams">>, since: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 60_000));
  if (minutes >= 24 * 60) return t("ageDays", { count: Math.floor(minutes / (24 * 60)) });
  if (minutes >= 60) return t("ageHours", { count: Math.floor(minutes / 60) });
  return t("ageMinutes", { count: minutes });
}

/**
 * What waits, split by verb, and how long the oldest waited. A zero is left out: "3 to approve", not "3 to approve and 0 to answer".
 */
export function waitingSplit(t: ReturnType<typeof useTranslations<"teams">>, approve: number, answer: number, since: string): string {
  const age = ageText(t, since);
  if (approve > 0 && answer > 0) return t("waitingSub", { approve, answer, age });
  if (approve > 0) return t("waitingSubApprove", { approve, age });
  return t("waitingSubAnswer", { answer, age });
}

/**
 * The one thing to do next: the request that waited longest. The queue holds the rest.
 *
 * It replaces the grid of requests. Four cards side by side asked the person to choose. This names one.
 * The team dashboard and the organization overview show it. `moreHref` opens the queue the rest are in.
 */
export function NextAction({
  slug,
  moreHref,
  row,
  workProduct,
  more,
}: {
  slug: string;
  moreHref: string;
  row: WaitingRow;
  /** The work product the request's task is a step of. Null for a one-off task, for a rule and for a sign-in. */
  workProduct: TaskWorkProduct | null;
  more: number;
}) {
  const t = useTranslations("teams");
  const age = ageText(t, row.since);
  const tw = useTranslations("waiting");
  const approvedInARow = useApprovedInARow();
  // What the person must do comes first. The task's name follows in the line under it.
  // A held tool call or a held hire reads from its payload. The line under it is the agent's reason.
  const words = useWaitingWords(row.kind === "request" ? row.request : { title: "", taskTitle: "", taskIdentifier: "", held: null, agentName: null, reads: null }, null, workProduct);
  const namedReview = row.kind === "request" && row.request.reads === "deliverable" && !row.request.held && workProduct;
  const title = namedReview ? namedReview.title : row.kind === "request" ? words.title : row.kind === "rule" ? row.rule.text : tw("signInTitle", { account: row.signIn.account });
  // The line sits inside a sentence that adds its own full stop. A title that names the work already says it.
  // A sign-in has no task, so its line is what the team does with the account.
  const line = row.kind === "signIn" ? row.signIn.purpose : words.namesWork ? null : (workProduct?.title ?? words.line);
  const detail = line?.replace(/[.\s]+$/u, "") ?? null;
  const task = detail === title.replace(/[.\s]+$/u, "") ? null : detail;
  const sub =
    row.kind === "rule"
      ? row.rule.offers.length > 0
        ? approvedInARow(row.rule.cleanInARow)
        : row.rule.agentName
        ? t("nextRuleSub", { agent: row.rule.agentName, age })
        : t("nextRuleSubNoAgent", { age })
      : task === null
        ? row.functionName
          ? t("nextSubNoTask", { fn: row.functionName, age })
          : t("nextSubAge", { age })
        : row.functionName
          ? t("nextSub", { task, fn: row.functionName, age })
          : t("nextSubNoFunction", { task, age });
  const href = row.kind === "request" ? waitingHref(slug, row.request) : row.kind === "rule" ? waitingRuleHref(slug, row.rule) : waitingSignInHref(slug, row.signIn);
  const action = row.kind === "rule" ? (row.rule.offers.length > 0 ? tw("seeRule") : t("nextDecide")) : row.kind === "signIn" ? tw("verbSignIn") : waitingAction(tw, row.request, workProduct);
  return (
    <div data-testid="next-action" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-4">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-info-text">{t("nextAction")}</div>
          <p title={title} className="mt-0.5 line-clamp-2 break-words text-[15px] font-medium text-foreground">{title}</p>
          {!namedReview && <p className="text-[12px] text-muted-foreground">{row.kind === "signIn" ? row.signIn.purpose : row.kind === "request" && Date.now() - Date.parse(row.since) < 60000 ? task : sub}</p>}
        </div>
      </div>
      {/* The link and the button wrap under each other on a phone, so neither runs past the band. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
        {more > 0 ? (
          <Link href={moreHref} className="text-[12px] text-info-text hover:underline">
            {t("nextMore", { count: more })}
          </Link>
        ) : null}
        <Button asChild>
          <Link href={href}>
            {action}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}
