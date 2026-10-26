"use client";

import { forwardRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import styles from "./chief-home.module.css";

export interface ComposerProps {
  chiefName: string;
  /** True while the Chief is mid-reply: the words wait until she has finished. */
  disabled?: boolean | undefined;
  /** Resolves once the message is a comment on her task; the box clears then. A rejection (already toasted by the hook) keeps the words. */
  send: (body: string) => Promise<unknown>;
}

/** The box grows with the words, to the limit the stylesheet sets, and shrinks back when they are sent. */
function fitHeight(box: HTMLTextAreaElement): void {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight}px`;
}

/**
 * The box the Boss answers the Chief in: the product's textarea and its primary button, in one row under the log.
 *
 * Command and Enter says it; Enter is a new line. The two composers in this product used to disagree: Enter sent
 * here and Command and Enter sent on a task. The Boss wrote the Chief six paragraphs, the first Enter sent line one,
 * and the rest never appeared anywhere. The task composer's rule wins because this box is where he writes the most
 * prose, and because one rule in two places is the only kind a person can learn.
 */
export const Composer = forwardRef<HTMLTextAreaElement, ComposerProps>(function Composer({ chiefName, disabled = false, send }, ref) {
  const t = useTranslations("chief");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const canSend = body.trim().length > 0 && !disabled && !sending;

  const submit = async (box: HTMLTextAreaElement | null) => {
    const trimmed = body.trim();
    if (!trimmed || disabled || sending) return;
    setSending(true);
    try {
      await send(trimmed);
      setBody("");
      if (box) box.style.height = "auto";
    } catch {
      // The hook already said what went wrong; the words stay in the box.
    } finally {
      setSending(false);
    }
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit(event.currentTarget.querySelector("textarea"));
  };
  const onChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setBody(event.target.value);
    fitHeight(event.target);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit(event.currentTarget);
    }
  };

  return (
    <form onSubmit={onSubmit} className={styles.inlineInput} data-testid="composer">
      <Label htmlFor="chief-message" className="sr-only">
        {t("composerLabel", { name: chiefName })}
      </Label>
      {/* Two rows, because the Boss writes paragraphs here. The box still grows with the words. */}
      <Textarea ref={ref} id="chief-message" value={body} onChange={onChange} onKeyDown={onKeyDown} placeholder={t("composerPlaceholder", { name: chiefName })} rows={2} disabled={disabled} />
      <Button type="submit" disabled={!canSend} title={t("sendKey")} aria-keyshortcuts="Meta+Enter Control+Enter">
        {sending ? t("sending") : t("send")}
      </Button>
    </form>
  );
});
