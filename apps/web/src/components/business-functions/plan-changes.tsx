"use client";

import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { diffPlan, type SectionChange } from "@/lib/plan-diff";

const LABEL_TONE: Record<SectionChange, string> = {
  same: "border-border text-muted-foreground",
  changed: "border-warning/30 bg-warning/10 text-warning-text",
  new: "border-success/30 bg-success/10 text-success-text",
  removed: "border-danger/30 bg-danger/10 text-danger-text",
};

/**
 * A revision of the plan against the revision before it, one heading at a time.
 *
 * Each heading carries a text label: unchanged, changed, new or removed. A changed heading shows its words, with
 * added words underlined and removed words struck through, so the meaning does not rest on colour. An unchanged
 * heading shows its name only. The text is prose in the reading type, with no markdown marks.
 */
export function PlanChangesView({ body, previous, testId = "plan-changes" }: { body: string; previous: string; testId?: string }) {
  const t = useTranslations("plan.diff");
  const sections = diffPlan(body, previous);
  const count = (change: SectionChange) => sections.filter((section) => section.change === change).length;

  return (
    <div data-testid={testId} className="flex flex-col gap-4">
      <p className="text-[12px] leading-[17px] text-muted-foreground">
        {t("summary", { changed: count("changed"), added: count("new"), removed: count("removed"), same: count("same") })} {t("legend")}
      </p>
      {sections.map((section, index) => {
        const name = section.heading ?? t("opening");
        const id = `${testId}-${index}`;
        return (
          <section key={id} role="region" aria-labelledby={id} data-change={section.change} className="flex flex-col gap-2 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 id={id} className="text-[13px] font-semibold text-foreground">
                {name}
              </h4>
              <span className={cn("rounded-full border px-2 py-px text-[11px] font-medium leading-4", LABEL_TONE[section.change])}>{t(section.change)}</span>
            </div>
            {section.change === "same" ? null : (
              <p className={cn("whitespace-pre-wrap break-words text-[13px] leading-[20px]", section.change === "removed" ? "text-muted-foreground line-through" : "text-foreground")}>
                {section.change === "changed"
                  ? section.words.map((part, at) => <WordRun key={at} text={part.text} change={part.change} />)
                  : section.text}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

/**
 * One run of words. Only the words carry the mark: the space and the line breaks around them stay plain, so an
 * underline does not run across a gap or an empty line.
 */
function WordRun({ text, change }: { text: string; change: "same" | "added" | "removed" }) {
  if (change === "same") return <span>{text}</span>;
  const [, lead = "", core = "", tail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  if (core === "") return <span>{text}</span>;
  const mark =
    change === "added" ? (
      <ins className="rounded-[3px] bg-success/15 text-foreground underline decoration-success-text decoration-2 underline-offset-2">{core}</ins>
    ) : (
      <del className="text-muted-foreground line-through decoration-danger-text">{core}</del>
    );
  return (
    <>
      {lead}
      {mark}
      {tail}
    </>
  );
}
