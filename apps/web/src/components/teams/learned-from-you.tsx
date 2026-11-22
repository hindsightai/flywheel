"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { LearnedRule, LearnedRuleList, RuleChange } from "@hindsight-os/shared";
import { Badge, Button, Input, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useChangeRule, useLearnedRules, useRemoveRule, useRepeatRate, useRestoreRule } from "@/lib/api/rules";
import { useCompany } from "@/components/company-context";
import { companyHref } from "@/components/nav-items";

/** A rule shows the New mark for this long after the first row of its chain. */
const NEW_FOR_MS = 7 * 86_400_000;
/** Plan Part K, Task K1: the repeat rate covers this many days, and shows only from this many notes. */
const RATE_DAYS = 30;
const RATE_MIN_NOTES = 5;

const SELECT = "h-9 w-full rounded-[10px] border border-border bg-card px-3 text-[13px] text-foreground";

/**
 * Plan Part C, Task C4: the rules the team learned from the person's notes, on the Instructions page of Team settings.
 *
 * Each row shows the rule, how many notes said it, the newest note as a link to its task, and the New mark for 7
 * days. The person edits or removes a rule here. Removed lists the rules the person removed in the last 30 days,
 * and Restore brings one back. The panel shows nothing when the team learned no rule from the person.
 *
 * Plan Part K, Task K1: under the title, one line says how many of the person's notes in the last 30 days repeated
 * a rule the team already had. The line shows from 5 notes.
 */
