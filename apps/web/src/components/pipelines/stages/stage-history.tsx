"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ChangeReason, PartCounts, StageHistoryItem } from "@hindsight-os/shared";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger, Button } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { useMe } from "@/lib/api/me";
import { useResetSkill } from "@/lib/api/skills";
import { formatMonthDay } from "@/lib/format";
import { SkillCompare } from "./skill-compare";
import { useWriterWords } from "./writer-words";

type SkillVersionItem = Extract<StageHistoryItem, { kind: "skill_version" }>;
type StageChangeItem = Extract<StageHistoryItem, { kind: "stage_change" }>;
type RuleItem = Extract<StageHistoryItem, { kind: "rule" }>;
type Compared = Pick<SkillVersionItem, "skill" | "versionNumber"> & { against: number };

/**
 * The history of 1 stage, newest first: each version of its skill, each change to the stage, and each rule that
 * became active on the stage or that a person removed. `currentVersion` is
 * the version of the skill that the stage uses now. Only that version offers the way back to the version before.
 * `onWentBack` runs after the person went back, so the caller loads the history again.
 */
export function StageHistoryList({
  items,
  currentVersion,
  hasMore,
  loadingMore,
  onShowMore,
  onWentBack,
}: {
  items: readonly StageHistoryItem[];
  currentVersion: number | null;
  hasMore: boolean;
  loadingMore: boolean;
  onShowMore: () => void;
  onWentBack: () => void;
}) {
  const t = useTranslations("pipelines.history");
  const [compared, setCompared] = useState<Compared | null>(null);
  if (items.length === 0) return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("empty")}</p>;
  return (
    <>
      <ul className="flex flex-col gap-3.5">
        {items.map((item, at) => (
          <li key={at} className="grid grid-cols-[54px_minmax(0,1fr)] gap-2.5 text-[13px] leading-[19px]" data-kind={item.kind}>
            <time dateTime={item.at} className="text-[12px] text-muted-foreground">
              {formatMonthDay(item.at)}
            </time>
            {item.kind === "skill_version" ? (
              <SkillVersionRow item={item} newest={item.versionNumber === currentVersion} onCompare={(against) => setCompared({ skill: item.skill, versionNumber: item.versionNumber, against })} onWentBack={onWentBack} />
            ) : item.kind === "stage_change" ? (
              <StageChangeRow item={item} />
            ) : (
              <RuleRow item={item} />
            )}
          </li>
        ))}
      </ul>
      {hasMore ? (
        <Button variant="outline" size="sm" className="mt-2 w-fit" disabled={loadingMore} onClick={onShowMore}>
          {t("showMore")}
        </Button>
      ) : null}
      {compared ? <SkillCompare skill={compared.skill} versionNumber={compared.versionNumber} against={compared.against} onClose={() => setCompared(null)} /> : null}
    </>
  );
}

