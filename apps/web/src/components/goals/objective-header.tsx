"use client";

import { Ban, CircleCheck, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ProjectStatus, type GoalStatus } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { usePatchGoal } from "@/lib/api/goals";
import type { ObjectiveStructure } from "@/lib/api/structure";
import { formatDate } from "@/lib/format";
import { GoalStatusBadge } from "@/components/goal-status-badge";

/** One figure in the header's row: a small-caps label, the number, and the line that says what the number is made of. */
function Count({ id, label, value, sub }: { id: string; label: string; value: number; sub?: string | undefined }) {
  return (
    <div data-testid={`count-${id}`} className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-[17px] font-semibold leading-[22px] tabular-nums text-foreground">{value}</div>
      {sub ? <div className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

/**
 * P10c §8.1 part 1. The short answer to the question the page exists for: the Boss's objective in his own words,
 * what the Chief did with those words and the note she owes him for it, the date it is for, and the size of the
 * plan underneath.
 *
 * Nothing here is drawn from a value that is not set. A goal with no target date shows no horizon rather than a
 * dash, and a goal the Chief never decided on shows no decision badge — the badge is her claim, and a default
 * would be putting words in her mouth.
 */
export function ObjectiveHeader({ companyId, structure }: { companyId: string; structure: ObjectiveStructure }) {
  const t = useTranslations("goals.objective");
  const tp = useTranslations("goals.page");
  const tg = useTranslations("goals.status");
  const { objective, decision, counts } = structure;
  const patch = usePatchGoal(companyId, objective.id);
  const setStatus = (status: GoalStatus) => patch.mutate({ status }, { onSuccess: () => toast.success(tp("statusChanged", { status: tg(status) })) });
  const busy = patch.isPending;
  const guesses = counts.keyResults - counts.keyResultsOnFindings;
  const projects = ProjectStatus.options.reduce((sum, status) => sum + counts.projectsByStatus[status], 0);
  const projectSplit = ProjectStatus.options.filter((status) => counts.projectsByStatus[status] > 0).map((status) => t(`projectStatus.${status}`, { count: counts.projectsByStatus[status] }));

  return (
    <section data-testid="objective-header" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t("eyebrow")}</span>
        <GoalStatusBadge status={objective.status} />
        {decision ? (
          <Badge variant="outline" data-testid="objective-decision" data-decision={decision.decision} title={t(`decisionMeans.${decision.decision}`)}>
            {t(`decision.${decision.decision}`)}
          </Badge>
        ) : null}
        {objective.targetDate ? (
          <Badge variant="neutral" data-testid="objective-horizon">
            {t("horizon", { date: formatDate(objective.targetDate) })}
          </Badge>
        ) : null}
        <div className="flex-1" />
        {/*
          The objective's own state is the Boss's to set, so the controls live with it. The page that this one
          replaced carried them; rebuilding the page without them left him able to read an objective and unable
          to say it was finished.
        */}
        {objective.status === "active" ? (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("achieved")}>
              <CircleCheck />
              {tp("achieve")}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  <Ban />
                  {tp("abandon")}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{tp("abandonHeading", { title: objective.title })}</AlertDialogTitle>
                  <AlertDialogDescription>{tp("abandonDescription")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{tp("cancel")}</AlertDialogCancel>
                  <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => setStatus("abandoned")}>
                    {tp("confirmAbandon")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("active")}>
            <RotateCcw />
            {tp("reactivate")}
          </Button>
        )}
      </div>
      <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{objective.title}</h1>
      {decision?.note ? (
        <p data-testid="objective-decision-note" className="max-w-[72ch] border-l-2 border-border pl-3 text-[13px] leading-[19px] text-muted-foreground">
          {decision.note}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-x-8 gap-y-4 border-t border-border/60 pt-3">
        <Count id="subObjectives" label={t("stat.subObjectives")} value={counts.subObjectives} />
        <Count id="keyResults" label={t("stat.keyResults")} value={counts.keyResults} sub={t("basisSplit", { facts: counts.keyResultsOnFindings, guesses })} />
        <Count id="projects" label={t("stat.projects")} value={projects} {...(projectSplit.length > 0 ? { sub: projectSplit.join(" · ") } : {})} />
        <Count id="openWithBoss" label={t("stat.openWithBoss")} value={counts.openWithBoss} />
      </div>
    </section>
  );
}
