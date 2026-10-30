"use client";

import { Check, Circle, CircleDot } from "lucide-react";
import type { WaitingApprovalStep } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";

/**
 * Which approval step a work item is at.
 *
 * The chain is what tells a person whether they are the only step or the last of three, and the mock draws it
 * as one line. A settled step is a tick, the step the work is at is a filled dot, and a step nobody has
 * reached is an empty one. An empty chain draws nothing: a line saying so gave the person nothing to act on.
 */
export function ApprovalChain({ chain, className }: { chain: readonly WaitingApprovalStep[]; className?: string }) {
  if (chain.length === 0) return null;
  const current = chain.findIndex((step) => step.status === "pending" || step.status === "revision_requested");
  return (
    <ol data-testid="approval-chain" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]", className)}>
      {chain.map((step, index) => {
        const settled = step.status === "approved" || step.status === "rejected" || step.status === "cancelled";
        const here = index === current;
        return (
          <li key={step.approvalId} className="flex items-center gap-2">
            {index > 0 ? <span className="text-muted-foreground">&rarr;</span> : null}
            {settled ? <Check className="size-3.5 text-success" aria-hidden /> : here ? <CircleDot className="size-3.5 text-warning" aria-hidden /> : <Circle className="size-3.5 text-muted-foreground" aria-hidden />}
            <span className={cn(here ? "font-medium text-foreground" : "text-muted-foreground")}>{step.title}</span>
          </li>
        );
      })}
    </ol>
  );
}
