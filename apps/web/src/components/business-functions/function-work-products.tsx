"use client";

import { useTranslations } from "next-intl";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { isOpenWork } from "@/components/teams/work-board";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The counts of one work product type that has stages. */
export interface LifecycleCount {
  typeId: string;
  label: string;
  /** Not sent out and not closed. */
  inFlight: number;
  /** Open, and an open task of it waits on the person. */
  waitingOnYou: number;
  /** Sent out or closed in the last 7 days. */
  doneThisWeek: number;
}

/**
 * The counts per work product type, for each type that has stages. A type has stages when one of its work products
 * is in a stage. Types keep the order of their first work product.
 */
export function lifecycleCounts(items: readonly WorkProductListItem[], now: number): LifecycleCount[] {
  const staged = new Set(items.filter((item) => item.stage !== null).map((item) => item.type.id));
  const counts = new Map<string, LifecycleCount>();
  for (const item of items) {
    if (!staged.has(item.type.id)) continue;
    const row = counts.get(item.type.id) ?? { typeId: item.type.id, label: item.type.label, inFlight: 0, waitingOnYou: 0, doneThisWeek: 0 };
    if (isOpenWork(item)) {
      row.inFlight += 1;
      if (item.flags.waitingOnYou) row.waitingOnYou += 1;
    } else {
      // A stopped work product ended without its result. It is not done.
      const at = item.stopReason === null ? (item.sentOutAt ?? item.closedAt) : null;
      if (at !== null && now - Date.parse(at) <= WEEK_MS) row.doneThisWeek += 1;
    }
    counts.set(item.type.id, row);
  }
  return [...counts.values()];
}

/**
 * The function's work products, counted per type that has stages: in progress, waiting on you, and done in the
 * last 7 days. One link opens the team's Work page. The box draws nothing for a function with no such type.
 */
export function FunctionWorkProducts({ items, workHref, now = Date.now() }: { items: readonly WorkProductListItem[]; workHref: string; now?: number }) {
  const t = useTranslations("businessFunction.workProductsBox");
  const rows = lifecycleCounts(items, now);
  if (rows.length === 0) return null;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5" data-testid="work-products">
      <h3 className="text-[15px] font-semibold text-foreground">{t("heading")}</h3>
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-[11px] text-muted-foreground">
            <th className="pb-1 text-left font-normal">{t("type")}</th>
            <th className="pb-1 text-right font-normal">{t("inFlight")}</th>
            <th className="pb-1 text-right font-normal">{t("waitingOnYou")}</th>
            <th className="pb-1 text-right font-normal">{t("doneThisWeek")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.typeId} data-testid={`work-products-${row.typeId}`} className="border-t border-border">
              <td className="py-1.5 text-foreground">{row.label}</td>
              <td data-testid="in-flight" className="py-1.5 text-right tabular-nums text-foreground">{row.inFlight}</td>
              <td data-testid="waiting-on-you" className={row.waitingOnYou > 0 ? "py-1.5 text-right font-medium tabular-nums text-warning-text" : "py-1.5 text-right tabular-nums text-foreground"}>
                {row.waitingOnYou}
              </td>
              <td data-testid="done-this-week" className="py-1.5 text-right tabular-nums text-foreground">{row.doneThisWeek}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Link href={workHref} className="text-[12px] text-primary hover:underline">
        {t("openWork")}
      </Link>
    </section>
  );
}
