"use client";

import { useState } from "react";
import { Play, Plus, Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Routine } from "@hindsight-os/shared";
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, RelativeTime, Switch, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useCreateRoutine, usePatchRoutine, useRoutines, useRunRoutineNow } from "@/lib/api/routines";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { formatWeekdayTime } from "@/lib/format";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

/** The zone of the routine's first enabled cron schedule. An interval schedule has no zone. */
function scheduleTimeZone(routine: Routine): string | undefined {
  for (const trigger of routine.triggers) {
    if (trigger.enabled && trigger.schedule?.kind === "cron") return trigger.schedule.timeZone;
  }
  return undefined;
}

const OUTCOME_TONE = { materialised: "bg-status-done", skipped: "bg-status-backlog", refused: "bg-status-blocked" } as const;

/**
 * P9 W6: the routines list, built to be scanned — the switch, the agent's mark, the name, the last run and how it
 * went, when it next fires, Run now. Creating one is a dialog behind the one primary, not a fold in the page.
 */
export function RoutinesPage() {
  const company = useCompany();
  const t = useTranslations("routines");
  const routines = useRoutines(company.id);
  const agents = useAgents(company.id);
  const runNow = useRunRoutineNow(company.id);
  const [createOpen, setCreateOpen] = useState(false);
  const items = routines.data?.items ?? [];
  const agentNames = new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]));

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/routines/runs`}>{t("viewAllRuns")}</Link>
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus />
              {t("create")}
            </Button>
          </>
        }
      />
      {routines.isError ? <ErrorState error={routines.error} onRetry={() => void routines.refetch()} /> : null}
      {routines.isPending ? <TableSkeleton rows={3} /> : null}
      {routines.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <Button variant="outline" onClick={() => setCreateOpen(true)}>
              {t("create")}
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card" aria-label={t("title")}>
          {items.map((routine) => (
            <RoutineRow
              key={routine.id}
              routine={routine}
              slug={company.slug}
              agentNames={agentNames}
              onRun={() => runNow.mutate(routine.id, { onSuccess: (result) => toast.success(result.run.outcome === "materialised" ? t("ran") : result.run.detail) })}
              running={runNow.isPending}
            />
          ))}
        </ul>
      ) : null}
      <CreateRoutineDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}

function RoutineRow({ routine, slug, agentNames, onRun, running }: { routine: Routine; slug: string; agentNames: Map<string, string>; onRun: () => void; running: boolean }) {
  const t = useTranslations("routines");
  const company = useCompany();
  const patch = usePatchRoutine(company.id);
  const agentName = routine.agentId ? (routine.agentName ?? agentNames.get(routine.agentId) ?? null) : null;
  return (
    <li className="flex h-12 items-center gap-3 px-3" data-testid={`routine-${routine.id}`}>
      <Switch checked={routine.enabled} aria-label={routine.enabled ? t("disabled") : t("enabled")} onCheckedChange={(checked) => patch.mutate({ routineId: routine.id, patch: { enabled: checked } })} />
      {routine.agentId && agentName ? <AgentAvatar id={routine.agentId} name={agentName} size="sm" /> : <span className="size-6 shrink-0 rounded-[6px] border border-dashed border-border" aria-hidden />}
      <div className="flex min-w-0 flex-1 flex-col">
        <Link href={`/c/${slug}/routines/${routine.id}`} className={cn("truncate text-[13px] font-medium text-foreground hover:underline", !routine.enabled && "text-muted-foreground")}>
          {routine.name}
        </Link>
        <span className="truncate text-[11px] text-muted-foreground">
          {agentName ?? t("unassigned")}
          {routine.projectName ? ` · ${routine.projectName}` : ""}
        </span>
      </div>
      {/* Last run and its outcome, because "did it work this morning" is the question the list is opened for. */}
      <span className="hidden w-[180px] shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground md:flex" data-testid="routine-last-run">
        {routine.lastRun ? (
          <>
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", OUTCOME_TONE[routine.lastRun.outcome])} />
            <span className="truncate">{t(`outcome.${routine.lastRun.outcome}`)}</span>
            <RelativeTime at={routine.lastRun.createdAt} />
          </>
        ) : (
          t("neverRan")
        )}
      </span>
      <span className={cn("hidden w-[130px] shrink-0 text-[12px] sm:block", routine.late ? "font-medium text-warning-text" : "text-muted-foreground")} data-testid="routine-next-run">
        {routine.late ? t("late") : routine.nextDueAt ? `${t("nextDue")} · ${formatWeekdayTime(routine.nextDueAt, scheduleTimeZone(routine))}` : t("notScheduled")}
      </span>
      <Button variant="outline" size="sm" disabled={running} onClick={onRun}>
        <Play className="size-4" aria-hidden />
        {t("runNow")}
      </Button>
    </li>
  );
}

/** Name, the task title it will stamp, what the agent is asked, and the first schedule in hours. */
function CreateRoutineDialog({ open, onOpenChange, companyId }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string }) {
  const t = useTranslations("routines");
  const create = useCreateRoutine(companyId);
  const [name, setName] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [everyHours, setEveryHours] = useState("24");
  const reset = () => {
    setName("");
    setTaskTitle("");
    setInstructions("");
    setEveryHours("24");
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("create")}</DialogTitle>
          <DialogDescription>{t("emptyHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || !taskTitle.trim() || create.isPending) return;
            const hours = Number.parseInt(everyHours, 10);
            create.mutate(
              {
                name: name.trim(),
                description: "",
                documentIds: [],
                instructions: instructions.trim(),
                taskTitle: taskTitle.trim(),
                agentId: null,
                projectId: null,
                // Written by hand, so it answers to no function and runs on its own clock.
                businessFunctionId: null,
                priority: 0,
                enabled: true,
                skipWhenOpen: true,
                onMissed: "skip",
                skipWhenQuiet: false,
                skills: [],
                trigger: Number.isFinite(hours) && hours > 0 ? { kind: "schedule", schedule: { kind: "interval", everyMinutes: hours * 60 }, enabled: true } : null,
              },
              {
                onSuccess: () => {
                  reset();
                  toast.success(t("created"));
                  onOpenChange(false);
                },
              },
            );
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="routine-name">{t("name")}</Label>
            <Input id="routine-name" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("namePlaceholder")} maxLength={120} autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="routine-task-title">{t("taskTitle")}</Label>
            <Input id="routine-task-title" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Standup for {date}" maxLength={200} />
            <p className="text-[12px] text-muted-foreground">{t("taskTitleHint")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="routine-instructions">{t("instructions")}</Label>
            <Textarea id="routine-instructions" value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={3} />
            <p className="text-[12px] text-muted-foreground">{t("instructionsHint")}</p>
          </div>
          <div className="flex items-end gap-3">
            <div className="flex w-[140px] flex-col gap-1.5">
              <Label htmlFor="routine-hours">{t("triggers.every")}</Label>
              <Input id="routine-hours" type="number" min={1} value={everyHours} onChange={(event) => setEveryHours(event.target.value)} />
            </div>
            <span className="pb-2 text-[13px] text-muted-foreground">{t("triggers.hours")}</span>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || !taskTitle.trim() || create.isPending}>
              {t("createSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
