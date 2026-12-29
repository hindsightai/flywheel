"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import type { ApprovalSubject as ApprovalSubjectData } from "@hindsightai/shared";
import { Card } from "@hindsightai/ui";
import { approvalAct } from "@/lib/approval-act";
import { formatDateTime } from "@/lib/format";
import { LineDiffView } from "@/components/documents/line-diff-view";
import { Markdown } from "@/components/markdown";
import { PlanSubject } from "@/components/business-functions/plan-subject";
import { ToolCallValues } from "@/components/tasks/held-request";

/**
 * The thing an `approve` request asks about, rendered as the thing: a post, a document, a hire, a tool call.
 *
 * The server writes the subject on the request. The request card on the task shows it above its buttons.
 */
export function RequestSubject({ subject, compact = false, tests, inReader = false }: { inReader?: boolean; subject: ApprovalSubjectData; compact?: boolean | undefined; tests?: boolean | undefined }) {
  const t = useTranslations("interactions.subject");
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

  if (subject.kind === "north_star") {
    return (
      <div className="grid min-w-0 gap-4 border-l-2 border-border pl-4">
        {subject.current && <NorthStarCard testId="north-star-current" heading={t("northStarCurrent")} measuresLabel={t("northStarMeasuredBy")} star={subject.current} />}
        <section data-testid="north-star-proposed" className="grid gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">{t("proposedNorthStar")}</h3>
          <p data-testid="north-star-statement" className="text-[15px] font-semibold leading-6">{subject.proposed.statement}</p>
          {subject.proposed.body && <Markdown className="text-[15px] leading-6">{subject.proposed.body}</Markdown>}
          <h4 className="mt-2 text-sm font-medium text-muted-foreground">{t("northStarMeasuredBy")}</h4>
          <ul className="list-disc pl-5 text-sm leading-6 marker:text-muted-foreground">
            {subject.proposed.measures.map(measure => <li key={measure.key}>{measure.name}</li>)}
          </ul>
        </section>
      </div>
    );
  }

  if (subject.kind === "unrenderable") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-muted-foreground">{t("subjectUnavailable")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* The plan card carries the act line in its own header, so the plan starts one line higher. */}
      {subject.kind === "plan" ? null : actLine}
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
            <LineDiffView testId="approval-subject-diff" body={subject.body} previous={subject.previousBody} className={compact ? "max-h-48 overflow-y-auto" : undefined} />
          )}
        </Card>
      ) : null}

      {subject.kind === "plan" && <>
        {!inReader && subject.northStar && <NorthStarCard testId="plan-north-star" heading={t("northStarOfPlan")} measuresLabel={t("northStarMeasures")} star={subject.northStar} />}
        <PlanSubject subject={subject} act={act ? t(act.key, act.values) : null} tests={tests} inReader={inReader} />
        {inReader && subject.northStar && <aside className="mt-6 border-t border-border pt-4 text-sm text-muted-foreground">
          <h3 className="mb-1 font-medium">{t("northStarOfPlan")}</h3>
          <p>{subject.northStar.statement}</p>
        </aside>}
      </>}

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

      {/* P5a: a tool call, as the call. The chip says what the tool can do, and every value shows. */}
      {subject.kind === "tool_call" ? (
        <Card className="flex flex-col gap-2 p-[17px]">
          <ToolCallValues subject={subject} />
        </Card>
      ) : null}
    </div>
  );
}

type NorthStarShown = NonNullable<Extract<ApprovalSubjectData, { kind: "plan" }>["northStar"]>;

/** The north star above a plan: the line, the fuller text, and the name of each measure in order. */
function NorthStarCard({ testId, heading, measuresLabel, star }: { testId: string; heading: string; measuresLabel: string; star: NorthStarShown }) {
  return (
    <Card className="flex flex-col gap-2 p-[17px]" data-testid={testId}>
      <h3 className="text-[12px] font-medium text-muted-foreground">{heading}</h3>
      <p className="text-[13px] font-semibold text-foreground">{star.statement}</p>
      {star.body ? <Markdown>{star.body}</Markdown> : null}
      <p className="text-[12px] text-muted-foreground">{measuresLabel}</p>
      <ul className="list-disc pl-5 text-[13px] leading-[19px] text-foreground">
        {star.measures.map((measure) => (
          <li key={measure.key}>{measure.name}</li>
        ))}
      </ul>
    </Card>
  );
}
