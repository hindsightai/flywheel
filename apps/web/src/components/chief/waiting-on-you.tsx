"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useInbox } from "@/lib/api/inbox";

/**
 * What is waiting on the Boss, on the page the Boss is reading.
 *
 * The Chief proposed three hires and then went on posting findings and asking him to agree the objective tree,
 * four messages over two minutes, never saying that anything needed him. The hires sat thirty minutes, blocking
 * the research she was describing. It had happened on an earlier company too, so it is not one agent's slip.
 *
 * His inbox knew. He was not in his inbox: he was here, talking to her. This is the line that was missing.
 */
export function WaitingOnYou({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("chief.waiting");
  const inbox = useInbox(companyId);
  const decisions = inbox.data?.decisions.length ?? 0;
  const needsYou = inbox.data?.items.filter((item) => item.reason === "needs_you").length ?? 0;
  const total = decisions + needsYou;
  if (total === 0) return null;

  return (
    <Link
      href={`/c/${slug}/inbox`}
      data-testid="waiting-on-you"
      className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/[0.07] px-4 py-2.5 text-[13px] transition-colors hover:bg-warning/[0.12] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warning/50"
    >
      <Badge variant="warning">{total}</Badge>
      <span className="min-w-0 flex-1 text-foreground">{decisions > 0 ? t("decisions", { count: decisions, other: needsYou }) : t("tasks", { count: needsYou })}</span>
      <span className="shrink-0 text-muted-foreground">{t("open")}</span>
      <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    </Link>
  );
}
