"use client";

import { useTranslations } from "next-intl";

/** A person cannot act on a request the page cannot read. An approval with no link and no block would approve the unknown. */
export function BlockedRequest() {
  const t = useTranslations("interactions");
  return (
    <p role="status" className="text-[13px] text-warning-text">
      {t("unreadable")}
    </p>
  );
}
