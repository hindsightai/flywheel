"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { Approval, KeyResult } from "@hindsight-os/shared";
import { Badge, Button, Card, cn, Input, Label, SectionLabel } from "@hindsight-os/ui";
import { useApproveProposal, useDeclineProposal } from "@/lib/api/chief";
import { formatDate, formatMoney } from "@/lib/format";
import { Portrait } from "./game/person-portrait";
import { hashSeed, mk } from "./game/portrait";

export interface TeamBoardProps {
  /** The open `org_proposal` approval; its subject carries the hires. */
  approval: Approval;
  companyId: string;
  /** Every number on the agreed tree, so a hire that owns one can say which. P10b: they live on the leaves. */
  keyResults?: readonly KeyResult[] | undefined;
  /** Called when a board action has gone through; the desk uses it to poll briskly for the run it starts. */
  onActed?: (() => void) | undefined;
}

const names = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The team proposal, the step under the stage once it is on the desk: one approval for the whole team. Each hire is
 * a card with the drawn face, name, title, the Lead mark, the mission and the key result owned, marked Hired until
 * the Boss benches them.
 *
 * Approving hires everyone left on the board, and only them. Benching used to send the Chief a sentence asking her
 * to re-plan, so a Boss who wanted three of four waited another proposal round for a team he had already chosen; now
 * the work starts on what is on the board. A decline still carries his reason as the decision note (D4, D10), and is
 * the way to ask for a different team rather than a smaller one.
 */
