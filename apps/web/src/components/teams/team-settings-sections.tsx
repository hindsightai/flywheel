"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { NORTH_STAR_BODY_MAX, NORTH_STAR_MEASURES_MAX, type Agent, type BusinessFunction, type Routine, type Team } from "@hindsight-os/shared";
import { Button, Checkbox, Input, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCostBreakdown } from "@/lib/api/costs";
import { useTeamSkills } from "@/lib/api/skills";
import { useProgress } from "@/lib/api/business-functions";
import { useMeasures } from "@/lib/api/kpis";
import { usePatchTeam, useSetFunctionStatus, useSetFunctionTraits, useSetNorthStar } from "@/lib/api/teams";
import { formatMeasureValue, formatMoney } from "@/lib/format";
import { useActorLabel, useAgentLabel } from "@/components/actor-chip";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { useCompany } from "@/components/company-context";
import { agentsHref, functionHref, teamHref } from "@/components/nav-items";
import { AskOnce } from "@/components/teams/ask-once";
import { FunctionPacing } from "@/components/teams/function-pacing";
import { Field, fieldControlProps } from "@/components/field";
import { Markdown } from "@/components/markdown";
import { PermissionTable } from "@/components/tools/permission-table";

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

/**
 * PRD 5.1: the north star of one function. "Change" opens a form with the statement, the fuller text, the main measure,
 * up to 4 other measures of the function, and an optional done value of the main measure. Save replaces the north star.
 */
