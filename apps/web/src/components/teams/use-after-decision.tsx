"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useTeamWork } from "@/lib/team-work";
import { teamHref } from "@/components/nav-items";
import { requestLine, waitingHref, withoutTaskKey } from "@/components/teams/waiting-card";

/** What the person decided, and where they can go next. */
export interface Decided {
  confirmation: string;
  /** The next request of the team, oldest first. Null when nothing else waits. */
  next: { href: string; title: string; count: number } | null;
  /** Where the person goes when nothing else waits: the team, or Waiting on you. */
  home: string;
}

/**
 * What follows a decision. The page stays on the request the person decided and says what they did. The next request
 * of the team is one click away. The page never moves by itself: the next request has the same buttons, and a page
 * that moves to it looks as if the decision did nothing.
 */
export function useAfterDecision(companyId: string, slug: string, businessFunctionId: string | null) {
  const { work, queue } = useTeamWork(companyId);
  const [decided, setDecided] = useState<Decided | null>(null);
  const after = (decidedRequestId: string, confirmation: string) => {
    const team = work.find((candidate) => candidate.functions.some((fn) => fn.id === businessFunctionId));
    const groups = team ? team.waiting : (queue?.groups ?? []);
    const left = groups
      .flatMap((group) => group.questions)
      .filter((question) => question.id !== decidedRequestId)
      .sort((a, b) => a.since.localeCompare(b.since));
    const next = left[0];
    setDecided({
      confirmation,
      next: next ? { href: waitingHref(slug, next), title: withoutTaskKey(requestLine(next.title), next.taskIdentifier, next.taskTitle), count: left.length } : null,
      home: team ? teamHref(slug, team.team.slug) : `/c/${slug}/waiting`,
    });
  };
  return { decided, after };
}

/** The bar that takes the place of the decision buttons once the person has decided. */
export function DecidedBar({ decided }: { decided: Decided }) {
  const t = useTranslations("review");
  return (
    <section
      data-testid="decided-bar"
      role="status"
      aria-live="polite"
      className="sticky bottom-0 z-20 -mx-6 -mb-6 mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-background px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.06)]"
    >
      <p className="flex min-w-0 flex-1 basis-[240px] items-start gap-2 text-[13px] font-medium leading-[18px] text-foreground">
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success-text" />
        <span className="min-w-0 break-words">{decided.confirmation}</span>
      </p>
      {decided.next ? (
        <Button asChild size="sm">
          {/* The button names no request. Its title is on the next page, and here it only crowds the bar. */}
          <Link href={decided.next.href} className="max-w-full" title={decided.next.title}>
            <span className="truncate">{t("nextRequest", { count: decided.next.count })}</span>
            <ArrowRight aria-hidden className="size-4 shrink-0" />
          </Link>
        </Button>
      ) : (
        <Button asChild size="sm" variant="outline">
          <Link href={decided.home}>{t("nothingElseWaits")}</Link>
        </Button>
      )}
    </section>
  );
}
