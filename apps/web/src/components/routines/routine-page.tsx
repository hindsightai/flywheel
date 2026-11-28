"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Routine, RoutineOnMissed, RoutineOnOverlap, RoutineTrigger, Skill } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Input, Label, StatTile, SubNav, Switch, Textarea } from "@hindsight-os/ui";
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
import { useSkills } from "@/lib/api/skills";
import { useBusinessFunctions } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentChoice } from "@/components/documents/document-choice";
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
  // The slugs the person checked. Null until the person changes a box.
  const [skillSlugs, setSkillSlugs] = useState<string[] | null>(null);
  // The ids the person checked. Null until the person changes a box.
  const [documentIds, setDocumentIds] = useState<string[] | null>(null);
  const functions = useBusinessFunctions(company.id);
  if (!current) return null;
  const pipelineId = functions.data?.items.find((fn) => fn.id === current.businessFunctionId)?.pipelineId ?? null;
  const saved = current.skills.map((skill) => skill.slug).sort();
  const chosen = skillSlugs ?? saved;
  const skillsChanged = skillSlugs !== null && skillSlugs.join("\n") !== saved.join("\n");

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
        <RoutineSkills routine={current} chosen={chosen} onChange={setSkillSlugs} />
        {pipelineId ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium leading-none text-foreground">{t("documents.title")}</span>
            <p className="text-[12px] text-muted-foreground">{t("documents.hint")}</p>
            <DocumentChoice companyId={company.id} pipelineId={pipelineId} chosen={documentIds ?? current.documentIds} onChange={setDocumentIds} name="routine" />
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <div className="flex-1" />
          <Button
            variant="default"
            disabled={patch.isPending}
            onClick={() =>
              patch.mutate(
                { routineId, patch: { ...(taskTitle === null ? {} : { taskTitle }), ...(instructions === null ? {} : { instructions }), ...(skillsChanged ? { skills: chosen } : {}), ...(documentIds === null ? {} : { documentIds }) } },
                {
                  onSuccess: () => {
                    setTaskTitle(null);
                    setInstructions(null);
                    setSkillSlugs(null);
                    setDocumentIds(null);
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

/** From this many skills, the list gets a filter box. */
const SKILL_FILTER_FROM = 9;

/**
 * The skills a routine can name, as two groups of checkboxes: the skills of the team of its function, then the
 * organization skills. The server takes a team skill over an organization skill of the same slug, so the list
 * does not show the organization skill that a team skill hides.
 */
function RoutineSkills({ routine, chosen, onChange }: { routine: Routine; chosen: string[]; onChange: (slugs: string[]) => void }) {
  const company = useCompany();
  const t = useTranslations("routines.skills");
  const skills = useSkills(company.id);
  const functions = useBusinessFunctions(company.id);
  const [filter, setFilter] = useState("");
  const teamId = functions.data?.items.find((fn) => fn.id === routine.businessFunctionId)?.teamId ?? null;
  const { team, organization } = useMemo(() => {
    const all = skills.data?.items ?? [];
    const ofTeam = teamId ? all.filter((skill) => skill.teamId === teamId) : [];
    const taken = new Set(ofTeam.map((skill) => skill.slug));
    return { team: ofTeam, organization: all.filter((skill) => skill.teamId === null && !taken.has(skill.slug)) };
  }, [skills.data, teamId]);
  const total = team.length + organization.length;
  const needle = filter.trim().toLowerCase();
  const matches = (skill: Skill) => needle === "" || skill.name.toLowerCase().includes(needle) || skill.slug.includes(needle) || skill.description.toLowerCase().includes(needle);
  const toggle = (slug: string, on: boolean) => onChange([...chosen.filter((other) => other !== slug), ...(on ? [slug] : [])].sort());
  const groups = [
    { key: "team", label: t("team"), items: team.filter(matches) },
    { key: "organization", label: t("organization"), items: organization.filter(matches) },
  ].filter((group) => group.items.length > 0);
  const checked = [...team, ...organization].filter((skill) => chosen.includes(skill.slug)).length;

  return (
    <div className="flex flex-col gap-1.5" data-testid="routine-skills">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium leading-none text-foreground">{t("title")}</span>
        {total > 0 ? <span className="text-[12px] tabular-nums text-muted-foreground">{t("checked", { checked, total })}</span> : null}
      </div>
      <p className="text-[12px] text-muted-foreground">{t("hint")}</p>
      {skills.isError ? <ErrorState error={skills.error} onRetry={() => void skills.refetch()} /> : null}
      {skills.isError || skills.isPending || functions.isPending ? null : total === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("none")}</p>
      ) : (
        <div className="flex flex-col gap-3 pt-1.5">
          {total >= SKILL_FILTER_FROM ? <Input type="search" aria-label={t("filter")} placeholder={t("filter")} value={filter} onChange={(event) => setFilter(event.target.value)} className="sm:max-w-[320px]" /> : null}
          {groups.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noMatch")}</p> : null}
          {/* A long list scrolls inside its own box, so the Save button stays near the instructions. */}
          <div className="flex max-h-[480px] flex-col gap-4 overflow-y-auto overscroll-contain">
            {groups.map((group) => (
              <fieldset key={group.key} className="flex min-w-0 flex-col">
                <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</legend>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {group.items.map((skill) => {
                    const id = `routine-skill-${skill.id}`;
                    return (
                      <li key={skill.id}>
                        <label htmlFor={id} className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/40">
                          <Checkbox
                            id={id}
                            className="mt-px"
                            checked={chosen.includes(skill.slug)}
                            aria-labelledby={`${id}-name`}
                            aria-describedby={skill.description ? `${id}-description` : undefined}
                            onCheckedChange={(next) => toggle(skill.slug, next === true)}
                          />
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span id={`${id}-name`} className="text-[13px] font-medium leading-4 text-foreground">
                              {skill.name}
                            </span>
                            {skill.description ? (
                              <span id={`${id}-description`} className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">
                                {skill.description}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ))}
          </div>
        </div>
      )}
    </div>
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
