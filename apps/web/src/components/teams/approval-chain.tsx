"use client";

import { Check, Circle, CircleDot } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskInteraction } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";

type StepState = "done" | "here" | "ahead";

interface Step {
  key: string;
  label: string;
  state: StepState;
}

/** The steps of one `approve` request, read from its status and from how many times the person sent it back. */
function stepsOf(request: Pick<TaskInteraction, "status" | "changesRequested">, t: (key: string, values?: Record<string, number>) => string): Step[] {
  const steps: Step[] = [{ key: "asked", label: t("asked"), state: "done" }];
  const sentBack = request.status === "change_requested";
  // A finished change is a settled step. The change the team works on now is the step the request is at.
  const settledChanges = sentBack ? request.changesRequested - 1 : request.changesRequested;
  if (settledChanges > 0) steps.push({ key: "changed", label: t("changed", { count: settledChanges }), state: "done" });
  if (sentBack) steps.push({ key: "changing", label: t("changing"), state: "here" });
  if (request.status === "pending") steps.push({ key: "you", label: t("youApprove"), state: "here" });
  else if (request.status === "accepted") steps.push({ key: "you", label: t("youApproved"), state: "done" });
  else if (request.status === "rejected") steps.push({ key: "you", label: t("youDeclined"), state: "done" });
  else if (request.status === "withdrawn") steps.push({ key: "you", label: t("withdrawn"), state: "done" });
  else steps.push({ key: "you", label: t("youApprove"), state: "ahead" });
  return steps;
}

/**
 * Which step an `approve` request is at.
 *
 * UX spec section 5.4 draws it as one line: "Sent for approval, then You approve". A settled step is a tick. The step
 * the request is at is a filled dot. A step nobody has reached is an empty dot.
 */
export function ApprovalChain({ request, className }: { request: Pick<TaskInteraction, "status" | "changesRequested">; className?: string }) {
  const t = useTranslations("interactions.chain");
  const steps = stepsOf(request, t);
  return (
    <ol data-testid="approval-chain" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]", className)}>
      {steps.map((step, index) => (
        <li key={step.key} className="flex items-center gap-2">
          {index > 0 ? <span className="text-muted-foreground">&rarr;</span> : null}
          {step.state === "done" ? <Check className="size-3.5 text-success-text" aria-hidden /> : step.state === "here" ? <CircleDot className="size-3.5 text-warning-text" aria-hidden /> : <Circle className="size-3.5 text-muted-foreground" aria-hidden />}
          <span className={cn(step.state === "here" ? "font-medium text-foreground" : "text-muted-foreground")}>{step.label}</span>
        </li>
      ))}
    </ol>
  );
}
