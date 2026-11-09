"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AnnouncementBanner, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hindsight-os/ui";
import { useAcknowledgeVersion, useInstanceInfo } from "@/lib/api/instance";

/**
 * After an upgrade, one banner says the new version, with its notes behind "What changed". Closing it acknowledges
 * the version on the server, so it does not show again, on this browser or any other.
 */
export function UpdatedBanner() {
  const t = useTranslations("updatedBanner");
  const updated = useInstanceInfo().data?.updated;
  const acknowledge = useAcknowledgeVersion();
  const [open, setOpen] = useState(false);
  if (!updated) return null;
  return (
    <>
      <AnnouncementBanner
        title={t("title", { version: updated.version })}
        cta={{ label: t("whatChanged"), onClick: () => setOpen(true) }}
        onDismiss={() => acknowledge.mutate()}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("dialogTitle", { version: updated.version })}</DialogTitle>
            <DialogDescription>{t("dialogDescription", { version: updated.version })}</DialogDescription>
          </DialogHeader>
          {updated.notes.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] text-foreground">
              {updated.notes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t("noNotes")}</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
