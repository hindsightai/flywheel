"use client";

import { useTranslations } from "next-intl";
import type { TaskComment, ThreadItem } from "@hindsight-os/shared";
import { cn, RelativeTime } from "@hindsight-os/ui";
import { Markdown } from "@/components/markdown";

/** Only what was said. Activity rows and interactions belong to the task page; a conversation shows the words. */
export function spokenTurns(items: ThreadItem[]): TaskComment[] {
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

/** The conversation task's thread as a transcript: the Chief on the left under her name, the Boss on the right under "You". */
export function Transcript({ items, chiefName }: { items: ThreadItem[]; chiefName: string }) {
  const t = useTranslations("chief");
  const turns = spokenTurns(items);
  if (turns.length === 0) return <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">{t("empty", { name: chiefName })}</p>;
  return (
    <ol aria-label={t("transcript", { name: chiefName })} className="flex flex-col gap-3">
      {turns.map((comment) => (
        <li key={comment.id} className="flex flex-col">
          <Turn comment={comment} chiefName={chiefName} />
        </li>
      ))}
    </ol>
  );
}

/** A comment with no author is the Chief's: nobody else speaks on her task. */
function Turn({ comment, chiefName }: { comment: TaskComment; chiefName: string }) {
  const t = useTranslations("chief");
  const mine = comment.author?.kind === "user";
  const speaker = mine ? t("you") : chiefName;
  return (
    <article aria-label={speaker} data-side={mine ? "right" : "left"} className={cn("flex max-w-[85%] flex-col gap-1", mine ? "items-end self-end" : "items-start self-start")}>
      <header className="flex items-center gap-2 px-1 text-[12px] leading-[17px] text-muted-foreground">
        <span className="font-medium text-foreground">{speaker}</span>
        <RelativeTime at={comment.createdAt} ago />
      </header>
      <div className={cn("rounded-lg border px-4 py-3", mine ? "border-primary/20 bg-primary/10" : "border-border bg-card")}>
        <Markdown>{comment.body}</Markdown>
      </div>
    </article>
  );
}
