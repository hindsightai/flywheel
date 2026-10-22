"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Clock, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { YES_NO_OPTION_IDS, type Decision } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, IconButton, Input } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArchiveDecision, useDecide, useDismissDecision, usePriorAnswer, useTriageDecision } from "@/lib/api/decisions";
import { formatDateTime } from "@/lib/format";

/**
 * One decision, as a card.
 *
 * The five things Paperclip's card has and ours did not, which is the whole of A7's gap:
 *
 *   1. the title *is* the question — "Ship on Friday?", not "Decision about the release";
 *   2. the ask in full, under it, unabridged;
 *   3. a `Details` disclosure for everything that is not the question or the ask;
 *   4. a dismiss ×, because "this is not a decision" needs one click and no dialog;
 *   5. two buttons that take the gate's own verbs when the gate supplies them, with the gate named in a
 *      monospace chip. Our gate is the queue a decision arrived into, and its verbs are the decision's own
 *      options. With no options it is a yes or a no, and the record still says which.
 *
 * The reason field is beside the buttons rather than behind them: it is the sentence the next identical
 * question is answered from, and a field somebody has to open first is a field nobody fills in.
 */
export function DecisionCard({ decision, companyId, slug, selectable = false, selected = false, onSelect }: {
  decision: Decision;
  companyId: string;
  slug: string;
  selectable?: boolean | undefined;
  selected?: boolean | undefined;
  onSelect?: ((id: string, selected: boolean) => void) | undefined;
}) {
  const t = useTranslations("decisions");
  const decide = useDecide(companyId);
  const dismiss = useDismissDecision(companyId);
  const triage = useTriageDecision(companyId);
  const archive = useArchiveDecision(companyId);
  const [reason, setReason] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Only asked for once the details are open: it is a second request per card, and a list of forty cards
  // must not fire forty of them to show something nobody has looked at.
  const prior = usePriorAnswer(companyId, decision.id, detailsOpen);

  const pending = decide.isPending || dismiss.isPending || triage.isPending || archive.isPending;
  const open = decision.status === "open";
  // The verbs: the decision's own options where it has them, else a yes and a no.
  const verbs = decision.options.length > 0 ? decision.options : YES_NO_OPTION_IDS.map((id) => ({ id, label: t(`card.${id}`) }));
  const answer = (optionId: string) => decide.mutate({ decisionId: decision.id, body: { optionId, reason: reason.trim() } });
  const snooze = () => triage.mutate({ decisionId: decision.id, body: { snoozedUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), note: "" } });

  return (
    <Card data-testid={`decision-${decision.id}`}>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <div className="flex items-start gap-3">
          {selectable && open ? (
            <Checkbox className="mt-0.5" checked={selected} aria-label={t("card.select")} onCheckedChange={(value) => onSelect?.(decision.id, value === true)} />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {/* The question, as the title. */}
            <h3 className="text-[15px] font-medium leading-[21px] text-foreground">{decision.title}</h3>
            {/* The ask, in full. No truncation: an ask somebody has to expand to read is an ask nobody reads. */}
            {decision.detail ? <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-muted-foreground">{decision.detail}</p> : null}
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant={decision.urgency === "now" ? "warning" : "neutral"}>{t(`urgencyLabel.${decision.urgency}`)}</Badge>
            {/* The gate, in monospace, because it is an identifier and reads as one. */}
            {decision.queueKeys.map((key) => (
              <Link key={key} href={`/c/${slug}/decisions/queues/${key}`} className="font-mono text-[11px] text-muted-foreground hover:underline" data-testid="decision-gate">
                {key}
              </Link>
            ))}
            {open ? (
              <IconButton aria-label={t("card.dismiss")} disabled={pending} onClick={() => dismiss.mutate(decision.id)}>
                <X className="size-4" aria-hidden />
              </IconButton>
            ) : null}
          </div>
        </div>

        {decision.snoozedUntil && new Date(decision.snoozedUntil) > new Date() ? (
          <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <Clock className="size-3.5" aria-hidden />
            {t("card.snoozed", { when: formatDateTime(decision.snoozedUntil) })}
          </p>
        ) : null}

        {!open ? (
          <p className="text-[13px] text-foreground">
            {t("card.answeredWith", { label: decision.options.find((option) => option.id === decision.chosenOptionId)?.label ?? decision.chosenOptionId ?? t(`statusLabel.${decision.status}`) })}
            {decision.reason ? ` — ${decision.reason}` : ""}
          </p>
        ) : null}

        {/*
          * The fold is written here rather than with the shared `Disclosure` for one reason: this card needs to
          * know when it is open, because opening it is what asks for the prior answer. A fold whose state the
          * card cannot see would mean either forty extra requests on a list of forty cards, or no prior answer.
          */}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setDetailsOpen(!detailsOpen)}
            aria-expanded={detailsOpen}
            aria-controls={detailsOpen ? `${decision.id}-details` : undefined}
            className="inline-flex w-fit items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {detailsOpen ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
            {t("card.details")}
          </button>
          {detailsOpen ? (
            <div id={`${decision.id}-details`}>
              <DetailsBody decision={decision} slug={slug} prior={prior.data ?? null} />
            </div>
          ) : null}
        </div>

        {open ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t("card.reasonPlaceholder")}
              aria-label={t("card.reason")}
              maxLength={500}
              className="min-w-[180px] flex-1"
            />
            <Button variant="outline" size="sm" disabled={pending} onClick={snooze}>
              {t("card.snoozeFor")}
            </Button>
            {verbs.map((option, index) => (
              <Button key={option.id} variant={index === 0 ? "default" : "outline"} size="sm" disabled={pending} onClick={() => answer(option.id)}>
                {option.label}
              </Button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1" />
            <Button variant="outline" size="sm" disabled={pending} onClick={() => archive.mutate({ decisionId: decision.id, archived: decision.archivedAt === null })}>
              {decision.archivedAt === null ? t("card.archive") : t("card.revive")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Everything that is not the question or the ask. Rendered only while the fold is open, so it costs nothing closed. */
function DetailsBody({ decision, slug, prior }: { decision: Decision; slug: string; prior: { chosenLabel: string; reason: string } | null }) {
  const t = useTranslations("decisions");
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
      <dt className="text-muted-foreground">{t("card.raisedAt")}</dt>
      <dd className="text-foreground">{formatDateTime(decision.createdAt)}</dd>
      {decision.raisedBy ? (
        <>
          <dt className="text-muted-foreground">{t("card.raisedBy")}</dt>
          <dd className="text-foreground">{decision.raisedBy.kind}</dd>
        </>
      ) : null}
      {decision.taskIdentifier ? (
        <>
          <dt className="text-muted-foreground">{t("card.task")}</dt>
          <dd>
            <Link href={`/c/${slug}/tasks/${decision.taskIdentifier}`} className="font-mono text-foreground hover:underline">
              {decision.taskIdentifier}
            </Link>
          </dd>
        </>
      ) : null}
      {decision.decidedAt ? (
        <>
          <dt className="text-muted-foreground">{t("card.answeredAt")}</dt>
          <dd className="text-foreground">{formatDateTime(decision.decidedAt)}</dd>
        </>
      ) : null}
      {/* The same question, answered before. The point of keeping the answers at all. */}
      {prior ? (
        <dd className="col-span-2 text-foreground" data-testid="decision-prior">
          {prior.reason ? t("card.priorAnswer", { label: prior.chosenLabel, reason: prior.reason }) : t("card.priorAnswerNoReason", { label: prior.chosenLabel })}
        </dd>
      ) : null}
    </dl>
  );
}
