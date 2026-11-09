"use client";

import { CircleArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useInstanceInfo } from "@/lib/api/instance";
import { wideOnly, type RailLayout } from "@/components/shell/nav-row";

/** One quiet line in the sidebar footer when a new version exists. It opens the Updates page. */
export function UpdateNotice({ slug, layout }: { slug: string; layout: RailLayout }) {
  const t = useTranslations("updateNotice");
  const update = useInstanceInfo().data?.update;
  if (!update) return null;
  const label = t("label", { version: update.available });
  return (
    <Link
      href={`/c/${slug}/settings/updates`}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-7 items-center gap-2 rounded-md text-[12px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
        layout === "icon" ? "justify-center px-0" : layout === "full" ? "justify-start px-2" : "justify-center px-0 md:justify-start md:px-2",
      )}
    >
      <CircleArrowUp className="size-3.5 shrink-0 text-primary" aria-hidden />
      {layout === "icon" ? null : <span className={cn("min-w-0 truncate", wideOnly(layout))}>{label}</span>}
    </Link>
  );
}
