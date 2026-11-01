"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, LearnedModel } from "@hindsight-os/shared";
import { Button, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCorrectLearned, useLearned } from "@/lib/api/learned";
import { formatDateTime } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";

/** A rule is one sentence of at most this many characters. */
const RULE_MAX_CHARS = 500;

/**
 * The first line of a model with text, without its markdown marks: a heading, a bullet or a number.
 */
export function firstLineOf(content: string): string {
  for (const line of content.split("\n")) {
    const text = line
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, "")
      .replace(/[*_`]/g, "")
      .trim();
    if (text) return text;
  }
  return "";
}

/**
 * What the team learned, as UX spec section 5.9 and the mock (`steady-state.html`, What the team learned) draw it.
 *
 * Hindsight writes each model from what people and agents did. The agents read them on every run. The person
 * corrects a model in their own words, or makes a line of one into a rule.
 */
export function TeamLearned({ functions, onMakeRule }: { functions: readonly BusinessFunction[]; onMakeRule: (text: string, businessFunctionId: string) => void }) {
  const company = useCompany();
  const t = useTranslations("learned");
  const errorMessage = useApiErrorMessage();
  const lists = useLearned(
    company.id,
    functions.map((fn) => fn.id),
  );
  if (functions.length === 0) return null;
  const isPending = lists.some((list) => list.isPending);
  const failed = lists.find((list) => list.error)?.error ?? null;
  const ofFunction = functions.map((fn, index) => ({ fn, models: lists[index]?.data?.items ?? [] }));
  const count = ofFunction.reduce((sum, entry) => sum + entry.models.length, 0);

  return (
    <section id="learned" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-learned">
      <SectionLabel count={count} action={<span className="text-muted-foreground">{t("note")}</span>}>
        {t("title")}
      </SectionLabel>
      {isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
      {failed ? (
        <p role="alert" className="text-[13px] text-danger">
          {errorMessage(failed)}
        </p>
      ) : null}
      {!isPending && !failed && count === 0 ? <p className="rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground">{t("empty")}</p> : null}
      {!isPending && !failed && count > 0
        ? ofFunction
            .filter((entry) => entry.models.length > 0)
            .map(({ fn, models }) => (
              <div key={fn.id} className="flex flex-col gap-2">
                {functions.length > 1 ? <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3> : null}
                <div className="grid gap-3 lg:grid-cols-3">
                  {models.map((model) => (
                    <ModelCard key={model.id} model={model} functionId={fn.id} onMakeRule={(text) => onMakeRule(text, fn.id)} />
                  ))}
                </div>
              </div>
            ))
        : null}
      {count > 0 ? <p className="text-[11px] text-muted-foreground">{t("footer")}</p> : null}
    </section>
  );
}

/** One model: its name, when Hindsight last refreshed it, its content, and what the person can do with it. */
function ModelCard({ model, functionId, onMakeRule }: { model: LearnedModel; functionId: string; onMakeRule: (text: string) => void }) {
  const t = useTranslations("learned");
  const [correcting, setCorrecting] = useState(false);
  const [thanked, setThanked] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  /** The text the person selected inside this model, or the model's first line. */
  const ruleText = () => {
    const selection = typeof window === "undefined" ? null : window.getSelection();
    const selected = selection && selection.rangeCount > 0 && body.current?.contains(selection.anchorNode) ? selection.toString().trim() : "";
    return (selected || firstLineOf(model.content)).replace(/\s+/g, " ").slice(0, RULE_MAX_CHARS);
  };

  return (
    <article data-testid="learned-model" className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-4">
      <div>
        <h4 className="text-[14.5px] font-semibold text-foreground">{model.name}</h4>
        <p className="text-[11px] text-muted-foreground">{model.lastRefreshedAt ? t("refreshed", { time: formatDateTime(model.lastRefreshedAt) }) : t("notRefreshed")}</p>
      </div>
      <div ref={body} data-testid="learned-content">
        {model.content.trim() ? <Markdown className="text-[12.5px] leading-normal">{model.content}</Markdown> : <p className="text-[12.5px] text-muted-foreground">{t("noContent")}</p>}
      </div>
      {thanked ? (
        <p role="status" className="text-[12px] text-foreground">
          {t("thanks")}
        </p>
      ) : null}
      {correcting ? (
        <CorrectForm
          model={model}
          functionId={functionId}
          onSent={() => {
            setCorrecting(false);
            setThanked(true);
          }}
          onCancel={() => setCorrecting(false)}
        />
      ) : (
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setThanked(false);
              setCorrecting(true);
            }}
          >
            {t("correct")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!model.content.trim()}
            // Keep the person's selection: a press on the button would clear it before the click reads it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onMakeRule(ruleText())}
          >
            {t("makeRule")}
          </Button>
        </div>
      )}
    </article>
  );
}

/** The person says what is wrong in their own words. The server keeps it and refreshes the model. */
function CorrectForm({ model, functionId, onSent, onCancel }: { model: LearnedModel; functionId: string; onSent: () => void; onCancel: () => void }) {
  const company = useCompany();
  const t = useTranslations("learned");
  const correct = useCorrectLearned(company.id);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState("");
  const id = `learned-correction-${model.id}`;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        correct.mutate({ businessFunctionId: functionId, modelId: model.id, text }, { onSuccess: onSent });
      }}
    >
      <Label htmlFor={id}>{t("correctionLabel")}</Label>
      <Textarea id={id} value={text} onChange={(event) => setText(event.target.value)} rows={3} />
      {correct.error ? (
        <p role="alert" className="text-[12px] text-danger">
          {errorMessage(correct.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={correct.isPending || text.trim() === ""}>
          {t("send")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
