"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { asksOfGoal, defaultOfAsk, fillVariables, goalOf, measureKeyOf, type Solution, type SolutionAsk, type SolutionGoal, type SolutionInstantiate } from "@hindsight-os/shared";
import { cn, Input, Label, RadioGroup, RadioGroupItem, Textarea } from "@hindsight-os/ui";

/** What the person set on the Start form. Null and empty mean the entry's defaults. */
export interface StartChoice {
  /** The goal by key. Null is the entry's first goal. */
  goal: string | null;
  /** The fields the person filled, by ask key. */
  answers: Record<string, string>;
  /** The north star the person changed. Null keeps the goal's. */
  northStar: SolutionInstantiate["northStar"];
}

export const NO_CHOICE: StartChoice = { goal: null, answers: {}, northStar: null };

/** The browser's timezone, such as Europe/London. Null when the browser does not say. */
export function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** What the pick sends from the form: only the fields of the chosen goal that hold words. */
export function startInputOf(entry: Solution, choice: StartChoice): Pick<SolutionInstantiate, "goal" | "answers" | "northStar" | "timezone"> {
  const goal = goalOf(entry, choice.goal);
  const keys = new Set(asksOfGoal(entry, goal).map((ask) => ask.key));
  const answers = Object.fromEntries(Object.entries(choice.answers).filter(([key, value]) => keys.has(key) && value.trim() !== "").map(([key, value]) => [key, value.trim()]));
  return { goal: goal?.key ?? null, answers, northStar: choice.northStar, timezone: browserTimezone() };
}

/** True when every required field of the chosen goal holds words. */
export function requiredFilled(entry: Solution, choice: StartChoice): boolean {
  const goal = goalOf(entry, choice.goal);
  return asksOfGoal(entry, goal).every((ask) => !ask.required || (choice.answers[ask.key] ?? "").trim() !== "");
}

/**
 * The Start form: what the person is trying to do, then only the fields that goal needs.
 *
 * The first goal is chosen, and every field is optional unless the work cannot start without it. So Start with
 * nothing filled in is one click. The north star and the other fields wait behind "Change the defaults". Each
 * field says what the team does when it is empty.
 */