function SkillVersionRow({ item, newest, onCompare, onWentBack }: { item: SkillVersionItem; newest: boolean; onCompare: (against: number) => void; onWentBack: () => void }) {
  const t = useTranslations("pipelines.history");
  const writer = useWriterWords()(item.writer);
  const before = item.versionBefore;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p>{item.writer.kind === "product" ? t("installed", { n: item.versionNumber }) : t("wrote", { writer: writer.name, n: item.versionNumber })}</p>
      {before !== null ? <p className="text-[12px] text-muted-foreground">{countsLine(t, item.parts)}</p> : null}
      <Reason reason={item.reason} />
      {item.reasonText ? <p className="text-[12px] text-muted-foreground">{writer.isReader ? t("reason.youGave", { text: item.reasonText }) : t("reason.gave", { writer: writer.name, text: item.reasonText })}</p> : null}
      {before !== null ? (
        <div className="mt-1 flex flex-wrap gap-1.5">
          <RowButton onClick={() => onCompare(before)}>{t("compareWith", { n: before })}</RowButton>
          {newest ? <GoBack item={item} to={before} onWentBack={onWentBack} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function StageChangeRow({ item }: { item: StageChangeItem }) {
  const t = useTranslations("pipelines.history");
  const writer = useWriterWords()(item.writer);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p>{t(`changed.${item.field}`, { writer: writer.name })}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 text-[12px]">
        <dt className="text-muted-foreground">{t("earlier")}</dt>
        <dd className="break-words text-muted-foreground">{item.earlier ?? t("noValue")}</dd>
        <dt className="text-muted-foreground">{t("now")}</dt>
        <dd className="break-words text-foreground">{item.now ?? t("noValue")}</dd>
      </dl>
      <Reason reason={item.reason} />
    </div>
  );
}

/** A rule of the stage: who made it or removed it, and its text. A rule that an agent proposed gives the agent, and the day is the day that the rule became active. */
function RuleRow({ item }: { item: RuleItem }) {
  const t = useTranslations("pipelines.history");
  const writer = useWriterWords()(item.writer);
  const event = item.event === "removed" ? "removed" : item.writer.kind === "agent" ? "proposed" : "made";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p>{t(`rule.${event}`, { writer: writer.name })}</p>
      <p className="max-w-[64ch] break-words text-foreground">{item.text}</p>
      <Reason reason={item.reason} />
    </div>
  );
}

/** How much of the skill a version changed, 1 sentence for each kind of change that has a count. */
function countsLine(t: ReturnType<typeof useTranslations<"pipelines.history">>, parts: PartCounts): string {
  const lines = [
    parts.added > 0 ? t("parts.added", { count: parts.added }) : null,
    parts.changed > 0 ? t("parts.changed", { count: parts.changed, total: parts.partsBefore }) : null,
    parts.removed > 0 ? t("parts.removed", { count: parts.removed, total: parts.partsBefore }) : null,
  ].filter((line) => line !== null);
  return lines.length > 0 ? lines.join(" ") : t("parts.none");
}

/** The note or the rule of the person that caused a change, in the words of the person, and where the words are from. */
function Reason({ reason }: { reason: ChangeReason | null }) {
  const t = useTranslations("pipelines.history");
  const reader = useMe().data?.user.displayName;
  if (!reason) return null;
  const title = reason.writtenOn?.title;
  const byReader = reason.personName === null || reason.personName === reader;
  const source =
    reason.kind !== "note"
      ? t(`reason.${reason.kind}`)
      : byReader
        ? title
          ? t("reason.yourNoteOn", { title })
          : t("reason.yourNote")
        : title
          ? t("reason.noteOn", { person: reason.personName ?? "", title })
          : t("reason.note", { person: reason.personName ?? "" });
  return (
    <>
      {reason.text ? <blockquote className="mt-0.5 max-w-[64ch] break-words rounded-r-[6px] border-l-[3px] border-foreground/15 bg-muted px-2.5 py-1.5 text-[12.5px] leading-[18px] text-foreground">{`“${reason.text}”`}</blockquote> : null}
      <p className="text-[12px] text-muted-foreground">{source}</p>
    </>
  );
}

function RowButton(props: Omit<React.ComponentProps<typeof Button>, "className" | "variant" | "size">) {
  return <Button variant="outline" size="sm" className="h-7 px-2.5 text-[12px]" {...props} />;
}

/** The way back to the version before. The person confirms first. The server answers a refusal in words, and the hook shows it. */
function GoBack({ item, to, onWentBack }: { item: SkillVersionItem; to: number; onWentBack: () => void }) {
  const company = useCompany();
  const t = useTranslations("pipelines");
  const reset = useResetSkill(company.id);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <RowButton disabled={reset.isPending}>{t("history.goBackTo", { n: to })}</RowButton>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("history.goBackTitle", { n: to })}</AlertDialogTitle>
          <AlertDialogDescription>{t("history.goBackDescription", { n: to, skill: item.skill.name })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              reset.mutate(
                { skillId: item.skill.id, versionNumber: to },
                {
                  onSuccess: () => {
                    toast.success(t("history.wentBack", { n: to }));
                    onWentBack();
                  },
                },
              )
            }
          >
            {t("history.goBackTo", { n: to })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
