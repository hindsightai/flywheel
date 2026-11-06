"use client";

import { useTranslations } from "next-intl";
import type { Commitment, CommitmentSlotView } from "@hindsight-os/shared";
import { cn, SectionLabel } from "@hindsight-os/ui";
import { useSlots } from "@/lib/api/business-functions";
import { formatSlotClock, formatSlotDay, formatSlotSince, formatZone } from "@/lib/format";

/**
 * steady-state.html#bf: today's publish slots, one strip per slot time.
 *
 * The strips are the times the promise names, read in its own timezone. A time whose slot has passed shows
 * what it did, with the title of the task that filled it or the reason it was skipped. A time still to
 * come is open. Under them, the record since the first slot passed, on this day or not.
 */
export function PublishSlots({ companyId, functionId, commitment }: { companyId: string; functionId: string; commitment: Commitment }) {
  const t = useTranslations("businessFunction");
  const slots = useSlots(companyId, functionId);
  if (!slots.data) return null;

  const day = slots.data;
  // The server chose the zone from the same promise, so it is the one the day's slots are read in.
  const passed = new Map(day.slots.map((slot) => [formatSlotClock(day.timezone, slot.slotAt), slot]));
  // A slot recorded at a time the promise no longer names still counts as one of the day's slots.
  const times = [...new Set([...commitment.times, ...passed.keys()])].sort();
  const total = day.totals.skipped + day.totals.filled;

  return (
    <section className="flex flex-col gap-3">
      <SectionLabel>{t("slotsHeading", { day: formatSlotDay(day.day), zone: formatZone(day.timezone) })}</SectionLabel>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {times.map((time) => (
          <SlotStrip key={time} time={time} slot={passed.get(time) ?? null} />
        ))}
      </div>
      {day.since ? <p className="text-[12px] text-muted-foreground">{t("slotsSince", { since: formatSlotSince(day.timezone, day.since), skipped: day.totals.skipped, total })}</p> : null}
    </section>
  );
}

function SlotStrip({ time, slot }: { time: string; slot: CommitmentSlotView | null }) {
  const t = useTranslations("businessFunction");
  const status = slot?.status ?? "open";
  const detail = slot === null ? null : slot.status === "filled" ? slot.taskTitle : slot.reason;
  return (
    <div
      data-testid="publish-slot"
      className={cn(
        "rounded-lg border p-3",
        status === "skipped" && "border-dashed border-border bg-background",
        status === "filled" && "border-success/40 bg-card",
        status === "open" && "border-warning bg-warning/10",
      )}
    >
      <div className="text-[11px] font-semibold tracking-wider tabular-nums text-muted-foreground">{time}</div>
      <div className={cn("mt-1 text-[13px] font-semibold", status === "skipped" && "text-destructive", status === "filled" && "text-success-text", status === "open" && "text-warning-text")}>{t(`slot.${status}`)}</div>
      {detail ? <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{detail}</div> : null}
    </div>
  );
}
