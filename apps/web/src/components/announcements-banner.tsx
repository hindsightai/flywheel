"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn, IconButton } from "@hindsight-os/ui";
import { useAnnouncements, useDismissAnnouncement } from "@/lib/api/inbox";

/**
 * What the instance wants to tell everybody, above everything else.
 *
 * Only what is published, unexpired and not yet dismissed by this person reaches here, so the ordinary case
 * is that it renders nothing. Dismissal is per person and permanent: an announcement somebody has read once
 * and closed should never come back, and one they have not should be hard to miss.
 */
export function AnnouncementsBanner() {
  const t = useTranslations("announcements");
  const announcements = useAnnouncements();
  const dismiss = useDismissAnnouncement();
  if (!announcements.data || announcements.data.items.length === 0) return null;
  return (
    <div className="flex flex-col">
      {announcements.data.items.map((announcement) => (
        <div
          key={announcement.id}
          role="status"
          className={cn(
            "flex items-start gap-3 border-b px-6 py-2.5",
            announcement.tone === "warning" ? "border-warning/40 bg-warning/10" : "border-border bg-muted/40",
          )}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[13px] font-medium text-foreground">{announcement.title}</span>
            {announcement.body ? <span className="text-[12px] leading-[17px] text-muted-foreground">{announcement.body}</span> : null}
            {announcement.linkUrl ? (
              <a href={announcement.linkUrl} className="text-[12px] text-primary underline" rel="noreferrer noopener" target="_blank">
                {t("more")}
              </a>
            ) : null}
          </span>
          <IconButton aria-label={t("dismiss", { title: announcement.title })} onClick={() => dismiss.mutate(announcement.id)}>
            <X />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
