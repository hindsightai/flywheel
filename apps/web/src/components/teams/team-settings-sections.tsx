"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PACING_DEFAULTS, PACING_LABELS, PacingSettings, type Agent, type BusinessFunction, type BusinessFunctionPatch, type PacingChange, type Routine, type Team } from "@hindsight-os/shared";
import { Badge, Button, Input, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCostBreakdown } from "@/lib/api/costs";
import { useTeamSkills } from "@/lib/api/skills";
import { useChangeFunctionPacing, usePatchTeam, useSetFunctionStatus, useSetFunctionTraits } from "@/lib/api/teams";
import { formatCount, formatMoney } from "@/lib/format";
import { useActorLabel, useAgentLabel } from "@/components/actor-chip";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { Field, fieldControlProps } from "@/components/field";
import { useCompany } from "@/components/company-context";
import { agentsHref, functionHref } from "@/components/nav-items";
import { AskOnce } from "@/components/teams/ask-once";

const CARD = "divide-y divide-border rounded-lg border border-border bg-card";
const ROW = "flex flex-wrap items-center justify-between gap-3 px-4 py-2.5";

/**
 * The lead: the one agent a person asks about the whole team. Only an agent of the team can lead it.
 *
 * Picking an agent does not change the lead. It asks once, because the arrow keys in the list picked a new lead at
 * each press, and the lead writes the plan.
 */