export function StartForm({ entry, value, onChange }: { entry: Solution; value: StartChoice; onChange: (next: StartChoice) => void }) {
  const t = useTranslations("catalog.start");
  const id = useId();
  const goal = goalOf(entry, value.goal);
  const asks = asksOfGoal(entry, goal);
  // Up front: the fields the goal names, and every field the work cannot start without.
  const upFront = asks.filter((ask) => ask.required || goal?.shows.includes(ask.key));
  const behind = asks.filter((ask) => !upFront.includes(ask));
  const values = { timezone: browserTimezone() ?? "UTC" };
  const setAnswer = (key: string, answer: string) => onChange({ ...value, answers: { ...value.answers, [key]: answer } });
  if (!goal && asks.length === 0) return null;

  return (
    <div className="flex flex-col gap-6 border-b border-border pb-6" data-testid="start-form">
      {entry.goals.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h2 id={`${id}-goal`} className="text-base font-semibold text-foreground">
            {t("goalHeading")}
          </h2>
          {/* A new goal brings its own north star and defaults, so a change of the north star starts again. */}
          <RadioGroup aria-labelledby={`${id}-goal`} value={goal?.key ?? ""} onValueChange={(next) => onChange({ ...value, goal: next, northStar: null })} className="flex flex-col gap-2">
            {entry.goals.map((option) => (
              <label key={option.key} htmlFor={`${id}-goal-${option.key}`} className={cn("flex cursor-pointer items-start gap-3 rounded-md border p-3", option.key === goal?.key ? "border-foreground" : "border-border")}>
                <RadioGroupItem id={`${id}-goal-${option.key}`} value={option.key} className="mt-0.5" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{option.label}</span>
                  {option.detail ? <span className="mt-0.5 block text-sm text-muted-foreground">{option.detail}</span> : null}
                </span>
              </label>
            ))}
          </RadioGroup>
        </div>
      ) : null}
      {upFront.map((ask) => (
        <AskField key={ask.key} ask={ask} goal={goal} values={values} answer={value.answers[ask.key] ?? ""} onAnswer={(answer) => setAnswer(ask.key, answer)} />
      ))}
      {behind.length > 0 || goal?.northStar ? (
        <details className="group">
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm text-info-text underline-offset-4 hover:underline sm:min-h-0">{t("changeDefaults")}</summary>
          <div className="mt-4 flex flex-col gap-6">
            {goal?.northStar ? <NorthStarFields entry={entry} goal={goal} value={value.northStar} onChange={(northStar) => onChange({ ...value, northStar })} /> : null}
            {behind.map((ask) => (
              <AskField key={ask.key} ask={ask} goal={goal} values={values} answer={value.answers[ask.key] ?? ""} onAnswer={(answer) => setAnswer(ask.key, answer)} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** One setup question. Empty, the team uses the default, and the line under the field says what that is. */
function AskField({ ask, goal, values, answer, onAnswer }: { ask: SolutionAsk; goal: SolutionGoal | null; values: Record<string, string>; answer: string; onAnswer: (answer: string) => void }) {
  const t = useTranslations("catalog.start");
  const id = useId();
  const fallback = defaultOfAsk(ask, goal);
  const fallbackWords = ask.field.kind === "choice" ? (ask.field.options.find((option) => option.key === fallback)?.label ?? fallback) : fillVariables(fallback, values);
  return (
    <div className="flex flex-col gap-1.5" data-testid={`ask-${ask.key}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Label htmlFor={id} className="text-sm font-medium text-foreground">
          {ask.title}
        </Label>
        <span className="text-xs text-muted-foreground">{ask.required ? t("required") : t("optional")}</span>
      </div>
      {ask.detail ? <p className="max-w-[65ch] text-sm text-muted-foreground">{ask.detail}</p> : null}
      {ask.field.kind === "choice" ? (
        <select id={id} value={answer} onChange={(event) => onAnswer(event.target.value)} className="h-11 max-w-[320px] rounded-md border border-border bg-background px-3 text-sm text-foreground sm:h-9">
          <option value="">{t("defaultOption", { label: fallbackWords })}</option>
          {ask.field.options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <Input id={id} value={answer} onChange={(event) => onAnswer(event.target.value)} className="h-11 max-w-[560px] text-sm sm:h-9" />
      )}
      {!ask.required && ask.field.kind === "text" ? <p className="max-w-[65ch] text-sm text-muted-foreground">{t("whenEmpty", { words: fallbackWords })}</p> : null}
    </div>
  );
}

/** The north star the goal sets, prefilled. The person may change the outcome, the measure or the done value. */
function NorthStarFields({ entry, goal, value, onChange }: { entry: Solution; goal: SolutionGoal; value: SolutionInstantiate["northStar"]; onChange: (next: SolutionInstantiate["northStar"]) => void }) {
  const t = useTranslations("catalog.start");
  const id = useId();
  const base = goal.northStar!;
  const current = value ?? { statement: base.statement, measureKey: base.measureKey, doneValue: base.doneValue };
  const nameOf = (key: string) => entry.reports.find((report, index) => measureKeyOf(report, index) === key)?.name ?? key;
  const change = (next: Partial<NonNullable<SolutionInstantiate["northStar"]>>) => onChange({ ...current, ...next });
  return (
    <fieldset className="flex flex-col gap-3" data-testid="north-star-fields">
      <legend className="text-sm font-medium text-foreground">{t("northStarHeading")}</legend>
      <p className="max-w-[65ch] text-sm text-muted-foreground">{t("northStarDetail")}</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-statement`} className="text-sm">
          {t("northStarStatement")}
        </Label>
        <Textarea id={`${id}-statement`} value={current.statement} rows={2} onChange={(event) => change({ statement: event.target.value })} className="max-w-[560px] text-sm" />
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-measure`} className="text-sm">
            {t("northStarMeasure")}
          </Label>
          <select id={`${id}-measure`} value={current.measureKey} onChange={(event) => change({ measureKey: event.target.value })} className="h-11 rounded-md border border-border bg-background px-3 text-sm text-foreground sm:h-9">
            {entry.northStar!.measures.map((measure) => (
              <option key={measure.key} value={measure.key}>
                {nameOf(measure.key)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-done`} className="text-sm">
            {t("northStarDone")}
          </Label>
          <Input
            id={`${id}-done`}
            type="number"
            inputMode="decimal"
            value={current.doneValue ?? ""}
            placeholder={t("northStarNoDone")}
            onChange={(event) => {
              const text = event.target.value.trim();
              const number = Number(text);
              change({ doneValue: text === "" || !Number.isFinite(number) ? null : number });
            }}
            className="h-11 w-40 text-sm sm:h-9"
          />
        </div>
      </div>
    </fieldset>
  );
}
