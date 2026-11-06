"use client";

import { useTranslations } from "next-intl";
import { useCheckNow } from "@/lib/api/supervision";
import { toast } from "sonner";
import { isRequestWait, type BlockedReason, type Task } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useClearAgentError, useResumeAgent } from "@/lib/api/agents";
import { BlockedReasonLine } from "@/components/blocked-reason";

/**
 * The one place on a task where the operator acts, and it does not scroll.
 *
 * What currently stops this task lives here: a banner for a stop whose remedy is a single call we already
 * have. The request waiting for the person's answer sits at the end of the conversation, in `TaskRequests`. On a task with nothing to act on there is no
 * strip at all, which is the property that makes a pinned element tolerable.
 *
 * Why pinned. Before this, a task's sentence sat in the header and the decision sat above the description, so on
 * any thread longer than a screen both scrolled away and left the operator to go and find the remedy themselves
 * — on the agent's page, in another tab, having first worked out which agent. The flagship promise is "every
 * stall shows one plain sentence; the system resolves it or asks exactly one question", and a sentence with no
 * control attached neither resolves nor asks.
 *
 * What it deliberately does not do is decide *whether* a remedy is safe to apply unasked. That is P7's job. This
 * builds the place a remedy appears and wires the ones whose fix is already one existing call.
 */

/** A stop this strip can offer a button for, and what the button does. Everything else gets the sentence alone. */
type Remedy = "resume_agent" | "clear_error" | "check_now";

const REMEDY_FOR: Partial<Record<BlockedReason["code"], Remedy>> = {
  agent_paused: "resume_agent",
  agent_error: "clear_error",
  // P7: the supervisor wrote its sentence; the one press is to ask it to look again (Check now, bounded per hour).
  supervisor_finding: "check_now",
  // `setup_invalid`, `no_harness` and the budget caps are stops an operator fixes by *changing something*, not by
  // pressing one button, so they keep the sentence and no control. A button that opened a settings page would be
  // a link pretending to be a remedy.
};

export function TaskActionStrip({ task, companyId, taskId, liveRun }: { task: Task; companyId: string; taskId: string; liveRun: boolean }) {
  // A wait on a request on this task repeats the request, which sits right here.
  // "In the middle of a run" is true only while a run is live. A run can end without the runtime clearing the
  // sentence, for example with the runtime off, so the page checks the runs it already reads.
  const stale = task.blockedReason?.code === "deferred" && !liveRun;
  const reason = task.blockedReason && !isRequestWait(task.blockedReason.code) && !stale ? task.blockedReason : null;
  const agentId = task.assignee?.kind === "agent" ? task.assignee.id : null;
  const remedy = reason ? REMEDY_FOR[reason.code] : undefined;

  return (
    <div
      data-testid="task-action-strip"
      /* P9 W4: pinned by the conversation, together with the composer, so the next move and the place to make it sit side by side. */
      className="flex flex-col gap-3 empty:hidden"
    >
      {reason && remedy && (agentId || remedy === "check_now") ? <RemedyBanner reason={reason} remedy={remedy} companyId={companyId} agentId={agentId ?? ""} taskId={taskId} /> : null}
      {/* The sentence on its own, for a stop with no one-press fix. Pinned because reading it is the point. */}
      {reason && !(remedy && (agentId || remedy === "check_now")) ? <BlockedReasonLine reason={reason} /> : null}
    </div>
  );
}

/**
 * Two lines and a button: what is stopped, what that means for the work, and the one thing that unstops it.
 *
 * The second line matters as much as the first. "CMO is paused" tells an operator a fact; "new runs will not
 * start until the agent is resumed" tells them the consequence, which is what makes the button worth pressing.
 */
function RemedyBanner({ reason, remedy, companyId, agentId, taskId }: { reason: BlockedReason; remedy: Remedy; companyId: string; agentId: string; taskId: string }) {
  const t = useTranslations("tasks.strip");
  const resume = useResumeAgent(companyId, agentId);
  const clearError = useClearAgentError(companyId, agentId);
  const checkNow = useCheckNow(companyId, taskId);
  const control = remedy === "resume_agent" ? resume : remedy === "clear_error" ? clearError : checkNow;

  return (
    /*
      Not a live region itself: `BlockedReasonLine` inside it already is one, and a status nested in a status is
      announced twice and queried ambiguously.
    */
    <section data-remedy={remedy} className="flex flex-wrap items-center gap-3 rounded-[10px] border border-warning/40 bg-warning/5 px-3 py-2">
      <div className="min-w-0 flex-1">
        <BlockedReasonLine reason={reason} className="text-[13px] leading-[18px]" />
        {/*
          Whoever actually looked, by name. The copy used to say "the supervisor" on a company that has no
          supervisor: the Chief wrote the finding, the line above said "Chief looked at this", and the line below
          named a stranger. The Boss read "supervisor" as himself.
        */}
        <p className="mt-0.5 pl-5 text-[12px] leading-[17px] text-muted-foreground">{t(`consequence.${remedy}`, { agent: typeof reason.params.agent === "string" ? reason.params.agent : t("whoeverLooked") })}</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={control.isPending}
        onClick={() =>
          control.mutate(undefined, {
            // The agent's own page says this when it does the same thing; the sentence belongs to the act, not
            // to the page it was pressed on.
            onSuccess: () => toast.success(t(`done.${remedy}`)),
          })
        }
      >
        {control.isPending ? t("working") : t(`action.${remedy}`)}
      </Button>
    </section>
  );
}
