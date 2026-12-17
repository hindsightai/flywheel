"use client";

import { useTranslations } from "next-intl";

/** The id of the page's main area. The skip link moves keyboard focus there, past the rail. */
export const MAIN_CONTENT_ID = "main-content";

/** The first stop of the keyboard on every organization page. It shows only while it has focus. */
export function SkipLink() {
  const t = useTranslations("nav");
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {t("skipToContent")}
    </a>
  );
}
