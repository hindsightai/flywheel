"use client";

import { useState } from "react";
import { Play, Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Routine } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, Switch, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useCreateRoutine, usePatchRoutine, useRoutines, useRunRoutineNow } from "@/lib/api/routines";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

/**
 * The routines list.
 *
 * Built to be scanned, which is what the live instance's own list is for: each row carries who owns it, when
 * it last ran and how that went, when it next will, an on/off switch and Run now. Everything else is behind
 * the row.
 */
export function RoutinesPage() {
  const company = useCompany();
  const t = useTranslations("routines");
  const routines = useRoutines(company.id);
  const agents = useAgents(company.id);
  const create = useCreateRoutine(company.id);
  const runNow = useRunRoutineNow(company.id);

  const [name, setName] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [everyHours, setEveryHours] = useState("24");

  const items = routines.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/routines/runs`}>{t("viewAllRuns")}</Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="p-[21px]">
          <Disclosure label={t("create")}>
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
                    instructions: instructions.trim(),
                    taskTitle: taskTitle.trim(),
                    agentId: null,
                    projectId: null,
                    goalId: null,
                    priority: 0,
                    enabled: true,
                    skipWhenOpen: true,
                    trigger: Number.isFinite(hours) && hours > 0 ? { kind: "schedule", schedule: { kind: "interval", everyMinutes: hours * 60 }, enabled: true } : null,
                  },
                  {
                    onSuccess: () => {
                      setName("");
                      setTaskTitle("");
                      setInstructions("");
                      toast.success(t("created"));
                    },
                  },
                );
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="routine-name">{t("name")}</Label>
                <Input id="routine-name" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("namePlaceholder")} maxLength={120} />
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
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex w-[140px] flex-col gap-1.5">
                  <Label htmlFor="routine-hours">{t("triggers.every")}</Label>
                  <Input id="routine-hours" type="number" min={1} value={everyHours} onChange={(event) => setEveryHours(event.target.value)} />
                </div>
                <span className="pb-2 text-[13px] text-muted-foreground">{t("triggers.hours")}</span>
                <div className="flex-1" />
                <Button type="submit" variant="default" disabled={!name.trim() || !taskTitle.trim() || create.isPending}>
                  {t("createSubmit")}
                </Button>
              </div>
            </form>
          </Disclosure>
        </CardContent>
      </Card>

      {routines.isError ? <ErrorState error={routines.error} onRetry={() => void routines.refetch()} /> : null}
      {routines.isPending ? <CardSkeleton /> : null}
      {routines.isSuccess && items.length === 0 ? <EmptyState icon={Repeat} title={t("empty")} description={t("emptyHint")} /> : null}

      <ul className="flex flex-col gap-2">
        {items.map((routine) => (
          <RoutineRow
            key={routine.id}
            routine={routine}
            slug={company.slug}
            agentNames={new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]))}
            onRun={() => runNow.mutate(routine.id, { onSuccess: (result) => toast.success(result.run.outcome === "materialised" ? t("ran") : result.run.detail) })}
            running={runNow.isPending}
          />
        ))}
      </ul>
    </PageContainer>
  );
}

function RoutineRow({ routine, slug, agentNames, onRun, running }: { routine: Routine; slug: string; agentNames: Map<string, string>; onRun: () => void; running: boolean }) {
  const t = useTranslations("routines");
  const company = useCompany();
  const patch = usePatchRoutine(company.id);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-[12px] border border-border bg-card px-[17px] py-3" data-testid={`routine-${routine.id}`}>
      <Switch
        checked={routine.enabled}
        aria-label={routine.enabled ? t("disabled") : t("enabled")}
        onCheckedChange={(checked) => patch.mutate({ routineId: routine.id, patch: { enabled: checked } })}
      />
      <div className="flex min-w-0 flex-col">
        <Link href={`/c/${slug}/routines/${routine.id}`} className="text-[13px] font-medium text-foreground hover:underline">
          {routine.name}
        </Link>
        <span className="text-[12px] text-muted-foreground">
          {routine.agentId ? (routine.agentName ?? agentNames.get(routine.agentId) ?? t("unassigned")) : t("unassigned")}
          {routine.projectName ? ` · ${routine.projectName}` : ""}
        </span>
      </div>
      <div className="flex-1" />
      {/* Last run and its outcome, because "did it work this morning" is the question the list is opened for. */}
      <span className="text-[12px] text-muted-foreground" data-testid="routine-last-run">
        {routine.lastRun ? `${t(`outcome.${routine.lastRun.outcome}`)} · ${formatDateTime(routine.lastRun.createdAt)}` : t("neverRan")}
      </span>
      <Badge variant="neutral">{routine.nextDueAt ? `${t("nextDue")} ${formatDateTime(routine.nextDueAt)}` : t("notScheduled")}</Badge>
      <Button variant="outline" size="sm" disabled={running} onClick={onRun}>
        <Play className="size-4" aria-hidden />
        {t("runNow")}
      </Button>
    </li>
  );
}