export function TeamBoard({ approval, companyId, keyResults = [], onActed }: TeamBoardProps) {
  const t = useTranslations("chief");
  const approve = useApproveProposal(companyId);
  const decline = useDeclineProposal(companyId);
  const [benched, setBenched] = useState<ReadonlySet<string>>(new Set());
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const busy = approve.isPending || decline.isPending;
  const acted = () => onActed?.();

  const subject = approval.subject;
  if (subject.kind !== "org_proposal") return null;
  const hires = subject.hires;
  /**
   * The row's identity, and it has to be unique.
   *
   * It used to be the hire's `roleKey` alone. A custom team is free to reuse one — the Chief proposed two hires
   * both keyed `researcher` — and React then saw two children with the same key, which it is allowed to
   * duplicate or drop. The position is what makes a row distinct on a list that never reorders.
   */
  const hireKey = (index: number) => `${hires[index]?.roleKey ?? "hire"}-${index}`;
  /**
   * P11b D2: the one thing a project hands over. An initiative sends none: its key results are how we will know,
   * and the agreed tree above this board already says them.
   */
  const deliverable = subject.deliverable ?? null;
  // D3: how the work gets done. Empty on a plan written before this layer existed, which is how those still read.
  const streams = subject.workstreams ?? [];
  const metricOf = (id: string | null) => (id ? keyResults.find((kr) => kr.id === id)?.metric : undefined);
  const isOut = (index: number) => benched.has(hireKey(index));
  const benchedNames = hires.filter((_, index) => isOut(index)).map((hire) => hire.name);
  const onBoardNames = hires.filter((_, index) => !isOut(index)).map((hire) => hire.name);
  const onBoard = onBoardNames.length;
  // What benching costs, named rather than implied: a number whose owner is off the board has no owner.
  const orphaned = hires.filter((hire, index) => isOut(index) && hire.ownsKeyResultId !== null).map((hire) => hire.name);

  const toggleBench = (index: number) => {
    setBenched((current) => {
      const next = new Set(current);
      const key = hireKey(index);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const approveTeam = () => {
    // Everybody on the board sends no selection at all, which is the request this route has always taken.
    approve.mutate({ approvalId: approval.id, ...(benchedNames.length > 0 ? { approvedHires: onBoardNames } : {}) }, { onSuccess: acted });
  };
  const submitDecline = (event: FormEvent) => {
    event.preventDefault();
    const note = reason.trim();
    if (!note) return;
    decline.mutate({ approvalId: approval.id, decisionNote: note }, { onSuccess: acted });
  };
  const ownsLine = (ownsKeyResultId: string | null) => {
    if (!ownsKeyResultId) return null;
    const metric = keyResults.find((kr) => kr.id === ownsKeyResultId)?.metric;
    return metric ? t("team.owns", { metric }) : t("team.ownsKeyResult");
  };

  return (
    <Card aria-labelledby="team-board" data-testid="team-board" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="team-board" action={<Badge variant="neutral">{t("team.oneApproval")}</Badge>}>
        {t("team.heading")}
      </SectionLabel>
      <div className="flex flex-col gap-1">
        <h2 className="text-[15px] font-medium leading-[21px] text-foreground">{approval.title}</h2>
        {subject.budgetCents > 0 ? <p className="text-[12px] leading-[17px] tabular-nums text-muted-foreground">{t("team.budget", { amount: formatMoney(subject.budgetCents) })}</p> : null}
      </div>
      {deliverable ? (
        <section className="flex flex-col gap-1" data-testid="team-deliverable">
          <h3 className="text-[12px] font-medium leading-[17px] text-muted-foreground">{t("team.handOver")}</h3>
          <p className="text-[13px] leading-[19px] text-foreground">{deliverable}</p>
        </section>
      ) : null}
      {streams.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="team-plan">
          <h3 className="text-[12px] font-medium leading-[17px] text-muted-foreground">{t("team.howWeDeliver")}</h3>
          <ul className="flex flex-col gap-2">
            {streams.map((stream, index) => {
              const metric = metricOf(stream.movesKeyResultId);
              return (
                <li key={`${stream.name}-${index}`} data-testid="team-stream" className="flex flex-col gap-1 rounded-lg border border-border bg-background p-3">
                  <span className="text-[13px] font-semibold leading-[19px] text-foreground">{stream.name}</span>
                  <span className="text-[12px] leading-[17px] text-muted-foreground">{t("team.handsOver", { deliverable: stream.deliverable })}</span>
                  <span className="text-[12px] leading-[17px] text-muted-foreground">{metric ? t("team.moves", { metric }) : stream.movesKeyResultId ? t("team.movesOne") : null}</span>
                  {stream.ownerName ? <span className="text-[12px] leading-[17px] text-muted-foreground">{t("team.ledBy", { name: stream.ownerName })}</span> : null}
                  <span className="text-[12px] leading-[17px] text-muted-foreground">
                    {stream.kind === "routine" ? (stream.cadenceDescribes ? t("team.repeats", { cadence: stream.cadenceDescribes }) : t("team.repeatsUnknown")) : stream.byDate ? t("team.by", { date: formatDate(stream.byDate) }) : t("team.asap")}
                  </span>
                  {stream.testsAssumption ? (
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral">{t("team.aTest")}</Badge>
                      <span className="text-[12px] leading-[17px] text-muted-foreground">{stream.testsAssumption}</span>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <ul aria-label={t("team.hires")} className="grid gap-2 sm:grid-cols-2">
        {hires.map((hire, index) => {
          const isBenched = benched.has(hireKey(index));
          const owns = ownsLine(hire.ownsKeyResultId);
          return (
            <li key={hireKey(index)} data-testid="team-hire" data-benched={isBenched} className={cn("flex flex-col gap-3 rounded-lg border border-border bg-background p-3 transition-opacity", isBenched && "opacity-60")}>
              <div className="flex items-start gap-3">
                <Portrait person={mk(hashSeed(hire.name))} size={64} className="shrink-0 rounded-lg border border-border bg-muted" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold leading-[19px] text-foreground">{hire.name}</span>
                    {hire.lead ? <Badge variant="info">{t("team.lead")}</Badge> : null}
                  </div>
                  <span className="text-[12px] leading-[17px] text-muted-foreground">{hire.title}</span>
                  <Badge variant={isBenched ? "neutral" : "success"} className="self-start" data-testid="hire-mark">
                    {t(isBenched ? "team.benched" : "team.hired")}
                  </Badge>
                </div>
              </div>
              <p className="text-[13px] leading-[19px] text-foreground">{hire.mission}</p>
              <div className="flex items-center justify-between gap-2">
                {owns ? <span className="text-[12px] leading-[17px] text-muted-foreground">{owns}</span> : <span />}
                <Button type="button" variant="ghost" size="sm" disabled={busy} aria-pressed={isBenched} onClick={() => toggleBench(index)}>
                  {t(isBenched ? "team.unbench" : "team.bench")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <footer className="flex flex-col gap-2 pt-1">
        <p className="text-[12px] leading-[17px] tabular-nums text-muted-foreground">
          {t("team.onBoard", { count: onBoard })}
          {benchedNames.length > 0 ? ` ${t("team.benchedCount", { count: benchedNames.length })}` : null}
        </p>
        {orphaned.length > 0 ? (
          <p className="text-[12px] leading-[17px] text-warning" data-testid="team-orphaned">
            {t("team.orphanedNumbers", { names: names.format(orphaned) })}
          </p>
        ) : null}
        {declining ? (
          <form onSubmit={submitDecline} className="flex flex-col gap-2">
            <Label htmlFor="team-decline-reason">{t("team.reasonLabel")}</Label>
            <Input id="team-decline-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("team.reasonPlaceholder")} maxLength={500} autoFocus />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setDeclining(false)}>
                {t("team.keepLooking")}
              </Button>
              <Button type="submit" variant="destructive" size="sm" disabled={busy || reason.trim().length === 0}>
                {t("team.sendDecline")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setDeclining(true)}>
              {t("team.decline")}
            </Button>
            <Button type="button" size="sm" disabled={busy || onBoard === 0} onClick={approveTeam}>
              {/* The button says what it starts, as Paperclip's does, once the board is not the whole proposal. */}
              {benchedNames.length > 0 ? t("team.hireOnBoard", { count: onBoard }) : t("team.approve")}
            </Button>
          </div>
        )}
      </footer>
    </Card>
  );
}
