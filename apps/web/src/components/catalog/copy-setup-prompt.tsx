"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hindsight-os/ui";
import { useSetupPrompt } from "@/lib/api/setup-prompt";

/**
 * "Copy setup prompt": one sentence a person pastes into an assistant, such as Claude Code.
 *
 * The sentence points at the setup page, `/setup.md`, which gives the assistant the steps. The dialog shows the
 * sentence before it is copied, as text the person can select, so a browser that refuses the clipboard still works.
 * Spec: `docs/superpowers/specs/2026-11-04-setup-from-an-assistant.md`, section 4.
 */
export function CopySetupPrompt({ quiet = false }: { quiet?: boolean }) {
  const t = useTranslations("catalog.setupPrompt");
  const prompt = useSetupPrompt();
  const [open, setOpen] = useState(false);
  const sentence = prompt.data ? t("sentence", { url: prompt.data.setupUrl }) : null;
  return (
    <>
      <Button variant={quiet ? "ghost" : "outline"} className={quiet ? "h-11 px-2 text-sm text-muted-foreground" : "h-11 sm:h-9"} disabled={sentence === null} onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("detail")}</DialogDescription>
          </DialogHeader>
          <pre className="select-all whitespace-pre-wrap rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs leading-normal text-foreground">{sentence}</pre>
          <DialogFooter>
            <Button
              onClick={() => {
                if (sentence === null) return;
                navigator.clipboard.writeText(sentence).then(
                  () => toast.success(t("copied")),
                  () => toast.error(t("copyFailed")),
                );
              }}
            >
              {t("copy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
