"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { Solution, SolutionAsk, SolutionInstantiate, StartAnswer } from "@hindsight-os/shared";
import { Input, Label, RadioGroup, RadioGroupItem, Textarea } from "@hindsight-os/ui";

/** What the boss set on the Start form. */
export interface StartChoice {
  /** What the boss wants from the team, as typed. */
  want: string;
  /** The quick questions the boss answered, by ask key. */
  answers: Record<string, StartAnswer>;
}

export const NO_CHOICE: StartChoice = { want: "", answers: {} };

/** The browser's timezone, such as Europe/London. Null when the browser does not say. */
export function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** True when a yes to this question shows its short field. */
const showsDetail = (ask: SolutionAsk, value: string): boolean => ask.field.kind === "yes-no" && ask.field.yesAsks !== null && value === "yes";

/** What the pick sends from the form: the sentence, and only the questions the boss answered. */
export function startInputOf(entry: Solution, choice: StartChoice): Pick<SolutionInstantiate, "want" | "answers" | "timezone"> {
  const answers = Object.fromEntries(
    entry.startingWork.asks.flatMap((ask) => {
      const value = (choice.answers[ask.key]?.value ?? "").trim();
      if (value === "") return [];
      return [[ask.key, { value, detail: showsDetail(ask, value) ? (choice.answers[ask.key]?.detail ?? "").trim() : "" }]];
    }),
  );
  return { want: choice.want.trim(), answers, timezone: browserTimezone() };
}

/** True when the boss wrote what they want. The form does not start without it. */
export const wantFilled = (choice: StartChoice): boolean => choice.want.trim() !== "";

/**
 * The Start form: one box for what the boss wants, in the boss's words, then the entry's quick questions.
 *
 * Only the sentence is needed. The boss may skip each question. The lead reads all of it in its first task.
 */
export function StartForm({ entry, value, onChange }: { entry: Solution; value: StartChoice; onChange: (next: StartChoice) => void }) {
  const t = useTranslations("catalog.start");
  const id = useId();
  const asks = entry.startingWork.asks;
  const setAnswer = (key: string, answer: StartAnswer) => onChange({ ...value, answers: { ...value.answers, [key]: answer } });

  return (
    <div className="flex flex-col gap-6 border-b border-border pb-6" data-testid="start-form">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-want`} className="text-base font-semibold text-foreground">
          {t("wantHeading")}
        </Label>
        <p id={`${id}-want-detail`} className="max-w-[65ch] text-sm text-muted-foreground">
          {t("wantDetail")}
        </p>
        <Textarea id={`${id}-want`} aria-describedby={`${id}-want-detail`} required rows={3} maxLength={2000} value={value.want} onChange={(event) => onChange({ ...value, want: event.target.value })} className="max-w-[560px] text-sm" />
      </div>
      {asks.length > 0 ? (
        <div className="flex flex-col gap-6">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("quickHeading")}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{t("quickDetail")}</p>
          </div>
          {asks.map((ask) => (
            <AskField key={ask.key} ask={ask} answer={value.answers[ask.key] ?? { value: "", detail: "" }} onAnswer={(answer) => setAnswer(ask.key, answer)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** One quick question: a yes or a no, a pick from options, or one short line. */
function AskField({ ask, answer, onAnswer }: { ask: SolutionAsk; answer: StartAnswer; onAnswer: (answer: StartAnswer) => void }) {
  const t = useTranslations("catalog.start");
  const id = useId();
  const field = ask.field;
  return (
    <div className="flex flex-col gap-1.5" data-testid={`ask-${ask.key}`}>
      <Label id={`${id}-label`} htmlFor={field.kind === "yes-no" ? undefined : id} className="text-sm font-medium text-foreground">
        {ask.title}
      </Label>
      {ask.detail ? <p className="max-w-[65ch] text-sm text-muted-foreground">{ask.detail}</p> : null}
      {field.kind === "yes-no" ? (
        <>
          <RadioGroup aria-labelledby={`${id}-label`} value={answer.value} onValueChange={(next) => onAnswer({ ...answer, value: next })} className="flex gap-6">
            {(["yes", "no"] as const).map((option) => (
              <label key={option} htmlFor={`${id}-${option}`} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground sm:min-h-0">
                <RadioGroupItem id={`${id}-${option}`} value={option} />
                {t(option)}
              </label>
            ))}
          </RadioGroup>
          {showsDetail(ask, answer.value) ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-detail`} className="text-sm text-foreground">
                {field.yesAsks}
              </Label>
              <Input id={`${id}-detail`} maxLength={500} value={answer.detail} onChange={(event) => onAnswer({ ...answer, detail: event.target.value })} className="h-11 max-w-[320px] text-sm sm:h-9" />
            </div>
          ) : null}
        </>
      ) : field.kind === "choice" ? (
        <select id={id} value={answer.value} onChange={(event) => onAnswer({ ...answer, value: event.target.value })} className="h-11 max-w-[320px] rounded-md border border-border bg-background px-3 text-sm text-foreground sm:h-9">
          <option value="">{t("noAnswer")}</option>
          {field.options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <Input id={id} maxLength={500} value={answer.value} onChange={(event) => onAnswer({ ...answer, value: event.target.value })} className="h-11 max-w-[560px] text-sm sm:h-9" />
      )}
    </div>
  );
}
