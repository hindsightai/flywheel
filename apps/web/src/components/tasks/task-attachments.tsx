"use client";

import { useRef } from "react";
import { Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, IconButton } from "@hindsight-os/ui";
import { useAttachFile, useDetachFile, useTaskAttachments } from "@/lib/api/attachments";

/** Bytes to something a person reads: 2048 → "2 KB", 5_242_880 → "5 MB". */
function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

/**
 * What is attached to a task, and how to add one.
 *
 * Every file is a download — the server sends `Content-Disposition: attachment` and a sandbox policy — so
 * the link here does not try to preview anything. A preview that worked for a PNG and silently rendered an
 * uploaded page would be the hole those headers exist to close.
 */
export function TaskAttachments({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("attachments");
  const attachments = useTaskAttachments(companyId, taskId);
  const attach = useAttachFile(companyId, taskId);
  const detach = useDetachFile(companyId, taskId);
  const input = useRef<HTMLInputElement>(null);

  const items = attachments.data?.items ?? [];

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <Button variant="ghost" size="sm" className="gap-1.5" disabled={attach.isPending} onClick={() => input.current?.click()}>
          <Paperclip className="size-3.5" />
          {attach.isPending ? t("uploading") : t("add")}
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        aria-label={t("add")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) attach.mutate(file, { onSuccess: () => toast.success(t("added", { name: file.name })) });
        }}
      />
      {items.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((attachment) => (
            <li key={attachment.id} className="flex items-center gap-2">
              <a href={attachment.asset.url} download className="min-w-0 flex-1 truncate text-[13px] text-primary underline">
                {attachment.asset.filename ?? t("unnamed")}
              </a>
              <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{size(attachment.asset.byteSize)}</span>
              <IconButton aria-label={t("remove", { name: attachment.asset.filename ?? t("unnamed") })} disabled={detach.isPending} onClick={() => detach.mutate(attachment.id)}>
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
