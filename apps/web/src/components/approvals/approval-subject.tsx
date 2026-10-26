"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { Approval, ApprovalDetail } from "@hindsight-os/shared";
import { Badge, Card, Checkbox, cn } from "@hindsight-os/ui";
import { formatDateTime, formatMoney } from "@/lib/format";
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
        P10a: the Chief's team proposal as the team. The objective is the headline, the budget is one line, and each
        hire is a row: who, with what title, the lead marked, the mission, and whether it owns a key result. The
        metric's name is not on the subject — the OKR board is the one place it is written — so the row says only that
        it owns one rather than inventing a second copy.
      */}
      {subject.kind === "org_proposal" ? (
        <Card className="flex flex-col gap-3 p-[17px]">
          <div className="flex flex-col gap-1">
            <h3 className="text-[13px] font-semibold text-foreground">{subject.objective}</h3>
            <p className="text-[12px] text-muted-foreground">{subject.budgetCents > 0 ? t("orgProposal.budget", { amount: formatMoney(subject.budgetCents) }) : t("orgProposal.noBudget")}</p>
          </div>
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
                  {hire.ownsKeyResultId ? <p className="text-[12px] text-muted-foreground">{t("orgProposal.ownsKeyResult")}</p> : null}
                  {/* Paperclip names the cost of unticking. Here the cost is true and specific: a number loses its owner. */}
                  {selection && !on && hire.ownsKeyResultId ? <p className="text-[12px] text-warning">{t("orgProposal.unticked")}</p> : null}
                </>
              );
              return (
                <li key={hire.roleKey ?? index} data-testid="org-proposal-hire" className="py-2 first:pt-0 last:pb-0" {...(selection ? { "data-on": on } : {})}>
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
        </Card>
      ) : null}

      {evidence}
    </div>
  );
}
