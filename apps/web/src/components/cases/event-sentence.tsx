"use client";

import { useTranslations } from "next-intl";
import type { CaseEvent } from "@hindsight-os/shared";

/**
 * One case event as one sentence.
 *
 * Each kind renders from its own data, which is why the data is on the row. The case page's timeline and the
 * work item's trail both read it, so a new kind gets its sentence in one place.
 */
export function EventSentence({ event }: { event: Pick<CaseEvent, "kind" | "data"> }) {
  const t = useTranslations("cases");
  if (event.kind === "transitioned") return <>{t("event.transitioned", { fromStage: String(event.data.fromStage ?? ""), toStage: String(event.data.toStage ?? "") })}</>;
  if (event.kind === "blocked" || event.kind === "unblocked") return <>{t(`event.${event.kind}`, { cause: String(event.data.cause ?? "") })}</>;
  return <>{t(`event.${event.kind}`)}</>;
}
