"use client";

import { useTranslations } from "next-intl";
import type { Commitment, CommitmentSlotView } from "@hindsight-os/shared";
import { cn, SectionLabel } from "@hindsight-os/ui";
import { useSlots } from "@/lib/api/business-functions";

/**
 * steady-state.html#bf: today's publish slots, one strip per slot time.
 *
 * The strips are the times the promise names, read in its own timezone. A time whose slot has passed shows
 * what it did, with the title of the work item that filled it or the reason it was skipped. A time still to
 * come is open. Under them, the record since the first slot passed, on this day or not.
 */
export function PublishSlots({ companyId, functionId, commitment }: { companyId: string; functionId: string; commitment: Commitment }) {
  const t = useTranslations("businessFunction");
  const slots = useSlots(companyId, functionId);
  if (!slots.data) return null;

  const day = slots.data;
  const timezone = commitment.timezone ?? day.timezone;
  const passed = new Map(day.slots.map((slot) => [clockIn(timezone, slot.slotAt), slot]));
  // A slot recorded at a time the promise no longer names still counts as one of the day's slots.
  const times = [...new Set([...commitment.times, ...passed.keys()])].sort();
  const total = day.totals.skipped + day.totals.filled;

  return (
    <section className="flex flex-col gap-3">
      <SectionLabel>{t("slotsHeading", { day: formatDay(day.day) })}</SectionLabel>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {times.map((time) => (
          <SlotStrip key={time} time={time} slot={passed.get(time) ?? null} />
        ))}
      </div>
      {day.since ? <p className="text-[12px] text-muted-foreground">{t("slotsSince", { since: formatSince(timezone, day.since), skipped: day.totals.skipped, total })}</p> : null}
    </section>
  );
}

function SlotStrip({ time, slot }: { time: string; slot: CommitmentSlotView | null }) {
  const t = useTranslations("businessFunction");
  const status = slot?.status ?? "open";
  const detail = slot === null ? null : slot.status === "filled" ? slot.caseTitle : slot.reason;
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
      <div className={cn("mt-1 text-[13px] font-semibold", status === "skipped" && "text-destructive", status === "filled" && "text-success", status === "open" && "text-warning")}>{t(`slot.${status}`)}</div>
      {detail ? <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{detail}</div> : null}
    </div>
  );
}

/** The time of day an instant falls on in a timezone, as `18:00`. */
function clockIn(timezone: string, iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** A calendar day as "Wednesday 28 October". It is a day and not an instant, so it is read as UTC. */
function formatDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T00:00:00Z`));
}

/** An instant as the day it fell on in a timezone: "19 October". */
function formatSince(timezone: string, iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "long" }).format(new Date(iso));
}
