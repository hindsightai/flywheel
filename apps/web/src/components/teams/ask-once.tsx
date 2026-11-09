"use client";

import { useEffect, useRef } from "react";
import { Button, cn } from "@hindsight-os/ui";

/**
 * One question on the row before an act that changes work: the question, the act, and a button that keeps things
 * as they are. Focus goes to the safe button, so Enter on a stray key press changes nothing. The caller puts focus
 * back on the control that opened it.
 */
export function AskOnce({ question, act, keep, onAct, onKeep, pending = false, danger = false, className }: { question: string; act: string; keep: string; onAct: () => void; onKeep: () => void; pending?: boolean; danger?: boolean; className?: string }) {
  const safe = useRef<HTMLButtonElement>(null);
  useEffect(() => safe.current?.focus(), []);
  return (
    <div role="group" aria-label={question} className={cn("flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2", className)}>
      <span className="min-w-0 flex-1 basis-[220px] text-[12.5px] text-foreground">{question}</span>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" variant={danger ? "destructive" : "default"} onClick={onAct} disabled={pending}>
          {act}
        </Button>
        <Button ref={safe} size="sm" variant="outline" onClick={onKeep}>
          {keep}
        </Button>
      </div>
    </div>
  );
}
