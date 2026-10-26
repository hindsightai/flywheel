"use client";

import { useMemo, useState } from "react";
import type { Approval, ApprovalDetail, OrgProposalHire } from "@hindsight-os/shared";

/** What a renderer needs to draw a tick box beside each hire and to say what is still on the board. */
export interface HireSelection {
  hires: readonly OrgProposalHire[];
  chosen: ReadonlySet<string>;
  toggle: (name: string) => void;
}

/**
 * Which hires of a team proposal the operator still wants, by name.
 *
 * Paperclip approves a scope line by line and its button reads "start on the checked scope". This product showed the
 * whole team and one Approve, so a Boss who wanted three of four had to decline and wait for another proposal. The
 * names are the key because the names are what he read; the request carries the same names back.
 *
 * `approvedHires` is `undefined` while everybody is ticked, so an untouched proposal posts exactly the body it posted
 * before and nothing downstream has to know about this.
 */
export function useHireSelection(approval: Approval | ApprovalDetail | null): {
  selection: HireSelection | null;
  approvedHires: readonly string[] | undefined;
  chosenCount: number;
  dropped: readonly OrgProposalHire[];
} {
  const hires = approval?.subject.kind === "org_proposal" ? approval.subject.hires : null;
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());

  const chosen = useMemo(() => new Set((hires ?? []).map((hire) => hire.name).filter((name) => !off.has(name))), [hires, off]);
  const toggle = (name: string) =>
    setOff((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  if (!hires) return { selection: null, approvedHires: undefined, chosenCount: 0, dropped: [] };
  const dropped = hires.filter((hire) => !chosen.has(hire.name));
  return {
    selection: { hires, chosen, toggle },
    // Everybody ticked means no selection at all: the request stays the one the server has always taken.
    approvedHires: dropped.length === 0 ? undefined : [...chosen],
    chosenCount: chosen.size,
    dropped,
  };
}
