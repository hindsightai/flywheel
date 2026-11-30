"use client";

import { useTranslations } from "next-intl";
import type { WorkProductFact } from "@hindsight-os/shared";

/** From this many hours on, the mark counts days. */
const DAYS_FROM_HOURS = 48;

/**
 * How long after the work product went out a reading was taken. An early reading says so, because the result of the
 * work is the reading after the wait of its kind of work. Draws nothing for a reading from before the work went out.
 */
export function ReadingMark({ fact }: { fact: Pick<WorkProductFact, "hoursAfterSentOut" | "early"> }) {
  const t = useTranslations("workProduct.reading");
  const hours = fact.hoursAfterSentOut;
  if (hours === null) return fact.early ? <span data-testid="reading-mark">{t("early")}</span> : null;
  const inDays = hours >= DAYS_FROM_HOURS;
  const count = inDays ? Math.floor(hours / 24) : hours;
  return <span data-testid="reading-mark">{t(`${fact.early ? "earlyAfter" : "after"}${inDays ? "Days" : "Hours"}`, { count })}</span>;
}
