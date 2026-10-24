"use client";

import { forwardRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";

export interface ComposerProps {
  chiefName: string;
  /** True while the Chief is mid-reply: the words wait until she has finished. */
  disabled?: boolean | undefined;
  /** Resolves once the message is a comment on her task; the box clears then. A rejection (already toasted by the hook) keeps the words. */
  send: (body: string) => Promise<unknown>;
}

/** The box the Boss answers the Chief in. Enter sends, Shift+Enter is a new line, as in every chat box. */
export const Composer = forwardRef<HTMLTextAreaElement, ComposerProps>(function Composer({ chiefName, disabled = false, send }, ref) {
  const t = useTranslations("chief");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const canSend = body.trim().length > 0 && !disabled && !sending;

  const submit = async () => {
    const trimmed = body.trim();
    if (!trimmed || disabled || sending) return;
    setSending(true);
    try {
      await send(trimmed);
      setBody("");
    } catch {
      // The hook already said what went wrong; the words stay in the box.
    } finally {
      setSending(false);
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-sm focus-within:border-primary/40">
      <Label htmlFor="chief-message" className="sr-only">
        {t("composerLabel", { name: chiefName })}
      </Label>
      <Textarea
        ref={ref}
        id="chief-message"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t("composerPlaceholder", { name: chiefName })}
        rows={2}
        disabled={disabled}
        className="min-h-[56px] resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
      />
      <div className="flex items-center justify-end gap-2">
        <Button type="submit" size="sm" disabled={!canSend}>
          {sending ? t("sending") : t("send")}
          <ArrowUp />
        </Button>
      </div>
    </form>
  );
});
