"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ApprovalSubject } from "@hindsight-os/shared";
import { Badge, cn } from "@hindsight-os/ui";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";

type NorthStarSubject = Extract<ApprovalSubject, { kind: "north_star" }>;

/** What the card says of a proposal that changed while its request was open: who changed it, and whether a note of the boss came first. */
export interface NorthStarChange {
  agent: string;
  afterNote: boolean;
}

/** A body of the north star of today longer than this shows its first lines, with "Show all". */
const CURRENT_BODY_FOLD = 320;

/** The measures of a north star in order, as one row of names. */
function Measures({ measures }: { measures: NorthStarSubject["proposed"]["measures"] }) {
  const t = useTranslations("interactions.subject");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="text-[12px] text-muted-foreground">{t("northStarMeasuredBy")}</span>
      <ul aria-label={t("northStarMeasuredBy")} className="flex flex-wrap gap-1.5">
        {measures.map((measure) => (
          <li key={measure.key} className="flex">
            <Badge variant="neutral">{measure.name}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The body of the north star of today. A long one shows its first lines until the boss opens it. */
function CurrentBody({ body }: { body: string }) {
  const t = useTranslations("interactions.subject");
  const [all, setAll] = useState(false);
  const long = body.length > CURRENT_BODY_FOLD;
  const cut = long && !all;
  return (
    <>
      <div className={cn("relative", cut && "max-h-[76px] overflow-hidden")} data-testid="north-star-current-body" {...(long ? { "data-cut": String(cut) } : {})}>
        <Markdown topHeading={4} className="text-muted-foreground">
          {body}
        </Markdown>
        {cut ? <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-muted to-transparent" /> : null}
      </div>
      {long ? (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="self-start text-[12px] font-medium text-info-text hover:underline">
          {t(all ? "northStarShowLess" : "northStarShowAll")}
        </button>
      ) : null}
    </>
  );
}

/**
 * The north star a team proposes, once and at the full width of the card. The north star is the statement and the
 * body together, so the card shows both in full: the statement as the headline, then the body, then the measures in a
 * row. The reason of the team is behind "Why". A function that has a north star shows its statement, its body and its
 * measures above the proposal, so the boss compares the two. A function with none shows no box for it.
 */
export function NorthStarProposal({ subject, reason = null, change = null }: { subject: NorthStarSubject; reason?: string | null | undefined; change?: NorthStarChange | null | undefined }) {
  const t = useTranslations("interactions.subject");
  const { proposed, current } = subject;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="north-star-subject">
      {current ? (
        <section className="flex flex-col gap-2 rounded-md border border-border bg-muted p-3" data-testid="north-star-current">
          <h4 className="text-[12px] font-medium text-muted-foreground">{t("northStarCurrent")}</h4>
          <p className="text-[13px] font-medium leading-[19px] text-foreground">{current.statement}</p>
          {current.body ? <CurrentBody body={current.body} /> : null}
          <Measures measures={current.measures} />
        </section>
      ) : null}
      {change ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground" data-testid="north-star-changed">
          {t(change.afterNote ? "northStarChangedAfterNote" : "northStarChanged", { agent: change.agent })}
        </p>
      ) : null}
      <section className="flex flex-col gap-3" data-testid="north-star-proposed">
        {current ? <h4 className="text-[12px] font-medium text-muted-foreground">{t("northStarProposed")}</h4> : null}
        <p className="text-[20px] font-semibold leading-[28px] tracking-tight text-foreground" data-testid="north-star-statement">
          {proposed.statement}
        </p>
        {proposed.body ? (
          <div data-testid="north-star-body">
            <Markdown topHeading={4} className="text-[14px] leading-[22px]">
              {proposed.body}
            </Markdown>
          </div>
        ) : null}
        <Measures measures={proposed.measures} />
      </section>
      {reason?.trim() ? (
        <Disclosure label={t("northStarWhy")} className="gap-2">
          <div data-testid="north-star-reason">
            <Markdown topHeading={4} className="text-muted-foreground">
              {reason}
            </Markdown>
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}
