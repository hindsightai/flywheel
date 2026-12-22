"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { QueuedCommentCreate } from "@hindsightai/shared";
import { Button, Label, Textarea } from "@hindsightai/ui";
import { useCreateComment, useQueueComment } from "@/lib/api/tasks";

/**
 * P9 W4: the composer, pinned under the thread. It names who it is talking to ("Message Wren Ito — say what you want
 * done"), sends on ⌘/Ctrl+Enter, and while the task has a live run the comment is queued for the next run (steer) or
 * delivered into the current one (interrupt), so the agent never misses it.
 */
export function CommentComposer({ companyId, taskId, liveRun = false, assigneeName = null }: { companyId: string; taskId: string; liveRun?: boolean | undefined; assigneeName?: string | null | undefined }) {
  const t = useTranslations("task");
  const create = useCreateComment(companyId, taskId);
  const queue = useQueueComment(companyId, taskId);
  const [body, setBody] = useState("");
  const pending = create.isPending || queue.isPending;

  const send = (mode: QueuedCommentCreate["mode"] | null) => {
    const trimmed = body.trim();
    if (!trimmed || pending) return;
    if (mode === null) {
      create.mutate({ body: trimmed }, { onSuccess: () => setBody("") });
      return;
    }
    queue.mutate(
      { body: trimmed, mode },
      {
        onSuccess: () => {
          setBody("");
          toast.success(mode === "steer" ? t("commentQueued") : t("commentInterrupted"));
        },
      },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(liveRun ? "steer" : null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      send(liveRun ? "steer" : null);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-sm focus-within:border-primary/40">
      <Label htmlFor="comment-body" className="sr-only">
        {t("composerLabel")}
      </Label>
      <Textarea
        id="comment-body"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={assigneeName ? t("composerFor", { name: assigneeName }) : t("composerPlaceholder")}
        rows={2}
        className="min-h-[56px] resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
      />
      {(!liveRun || body.trim() || pending) && <div className="flex flex-wrap items-center justify-end gap-2">
        {liveRun ? (
          <Button type="button" variant="ghost" size="sm" disabled={!body.trim() || pending} onClick={() => send("interrupt")}>
            {t("interruptComment")}
          </Button>
        ) : null}
        {/* Which key sends; the Chief's composer uses the other one and neither used to say. */}
        <Button type="submit" size="sm" disabled={!body.trim() || pending} aria-label={liveRun ? t("queueComment") : t("comment")} title={t("sendKey")} aria-keyshortcuts="Meta+Enter Control+Enter">
          {liveRun ? (queue.isPending ? t("queueing") : t("queueComment")) : create.isPending ? t("commenting") : t("comment")}
          <ArrowUp />
        </Button>
      </div>}
    </form>
  );
}
