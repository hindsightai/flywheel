"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { Approval, ApprovalDetail } from "@hindsight-os/shared";
import { Badge, Card, Checkbox, cn } from "@hindsight-os/ui";
import { formatDate, formatDateTime, formatKeyResultValue, formatMoney } from "@/lib/format";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";
import { approvalAct } from "@/lib/approval-act";
import type { HireSelection } from "@/components/approvals/use-hire-selection";

/** Lines the revision adds or removes, marked in place. A whole-document diff library would be a dependency for one view. */
function diffLines(body: string, previous: string): { text: string; change: "added" | "removed" | "same" }[] {
  const before = previous.split("\n");
  const after = body.split("\n");
  const kept = new Set(before.filter((line) => after.includes(line)));
  return [
    ...before.filter((line) => !kept.has(line)).map((text) => ({ text, change: "removed" as const })),
    ...after.map((text) => ({ text, change: kept.has(text) ? ("same" as const) : ("added" as const) })),
  ];
}

/**
 * Roadmap allowed enhancement 2: the thing being approved, rendered as the thing. Used by the inbox decision row,
 * the approval card, and the approval detail page, so all three show the operator the same subject.
 */
export function ApprovalSubject({
  approval,
  compact = false,
  selection,
}: {
  approval: Approval | ApprovalDetail;
  compact?: boolean | undefined;
  /**
   * Given on a team proposal the operator can still decide: each hire gets a tick box, and the list says how many
   * are on and what the minimum is. Left out everywhere a decided proposal is being read back.
   */
  selection?: HireSelection | undefined;
}) {
  const t = useTranslations("approvals");
  // The effect badge and the "no arguments" line are the tool vocabulary; they read the same here as on the Tools page.
  const ta = useTranslations("connectors");
  const tt = useTranslations("tools");
  const subject = approval.subject;
  /**
   * What approving commits the company to, above the thing itself. The card used to show a post's body, its
   * account and "Goes out Oct 22" and never the verb, so the operator worked out what the button did from the
   * shape of the card.
   */
  const act = approvalAct(subject, formatDateTime);
  /** The number a hire owns, by its id, so the row names the metric rather than sending the Boss to the board. */
  const owned = (id: string) => (subject.kind === "org_proposal" ? subject.keyResults.find((kr) => kr.id === id) : undefined);
  const actLine = act ? (
    <p className="text-[13px] font-medium leading-[19px] text-foreground" data-testid="approval-act">
      {t(act.key, act.values)}
    </p>
  ) : null;

  // Compact is the inbox row and the list card: one sentence, the subject, and the buttons. The identifiers belong to
  // the one view that shows a single approval, where a fold is not a third control on every row.
  const evidence = compact ? null : (
    <Disclosure label={t("evidence")}>
      <dl className="flex flex-col gap-1 text-[12px] text-muted-foreground">
        <div className="flex gap-2">
          <dt>{t("evidenceId")}</dt>
          <dd className="font-mono">{approval.id}</dd>
        </div>
        {Object.entries(approval.payload).map(([key, value]) => (
          <div key={key} className="flex gap-2">
            <dt>{key}</dt>
            <dd className="break-all font-mono">{String(value)}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );

  if (subject.kind === "unrenderable") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">{t("subjectUnavailable")}</p>
        {evidence}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {actLine}
      {subject.kind === "post" ? (
        <Card className="flex flex-col gap-3 p-[17px]">
          <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-foreground">{subject.body}</p>
          {subject.imageUrl ? <Image src={subject.imageUrl} alt={t("postImageAlt")} width={640} height={360} className="rounded-[12px] object-cover" unoptimized /> : null}
        </Card>
      ) : null}

      {subject.kind === "document" ? (
        <Card className="flex flex-col gap-2 p-[17px]">
          <h3 className="text-[13px] font-semibold text-foreground">{subject.title}</h3>
          {subject.previousBody === null ? (
            <Markdown className={compact ? "max-h-48 overflow-y-auto" : undefined}>{subject.body}</Markdown>
          ) : (
            <ul data-testid="approval-subject-diff" className={compact ? "max-h-48 overflow-y-auto font-mono text-[12px]" : "font-mono text-[12px]"}>
              {diffLines(subject.body, subject.previousBody).map((line, index) => (
                <li key={`${index}-${line.text}`} className={line.change === "added" ? "bg-success/10 text-foreground" : line.change === "removed" ? "bg-destructive/10 text-muted-foreground line-through" : "text-muted-foreground"}>
                  {line.text}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {subject.kind === "task_action" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.action}</p>
          <p className="text-[12px] text-muted-foreground">
            <span className="font-mono">{subject.taskIdentifier}</span> · {subject.taskTitle}
          </p>
        </Card>
      ) : null}

      {/*
        A charter is written in markdown and is the whole of what the operator is approving, so it is rendered as
        markdown — the same treatment, and the same compact scroll cap, the post subject above already gets. It used
        to be dropped into a paragraph, which ran every heading and bullet together into one wall: `# Chief Marketing
        Officer You are the ... ## What you own - Positioning and messaging: ...`. The rule for this card is that the
        subject appears in the form it will take, and a charter's form is the document the agent is hired with.
      */}
      {subject.kind === "hire" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.name}</p>
          <p className="text-[12px] text-muted-foreground">{subject.title}</p>
          <Markdown className={compact ? "max-h-48 overflow-y-auto" : undefined}>{subject.charter}</Markdown>
        </Card>
      ) : null}

      {/*
        P5a: a tool call, as the call. The tool and the connection are the heading, the effect is a badge in the
        same tone system the catalog uses, and the arguments are a definition list — the thing itself, on the
        card, with nothing to navigate to before deciding.
      */}
      {subject.kind === "tool_call" ? (
        <Card className="flex flex-col gap-2 p-[17px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] text-foreground">{subject.toolName}</span>
            <Badge variant={subject.riskLevel === "destructive" ? "destructive" : subject.riskLevel === "write" ? "warning" : "neutral"}>{ta(`risk.${subject.riskLevel}`)}</Badge>
          </div>
          <p className="text-[12px] text-muted-foreground">{subject.connectionName}</p>
          {subject.argumentsPreview.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">{tt("audit.noArguments")}</p>
          ) : (
            <dl className="flex flex-col gap-1 text-[12px]">
              {subject.argumentsPreview.map((argument) => (
                <div key={argument.key} className="flex flex-wrap gap-2">
                  <dt className="font-mono text-muted-foreground">{argument.key}</dt>
                  <dd className="min-w-0 break-all text-foreground">{argument.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ) : null}

      {subject.kind === "budget_override" ? (
        <Card className="flex flex-col gap-1 p-[17px]">
          <p className="text-[13px] font-semibold text-foreground">{subject.scopeName}</p>
          <p className="text-[13px] text-foreground">{t("overrideAmounts", { limit: (subject.limitCents / 100).toFixed(2), observed: (subject.observedCents / 100).toFixed(2) })}</p>
        </Card>
      ) : null}

      {/*
        The one page the Boss reads before anything is hired, and the thing he ticks.
        
        The plan document and the objective tree were the same promise written twice: one readable and
        unmeasurable, one measurable and unreadable, under a nav item he has called useless. This is both. It
        answers four questions in order — what we are trying to do, how we will know, who will do it, and what we
        are not doing — and the checkboxes are on the same object, so there is no second place to agree with it.
      */}
      {subject.kind === "org_proposal" ? (
        <Card className="flex flex-col gap-3 p-[17px]" data-testid="org-proposal-plan">
          <div className="flex flex-col gap-1">
            <h3 className="text-[13px] font-semibold text-foreground">{subject.objective}</h3>
            <p className="text-[12px] text-muted-foreground">{subject.budgetCents > 0 ? t("orgProposal.budget", { amount: formatMoney(subject.budgetCents) }) : t("orgProposal.noBudget")}</p>
          </div>

          {/*
            D2: what we hand over. A project has no key results, so the thing it delivers is the answer to "how we
            will know". An initiative carries no deliverable, and this section stays away.
          */}
          {subject.deliverable ? (
            <section className="flex flex-col gap-1" data-testid="org-proposal-deliverable">
              <h4 className="text-[12px] font-medium text-muted-foreground">{t("orgProposal.whatWeHandOver")}</h4>
              <p className="text-[12px] leading-[17px] text-foreground">{subject.deliverable}</p>
            </section>
          ) : null}

          {/* How we will know. Read off the agreed tree by the server, so the page cannot promise a number the board does not have. */}
          {subject.keyResults.length > 0 ? (
            <section className="flex flex-col gap-1" data-testid="org-proposal-numbers">
              <h4 className="text-[12px] font-medium text-muted-foreground">{t("orgProposal.howWeKnow")}</h4>
              <ul className="flex flex-col gap-0.5">
                {subject.keyResults.map((kr) => (
                  <li key={kr.id} className="text-[12px] leading-[17px] tabular-nums text-foreground">
                    {t(`orgProposal.number.${kr.direction}`, {
                      metric: kr.metric,
                      current: formatKeyResultValue(kr.current, kr.unit),
                      target: formatKeyResultValue(kr.target, kr.unit),
                      date: formatDate(kr.dueDate),
                    })}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/*
            D3: how we will deliver it. Empty on a plan written before this layer existed, which is how those still
            read: the section stays away rather than rendering nothing under a heading.
          */}
          {(subject.workstreams ?? []).length > 0 ? (
            <section className="flex flex-col gap-2" data-testid="org-proposal-workstreams">
              <h4 className="text-[12px] font-medium text-muted-foreground">{t("orgProposal.howWeDeliver")}</h4>
              <ul className="flex flex-col gap-2">
                {(subject.workstreams ?? []).map((stream, index) => {
                  const metric = stream.movesKeyResultId ? owned(stream.movesKeyResultId)?.metric : undefined;
                  return (
                    <li key={`${stream.name}-${index}`} data-testid="org-proposal-stream" className="flex flex-col gap-1 rounded-lg border border-border/40 p-2">
                      <span className="text-[13px] font-semibold text-foreground">{stream.name}</span>
                      <span className="text-[12px] text-muted-foreground">{t("orgProposal.handsOver", { deliverable: stream.deliverable })}</span>
                      <span className="text-[12px] text-muted-foreground">{metric ? t("orgProposal.moves", { metric }) : stream.movesKeyResultId ? t("orgProposal.movesOne") : null}</span>
                      {stream.ownerName ? <span className="text-[12px] text-muted-foreground">{t("orgProposal.ledBy", { name: stream.ownerName })}</span> : null}
                      <span className="text-[12px] text-muted-foreground">
                        {stream.kind === "routine" ? (stream.cadenceDescribes ? t("orgProposal.repeats", { cadence: stream.cadenceDescribes }) : t("orgProposal.repeatsUnknown")) : stream.byDate ? t("orgProposal.by", { date: formatDate(stream.byDate) }) : t("orgProposal.asap")}
                      </span>
                      {stream.testsAssumption ? (
                        <div className="flex items-center gap-2">
                          <Badge variant="neutral">{t("orgProposal.aTest")}</Badge>
                          <span className="text-[12px] text-muted-foreground">{stream.testsAssumption}</span>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <h4 className="text-[12px] font-medium text-muted-foreground">{t("orgProposal.whoWillDoIt")}</h4>
          <ul className="flex flex-col divide-y divide-border/40">
            {subject.hires.map((hire, index) => {
              const on = selection ? selection.chosen.has(hire.name) : true;
              const body = (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-foreground">{hire.name}</span>
                    <span className="text-[12px] text-muted-foreground">{hire.title}</span>
                    {hire.lead ? <Badge variant="info">{t("orgProposal.lead")}</Badge> : null}
                  </div>
                  <p className="text-[13px] leading-[19px] text-foreground">{hire.mission}</p>
                  {/* The number this hire owns, by name. "Owns a key result" sent the Boss to the board to find out which. */}
                  {hire.ownsKeyResultId ? (
                    <p className="text-[12px] text-muted-foreground">
                      {owned(hire.ownsKeyResultId) ? t("orgProposal.owns", { metric: owned(hire.ownsKeyResultId)!.metric }) : t("orgProposal.ownsKeyResult")}
                    </p>
                  ) : null}
                  {/* Paperclip names the cost of unticking. Here the cost is true and specific: a number loses its owner. */}
                  {selection && !on && hire.ownsKeyResultId ? <p className="text-[12px] text-warning">{t("orgProposal.unticked")}</p> : null}
                </>
              );
              return (
                // The key carries the position: a custom team may reuse one `roleKey`, and two children with the
                // same key is a thing React may duplicate or drop.
                <li key={`${hire.roleKey ?? "hire"}-${index}`} data-testid="org-proposal-hire" className="py-2 first:pt-0 last:pb-0" {...(selection ? { "data-on": on } : {})}>
                  {selection ? (
                    <label className="flex cursor-pointer items-start gap-3">
                      <Checkbox className="mt-0.5" checked={on} aria-label={hire.name} onCheckedChange={() => selection.toggle(hire.name)} />
                      <span className={cn("flex min-w-0 flex-1 flex-col gap-1 transition-opacity", !on && "opacity-60")}>{body}</span>
                    </label>
                  ) : (
                    <div className="flex flex-col gap-1">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {/* The live rule, under the list, where Paperclip puts it: how many are on, and the one that cannot be broken. */}
          {selection ? (
            <p className="text-[12px] tabular-nums text-muted-foreground" data-testid="org-proposal-rule">
              {t("orgProposal.rule", { count: selection.chosen.size })}
            </p>
          ) : null}

          {/* An objective is a choice, and a plan that names no alternative has not made one. */}
          {subject.notDoing.length > 0 ? (
            <section className="flex flex-col gap-1 border-t border-border/40 pt-3" data-testid="org-proposal-not-doing">
              <h4 className="text-[12px] font-medium text-muted-foreground">{t("orgProposal.notDoing")}</h4>
              <ul className="flex flex-col gap-0.5">
                {subject.notDoing.map((line) => (
                  <li key={line} className="text-[12px] leading-[17px] text-muted-foreground">
                    {line}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </Card>
      ) : null}

      {evidence}
    </div>
  );
}
