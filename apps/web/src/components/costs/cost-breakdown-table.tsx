"use client";

import { useTranslations } from "next-intl";
import type { CostBreakdownRow } from "@hindsight-os/shared";
import { formatCompact, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { formatMoney } from "@/lib/format";

/**
 * One grouping of the window's spend. Money and token columns are right-aligned and tabular so the digits line up,
 * and the share is of the priced total, which is what the column above it adds up to.
 *
 * A row whose usage could not be priced reads "Not priced", never "$0.00": a subscription-backed login really does
 * report no cost, and showing that as nothing spent would be a lie the operator would budget against.
 *
 * A row the operator's plan paid for keeps "$0.00", because zero is what it cost, and says so under the name.
 * The unpriced line wins when a row has both, the way the summary above the table orders them.
 */
export function CostBreakdownTable({ rows }: { rows: CostBreakdownRow[] }) {
  const t = useTranslations("costs");
  const total = rows.reduce((sum, row) => sum + row.costCents, 0);

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.group")}</TableHead>
            <TableHead className="text-right">{t("columns.runs")}</TableHead>
            <TableHead className="text-right">{t("columns.tokens")}</TableHead>
            <TableHead className="text-right">{t("columns.share")}</TableHead>
            <TableHead className="text-right">{t("columns.cost")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const priced = row.eventCount - row.unpricedEventCount;
            return (
              <TableRow key={row.key ?? row.label}>
                <TableCell className="text-[13px]">
                  <span className="text-foreground">{row.label || t("unattributed")}</span>
                  {priced > 0 && row.unpricedEventCount > 0 ? (
                    <span className="block text-[12px] text-muted-foreground">{t("partlyUnpriced")}</span>
                  ) : row.eventCount > 0 && row.includedEventCount === row.eventCount ? (
                    <span className="block text-[12px] text-muted-foreground">{t("included")}</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right text-[13px] tabular-nums">{row.runCount}</TableCell>
                <TableCell className="text-right text-[13px] tabular-nums">{formatCompact(row.inputTokens + row.cachedInputTokens + row.outputTokens)}</TableCell>
                <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">{total > 0 ? `${Math.round((row.costCents / total) * 100)}%` : "–"}</TableCell>
                <TableCell className="text-right text-[13px] tabular-nums">{priced > 0 ? formatMoney(row.costCents) : t("notPriced")}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
