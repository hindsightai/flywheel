"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KpiReading, type Measure, type MeasureUnit, type ReportSource } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useKpiReadings, useMeasures } from "@/lib/api/kpis";
import { formatCalendarDay, formatDateTime, formatMeasureValue } from "@/lib/format";
import { useCompany } from "@/components/company-context";

/** Written out in full so Tailwind finds each class. */
const COLUMNS: Record<number, string> = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3" };

/** One tile: what the number is, what it reads, and what the reader may act on. */
export interface Tile {
  key: string;
  label: string;
  metric?: KpiReading["reading"]["metric"];
  /** Null while nothing has read it. Never zero: zero is a number somebody could act on. */
  value: number | null;
  unit: MeasureUnit;
  target: number | null;
  /** The day the target is due. Null when the lead set none. */
  targetBy: string | null;
  /** When the newest fact behind the number was true. Null while nothing has read it. */
  readAt: string | null;
  /** What read the newest fact. Null while nothing has read it. */
  readBy: ReportSource | null;
  /** What the function declared would read it. It names what would fill a tile nothing has read. */
  declared: ReportSource;
  /** What supplies it, named: `YouTube Studio`, or `video rows`. */
  from: string;
  /** The key of the measure it reads. */
  measureKey: string;
  countsAllPublished?: boolean;
  verified: boolean;
  /** True when the number is the published count this screen holds, and no reading is behind it. */
  fromPublished: boolean;
}

/**
 * The tiles of one function, from its KPI readings and its measures.
 *
 * Spec section 6.2 rule 3: one tile per KPI row, in the order the server sent. Two functions that both report
 * impressions keep two tiles with two numbers. Nothing here groups tiles by name and adds their values. No
 * platform reported a total across two platforms. The mock puts the two numbers side by side, and each card
 * names the platform that reported its own.
 *
 * A function with measures and no KPI row still names what it reports. The measures answer the name, the unit
 * and the source, and every tile then says it has never been read.
 */
export function buildTiles(readings: readonly KpiReading[], measures: readonly Measure[], published?: number): Tile[] {
  return withPublished(tilesOf(readings, measures), published);
}

/**
 * Task 6.3: a published count with no reading shows the count the screen holds.
 *
 * The card beside the tile says "3 published" from the same tasks. A tile that said "Never counted"
 * next to it contradicted the card. A reading, when there is one, still wins: it carries its own time.
 */
function withPublished(tiles: Tile[], published: number | undefined): Tile[] {
  if (published === undefined) return tiles;
  return tiles.map((tile) => (!tile.metric && tile.value === null && tile.declared === "count" && tile.countsAllPublished ? { ...tile, value: published, verified: true, fromPublished: true } : tile));
}

function countsAllPublished(measure: Measure | undefined) {
  return measure?.sourceBinding?.capability === "publications_confirmed" && !measure.sourceBinding.typeKey;
}

function tilesOf(readings: readonly KpiReading[], measures: readonly Measure[]): Tile[] {
  const byId = new Map(measures.map((measure) => [measure.id, measure]));
  if (readings.length > 0) {
    return readings.map((item) => ({
      key: item.kpi.id,
      label: item.kpi.name,
      metric: item.reading.metric,
      value: item.reading.value,
      unit: item.unit,
      target: item.kpi.target,
      targetBy: item.kpi.targetBy,
      readAt: item.reading.readAt,
      readBy: item.reading.source,
      declared: byId.get(item.kpi.measureId)?.source ?? item.reading.source ?? "agent",
      from: item.from,
      verified: item.reading.verified,
      measureKey: item.measureKey,
      countsAllPublished: countsAllPublished(byId.get(item.kpi.measureId)),
      fromPublished: false,
    }));
  }
  return measures.map((measure) => ({
    key: measure.id,
    label: measure.name,
    value: null,
    unit: measure.unit,
    target: null,
    targetBy: null,
    readAt: null,
    readBy: null,
    declared: measure.source,
    from: measure.from,
    verified: false,
    measureKey: measure.key,
    countsAllPublished: countsAllPublished(measure),
    fromPublished: false,
  }));
}

