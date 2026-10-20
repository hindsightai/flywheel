"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Run } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { TAIL_BYTES, useRunLog } from "@/lib/api/runs";

/** A native <details> over the byte-ranged log: opens on the last 64 KiB, refetches every 3 s while live, loads earlier output on demand. */
export function RunOutput({ run, companyId, live, defaultOpen = false }: { run: Run; companyId: string; live: boolean; defaultOpen?: boolean | undefined }) {
  const t = useTranslations("runs");
  const [open, setOpen] = useState(defaultOpen);
  const tail = Math.max(0, run.logBytes - TAIL_BYTES);
  const [offset, setOffset] = useState(tail);
  // Once the operator has loaded earlier output the window is theirs; until then the tail follows the run as it writes.
  const [pagedBack, setPagedBack] = useState(false);
  useEffect(() => {
    if (!live || pagedBack) return;
    setOffset(tail);
  }, [live, pagedBack, tail]);
  const log = useRunLog(companyId, run.id, offset, { enabled: open, refetchMs: live ? 3000 : false });
  return (
    <details open={open} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)} className="rounded-[10px] border border-border/60 bg-muted/30">
      {/*
        The summary is the control, and nothing else. The description used to live inside it, which made it part of
        the click target and, because a summary needs `select-none` to stop a drag from toggling the fold, made it
        impossible to select or copy — the one piece of text on this row somebody might want to quote. It now sits
        in the panel, as ordinary prose, where it can be read and copied like any other text.
      */}
      <summary className="cursor-pointer select-none px-3 py-2 text-[12px] font-medium text-muted-foreground">{t("output")}</summary>
      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3">
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("outputHint")}</p>
          {offset > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPagedBack(true);
                setOffset(Math.max(0, offset - TAIL_BYTES));
              }}
            >
              {t("loadMore")}
            </Button>
          ) : null}
          <pre aria-label={t("output")} className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-[17px] text-foreground">
            {log.data?.content ? log.data.content : t("outputEmpty")}
          </pre>
        </div>
      ) : null}
    </details>
  );
}
