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
 * Enter says it, Shift+Enter is a new line, as in every chat box.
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
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit(event.currentTarget);
    }
  };

  return (
    <form onSubmit={onSubmit} className={styles.inlineInput} data-testid="composer">
      <Label htmlFor="chief-message" className="sr-only">
        {t("composerLabel", { name: chiefName })}
      </Label>
      <Textarea ref={ref} id="chief-message" value={body} onChange={onChange} onKeyDown={onKeyDown} placeholder={t("composerPlaceholder", { name: chiefName })} rows={1} disabled={disabled} />
      {/*
        Which key sends. The two composers in this product disagree: Enter sends here, Command and Enter send on
        a task. The Boss wrote the Chief six paragraphs, the first Enter sent line one, and the rest never
        appeared anywhere. Neither box said a word about it.
      */}
      <Button type="submit" disabled={!canSend} title={t("sendKey")} aria-keyshortcuts="Enter">
        {sending ? t("sending") : t("send")}
      </Button>
    </form>
  );
});