/**
 * Why the reader may not act on the number yet.
 *
 * `agentInstead` is the state the fact store makes visible: the measure declares a connector, a count or a
 * page, and an agent supplied the number instead, so nothing proved where it came from. `agent` is the same
 * number from a measure that declares an agent reads it. `dependency` is a count whose own facts are fine and
 * one of the measures it rests on is not.
 */
export function unverifiedKey(tile: Tile): string | null {
  if (tile.value === null || tile.verified) return null;
  if (tile.readBy === "agent") return tile.declared === "agent" ? "unverified.agent" : "unverified.agentInstead";
  return "unverified.dependency";
}

/**
 * The numbers a function reports.
 *
 * Spec section 6.2 rule 1: a tile shows a real number with the time it was read. A tile with no number names
 * what would fill it. The time sits on the tile and under no row, so no tile carries a number on its own. No
 * form writes a fact, so no number here is one a person typed. With `onlyRead`, a tile with no number is left out.
 */
export function KpiTiles({ functionId, published, onlyRead = false, className }: { functionId: string; published?: number | undefined; onlyRead?: boolean | undefined; className?: string }) {
  const company = useCompany();
  const t = useTranslations("businessFunction");
  const metricText = useTranslations("progress");
  const readings = useKpiReadings(company.id, functionId);
  const measures = useMeasures(company.id, functionId);
  const built = buildTiles(readings.data?.items ?? [], measures.data?.items ?? [], published);
  // Task 9: the dashboard card shows a number only when it has one. The function page names every number.
  const tiles = onlyRead ? built.filter((tile) => tile.value !== null) : built;
  if (tiles.length === 0) return null;
  return (
    // One column per tile, up to three. A fixed three-column grid left a grey box beside one tile.
    <div className={cn("grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border", COLUMNS[Math.min(tiles.length, 3)], className)} data-testid="kpi-tiles">
      {tiles.map((tile) => {
        const warning = unverifiedKey(tile);
        return (
          <div key={tile.key} className="bg-card p-3" data-testid="kpi-tile">
            <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{tile.label}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              {tile.value === null ? (
                // The dash is the number this tile does not have. The line under it names what would fill it.
                <span className="text-[22px] font-semibold leading-[22px] text-muted-foreground">
                  &mdash;<span className="sr-only">{t("neverRead.value")}</span>
                </span>
              ) : (
                <span className="text-[22px] font-semibold leading-[22px] tabular-nums text-foreground">{formatMeasureValue(tile.value, tile.unit, tile.metric?.currency)}</span>
              )}
              {tile.target === null ? null : <span className="text-[11px] tabular-nums text-muted-foreground">{tile.targetBy === null ? t("target", { target: formatMeasureValue(tile.target, tile.unit, tile.metric?.currency) }) : t("targetByShort", { target: formatMeasureValue(tile.target, tile.unit, tile.metric?.currency), date: formatCalendarDay(tile.targetBy) })}</span>}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {/* Four sources, four sentences. Each one names the act that supplied the number. */}
              {tile.metric && tile.value === null ? tile.metric.reason ?? metricText(`metricState.${tile.metric.status}`) : tile.fromPublished
                ? t("countedFromPublished")
                : tile.readAt === null || tile.readBy === null
                  ? t(`neverRead.${tile.declared}`, { from: tile.from })
                  : // An agent's word says only who reported it and when. The warning under it says what nothing proved.
                    tile.readBy === "agent"
                    ? t("readBy.agentOwn", { at: formatDateTime(tile.readAt) })
                    : t(`readBy.${tile.readBy}`, { from: tile.from, at: formatDateTime(tile.readAt) })}
            </div>
            {warning === null ? null : (
              <p className="mt-1 flex items-start gap-1 text-[11px] text-warning-text" data-testid="kpi-unverified">
                <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                {t(warning, { from: tile.from })}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
