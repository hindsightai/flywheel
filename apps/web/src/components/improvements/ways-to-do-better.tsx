"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Improvement } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useImprovements } from "@/lib/api/improvements";
import { useCompany } from "@/components/company-context";
import { withoutRepeats } from "@/lib/sentences";

/**
 * Part 1: ways to do better. Spec section 8: the suggestions collect in one place, on the function page and on Home.
 *
 * Each row is an open setup task that holds nothing. It says what it unlocks and what the team does until then.
 * A tool the lead raised also says why, and what going without it costs. The row opens the task. The list never
 * counts in "Waiting on you", and it draws nothing when it is empty. A sentence that repeats one above it is left out.
 */
export function WaysToDoBetter({ functionId = null, kind = null }: { functionId?: string | null; kind?: Improvement["kind"] | null }) {
  const company = useCompany();
  const t = useTranslations("improvements");
  const list = useImprovements(company.id, functionId);
  // The function page lists its tools in its own block, so it asks for the questions alone.
  const items = (list.data?.items ?? []).filter((item) => kind === null || item.kind === kind);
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
  // A tool the lead raised for a kind the entry does not name unlocks what the lead's reason says. It shows once.
  const [, fallback, why, cost] = withoutRepeats([item.unlocks, item.fallback, item.why, item.cost]);
  return (
    <Link href={`/c/${slug}/tasks/${item.identifier}`} className="group flex items-start gap-3 px-4 py-3 hover:bg-muted/40">
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium text-foreground">{item.label}</span>
        <span className="mt-0.5 block text-[12.5px] text-foreground">{t("unlocks", { unlocks: item.unlocks })}</span>
        {fallback ? <span className="block text-[12px] text-muted-foreground">{t("untilThen", { fallback })}</span> : null}
        {why ? <span className="mt-1 block text-[12px] text-muted-foreground">{t("why", { why })}</span> : null}
        {cost ? <span className="block text-[12px] text-muted-foreground">{t("cost", { cost })}</span> : null}
      </span>
      <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
    </Link>
  );
}