export function FunctionNorthStar({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("teamSettings.northStar");
  const progress = useProgress(company.id, fn.id);
  const measures = useMeasures(company.id, fn.id).data?.items ?? [];
  const save = useSetNorthStar(company.id);
  const current = progress.data?.northStar ?? null;
  const [editing, setEditing] = useState(false);
  const [statement, setStatement] = useState("");
  const [body, setBody] = useState("");
  const [measureKey, setMeasureKey] = useState("");
  const [others, setOthers] = useState<string[]>([]);
  const [doneValue, setDoneValue] = useState("");
  const headingId = `north-star-${fn.id}`;
  const nameOf = (key: string) => measures.find((item) => item.key === key)?.name ?? key;
  const open = () => {
    setStatement(current?.statement ?? "");
    setBody(current?.body ?? "");
    setMeasureKey(current?.measureKeys[0] ?? "");
    setOthers(current?.measureKeys.slice(1) ?? []);
    setDoneValue(current?.doneValue === null || current?.doneValue === undefined ? "" : String(current.doneValue));
    setEditing(true);
  };
  const done = doneValue.trim() === "" ? null : Number(doneValue);
  const measureKeys = [measureKey, ...others.filter((key) => key !== measureKey)];
  const ready = statement.trim() !== "" && measureKey !== "" && (done === null || Number.isFinite(done));
  if (!progress.data) return null;
  return (
    <section aria-labelledby={headingId} data-testid={`north-star-settings-${fn.id}`} className="flex flex-col gap-3">
      <SectionLabel id={headingId}>{t("title", { name: fn.name })}</SectionLabel>
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        {editing ? (
          <>
            <Field id={`${headingId}-statement`} label={t("statement")} hint={t("statementHint")}>
              <Input id={`${headingId}-statement`} value={statement} maxLength={500} onChange={(e) => setStatement(e.target.value)} {...fieldControlProps(`${headingId}-statement`, { hint: t("statementHint") })} />
            </Field>
            <Field id={`${headingId}-body`} label={t("body")} hint={t("bodyHint")}>
              <Textarea id={`${headingId}-body`} value={body} rows={8} maxLength={NORTH_STAR_BODY_MAX} onChange={(e) => setBody(e.target.value)} {...fieldControlProps(`${headingId}-body`, { hint: t("bodyHint") })} />
            </Field>
            <div className="flex max-w-[480px] flex-col gap-1.5">
              <span className="text-[13px] font-medium text-foreground">{t("measure")}</span>
              <Select value={measureKey} onValueChange={setMeasureKey}>
                <SelectTrigger aria-label={t("measure")} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {measures.map((item) => (
                    <SelectItem key={item.key} value={item.key}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[12px] leading-[17px] text-muted-foreground">{t("measureHint")}</p>
            </div>
            {measures.length > 1 ? (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-[13px] font-medium text-foreground">{t("otherMeasures")}</legend>
                <p className="text-[12px] leading-[17px] text-muted-foreground">{t("otherMeasuresHint", { count: NORTH_STAR_MEASURES_MAX - 1 })}</p>
                {measures
                  .filter((item) => item.key !== measureKey)
                  .map((item) => {
                    const id = `${headingId}-other-${item.key}`;
                    const checked = others.includes(item.key);
                    return (
                      <div key={item.key} className="flex items-center gap-2 text-[13px]">
                        <Checkbox
                          id={id}
                          checked={checked}
                          disabled={!checked && measureKeys.length >= NORTH_STAR_MEASURES_MAX}
                          onCheckedChange={(next) => setOthers((prev) => (next === true ? [...prev, item.key] : prev.filter((key) => key !== item.key)))}
                        />
                        <Label htmlFor={id}>{item.name}</Label>
                      </div>
                    );
                  })}
              </fieldset>
            ) : null}
            <Field id={`${headingId}-done`} label={t("doneValue")} hint={t("doneValueHint")}>
              <Input id={`${headingId}-done`} type="number" inputMode="decimal" step="any" value={doneValue} onChange={(e) => setDoneValue(e.target.value)} {...fieldControlProps(`${headingId}-done`, { hint: t("doneValueHint") })} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditing(false)}>
                {t("cancel")}
              </Button>
              <Button
                disabled={!ready || save.isPending}
                onClick={() =>
                  save.mutate(
                    { functionId: fn.id, northStar: { statement: statement.trim(), body: body.trim() || null, measureKeys, doneValue: done } },
                    { onSuccess: () => { toast.success(t("saved", { name: fn.name })); setEditing(false); } },
                  )
                }
              >
                {t("save")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-3">
            {current ? (
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <p className="text-[13px] font-medium text-foreground">{current.statement}</p>
                {current.body ? <Markdown className="text-[13px] leading-[19px]">{current.body}</Markdown> : null}
                <p className="text-[12px] text-muted-foreground">
                  {current.measureKeys.map(nameOf).join(" · ")}
                  {" · "}
                  {current.doneValue === null ? t("noDoneValue") : t("doneIs", { value: formatMeasureValue(current.doneValue, measures.find((item) => item.key === current.measureKeys[0])?.unit ?? "count") })}
                </p>
              </div>
            ) : (
              <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t("none")}</p>
            )}
            <Button size="sm" variant="outline" onClick={open}>
              {current ? t("change") : t("set")}
            </Button>
          </div>
        )}
      </div>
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
        <FunctionNorthStar key={`north-star-${fn.id}`} fn={fn} />
      ))}
      {functions.map((fn) => (
        <FunctionPacing key={`${fn.id}-${JSON.stringify(fn.pacing)}-${fn.resultReaderAgentId ?? ""}`} fn={fn} members={members} leadAgentId={leadAgentId} />
      ))}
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

/**
 * Task C1: the team's Tools page is one table of each tool's permission. Tools are connected once, for the
 * organization, so the page also says where to choose which teams can use each one. A team with more than one
 * function gets one table per function, under the function's name, because each function has its own permissions.
 */
export function TeamTools({ team, functions }: { team: Pick<Team, "slug">; functions: readonly BusinessFunction[] }) {
  const company = useCompany();
  const t = useTranslations("tools.permissions");
  const rulesHref = teamHref(company.slug, team.slug, "settings/rules");
  return (
    <section id="tools" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-tools">
      <SectionLabel>{t("title")}</SectionLabel>
      <div className="-mt-1 flex max-w-[72ch] flex-col gap-1 text-[12.5px] leading-[18px] text-muted-foreground">
        <p>{t("lead")}</p>
        <p>
          {t("reach")}{" "}
          <Link href={`/c/${company.slug}/connectors`} className="text-primary hover:underline">
            {t("openConnectors")}
          </Link>
        </p>
      </div>
      {functions.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noneForTeam")}</p> : null}
      {functions.map((fn) => (
        <div key={fn.id} className="flex flex-col gap-2">
          {functions.length > 1 ? <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3> : null}
          <PermissionTable businessFunctionId={fn.id} rulesHref={rulesHref} />
        </div>
      ))}
    </section>
  );
}
