"use client";

import { useTranslations } from "next-intl";
import type { ChangeReason, StageHistoryItem } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { EarlierAndNow } from "@/components/changes/earlier-and-now";
import { SkillVersionActions, usePartCountsLine } from "@/components/skills/skill-version-actions";
import { useMe } from "@/lib/api/me";
import { formatMonthDay } from "@/lib/format";
import { useWriterWords } from "./writer-words";

type SkillVersionItem = Extract<StageHistoryItem, { kind: "skill_version" }>;
type StageChangeItem = Extract<StageHistoryItem, { kind: "stage_change" }>;
type RuleItem = Extract<StageHistoryItem, { kind: "rule" }>;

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
              <SkillVersionRow item={item} newest={item.versionNumber === currentVersion} onWentBack={onWentBack} />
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
    </>
  );
}

function SkillVersionRow({ item, newest, onWentBack }: { item: SkillVersionItem; newest: boolean; onWentBack: () => void }) {
  const t = useTranslations("pipelines.history");
  const writer = useWriterWords()(item.writer);
  const countsLine = usePartCountsLine();
  const before = item.versionBefore;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p>{item.writer.kind === "product" ? t("installed", { n: item.versionNumber }) : t("wrote", { writer: writer.name, n: item.versionNumber })}</p>
      {before !== null ? <p className="text-[12px] text-muted-foreground">{countsLine(item.parts)}</p> : null}
      <Reason reason={item.reason} />
      {item.reasonText ? <p className="text-[12px] text-muted-foreground">{writer.isReader ? t("reason.youGave", { text: item.reasonText }) : t("reason.gave", { writer: writer.name, text: item.reasonText })}</p> : null}
      {before !== null ? (
        <div className="mt-1">
          <SkillVersionActions skill={item.skill} versionNumber={item.versionNumber} versionBefore={before} newest={newest} onWentBack={onWentBack} />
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
      <EarlierAndNow earlier={item.earlier} now={item.now} />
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
