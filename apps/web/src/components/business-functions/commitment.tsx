"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction } from "@hindsight-os/shared";
import { rateLine } from "@/components/catalog/solution-lines";

/**
 * What a function promises, in one line: four slots a day, ten a week, or an answer within an hour.
 *
 * One shape with a kind, so one component reads all three. The fields a kind does not use are null, and a
 * function that promises nothing renders the fallback rather than an empty line.
 */
export function CommitmentLine({ fn }: { fn: BusinessFunction }) {
  const t = useTranslations("businessFunction");
  const promise = fn.commitment;
  if (!promises(fn) || !promise) return null;
  if (promise.kind === "clock_slot") return <>{t("slotsADay", { count: promise.times.length, times: promise.times.join(", ") })}</>;
  if (promise.kind === "rate") return <>{rateLine(t, promise.count!, promise.periodMinutes!)}</>;
  return <>{t("windowPromise", { minutes: promise.withinMinutes! })}</>;
}

/** True when the function makes a promise a sentence can name. A screen shows no promise block without one. */
export function promises(fn: BusinessFunction): boolean {
  const promise = fn.commitment;
  if (!promise) return false;
  if (promise.kind === "clock_slot") return true;
  if (promise.kind === "rate") return promise.count !== null && promise.periodMinutes !== null;
  if (promise.kind === "response_window") return promise.withinMinutes !== null;
  return false;
}

/** The deliverable types a function produces, named. Empty for a function that produces nothing. */
export const deliverableLabels = (fn: BusinessFunction): string[] => fn.deliverableTypes.filter((type) => type.isDeliverable).map((type) => type.label);