export function LearnedFromYou({ teamId, functions = [] }: { teamId: string; functions?: readonly FunctionName[] }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const errorMessage = useApiErrorMessage();
  const learned = useLearnedRules(company.id, teamId);
  const rate = useRepeatRate(company.id, teamId, RATE_DAYS).data;
  const data = learned.data;
  if (learned.error) {
    return (
      <section data-testid="learned-from-you" aria-labelledby="learned-from-you-title" className="flex min-w-0 flex-col gap-3">
        <SectionLabel id="learned-from-you-title">{t("title")}</SectionLabel>
        <p role="alert" className="text-[13px] text-danger-text">
          {t("loadFailed", { reason: errorMessage(learned.error) })}
        </p>
      </section>
    );
  }
  // While the list loads, the panel shows nothing. A team with no rule from the person shows nothing too.
  if (!data || (data.items.length === 0 && data.removed.length === 0)) return null;
  const now = Date.now();

  return (
    <section data-testid="learned-from-you" aria-labelledby="learned-from-you-title" className="flex min-w-0 flex-col gap-3">
      <SectionLabel id="learned-from-you-title" count={data.items.length}>
        {t("title")}
      </SectionLabel>
      <p className="max-w-[65ch] text-[13px] text-muted-foreground">{t("note")}</p>
      {rate && rate.notes >= RATE_MIN_NOTES ? (
        <p data-testid="repeat-rate" className="text-[13px] text-muted-foreground">
          {t("repeatRate", { repeated: rate.repeated, notes: rate.notes, days: rate.days })}
        </p>
      ) : null}
      {data.items.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
          {data.items.map((entry) => (
            <LearnedRow key={entry.key} entry={entry} choices={data} functions={functions} isNew={now - Date.parse(entry.createdAt) < NEW_FOR_MS} />
          ))}
        </ul>
      ) : null}
      {data.removed.length > 0 ? (
        <div data-testid="learned-removed" className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">{t("removedTitle")}</h3>
          <p className="text-[12px] text-muted-foreground">{t("removedNote")}</p>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
            {data.removed.map((entry) => (
              <RemovedRow key={entry.key} entry={entry} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** A function of the team: the rule of a function reaches the runs of that function's agents. */
type FunctionName = { id: string; name: string };

/** One active rule: the sentence, the count, the newest quote, the New mark, and Edit and Remove. */
function LearnedRow({ entry, choices, functions, isNew }: { entry: LearnedRule; choices: Pick<LearnedRuleList, "stages" | "roles">; functions: readonly FunctionName[]; isNew: boolean }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const remove = useRemoveRule(company.id);
  const [editing, setEditing] = useState(false);
  const { rule, newestQuote } = entry;

  return (
    <li className="flex flex-col gap-2 px-4 py-4 sm:px-5">
      {/* At a narrow width the buttons go under the rule, so the rule keeps the width of the row. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <p className="min-w-0 flex-1 text-[15px] font-medium text-foreground break-words">
          {rule.text}
          {isNew ? (
            <Badge variant="info" className="ml-2 align-middle">
              {t("new")}
            </Badge>
          ) : null}
        </p>
        {editing ? null : (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)} aria-label={t("editLabel", { rule: rule.text })}>
              {t("edit")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => remove.mutate(rule.id)} disabled={remove.isPending} aria-label={t("removeLabel", { rule: rule.text })}>
              {t("remove")}
            </Button>
          </div>
        )}
      </div>
      <p className="text-[12px] text-muted-foreground">
        {t("readBy", {
          fn: rule.businessFunctionId === null ? "none" : "some",
          fnName: functions.find((fn) => fn.id === rule.businessFunctionId)?.name ?? t("itsFunction"),
          role: rule.roleKey ?? "none",
          stage: rule.stageKey ? "some" : "none",
          stageName: choices.stages.find((stage) => stage.key === rule.stageKey)?.name ?? rule.stageKey ?? "",
        })}
      </p>
      {rule.timesSaid > 1 ? <p className="text-[12px] text-muted-foreground">{t("timesSaid", { count: rule.timesSaid })}</p> : null}
      {newestQuote ? (
        newestQuote.taskIdentifier ? (
          <Link href={companyHref(company.slug, `tasks/${newestQuote.taskIdentifier}`)} className="self-start text-[13px] italic text-muted-foreground hover:text-foreground hover:underline">
            {t("quote", { quote: newestQuote.quote })}
          </Link>
        ) : (
          <p className="text-[13px] italic text-muted-foreground">{t("quote", { quote: newestQuote.quote })}</p>
        )
      ) : null}
      {editing ? <EditForm entry={entry} choices={choices} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

/** The edit of one rule: the text, the stage, the role and the check. It sends only what changed. */
function EditForm({ entry, choices, onDone }: { entry: LearnedRule; choices: Pick<LearnedRuleList, "stages" | "roles">; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const errorMessage = useApiErrorMessage();
  const change = useChangeRule(company.id);
  const id = useId();
  const { rule } = entry;
  const [text, setText] = useState(rule.text);
  const [stageKey, setStageKey] = useState(rule.stageKey ?? "");
  const [roleKey, setRoleKey] = useState(rule.roleKey ?? "");
  const [check, setCheck] = useState(rule.checkQuestion ?? "");
  // A stage or a role that the team no longer has stays a choice, so the form does not change it without a word.
  const stages = choices.stages.some((stage) => stage.key === rule.stageKey) || !rule.stageKey ? choices.stages : [...choices.stages, { key: rule.stageKey, name: rule.stageKey }];
  const roles = choices.roles.some((role) => role.key === rule.roleKey) || !rule.roleKey ? choices.roles : [...choices.roles, { key: rule.roleKey }];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body: RuleChange = {};
    if (text.trim() !== rule.text) body.text = text.trim();
    if ((stageKey || null) !== rule.stageKey) body.stageKey = stageKey || null;
    if ((roleKey || null) !== rule.roleKey) body.roleKey = roleKey || null;
    if ((check.trim() || null) !== rule.checkQuestion) body.checkQuestion = check.trim() || null;
    change.mutate({ ruleId: rule.id, change: body }, { onSuccess: onDone });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 pt-1">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-text`}>{t("ruleLabel")}</Label>
        <Textarea id={`${id}-text`} value={text} onChange={(event) => setText(event.target.value)} rows={2} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-stage`}>{t("stageLabel")}</Label>
          <select id={`${id}-stage`} value={stageKey} onChange={(event) => setStageKey(event.target.value)} className={SELECT}>
            <option value="">{t("everyStage")}</option>
            {stages.map((stage) => (
              <option key={stage.key} value={stage.key}>
                {stage.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-role`}>{t("roleLabel")}</Label>
          <select id={`${id}-role`} value={roleKey} onChange={(event) => setRoleKey(event.target.value)} className={SELECT}>
            <option value="">{t("everyRole")}</option>
            {roles.map((role) => (
              <option key={role.key} value={role.key}>
                {role.key}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-check`}>{t("checkLabel")}</Label>
        <Input id={`${id}-check`} value={check} onChange={(event) => setCheck(event.target.value)} aria-describedby={`${id}-check-hint`} />
        <p id={`${id}-check-hint`} className="text-[11px] text-muted-foreground">
          {t("checkHint")}
        </p>
      </div>
      {change.error ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorMessage(change.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={change.isPending || text.trim() === ""}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** One removed rule, with Restore. Restore names the rule by its key. */
function RemovedRow({ entry }: { entry: LearnedRule }) {
  const company = useCompany();
  const t = useTranslations("teams.learnedFromYou");
  const restore = useRestoreRule(company.id);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{entry.rule.text}</p>
      <Button size="sm" variant="outline" onClick={() => restore.mutate(entry.key)} disabled={restore.isPending} aria-label={t("restoreLabel", { rule: entry.rule.text })}>
        {t("restore")}
      </Button>
    </li>
  );
}
