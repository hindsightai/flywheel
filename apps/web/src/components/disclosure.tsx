"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@hindsight-os/ui";

/**
 * The "More" / "Advanced" fold for the fields a form does not need on its first screen (roadmap P0). The content is
 * not in the DOM while closed, so folded controls never count as fields; `forceOpen` lets a form open the fold when a
 * server error names one of them. Field state lives in the parent, so folding loses nothing.
 */
export function Disclosure({ label, forceOpen = false, className, children }: { label: string; forceOpen?: boolean | undefined; className?: string | undefined; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const expanded = open || forceOpen;
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        className="inline-flex w-fit items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon className="size-4" aria-hidden />
        {label}
      </button>
      {expanded ? (
        <div id={panelId} className="flex flex-col gap-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}
