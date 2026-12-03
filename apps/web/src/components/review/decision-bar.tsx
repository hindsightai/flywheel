"use client";

import { useState, type MouseEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@hindsight-os/ui";

/**
 * The decision, always in view: a bar at the foot of the window while the person reads what they decide.
 *
 * It sits at the end of the page's container, so it holds the foot of the page's scroll area at every width. The
 * container takes the full height, so a short page keeps the bar at the same place.
 * The bar has one pair of buttons: Approve, and Ask for a change with a note.
 */
export function DecisionBar({
  title,
  detail,
  approveLabel,
  approveId,
  approveDisabled = false,
  busy,
  onApprove,
  onAskForAChange,
  closed,
  children,
}: {
  title: string;
  detail?: string | undefined;
  approveLabel: string;
  /** The id of the approve button, so a skip link on the page can move the focus to it. */
  approveId?: string | undefined;
  /** A gate holds the approval, such as a request the page cannot read. Ask for a change stays open. */
  approveDisabled?: boolean | undefined;
  busy: boolean;
  onApprove: () => void;
  onAskForAChange: (note: string) => void;
  /**
   * The request waits no more: the agent withdrew it or someone else answered it. The bar stays as the person last saw
   * it with every button disabled, and this notice floats above it. It takes no height, so nothing on the page moves.
   */
  closed?: ReactNode;
  /** What sits before the buttons, such as an error or a way back to the document. */
  children?: ReactNode;
}) {
  const t = useTranslations("review");
  const [note, setNote] = useState<string | null>(null);
  // The decision moves the person to the next request. The second click of a double click must not decide that one.
  const once = (event: MouseEvent) => {
    if (event.detail <= 1) onApprove();
  };
  const off = busy || closed !== undefined;

  return (
    <section
      data-testid="decision-bar"
      aria-label={t("decision")}
      className="sticky bottom-0 z-20 -mx-6 -mb-6 mt-auto flex flex-col gap-2 border-t border-border bg-background px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(0,0,0,0.06)]"
    >
      {closed === undefined ? null : <div className="absolute inset-x-0 bottom-full flex justify-end px-6 pb-2">{closed}</div>}
      {note === null ? null : <Textarea aria-label={t("changeNote")} disabled={closed !== undefined} autoFocus rows={2} className="min-h-14" value={note} placeholder={t("changeNotePlaceholder")} onChange={(event) => setNote(event.target.value)} />}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[240px]">
          <p className="line-clamp-2 break-words text-[13px] font-medium leading-[18px] text-foreground">{title}</p>
          {/* While the person writes the note, the bar keeps to the title, so it covers less of the document. */}
          {detail && note === null ? <p className="line-clamp-3 text-[12px] leading-[17px] text-muted-foreground">{detail}</p> : null}
          {children}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {note === null ? (
            <>
              <Button variant="outline" disabled={off} onClick={() => setNote("")}>
                {t("askForAChange")}
              </Button>
              <Button id={approveId} disabled={off || approveDisabled} onClick={once}>
                {approveLabel}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={off} onClick={() => setNote(null)}>
                {t("cancel")}
              </Button>
              <Button disabled={off || note.trim() === ""} onClick={() => onAskForAChange(note.trim())}>
                {t("sendTheChange")}
              </Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
