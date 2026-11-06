"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Routine, RoutineOnMissed, RoutineOnOverlap, RoutineTrigger } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, StatTile, SubNav, Switch, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import {
  useAddRoutineTrigger,
  useDeleteRoutineTrigger,
  usePatchRoutine,
  usePatchRoutineTrigger,
  useRestoreRoutineRevision,
  useRotateRoutineSecret,
  useRoutine,
  useRoutineNextFires,
  useRoutineRevisions,
  useRoutineRuns,
  useRunRoutineNow,
  useTestRoutineTrigger,
} from "@/lib/api/routines";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

export type RoutineSection = "overview" | "triggers" | "delivery" | "runs" | "history";

/** One routine, in the five sections its URL names. */
export function RoutinePage({ routineId, section }: { routineId: string; section: RoutineSection }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const routine = useRoutine(company.id, routineId);
  const runNow = useRunRoutineNow(company.id);
  const patchHeader = usePatchRoutine(company.id);

  if (routine.isError) return <ErrorState error={routine.error} onRetry={() => void routine.refetch()} />;
  if (routine.isPending || !routine.data) return <CardSkeleton />;
  const current = routine.data;

  const lastRun = current.lastRun;
  const nextTrigger = current.triggers.find((trigger) => trigger.enabled);
  const groups = [
    { key: "routine", label: t("sections.groups.routine"), items: (["overview", "triggers", "delivery"] as const).map((name) => ({ key: name, href: `/c/${company.slug}/routines/${routineId}/${name}`, label: t(`sections.${name}`), active: name === section })) },
    { key: "operate", label: t("sections.groups.operate"), items: (["runs", "history"] as const).map((name) => ({ key: name, href: `/c/${company.slug}/routines/${routineId}/${name}`, label: t(`sections.${name}`), active: name === section })) },
  ];

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        titleHref={`/c/${company.slug}/routines`}
        crumbs={[{ label: current.name }]}
        actions={
          <>
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <Switch checked={current.enabled} aria-label={current.enabled ? t("disabled") : t("enabled")} onCheckedChange={(checked) => patchHeader.mutate({ routineId, patch: { enabled: checked } })} />
              {current.enabled ? t("enabled") : t("disabled")}
            </label>
            <Button
              size="sm"
              disabled={runNow.isPending}
              onClick={() => runNow.mutate(current.id, { onSuccess: (result) => toast.success(result.run.outcome === "materialised" ? t("ran") : result.run.detail) })}
            >
              {t("runNow")}
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-1">
        <h1 className="text-[22px] font-semibold leading-[26px] tracking-[-0.02em]">{current.name}</h1>
        {current.description ? <p className="text-[13px] text-muted-foreground">{current.description}</p> : null}
      </div>
      {current.late && current.lateSince ? (
        <div role="status" data-testid="routine-late" className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-warning-text">
          <span className="flex-1">{t("lateSince", { time: formatDateTime(current.lateSince) })}</span>
          <Button size="sm" variant="outline" disabled={runNow.isPending} onClick={() => runNow.mutate(current.id, { onSuccess: (result) => toast.success(result.run.outcome === "materialised" ? t("ran") : result.run.detail) })}>
            {t("runNow")}
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t("tiles.state")} value={current.enabled ? t("enabled") : t("disabled")} sub={t(`tiles.overlap.${current.onOverlap}`)} />
        <StatTile label={t("tiles.triggers")} value={current.triggers.length} sub={nextTrigger?.describes ?? t("notScheduled")} />
        <StatTile label={t("tiles.nextRun")} value={current.nextDueAt ? formatDateTime(current.nextDueAt) : "—"} sub={current.late ? t("late") : current.nextDueAt ? t("tiles.scheduled") : t("notScheduled")} />
        <StatTile label={t("lastRun")} value={lastRun ? t(`outcome.${lastRun.outcome}`) : t("neverRan")} sub={lastRun ? formatDateTime(lastRun.createdAt) : undefined} />
      </div>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <SubNav linkComponent={Link} groups={groups} className="w-full md:w-[200px]" aria-label={t("title")} />
        <div className="min-w-0 flex-1" data-section={section}>
      {section === "overview" ? <Overview routineId={routineId} /> : null}
      {section === "triggers" ? <Triggers routineId={routineId} triggers={current.triggers} /> : null}
      {section === "delivery" ? <Delivery routine={current} /> : null}
      {section === "runs" ? <Runs routineId={routineId} /> : null}
      {section === "history" ? <History routineId={routineId} /> : null}
        </div>
      </div>
    </PageContainer>
  );
}

function Overview({ routineId }: { routineId: string }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const routine = useRoutine(company.id, routineId);
  const patch = usePatchRoutine(company.id);
  const current = routine.data;
  const [instructions, setInstructions] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState<string | null>(null);
  if (!current) return null;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="routine-task-title">{t("taskTitle")}</Label>
          <Input id="routine-task-title" value={taskTitle ?? current.taskTitle} onChange={(event) => setTaskTitle(event.target.value)} maxLength={200} />
          <p className="text-[12px] text-muted-foreground">{t("taskTitleHint")}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="routine-instructions">{t("instructions")}</Label>
          <Textarea id="routine-instructions" rows={6} value={instructions ?? current.instructions} onChange={(event) => setInstructions(event.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1" />
          <Button
            variant="default"
            disabled={patch.isPending}
            onClick={() =>
              patch.mutate(
                { routineId, patch: { ...(taskTitle === null ? {} : { taskTitle }), ...(instructions === null ? {} : { instructions }) } },
                {
                  onSuccess: () => {
                    setTaskTitle(null);
                    setInstructions(null);
                    toast.success(t("saved"));
                  },
                },
              )
            }
          >
            {t("save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const OVERLAP: readonly RoutineOnOverlap[] = ["skip", "queue_one", "queue_all"];
const MISSED: readonly RoutineOnMissed[] = ["skip", "catch_up"];

/** Task 8.2: the delivery policy, and the next five fires with what the policy does with each. */
function Delivery({ routine }: { routine: Routine }) {
  const company = useCompany();
  const t = useTranslations("routines.delivery");
  const patch = usePatchRoutine(company.id);
  const fires = useRoutineNextFires(company.id, routine.id);
  const save = (change: { onOverlap?: RoutineOnOverlap; onMissed?: RoutineOnMissed; skipWhenQuiet?: boolean }) =>
    patch.mutate({ routineId: routine.id, patch: change }, { onSuccess: () => toast.success(t("saved")) });
  const items = fires.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4 p-[21px]">
          <h2 className="text-[15px] font-medium text-foreground">{t("title")}</h2>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="routine-on-overlap">{t("overlap")}</Label>
            <select
              id="routine-on-overlap"
              value={routine.onOverlap}
              className="w-fit rounded-md border border-border bg-background px-2 py-1 text-[13px]"
              onChange={(event) => save({ onOverlap: event.target.value as RoutineOnOverlap })}
            >
              {OVERLAP.map((value) => (
                <option key={value} value={value}>
                  {t(`overlapOptions.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="routine-on-missed">{t("missed")}</Label>
            <select
              id="routine-on-missed"
              value={routine.onMissed}
              className="w-fit rounded-md border border-border bg-background px-2 py-1 text-[13px]"
              onChange={(event) => save({ onMissed: event.target.value as RoutineOnMissed })}
            >
              {MISSED.map((value) => (
                <option key={value} value={value}>
                  {t(`missedOptions.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-[13px] text-foreground">
            <Switch checked={routine.skipWhenQuiet} disabled={!routine.businessFunctionId} aria-label={t("quiet")} onCheckedChange={(checked) => save({ skipWhenQuiet: checked })} />
            {t("quiet")}
          </label>
          {routine.businessFunctionId ? null : <p className="text-[12px] text-muted-foreground">{t("quietNoFunction")}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-2 p-[21px]">
          <h2 className="text-[15px] font-medium text-foreground">{t("nextFires")}</h2>
          {fires.isSuccess && items.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noFires")}</p> : null}
          <ul className="flex flex-col gap-2" data-testid="next-fires">
            {items.map((fire) => (
              <li key={`${fire.triggerId}-${fire.at}`} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0">
                <span className="text-foreground">{formatDateTime(fire.at)}</span>
                <span className={fire.outcome === "runs" ? "text-muted-foreground" : "text-warning-text"}>{t(`fireOutcome.${fire.outcome}`)}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function Triggers({ routineId, triggers }: { routineId: string; triggers: RoutineTrigger[] }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const add = useAddRoutineTrigger(company.id);
  const patch = usePatchRoutineTrigger(company.id);
  const remove = useDeleteRoutineTrigger(company.id);
  const rotate = useRotateRoutineSecret(company.id);
  const test = useTestRoutineTrigger(company.id);
  const [hours, setHours] = useState("24");
  // The Every box is for a new interval only. Drawn under a daily clock, it read as part of that clock.
  const [addingTime, setAddingTime] = useState(false);
  /**
   * The secret, held in this component and nowhere else.
   *
   * It is in the answer to the request that minted it and is never readable again, so the page keeps it in
   * memory until the reader navigates away. Storing it anywhere — a query cache, local storage — would be
   * keeping a credential somewhere nobody chose to put it.
   */
  const [secret, setSecret] = useState<string | null>(null);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("triggers.title")}</h2>
        {triggers.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("triggers.empty")}</p> : null}
        <ul className="flex flex-col gap-3">
          {triggers.map((trigger) => (
            <li key={trigger.id} className="flex flex-col gap-2 border-b border-border/40 pb-3 last:border-b-0" data-testid={`trigger-${trigger.id}`}>
              <div className="flex flex-wrap items-center gap-3">
                <Switch
                  checked={trigger.enabled}
                  aria-label={trigger.enabled ? t("triggers.turnOff") : t("triggers.turnOn")}
                  onCheckedChange={(checked) => patch.mutate({ routineId, triggerId: trigger.id, patch: { enabled: checked } })}
                />
                <span className="text-[13px] text-foreground">{trigger.describes}</span>
                {trigger.nextDueAt ? <Badge variant="neutral">{`${t("nextDue")} ${formatDateTime(trigger.nextDueAt)}`}</Badge> : null}
                <div className="flex-1" />
                {trigger.kind === "public" ? (
                  <Button variant="outline" size="sm" disabled={rotate.isPending} onClick={() => rotate.mutate({ routineId, triggerId: trigger.id }, { onSuccess: (result) => (setSecret(result.secret), toast.success(t("triggers.rotated"))) })}>
                    {t("triggers.rotate")}
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate({ routineId, triggerId: trigger.id }, { onSuccess: () => toast.success(t("triggers.tested")) })}>
                  {t("triggers.test")}
                </Button>
                <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate({ routineId, triggerId: trigger.id }, { onSuccess: () => toast.success(t("triggers.removed")) })}>
                  {t("triggers.remove")}
                </Button>
              </div>
              {trigger.publicUrl ? (
                <p className="overflow-x-auto font-mono text-[11px] text-muted-foreground" data-testid="trigger-url">
                  {t("triggers.url")}: {trigger.publicUrl}
                </p>
              ) : null}
            </li>
          ))}
        </ul>

        {secret ? (
          <div className="flex flex-col gap-1 rounded-[10px] border border-border bg-muted/40 p-3">
            <p className="text-[12px] text-foreground">{t("triggers.secretOnce")}</p>
            <code className="overflow-x-auto font-mono text-[11px] text-foreground" data-testid="trigger-secret">
              {secret}
            </code>
          </div>
        ) : null}

        <div className="flex flex-wrap items-end gap-3">
          {addingTime ? (
            <>
              <div className="flex w-[120px] flex-col gap-1.5">
                <Label htmlFor="trigger-hours">{t("triggers.every")}</Label>
                <Input id="trigger-hours" type="number" min={1} value={hours} onChange={(event) => setHours(event.target.value)} />
              </div>
              <span className="pb-2 text-[13px] text-muted-foreground">{t("triggers.hours")}</span>
              <Button
                variant="outline"
                disabled={add.isPending}
                onClick={() => {
                  const parsed = Number.parseInt(hours, 10);
                  if (!Number.isFinite(parsed) || parsed < 1) return;
                  add.mutate(
                    { routineId, input: { kind: "schedule", schedule: { kind: "interval", everyMinutes: parsed * 60 }, enabled: true } },
                    { onSuccess: () => (setAddingTime(false), toast.success(t("triggers.added"))) },
                  );
                }}
              >
                {t("triggers.add")}
              </Button>
              <Button variant="ghost" onClick={() => setAddingTime(false)}>
                {t("cancel")}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setAddingTime(true)}>
              {t("triggers.addSchedule")}
            </Button>
          )}
          <div className="flex-1" />
          <Button
            variant="outline"
            disabled={add.isPending}
            onClick={() =>
              add.mutate(
                { routineId, input: { kind: "public", schedule: null, enabled: true } },
                { onSuccess: (result) => (setSecret(result.secret ?? null), toast.success(t("triggers.added"))) },
              )
            }
          >
            {t("triggers.addPublic")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Runs({ routineId }: { routineId: string }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const runs = useRoutineRuns(company.id, routineId);
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        {(runs.data?.items ?? []).length === 0 ? <p className="text-[13px] text-muted-foreground">{t("neverRan")}</p> : null}
        <ul className="flex flex-col gap-2">
          {(runs.data?.items ?? []).map((run) => (
            <li key={run.id} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0">
              <span className="text-foreground">{t(`outcome.${run.outcome}`)}</span>
              <span className="text-muted-foreground">{t(`triggerOf.${run.trigger}`)}</span>
              <span className="text-muted-foreground">{formatDateTime(run.createdAt)}</span>
              {/* Every run is one click from the work it made — the audit line's "View run", the other way round. */}
              {run.taskIdentifier ? (
                <Link href={`/c/${company.slug}/tasks/${run.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                  {run.taskIdentifier}
                </Link>
              ) : null}
              {run.detail ? <span className="text-muted-foreground">{run.detail}</span> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function History({ routineId }: { routineId: string }) {
  const company = useCompany();
  const t = useTranslations("routines");
  const revisions = useRoutineRevisions(company.id, routineId);
  const restore = useRestoreRoutineRevision(company.id);
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("history.title")}</h2>
        <ul className="flex flex-col gap-2">
          {(revisions.data?.items ?? []).map((revision) => (
            <li key={revision.revisionNumber} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0">
              <span className="text-foreground">{t("history.revision", { n: revision.revisionNumber })}</span>
              <span className="text-muted-foreground">{revision.summary ?? t("history.noSummary")}</span>
              <span className="text-muted-foreground">{formatDateTime(revision.createdAt)}</span>
              <div className="flex-1" />
              <Button
                variant="outline"
                size="sm"
                disabled={restore.isPending}
                onClick={() => restore.mutate({ routineId, revisionNumber: revision.revisionNumber }, { onSuccess: () => toast.success(t("history.restored")) })}
              >
                {t("history.restore")}
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
