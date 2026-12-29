"use client";

import styles from "./solution-detail.module.css";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { askIsShown, type Solution, type SolutionAsk, type SolutionInstantiate } from "@hindsightai/shared";
import { Input, Label, RadioGroup, RadioGroupItem, Textarea } from "@hindsightai/ui";

/** What the boss set on the Start form. */
export interface StartChoice {
  /** What the team should do, as typed. Only an entry that asks for it shows the box. */
  want: string;
  additionalInstructions: string;
  /** The start questions the boss answered, by ask key. */
  answers: Record<string, string>;
}

export const NO_CHOICE: StartChoice = { want: "", additionalInstructions: "", answers: {} };

/** The browser's timezone, such as Europe/London. Null when the browser does not say. */
export function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** What the pick sends from the form: the boss's words, and only the questions the form shows and the boss answered. */
export function startInputOf(entry: Solution, choice: StartChoice): Pick<SolutionInstantiate, "want" | "additionalInstructions" | "answers" | "timezone"> {
  const answers: Record<string, string> = {};
  for (const ask of entry.startingWork.asks) {
    const value = (choice.answers[ask.key] ?? "").trim();
    if (value !== "" && askIsShown(ask, answers)) answers[ask.key] = value;
  }
  const additionalInstructions = choice.additionalInstructions.trim();
  return {
    want: entry.startingWork.asksWhatToDo ? choice.want.trim() : "",
    ...(additionalInstructions ? { additionalInstructions } : {}),
    answers,
    timezone: browserTimezone(),
  };
}

/** True when the form can start: an entry that asks what the team should do has the boss's words. */
export const startReady = (entry: Solution, choice: StartChoice): boolean => !entry.startingWork.asksWhatToDo || choice.want.trim() !== "";

/** Every entry accepts optional instructions. A custom team also needs a goal before it can start. */
export function StartForm({ entry, value, onChange }: { entry: Solution; value: StartChoice; onChange: (next: StartChoice) => void }) {
  const t = useTranslations("catalog.start");
  const catalog = useTranslations("catalog");
  const id = useId();
  const { asks, asksWhatToDo } = entry.startingWork;
  const shown = asks.filter((ask) => askIsShown(ask, value.answers));

  const fields = shown.map((ask) => (
    <AskField key={ask.key} ask={ask} answer={value.answers[ask.key] ?? ""} onAnswer={(answer) => onChange({ ...value, answers: { ...value.answers, [ask.key]: answer } })} optionalLabel={asks.length === 1 ? catalog("levelRecommended") : ""} />
  ));
  return (
    <div className="grid gap-3" data-testid="start-form">
      {asksWhatToDo ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-want`} className="text-base font-semibold text-foreground">
            {t("wantHeading")}
          </Label>
          <p id={`${id}-want-detail`} className="max-w-[65ch] text-sm text-muted-foreground">
            {t("wantDetail")}
          </p>
          <Textarea id={`${id}-want`} aria-describedby={`${id}-want-detail`} required rows={3} maxLength={2000} value={value.want} onChange={(event) => onChange({ ...value, want: event.target.value })} className="max-w-[560px] text-sm" />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-instructions`} className="text-sm font-medium text-foreground">
          {t(asksWhatToDo ? "additionalInstructions" : "outcome")} <span className="font-normal text-muted-foreground">{catalog("levelRecommended")}</span>
        </Label>
        <Textarea id={`${id}-instructions`} rows={3} maxLength={2000} value={value.additionalInstructions}
          placeholder={t(asksWhatToDo ? "instructionsPlaceholder" : "outcomeHint")} onChange={(event) => onChange({ ...value, additionalInstructions: event.target.value })}
          className="max-w-[560px] text-sm" />
      </div>
      {asks.length > 1 ? (
        <details className={styles.disclosure}>
          <summary>{entry.key === "run-a-youtube-channel" ? catalog("channelBrief") : catalog("optionalBrief")} <small className="me-auto text-muted-foreground">{catalog("levelRecommended")}</small></summary>
          <div className="grid gap-4 pb-3">{fields}</div>
        </details>
      ) : fields}


    </div>
  );
}

/** One start question: a link, several links, a pick from options, or one short line. */
function AskField({ ask, answer, onAnswer, optionalLabel }: { ask: SolutionAsk; answer: string; optionalLabel: string; onAnswer: (answer: string) => void }) {
  const id = useId();
  const field = ask.field;
  const described = ask.detail ? `${id}-detail` : undefined;
  return (
    <div className="flex flex-col gap-1.5" data-testid={`ask-${ask.key}`}>
      <Label id={`${id}-label`} htmlFor={field.kind === "choice" ? undefined : id} className="text-sm font-medium text-foreground">
        {ask.title}
      </Label>
      {optionalLabel && <small className="text-xs text-muted-foreground">{optionalLabel}</small>}
      {ask.detail ? (
        <p id={described} className="max-w-[65ch] text-sm text-muted-foreground">
          {ask.detail}
        </p>
      ) : null}
      {field.kind === "choice" ? (
        <RadioGroup aria-labelledby={`${id}-label`} aria-describedby={described} value={answer} onValueChange={onAnswer} className="flex flex-col gap-1 sm:gap-2">
          {field.options.map((option) => (
            <label key={option.key} htmlFor={`${id}-${option.key}`} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground sm:min-h-0">
              <RadioGroupItem id={`${id}-${option.key}`} value={option.key} />
              {option.label}
            </label>
          ))}
        </RadioGroup>
      ) : field.kind === "links" ? (
        <Textarea id={id} aria-describedby={described} rows={2} maxLength={1000} autoCapitalize="none" spellCheck={false} value={answer} onChange={(event) => onAnswer(event.target.value)} className="max-w-[560px] text-sm" />
      ) : field.kind === "link" ? (
        <Input id={id} aria-describedby={described} maxLength={500} autoCapitalize="none" spellCheck={false} value={answer} onChange={(event) => onAnswer(event.target.value)} className="h-11 max-w-[560px] text-sm sm:h-9" />
      ) : (
        <Input id={id} aria-describedby={described} maxLength={120} value={answer} onChange={(event) => onAnswer(event.target.value)} className="h-11 max-w-[560px] text-sm sm:h-9" />
      )}
    </div>
  );
}