export function TeamLead({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const patch = usePatchTeam(company.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const nameOf = (id: string | null) => members.find((agent) => agent.id === id)?.name ?? "";
  const asking = chosen !== null && chosen !== team.leadAgentId;
  const close = () => {
    setChosen(null);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <div className="flex max-w-[480px] flex-col gap-1.5">
      <span className="text-[13px] font-medium text-foreground">{t("leadLabel")}</span>
      <Select value={chosen ?? team.leadAgentId ?? ""} disabled={members.length === 0 || patch.isPending} onValueChange={setChosen}>
        <SelectTrigger ref={trigger} aria-label={t("leadLabel")} className="w-full">
          <SelectValue placeholder={t("noLead")} />
        </SelectTrigger>
        <SelectContent>
          {members.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {agent.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {asking ? (
        <AskOnce
          question={t("leadAsk", { name: nameOf(chosen) })}
          act={t("leadAct")}
          keep={team.leadAgentId ? t("leadKeep", { name: nameOf(team.leadAgentId) }) : t("cancel")}
          pending={patch.isPending}
          onAct={() => {
            const name = nameOf(chosen);
            patch.mutate({ teamId: team.id, patch: { leadAgentId: chosen } }, { onSuccess: () => { toast.success(t("leadSet", { name })); close(); } });
          }}
          onKeep={close}
        />
      ) : null}
      <p className="text-[12px] text-muted-foreground">{t("leadHint")}</p>
    </div>
  );
}

/** Who is on the team, at a glance, and the way to the page where they are hired, led and taken out. */
export function TeamMembers({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  return (
    <section id="members" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={members.length} action={<Link href={agentsHref(company.slug, team.slug)} className="text-primary hover:underline">{t("manageAgents")}</Link>}>
        {t("members")}
      </SectionLabel>
      <ul className={CARD}>
        {members.map((agent) => (
          <li key={agent.id} className={ROW}>
            <Link href={`${agentsHref(company.slug, team.slug)}/${agent.id}`} className="flex min-w-0 items-center gap-2.5 hover:underline">
              <AgentAvatar id={agent.id} name={agent.name} size="sm" />
              <span className="truncate text-[13px] text-foreground">{agent.name}</span>
              {team.leadAgentId === agent.id ? <Badge variant="neutral" className="px-1.5">{t("lead")}</Badge> : null}
            </Link>
            <span className="truncate text-[12px] text-muted-foreground">{agent.title}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The team's business functions, each with its status, the one switch that stops or starts its work, and its pacing. */
export function TeamFunctions({ functions, members, leadAgentId }: { functions: readonly BusinessFunction[]; members: readonly Agent[]; leadAgentId: string | null }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const setStatus = useSetFunctionStatus(company.id);
  const setTraits = useSetFunctionTraits(company.id);
  // Pause stops work in progress, so it asks once, on the row. Start again needs no question.
  const [pausing, setPausing] = useState<string | null>(null);
  const openers = useRef(new Map<string, HTMLButtonElement>());
  const keep = (id: string) => {
    setPausing(null);
    requestAnimationFrame(() => openers.current.get(id)?.focus());
  };
  return (
    <section id="functions" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={functions.length}>{t("functions")}</SectionLabel>
      <ul className={CARD}>
        {functions.map((fn) => (
          <li key={fn.id} className={ROW}>
            <div className="min-w-0 flex-1">
              <Link href={functionHref(company.slug, fn.slug)} className="truncate text-[13px] font-medium text-foreground hover:underline">
                {fn.name}
              </Link>
              <p className="text-[12px] text-muted-foreground">{t(`status.${fn.status}`)}</p>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              {t("testing")}
              <Switch
                checked={fn.traits.hasArms}
                disabled={setTraits.isPending}
                aria-label={t("testingLabel", { name: fn.name })}
                // The server replaces the whole trait set, so the client sends every trait.
                onCheckedChange={(on) =>
                  setTraits.mutate({ functionId: fn.id, traits: { ...fn.traits, hasArms: on } }, { onSuccess: () => toast.success(t(on ? "testingOn" : "testingOff", { name: fn.name })) })
                }
              />
            </label>
            {fn.status === "setting_up" || pausing === fn.id ? null : (
              <Button
                ref={(node) => {
                  if (node) openers.current.set(fn.id, node);
                }}
                size="sm"
                variant="outline"
                disabled={setStatus.isPending}
                aria-label={t(fn.status === "running" ? "pauseLabel" : "resumeLabel", { name: fn.name })}
                onClick={() => {
                  if (fn.status === "running") {
                    setPausing(fn.id);
                    return;
                  }
                  setStatus.mutate({ functionId: fn.id, status: "running" }, { onSuccess: () => toast.success(t("resumed", { name: fn.name })) });
                }}
              >
                {t(fn.status === "running" ? "pause" : "resume")}
              </Button>
            )}
            {pausing === fn.id ? (
              <AskOnce
                className="basis-full"
                question={t("pauseAsk", { name: fn.name })}
                act={t("pause")}
                keep={t("keepRunning")}
                danger
                pending={setStatus.isPending}
                onAct={() => setStatus.mutate({ functionId: fn.id, status: "paused" }, { onSuccess: () => { toast.success(t("paused", { name: fn.name })); setPausing(null); } })}
                onKeep={() => keep(fn.id)}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-muted-foreground">{t("pauseHint")}</p>
      <p className="text-[12px] text-muted-foreground">{t("testingHint")}</p>
      {/* A save brings back new settings. The key then starts the drafts again from them. */}
      {functions.map((fn) => (
        <FunctionPacing key={`${fn.id}-${JSON.stringify(fn.pacing)}-${fn.resultReaderAgentId ?? ""}`} fn={fn} members={members} leadAgentId={leadAgentId} />
      ))}
    </section>
  );
}

type PacingKey = keyof typeof PACING_LABELS;
const PACING_KEYS = Object.keys(PACING_LABELS) as PacingKey[];
/** The settings that are a share. The screen shows them as a percent. */
const PERCENT_KEYS: ReadonlySet<PacingKey> = new Set(["farBehindShare"]);
/** The value of "Who reads results" that means the lead. An agent id is a UUID, so it never matches. */
const THE_LEAD = "lead";

const toPercent = (share: number) => Math.round(share * 10_000) / 100;
const shown = (key: PacingKey, value: number) => (PERCENT_KEYS.has(key) ? toPercent(value) : value);

/**
 * The value a draft stands for, in the unit of the setting. Null when the draft is not a number. A percent goes back
 * to a share at the precision `toPercent` shows, so 33.3 is 0.333 and not 0.33299999999999996.
 */
function valueOf(key: PacingKey, draft: string): number | null {
  if (draft.trim() === "") return null;
  const value = Number(draft);
  if (!Number.isFinite(value)) return null;
  return PERCENT_KEYS.has(key) ? Math.round(value * 100) / 10_000 : value;
}

/** Whether a draft differs from the stored value, compared in the unit the screen shows. */
function changed(key: PacingKey, draft: string, stored: number): boolean {
  return Number(draft) !== shown(key, stored);
}

/** The range of one setting, read from its schema, in the unit the screen shows. */
function rangeOf(key: PacingKey) {
  const schema = PacingSettings.shape[key];
  const min = schema.minValue ?? 0;
  const max = schema.maxValue ?? 0;
  return { min: shown(key, min), max: shown(key, max), whole: schema.isInt };
}

/**
 * The pacing of one function: each setting with its value and its default, and who reads results. The settings in
 * effect come from the server. Save sends only the keys the person changed. A key set back to its default sends the
 * default, so the function keeps it when the organization's value changes.
 */
function FunctionPacing({ fn, members, leadAgentId }: { fn: BusinessFunction; members: readonly Agent[]; leadAgentId: string | null }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const change = useChangeFunctionPacing(company.id);
  const [drafts, setDrafts] = useState<Record<PacingKey, string>>(() => Object.fromEntries(PACING_KEYS.map((key) => [key, String(shown(key, fn.pacing[key]))])) as Record<PacingKey, string>);
  // The lead is chosen only as "The lead". A reader stored as the lead's own id reads as "The lead" too.
  const storedReader = fn.resultReaderAgentId === leadAgentId ? null : fn.resultReaderAgentId;
  // A stored reader can leave the team. The choice still names it, with a note, until the person picks another.
  const agentLabel = useAgentLabel(company.id);
  const goneReader = storedReader !== null && !members.some((agent) => agent.id === storedReader) ? storedReader : null;
  const [reader, setReader] = useState(storedReader ?? THE_LEAD);
  const headingId = `pacing-${fn.id}`;

  const pacing: PacingChange = {};
  const errors: Partial<Record<PacingKey, string>> = {};
  for (const key of PACING_KEYS) {
    const value = valueOf(key, drafts[key]);
    const range = rangeOf(key);
    if (value === null || !PacingSettings.shape[key].safeParse(value).success) {
      const words = { min: formatCount(range.min), max: formatCount(range.max) };
      errors[key] = PERCENT_KEYS.has(key) ? t("pacingPercentRange", words) : t("pacingRange", words);
    } else if (changed(key, drafts[key], fn.pacing[key])) {
      pacing[key] = value;
    }
  }
  const readerId = reader === THE_LEAD ? null : reader;
  const body: Pick<BusinessFunctionPatch, "pacing" | "resultReaderAgentId"> = {};
  if (Object.keys(pacing).length > 0) body.pacing = pacing;
  if (readerId !== storedReader) body.resultReaderAgentId = readerId;
  const invalid = Object.keys(errors).length > 0;
  const dirty = invalid || Object.keys(body).length > 0;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SectionLabel id={headingId}>{t("pacingOf", { name: fn.name })}</SectionLabel>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex max-w-[480px] flex-col gap-1.5">
          <Label htmlFor={`${headingId}-reader`} className="text-[13px]">
            {t("resultReader")}
          </Label>
          <Select value={reader} onValueChange={setReader}>
            <SelectTrigger id={`${headingId}-reader`} aria-label={t("resultReader")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={THE_LEAD}>{t("resultReaderLead")}</SelectItem>
              {members
                .filter((agent) => agent.id !== leadAgentId)
                .map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              {goneReader ? <SelectItem value={goneReader}>{agentLabel({ id: goneReader }) ?? t("resultReaderGoneName")}</SelectItem> : null}
            </SelectContent>
          </Select>
          {goneReader && reader === goneReader ? <p className="text-[12px] text-warning-text">{t("resultReaderGone")}</p> : null}
          <p className="text-[12px] text-muted-foreground">{t("resultReaderHint")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {PACING_KEYS.map((key) => {
            const id = `${headingId}-${key}`;
            const range = rangeOf(key);
            const value = formatCount(shown(key, PACING_DEFAULTS[key]));
            const hint = t(PERCENT_KEYS.has(key) ? "pacingDefaultPercent" : "pacingDefault", { value });
            return (
              <Field key={key} id={id} label={t(`pacing.${key}`)} hint={hint} error={errors[key]}>
                <Input
                  id={id}
                  type="number"
                  inputMode={range.whole ? "numeric" : "decimal"}
                  min={range.min}
                  max={range.max}
                  step={PERCENT_KEYS.has(key) ? "any" : 1}
                  value={drafts[key]}
                  onChange={(e) => setDrafts((current) => ({ ...current, [key]: e.target.value }))}
                  {...fieldControlProps(id, { error: errors[key], hint })}
                />
              </Field>
            );
          })}
        </div>
        {dirty ? (
          <div className="flex justify-end">
            <Button
              disabled={invalid || change.isPending}
              onClick={() => change.mutate({ functionId: fn.id, change: body }, { onSuccess: () => toast.success(t("pacingSaved", { name: fn.name })) })}
            >
              {t("pacingSave")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** The routines of this team's functions. Each row opens the routine, where its schedule and words change. */
export function TeamRoutines({ routines, late }: { routines: readonly Routine[]; late: number }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const agentLabel = useAgentLabel(company.id);
  return (
    <section id="routines" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={routines.length}>{t("routines")}</SectionLabel>
      {late > 0 ? <p className="text-[13px] text-warning-text">{t("routinesMissed", { count: late })}</p> : null}
      {routines.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noRoutines")}</p>
      ) : (
        <ul className={CARD}>
          {routines.map((routine) => (
            <li key={routine.id}>
              <Link href={`/c/${company.slug}/routines/${routine.id}`} className={`${ROW} transition-colors hover:bg-accent/60`}>
                <div className="min-w-0">
                  <div className="truncate text-[13px] text-foreground">{routine.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{(routine.agentId ? agentLabel({ id: routine.agentId, name: routine.agentName }) : null) ?? t("nobodyOwns")}</div>
                </div>
                <span className="shrink-0 text-[12px] text-muted-foreground">{routine.enabled ? t("routineActive") : t("routinePaused")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The skills the team owns. Each row names the agents that have the skill, its version, and the last change: who
 * made it and the reason. An agent of the team can change a skill, so the reason is what the person reads.
 */
export function TeamSkills({ team }: { team: Team }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const skills = useTeamSkills(company.id, team.id);
  const agentLabel = useAgentLabel(company.id);
  const actorLabel = useActorLabel(company.id);
  const items = skills.data?.items ?? [];
  return (
    <section id="skills" data-testid="team-skills" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel count={items.length}>{t("skills")}</SectionLabel>
      {skills.isPending ? null : items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noSkills")}</p>
      ) : (
        <ul className={CARD}>
          {items.map((skill) => {
            const holders = skill.agentIds.map((id) => agentLabel({ id })).filter((name): name is string => name !== null);
            // An install with no person behind it has no author. The row then shows the reason alone.
            const author = skill.lastChange ? actorLabel(skill.lastChange.author) : null;
            const reason = skill.lastChange?.summary ?? null;
            return (
              <li key={skill.id} data-testid={`team-skill-${skill.id}`} className="flex flex-col gap-1 px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Link href={`/c/${company.slug}/skills/studio/${skill.id}`} className="truncate font-mono text-[13px] font-medium text-foreground hover:underline">
                    {skill.slug}
                  </Link>
                  <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{t("skillVersion", { n: skill.currentVersion })}</span>
                </div>
                <div data-testid="team-skill-agents" className="text-[12px] text-muted-foreground">
                  {holders.length > 0 ? holders.join(", ") : t("skillNoAgents")}
                </div>
                {author || reason ? (
                  <div data-testid="team-skill-change" className="text-[12px] text-muted-foreground">
                    {author && reason ? t("skillChange", { who: author, reason }) : (author ?? reason)}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * What the team's agents cost this month, together and one by one. A limit is set per agent, on the agent's Budget
 * page; the organization's limit covers every team. There is no limit for a team as a whole.
 */
export function TeamSpend({ team, members }: { team: Team; members: readonly Agent[] }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const breakdown = useCostBreakdown(company.id, "agent");
  const rowOf = new Map((breakdown.data?.rows ?? []).map((row) => [row.key, row]));
  const total = members.reduce((sum, agent) => sum + (rowOf.get(agent.id)?.costCents ?? 0), 0);
  // Work on a subscription costs nothing extra. "$0.00" read as no work at all, so it says the plan covered it.
  const included = members.some((agent) => (rowOf.get(agent.id)?.includedEventCount ?? 0) > 0);
  const amount = (cents: number, inPlan: boolean) => (cents === 0 && inPlan ? t("includedInPlan") : formatMoney(cents));
  return (
    <section id="spend" className="flex scroll-mt-4 flex-col gap-3">
      <SectionLabel>{t("spend")}</SectionLabel>
      <div className={CARD}>
        <div className={ROW}>
          <span className="text-[13px] text-foreground">{t("spentThisMonth")}</span>
          <span className="text-[15px] font-semibold tabular-nums text-foreground">{breakdown.data ? amount(total, included) : "—"}</span>
        </div>
        {members.map((agent) => (
          <div key={agent.id} className={ROW}>
            <Link href={`${agentsHref(company.slug, team.slug)}/${agent.id}/budget`} className="flex min-w-0 items-center gap-2.5 hover:underline">
              <AgentAvatar id={agent.id} name={agent.name} size="xs" />
              <span className="truncate text-[13px] text-foreground">{agent.name}</span>
            </Link>
            <span className="text-[13px] tabular-nums text-muted-foreground">{breakdown.data ? amount(rowOf.get(agent.id)?.costCents ?? 0, (rowOf.get(agent.id)?.includedEventCount ?? 0) > 0) : "—"}</span>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-muted-foreground">
        {t("spendHint")}{" "}
        <Link href={`/c/${company.slug}/settings`} className="text-primary hover:underline">
          {t("organizationLimit")}
        </Link>
      </p>
    </section>
  );
}

/** Tools are connected once, for the organization. This says so, and where to choose which teams use each one. */
export function TeamTools() {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  return (
    <p className="text-[13px] text-muted-foreground">
      {t("toolsHint")}{" "}
      <Link href={`/c/${company.slug}/connectors`} className="text-primary hover:underline">
        {t("openConnectors")}
      </Link>
    </p>
  );
}
