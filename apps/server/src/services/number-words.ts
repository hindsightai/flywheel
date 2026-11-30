import type { MeasureUnit } from "@hindsight-os/shared";

/** A number as a person or an agent reads it: at most two decimals. */
export const numberWords = (value: number): string => String(Number(value.toFixed(2)));

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** A value of a measure with its unit, as a person reads it: "50%", "$10.00", "90 seconds", "yes" or "22,140". A count has no unit. */
export const valueWords = (value: number, unit: MeasureUnit): string =>
  unit === "yes_no" && (value === 0 || value === 1) ? (value === 1 ? "yes" : "no") : unit === "percent" ? `${amount.format(value)}%` : unit === "money_cents" ? money.format(value / 100) : unit === "seconds" ? `${amount.format(value)} ${value === 1 ? "second" : "seconds"}` : amount.format(value);
