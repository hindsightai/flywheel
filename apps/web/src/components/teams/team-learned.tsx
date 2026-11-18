"use client";

import { useState } from "react";
import { Activity, FileText, Layers, Sparkles, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, LearnedModel } from "@hindsight-os/shared";
import { Button, cn, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCorrectLearned, useLearned, useRetireTeamPage } from "@/lib/api/learned";
import { formatDateTime } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";
import { summaryOf } from "@/components/teams/deliverable-card";

/**
 * What the team learned, as UX spec section 5.9 and the mock (`steady-state.html`, What the team learned) draw it.
 *
 * Hindsight writes each model from what people and agents did. The agents read them on every run. The person
 * corrects a model in their own words. A lesson stays a lesson: only the person writes a rule, in the Rules block.
 */
export function TeamLearned({
  functions,
}: {
  functions: readonly BusinessFunction[];
}) {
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
  const ofFunction = functions.map((fn, index) => ({
    fn,
    models: lists[index]?.data?.items ?? [],
  }));
  const count = ofFunction.reduce((sum, entry) => sum + entry.models.length, 0);

  return (
    <section
      id="learned"
      className="flex scroll-mt-4 flex-col gap-3"
      data-testid="team-learned"
    >
      <SectionLabel
        count={count}
        action={<span className="text-muted-foreground">{t("note")}</span>}
      >
        {t("title")}
      </SectionLabel>
      {isPending ? (
        <p className="text-[13px] text-muted-foreground">{t("loading")}</p>
      ) : null}
      {failed ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorMessage(failed)}
        </p>
      ) : null}
      {!isPending && !failed && count === 0 ? (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground">
          {t("empty")}
        </p>
      ) : null}
      {!isPending && !failed && count > 0
        ? ofFunction
            .filter((entry) => entry.models.length > 0)
            .map(({ fn, models }) => (
              <div key={fn.id} className="flex flex-col gap-2">
                {functions.length > 1 ? (
                  <h3 className="text-[13px] font-semibold text-foreground">
                    {fn.name}
                  </h3>
                ) : null}
                {/* One column: the block sits in the left column of the function page. */}
                <div className="flex flex-col gap-3">
                  {models.map((model, index) => (
                    <ModelCard
                      key={model.id}
                      model={model}
                      functionId={fn.id}
                      index={index}
                    />
                  ))}
                </div>
              </div>
            ))
        : null}
      {count > 0 ? (
        <p className="text-[11px] text-muted-foreground">{t("footer")}</p>
      ) : null}
    </section>
  );
}

/** One model: its name, when Hindsight last refreshed it, its content, and what the person can do with it. */
function ModelCard({
  model,
  functionId,
  index,
}: {
  model: LearnedModel;
  functionId: string;
  index: number;
}) {
  const t = useTranslations("learned");
  const [correcting, setCorrecting] = useState(false);
  const [thanked, setThanked] = useState(false);
  // Task 9: a model opens short, as the mock draws it. "Full read" shows the rest.
  const [expanded, setExpanded] = useState(false);

  return (
    <article
      data-testid="learned-model"
      className="flex gap-4 rounded-xl border border-border bg-card p-5 shadow-sm"
    >
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-[12px] [&_svg]:size-[18px]",
          MARKS[index % MARKS.length]!.tone,
        )}
        aria-hidden
      >
        {MARKS[index % MARKS.length]!.icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <h4 className="text-[17px] font-medium text-foreground">
            {model.name}
          </h4>
          <p className="text-[11px] text-muted-foreground">
            {model.lastRefreshedAt
              ? t("refreshed", { time: formatDateTime(model.lastRefreshedAt) })
              : t("notRefreshed")}
          </p>
        </div>
        {model.tags && model.tags.length > 0 ? (
          <p data-testid="learned-tags" className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
            <span>{t("tags")}</span>
            {model.tags.map((tag) => (
              <code key={tag} className="rounded bg-muted px-1.5 py-0.5">
                {tag}
              </code>
            ))}
          </p>
        ) : null}
        <div data-testid="learned-content" data-expanded={expanded}>
          {!model.content.trim() ? (
            <p className="text-[12.5px] text-muted-foreground">
              {t("noContent")}
            </p>
          ) : expanded ? (
            <Markdown className="text-[12.5px] leading-normal">
              {model.content}
            </Markdown>
          ) : (
            // Closed, the model is its first sentences as plain text. The Markdown heading repeats the name above.
            <p
              data-testid="learned-summary"
              className="line-clamp-2 text-[13px] leading-5 text-muted-foreground"
            >
              {summaryOf(model.content)}
            </p>
          )}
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
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-2">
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
              {model.page?.team ? <RetireButton pageId={model.page.id} functionId={functionId} /> : null}
            </div>
            {model.content.trim() ? (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
                className="text-[12.5px] font-medium text-primary hover:underline"
              >
                {expanded ? t("showLess") : t("fullRead")}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}

/** PRD 4.15.4: the person retires a team page. It stops its refresh and leaves this list. */
function RetireButton({ pageId, functionId }: { pageId: string; functionId: string }) {
  const company = useCompany();
  const t = useTranslations("learned");
  const retire = useRetireTeamPage(company.id, functionId);
  const errorMessage = useApiErrorMessage();
  return (
    <>
      <Button size="sm" variant="outline" disabled={retire.isPending} onClick={() => retire.mutate(pageId)}>
        {t("retire")}
      </Button>
      {retire.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(retire.error)}
        </p>
      ) : null}
    </>
  );
}

/** The marks of the model cards, in turn. Our own colours, so cards side by side tell apart. */
const MARKS = [
  { icon: <Sparkles />, tone: "bg-primary/10 text-primary" },
  { icon: <Layers />, tone: "bg-success/10 text-success-text" },
  { icon: <FileText />, tone: "bg-warning/10 text-warning-text" },
  { icon: <Activity />, tone: "bg-primary/10 text-primary" },
  { icon: <Users />, tone: "bg-danger/10 text-danger-text" },
];

/** The person says what is wrong in their own words. The server keeps it and refreshes the model. */
function CorrectForm({
  model,
  functionId,
  onSent,
  onCancel,
}: {
  model: LearnedModel;
  functionId: string;
  onSent: () => void;
  onCancel: () => void;
}) {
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
        correct.mutate(
          { businessFunctionId: functionId, modelId: model.id, text },
          { onSuccess: onSent },
        );
      }}
    >
      <Label htmlFor={id}>{t("correctionLabel")}</Label>
      <Textarea
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={3}
      />
      {correct.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(correct.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={correct.isPending || text.trim() === ""}
        >
          {t("send")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
