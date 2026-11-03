"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Improvement } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useImprovements } from "@/lib/api/improvements";
import { useCompany } from "@/components/company-context";

/**
 * Part 1: ways to do better. Spec section 8: the suggestions collect in one place, on the function page and on Home.
 *
 * Each row is an open setup task that holds nothing. It says what it unlocks and what the team does until then.
 * A tool the lead raised also says why, and what going without it costs. The row opens the task. The list never
 * counts in "Waiting on you", and it draws nothing when it is empty.
 */
export function WaysToDoBetter({ functionId = null }: { functionId?: string | null }) {
  const company = useCompany();
  const t = useTranslations("improvements");
  const list = useImprovements(company.id, functionId);
  const items = list.data?.items ?? [];
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="ways-to-do-better" data-testid="ways-to-do-better" className="flex flex-col gap-3">
      <SectionLabel id="ways-to-do-better" count={items.length}>
        {t("heading")}
      </SectionLabel>
      <ul className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
        {items.map((item) => (
          <li key={item.taskId} className="border-b border-border/60 last:border-b-0">
            <Row slug={company.slug} item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Row({ slug, item }: { slug: string; item: Improvement }) {
  const t = useTranslations("improvements");
  return (
    <Link href={`/c/${slug}/tasks/${item.identifier}`} className="group flex items-start gap-3 px-4 py-3 hover:bg-muted/40">
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium text-foreground">{item.label}</span>
        <span className="mt-0.5 block text-[12.5px] text-foreground">{t("unlocks", { unlocks: item.unlocks })}</span>
        {item.fallback ? <span className="block text-[12px] text-muted-foreground">{t("untilThen", { fallback: item.fallback })}</span> : null}
        {item.why ? <span className="mt-1 block text-[12px] text-muted-foreground">{t("why", { why: item.why })}</span> : null}
        {item.cost ? <span className="block text-[12px] text-muted-foreground">{t("cost", { cost: item.cost })}</span> : null}
      </span>
      <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
    </Link>
  );
}
