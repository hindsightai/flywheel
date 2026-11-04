"use client";

import { useTranslations } from "next-intl";
import { RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { WaitingOn } from "@/lib/traits";

/** One row of the table: one task, and the four things a person reads a list of hundreds by. */
export interface WorkRow {
  /** The identifier prints under the title. A work product has none. */
  item: { id: string; identifier?: string; title: string };
  href: string;
  functionName: string | null;
  /** What the row asks for, or what it is. One or two words. */
  state: string;
  /** Who it waits on, and since when. Null when nothing names anybody. */
  waitingOn: WaitingOn | null;
  /** The time this row is read by: when it last moved, or when it went out. */
  at: string;
}

/**
 * Hundreds of tasks, all alike, as one row each.
 *
 * A function says `manyInstances` when there are hundreds of them. A person cannot read three hundred cards,
 * so the same list becomes a table. The item's own page is the same page either way.
 *
 * The waiting column appears only when a row names somebody it waits on, so a list of finished work carries
 * four columns rather than an empty fifth.
 */
export function WorkTable({ rows, atLabel }: { rows: readonly WorkRow[]; atLabel: string }) {
  const t = useTranslations("workTable");
  const waits = rows.some((row) => row.waitingOn !== null);

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table data-testid="work-table" className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-border text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <th scope="col" className="px-3 py-2">
              {t("work")}
            </th>
            <th scope="col" className="px-3 py-2">
              {t("function")}
            </th>
            <th scope="col" className="px-3 py-2">
              {t("state")}
            </th>
            {waits ? (
              <th scope="col" className="px-3 py-2">
                {t("waitsOn")}
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2">
              {atLabel}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.item.id} data-testid="work-row">
              <td className="max-w-[26rem] px-3 py-2">
                <Link href={row.href} className="text-foreground hover:underline">
                  {row.item.title}
                </Link>
                {row.item.identifier ? <div className="text-[11px] text-muted-foreground">{row.item.identifier}</div> : null}
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.functionName ?? t("noFunction")}</td>
              <td className="px-3 py-2 text-foreground">{row.state}</td>
              {waits ? (
                <td className="px-3 py-2">
                  {row.waitingOn === null ? (
                    <span className="text-muted-foreground">{t("nobodyNamed")}</span>
                  ) : (
                    <>
                      <span className="text-foreground">{row.waitingOn.who}</span>{" "}
                      <RelativeTime at={row.waitingOn.since} prefix={t("since")} className="text-[12px] text-muted-foreground" />
                    </>
                  )}
                </td>
              ) : null}
              <td className="px-3 py-2">
                <RelativeTime at={row.at} className="text-[12px] text-muted-foreground" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
