"use client";

import { useTranslations } from "next-intl";
import type { ApprovalSubject } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";

type NorthStarSubject = Extract<ApprovalSubject, { kind: "north_star" }>;

/** What the card says of a proposal that changed while its request was open: who changed it, why, and whether a note of the boss came first. */
export interface NorthStarChange {
  agent: string;
  reason: string;
  afterNote: boolean;
}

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

/**
 * The north star a team proposes, once and at the full width of the card: the statement in large type, the measures
 * in a row, and the reasoning of the team behind "Why". A function that has a north star shows its statement and its
 * measures above the proposal, so the boss compares the two. A function with none shows no box for it.
 */
export function NorthStarProposal({ subject, change = null }: { subject: NorthStarSubject; change?: NorthStarChange | null | undefined }) {
  const t = useTranslations("interactions.subject");
  const { proposed, current } = subject;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="north-star-subject">
      {current ? (
        <section className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3" data-testid="north-star-current">
          <h4 className="text-[12px] font-medium text-muted-foreground">{t("northStarCurrent")}</h4>
          <p className="text-[13px] font-medium leading-[19px] text-foreground">{current.statement}</p>
          <Measures measures={current.measures} />
        </section>
      ) : null}
      <section className="flex flex-col gap-3" data-testid="north-star-proposed">
        {current ? <h4 className="text-[12px] font-medium text-muted-foreground">{t("northStarProposed")}</h4> : null}
        <p className="text-[20px] font-semibold leading-[28px] tracking-tight text-foreground" data-testid="north-star-statement">
          {proposed.statement}
        </p>
        <Measures measures={proposed.measures} />
      </section>
      {change ? (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-[12.5px] leading-[18px] text-foreground" data-testid="north-star-changed">
          {t(change.afterNote ? "northStarChangedAfterNote" : "northStarChanged", { agent: change.agent, reason: change.reason })}
        </p>
      ) : null}
      {proposed.body ? (
        <Disclosure label={t("northStarWhy")} className="gap-3">
          <Markdown topHeading={4}>{proposed.body}</Markdown>
        </Disclosure>
      ) : null}
    </div>
  );
}
