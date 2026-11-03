"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import type { RemovalKind } from "@/lib/api/removal";
import { DeleteDialog } from "@/components/removal/delete-dialog";

/** The foot of a function page or a team's settings: one line and the button that opens the delete dialog. */
export function DeleteSection({ kind, id, name, next }: { kind: RemovalKind; id: string; name: string; next: string }) {
  const t = useTranslations("removal");
  const [open, setOpen] = useState(false);
  return (
    <section data-testid="delete-section" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-danger/20 bg-card p-5">
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold text-foreground">{t(kind === "function" ? "functionSection" : "teamSection")}</h3>
        <p className="mt-1 text-[12.5px] text-muted-foreground">{t(kind === "function" ? "functionSectionLine" : "teamSectionLine", { name })}</p>
      </div>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        <Trash2 />
        {t(kind === "function" ? "functionSection" : "teamSection")}
      </Button>
      {open ? <DeleteDialog kind={kind} id={id} name={name} next={next} open={open} onOpenChange={setOpen} /> : null}
    </section>
  );
}
