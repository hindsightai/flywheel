"use client";

import { displayedApprovalAttempt } from "@/lib/approval-act";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ApprovePayload, type ApprovalSubject, type TaskInteraction } from "@hindsight-os/shared";
import { Badge, Button, Label, Textarea, cn } from "@hindsight-os/ui";
import { useAcceptInteraction, useRequestChange } from "@/lib/api/interactions";
import { useAgentLabel } from "@/components/actor-chip";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";
import { Actions } from "@/components/tasks/interaction-card";

type NorthStarSubject = Extract<ApprovalSubject, { kind: "north_star" }>;
type NorthStarEffect = Extract<NonNullable<ApprovePayload["effect"]>, { kind: "change_north_star" }>;

/** The proposal a request for a north star holds: the change a yes writes, and the north star as the card shows it. */
interface NorthStarAsk {
  effect: NorthStarEffect;
  subject: NorthStarSubject;
}

/** The proposal of a request whose yes sets or changes the north star, or null for every other request. */
export function northStarAskOf(interaction: TaskInteraction): NorthStarAsk | null {
  const parsed = ApprovePayload.safeParse(interaction.payload);
  if (!parsed.success) return null;
  const { effect, subject } = parsed.data;
  return effect?.kind === "change_north_star" && subject?.kind === "north_star" ? { effect, subject } : null;
}

/** What the card says of a proposal that changed while its request was open: who changed it, and whether a note of the boss came first. */
interface NorthStarChange {
  agent: string;
  afterNote: boolean;
}

/**
 * The card of a request to set or change the north star. It shows the proposal and the 2 answers: "Approve", and
 * "Ask for a change" with a note. It leaves out the words of the server, the rule, what each answer does, the chain of
 * the approval and the stop of the rule: the boss confirms every north star.
 *
 * `pageTitle` is the title of the page the card is on. When the header of the page shows the same title, the card shows
 * its title only on a narrow window, where the header cuts the title of the page.
 */
export function NorthStarRequest({ interaction, companyId, ask, pageTitle, detailsOnly }: {
  interaction: TaskInteraction;
  companyId: string;
  ask: NorthStarAsk;
  pageTitle: string | null | undefined;
  detailsOnly?: boolean;
}) {
  const t = useTranslations("interactions");
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const [note, setNote] = useState<string | null>(null);
  const busy = accept.isPending || change.isPending;
  const shown = displayedApprovalAttempt(interaction);
  const agentLabel = useAgentLabel(companyId);
  const changedBy = agentLabel({ id: ask.effect.agentId });
  // The proposal changed when a later one replaced it while it waited, or when the team proposed again on a note.
  const changed = changedBy && (ask.effect.asks.length > 1 || interaction.changesRequested > 0) ? { agent: changedBy, afterNote: interaction.changesRequested > 0 } : null;
  const title = interaction.title;
  if (detailsOnly) return <NorthStarProposal subject={ask.subject} reason={ask.effect.reason} change={changed} />;

  return (
    <article aria-label={title} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <h3 className={cn("text-[13px] font-semibold leading-[19px] text-foreground", pageTitle?.trim() === title.trim() && "lg:hidden")}>{title}</h3>
      <div className="flex flex-col gap-3">
        <NorthStarProposal subject={ask.subject} reason={ask.effect.reason} change={changed} />
      </div>
      {note === null ? null : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`interaction-${interaction.id}-note`}>{t("changeNote")}</Label>
          <Textarea id={`interaction-${interaction.id}-note`} rows={3} autoFocus placeholder={t("changeNotePlaceholder")} value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
      )}
      <Actions>
        {note === null ? (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setNote("")}>
              {t("askForAChange")}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => accept.mutate({ interactionId: interaction.id, body: shown })}>
              {t("approve")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setNote(null)}>
              {t("cancel")}
            </Button>
            <Button size="sm" disabled={busy || note.trim() === ""} onClick={() => change.mutate({ interactionId: interaction.id, body: { ...shown, note: note.trim() } })}>
              {t("sendTheChange")}
            </Button>
          </>
        )}
      </Actions>
    </article>
  );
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
 * The north star a team proposes, once and at the full width of the card. The north star is the statement and the
 * body together, so the card shows both in full: the statement as the headline, then the body, then the measures in a
 * row. The reason of the team is behind "Why". A function that has a north star shows its statement, its whole body and
 * its measures above the proposal, so the boss compares the two. A function with none shows no box for it.
 */
function NorthStarProposal({ subject, reason, change }: { subject: NorthStarSubject; reason: string; change: NorthStarChange | null }) {
  const t = useTranslations("interactions.subject");
  const { proposed, current } = subject;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="north-star-subject">
      {current ? (
        <section className="flex flex-col gap-2 rounded-md border border-border bg-muted p-3" data-testid="north-star-current">
          <h4 className="text-[12px] font-medium text-muted-foreground">{t("northStarCurrent")}</h4>
          <p className="text-[13px] font-medium leading-[19px] text-foreground">{current.statement}</p>
          {current.body ? (
            <div data-testid="north-star-current-body">
              <Markdown topHeading={4} className="text-muted-foreground">
                {current.body}
              </Markdown>
            </div>
          ) : null}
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
      {reason.trim() ? (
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
