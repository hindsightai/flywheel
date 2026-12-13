import { useTranslations } from "next-intl";
import type { WorkProductListItem } from "@hindsight-os/shared";

/** The configured last stage can itself be named Published. Its name alone cannot describe a piece's outcome. */
export function DeliveryStatus({ item, fallback }: { item: WorkProductListItem; fallback: React.ReactNode }) {
  const t = useTranslations("deliveryStatus");
  const outcome = item.outcome;
  if (!outcome || item.stopReason) return fallback;
  if (outcome.status === "authorized" && outcome.delivery) {
    return t(outcome.delivery.operation);
  }
  if (outcome.status === "unverified") {
    return outcome.publicationExpected && (item.stage?.isTerminal || item.sentOutAt) ? t("unverified") : fallback;
  }
  return t(outcome.publicationExpected && outcome.status === "handed_over" ? "toPublish" : outcome.status);
}
